"""Servicing case API backed by MySQL."""
from datetime import date, datetime, timezone
import csv
import io
import hashlib
import json
from typing import Literal
from uuid import UUID, uuid5, NAMESPACE_URL

from fastapi import APIRouter, HTTPException, Query
from mysql.connector import Error as MySQLError
from pydantic import BaseModel, ConfigDict, Field, field_validator, ValidationError

from database import connect
from prediction_service import get_prediction
from schemas import CustomerRecord

router = APIRouter(prefix="/cases", tags=["Servicing cases"])



class CaseInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    request_id: UUID
    customer_id: str = Field(min_length=1, max_length=20)
    customer_request_id: UUID | None = None
    name: str = Field(min_length=1, max_length=120)
    issue: Literal["Payment mismatch", "Hardship request", "Missing information"]
    amount: float = Field(gt=0, le=1000000000, allow_inf_nan=False)
    due_date: date
    evidence: str = Field(min_length=1, max_length=4000)
    priority: Literal["Low", "Medium", "High"] = "Medium"
    follow_up_date: date | None = None

    @field_validator("due_date")
    @classmethod
    def require_mysql_date(cls, value):
        if value.year < 1000:
            raise ValueError("Due date must be year 1000 or later.")
        return value


class CaseAction(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    revision: int = Field(ge=0)
    action: Literal["note", "status", "resolve", "flag", "unflag"]
    note: str | None = Field(default=None, max_length=1000)
    status: Literal["Open", "Under Investigation", "Awaiting Follow-up"] | None = None
    resolution_category: Literal["Payment received", "Payment arrangement discussed", "Concern not substantiated", "Customer contacted", "Other"] | None = None


class CaseUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: int = Field(ge=0)
    priority: Literal["Low", "Medium", "High"]
    follow_up_date: date | None = None

class CasePredictionInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    revision: int = Field(ge=0)
    features: CustomerRecord


def serialize(row):
    if row is None:
        return None
    result = dict(row)
    result["id"] = result.pop("case_id")
    result["predictions"] = json.loads(result.pop("predictions") or "[]")
    result["events"] = json.loads(result.pop("events") or "[]")
    result["is_flagged"] = bool(result.get("is_flagged", False))
    if result.get("created_at"):
        result["created_at"] = result["created_at"].isoformat()
    if result.get("closed_at"):
        result["closed_at"] = result["closed_at"].isoformat()
    if result.get("follow_up_date"):
        result["follow_up_date"] = result["follow_up_date"].isoformat()
    return result


@router.get("")
def list_cases(search: str = "", issue: str = "", start: date | None = None,
               end: date | None = None, page: int | None = Query(default=None, ge=1)):
    if start and end and start > end:
        raise HTTPException(422, "End date must follow start date.")
    where = ["1=1"]
    args = []
    if search:
        where.append("(LOCATE(%s,c.case_id)>0 OR LOCATE(%s,c.name)>0 OR LOCATE(%s,c.customer_id)>0 OR EXISTS (SELECT 1 FROM customers cu WHERE cu.customer_id=c.customer_id AND LOCATE(%s,cu.name)>0))")
        args.extend([search, search, search, search])
    if issue:
        where.append("c.issue=%s")
        args.append(issue)
    if start or end:
        dates = ["r.customer_id=c.customer_id", "r.record_date IS NOT NULL"]
        if start:
            dates.append("r.record_date>=%s")
            args.append(start)
        if end:
            dates.append("r.record_date<=%s")
            args.append(end)
        where.append("EXISTS (SELECT 1 FROM customer_records r WHERE " + " AND ".join(dates) + ")")
    connection = connect()
    try:
        cursor = connection.cursor(dictionary=True)
        clause = " FROM servicing_cases c WHERE " + " AND ".join(where)
        cursor.execute("SELECT COUNT(*) AS total" + clause, args)
        total = cursor.fetchone()["total"]
        query = "SELECT c.*" + clause + " ORDER BY c.created_at DESC,c.case_id"
        if page is not None:
            query += " LIMIT 100 OFFSET %s"
            args.append((page - 1) * 100)
        cursor.execute(query, args)
        return {"cases": [serialize(row) for row in cursor.fetchall()], "total": total}
    finally:
        connection.close()


@router.get("/portfolio")
def portfolio():
    connection = connect()
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute("""SELECT DISTINCT customer_id, record_date
                          FROM customer_records WHERE record_date IS NOT NULL""")
        dates = {}
        for row in cursor.fetchall():
            dates.setdefault(row["customer_id"], []).append(row["record_date"])
        cursor.execute("""SELECT r.* FROM customer_records r WHERE r.record_id = (
            SELECT latest.record_id FROM customer_records latest WHERE latest.customer_id=r.customer_id
            ORDER BY latest.record_date DESC, latest.created_at DESC, latest.record_id DESC LIMIT 1)""")
        records = cursor.fetchall()
        cursor.execute("SELECT customer_id FROM customers ORDER BY customer_id")
        return {"record_dates": dates, "latest_records": records,
                "customer_ids": [row["customer_id"] for row in cursor.fetchall()]}
    finally:
        connection.close()


def insert_case(cursor, data, import_id=None):
    # Serialize submissions for a customer before checking idempotency keys.
    cursor.execute("SELECT customer_id,name FROM customers WHERE customer_id=%s FOR UPDATE", (data.customer_id,))
    customer = cursor.fetchone()
    if not customer:
        raise HTTPException(422, f"Unknown customer ID: {data.customer_id}")
    data = data.model_copy(update={"customer_id": customer["customer_id"], "name": (customer.get("name") or data.name).strip()})
    if data.customer_request_id:
        cursor.execute("SELECT * FROM customer_requests WHERE request_id=%s FOR UPDATE", (str(data.customer_request_id),))
        request = cursor.fetchone()
        if not request or request["status"] != "Accepted" or request["customer_id"] != data.customer_id or request["issue"] != data.issue:
            raise HTTPException(409, "Use an accepted request with the same customer and issue.")
        cursor.execute("SELECT * FROM servicing_cases WHERE customer_request_id=%s", (str(data.customer_request_id),))
        linked = cursor.fetchone()
        if linked:
            return serialize(linked)
    cursor.execute("SELECT * FROM servicing_cases WHERE request_id=%s", (str(data.request_id),))
    existing = cursor.fetchone()
    if existing:
        if any(existing[key] != getattr(data, key) for key in
               ("name", "issue", "customer_id", "due_date", "evidence")) or float(existing["amount"]) != data.amount:
            raise HTTPException(409, "Submission already saved with different details.")
        if existing.get("customer_request_id") != (str(data.customer_request_id) if data.customer_request_id else None):
            raise HTTPException(409, "Submission already belongs to another request.")
        return serialize(existing)
    now = datetime.now(timezone.utc)
    case_id = "SV-" + str(data.request_id)
    events = [{"at": now.isoformat(), "text": "Case opened by supervisor."}]
    cursor.execute("""INSERT INTO servicing_cases
        (case_id,request_id,customer_id,name,issue,amount,due_date,evidence,status,priority,follow_up_date,predictions,events,created_at)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,'Open',%s,%s,'[]',%s,%s)""",
        (case_id, str(data.request_id), customer["customer_id"], data.name, data.issue, data.amount,
         data.due_date, data.evidence, data.priority, data.follow_up_date, json.dumps(events), now))
    cursor.execute("UPDATE servicing_cases SET customer_request_id=%s,import_id=%s WHERE case_id=%s",
                   (str(data.customer_request_id) if data.customer_request_id else None, import_id, case_id))
    cursor.execute("SELECT * FROM servicing_cases WHERE case_id=%s", (case_id,))
    return serialize(cursor.fetchone())


def save_cases(rows):
    connection = connect()
    try:
        cursor = connection.cursor(dictionary=True)
        saved = [insert_case(cursor, row) for row in rows]
        connection.commit()
        return saved
    except MySQLError as exc:
        connection.rollback()
        raise HTTPException(503, "Unable to save cases. Refresh and retry.") from exc
    finally:
        connection.close()


@router.post("", status_code=201)
def create_case(data: CaseInput):
    return {"case": save_cases([data])[0]}


class BulkInput(BaseModel):
    request_id: UUID
    filename: str = Field(default="cases.csv", min_length=1, max_length=255)
    content: str = Field(min_length=1, max_length=2000000)


@router.post("/bulk", status_code=201)
def import_cases(data: BulkInput):
    reader = csv.DictReader(io.StringIO(data.content.lstrip("\ufeff")), strict=True)
    fields = set(CaseInput.model_fields) - {"request_id", "customer_request_id", "priority", "follow_up_date"}
    rows, errors = [], []
    seen = set()
    total = 0
    try:
        if set(reader.fieldnames or []) != fields or len(reader.fieldnames) != len(fields):
            raise HTTPException(422, "CSV headers must be: customer_id,name,issue,amount,due_date,evidence")
        for line in reader:
            total += 1
            if total > 1000:
                raise HTTPException(422, "Use at most 1,000 rows per upload.")
            try:
                row = CaseInput.model_validate({**line, "request_id": uuid5(data.request_id, str(total))})
                fingerprint = row.model_dump_json(exclude={"request_id"})
                if fingerprint in seen:
                    errors.append({"row": total + 1, "error": "Duplicate row in file."})
                    continue
                seen.add(fingerprint)
                rows.append((total, row))
            except ValidationError as exc:
                errors.append({"row": total + 1, "error": str(exc)})
    except csv.Error as exc:
        raise HTTPException(422, f"Malformed CSV at line {reader.line_num}: {exc}") from exc
    if not total:
        raise HTTPException(422, "Include at least one case.")
    digest = hashlib.sha256(data.content.encode("utf-8")).hexdigest()
    connection = connect()
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute("SELECT content_hash FROM case_imports WHERE import_id=%s", (str(data.request_id),))
        previous_import = cursor.fetchone()
        if previous_import and previous_import["content_hash"] != digest:
            raise HTTPException(409, "Import identifier was already used for another file.")
        cursor.execute("""INSERT INTO case_imports
            (import_id,filename,content_hash,total_rows,successful_rows,failed_rows,uploaded_at)
            VALUES (%s,%s,%s,%s,0,0,%s) ON DUPLICATE KEY UPDATE import_id=import_id""",
            (str(data.request_id), data.filename, digest, total, datetime.now(timezone.utc)))
        cursor.execute("SELECT * FROM case_imports WHERE content_hash=%s FOR UPDATE", (digest,))
        batch = cursor.fetchone()
        if batch is None:
            raise HTTPException(409, "Import identifier was already used for another file.")
        saved_ids = []
        if batch["successful_rows"] + batch["failed_rows"] == 0:
            for index, row in rows:
                cursor.execute("SAVEPOINT import_row")
                legacy_id = uuid5(data.request_id, str(index - 1))
                cursor.execute("SELECT request_id FROM servicing_cases WHERE request_id=%s", (str(legacy_id),))
                legacy = cursor.fetchone()
                row.request_id = legacy_id if legacy else uuid5(
                    NAMESPACE_URL, "crediguard-import:" + row.model_dump_json(exclude={"request_id"}))
                try:
                    saved_ids.append(insert_case(cursor, row, batch["import_id"])["id"])
                except HTTPException as exc:
                    cursor.execute("ROLLBACK TO SAVEPOINT import_row")
                    errors.append({"row": index + 1, "error": exc.detail})
            cursor.execute("""UPDATE case_imports SET successful_rows=%s,failed_rows=%s,errors=%s,case_ids=%s
                WHERE import_id=%s""", (total - len(errors), len(errors), json.dumps(errors), json.dumps(saved_ids), batch["import_id"]))
        else:
            errors = json.loads(batch["errors"] or "[]")
            saved_ids = json.loads(batch["case_ids"] or "[]")
        saved = []
        if saved_ids:
            placeholders = ",".join(["%s"] * len(saved_ids))
            cursor.execute(f"SELECT * FROM servicing_cases WHERE case_id IN ({placeholders})", saved_ids)
            saved = [serialize(row) for row in cursor.fetchall()]
        connection.commit()
        return {"cases": saved, "import_id": batch["import_id"], "total_rows": total,
                "successful_rows": len(saved), "failed_rows": len(errors), "errors": errors}
    finally:
        connection.close()


@router.post("/{case_id}/actions")
def update_case(case_id: str, data: CaseAction):
    now = datetime.now(timezone.utc).isoformat()
    connection = connect()
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute("SELECT * FROM servicing_cases WHERE case_id=%s FOR UPDATE", (case_id,))
        current = cursor.fetchone()
        if current is None:
            raise HTTPException(404, "Case not found.")
        if current["revision"] != data.revision or current["status"] == "Resolved":
            raise HTTPException(409, "Case changed or is resolved. Refresh before trying again.")

        events = json.loads(current["events"] or "[]")
        status = current["status"]
        flagged, reason = current["is_flagged"], current["flag_reason"]
        resolution, closed_at = current["resolution_note"], current["closed_at"]
        category = current.get("resolution_category")

        if data.action == "note":
            if not data.note:
                raise HTTPException(422, "Enter an investigation note.")
            events.append({"at": now, "text": "Investigation note — " + data.note})
        elif data.action == "status":
            if not data.status:
                raise HTTPException(422, "Choose a case status.")
            status = data.status
            events.append({"at": now, "text": "Status changed to " + status + "."})
        elif data.action == "resolve":
            if not data.note or not data.resolution_category:
                raise HTTPException(422, "Choose a resolution category and enter a resolution note.")
            status, resolution, category = "Resolved", data.note, data.resolution_category
            closed_at = datetime.now(timezone.utc)
            events.append({"at": now, "text": "Resolved — " + category + " · " + data.note})
        elif data.action == "flag":
            if not data.note:
                raise HTTPException(422, "Enter a reason for flagging this case.")
            flagged, reason = True, data.note
            events.append({"at": now, "text": "Flagged — " + data.note})
        elif data.action == "unflag":
            flagged, reason = False, None
            events.append({"at": now, "text": "Flag removed."})

        cursor.execute("""UPDATE servicing_cases SET status=%s,is_flagged=%s,flag_reason=%s,
            resolution_note=%s,resolution_category=%s,closed_at=%s,revision=revision+1,events=%s WHERE case_id=%s""",
            (status, flagged, reason, resolution, category, closed_at, json.dumps(events), case_id))
        connection.commit()
        cursor.execute("SELECT * FROM servicing_cases WHERE case_id=%s", (case_id,))
        return {"case": serialize(cursor.fetchone())}
    except MySQLError as exc:
        connection.rollback()
        raise HTTPException(503, "Unable to update case. Refresh and retry.") from exc
    finally:
        connection.close()


@router.put("/{case_id}")
def update_case_details(case_id: str, data: CaseUpdate):
    connection = connect()
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute("SELECT * FROM servicing_cases WHERE case_id=%s FOR UPDATE", (case_id,))
        current = cursor.fetchone()
        if current is None:
            raise HTTPException(404, "Case not found.")
        if current["revision"] != data.revision or current["status"] == "Resolved":
            raise HTTPException(409, "Case changed or is resolved. Refresh before trying again.")
        events = json.loads(current["events"] or "[]")
        now = datetime.now(timezone.utc).isoformat()
        follow_up = data.follow_up_date.isoformat() if data.follow_up_date else "Not set"
        events.append({"at": now, "text": "Case details updated — Priority: " + data.priority + " · Follow-up: " + follow_up})
        cursor.execute("""UPDATE servicing_cases SET priority=%s,follow_up_date=%s,events=%s,
            revision=revision+1 WHERE case_id=%s""",
            (data.priority, data.follow_up_date, json.dumps(events), case_id))
        connection.commit()
        cursor.execute("SELECT * FROM servicing_cases WHERE case_id=%s", (case_id,))
        return {"case": serialize(cursor.fetchone())}
    except MySQLError as exc:
        connection.rollback()
        raise HTTPException(503, "Unable to update case details. Refresh and retry.") from exc
    finally:
        connection.close()


@router.post("/{case_id}/predictions")
def predict_case(case_id: str, data: CasePredictionInput):
    connection = connect()
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute("SELECT * FROM servicing_cases WHERE case_id=%s FOR UPDATE", (case_id,))
        current = cursor.fetchone()
        if current is None:
            raise HTTPException(404, "Case not found.")
        if current["status"] == "Resolved":
            raise HTTPException(409, "Resolved cases are read-only. Create a new case for a new concern.")
        if current["revision"] != data.revision:
            raise HTTPException(409, "Case changed. Refresh before predicting.")
        prediction = get_prediction(data.features.model_dump())
        now = datetime.now(timezone.utc)
        predictions = json.loads(current["predictions"] or "[]")
        predictions.append({**prediction, "features": data.features.model_dump(), "created_at": now.isoformat()})
        events = json.loads(current["events"] or "[]")
        events.append({"at": now.isoformat(), "text": "Model prediction saved — " + prediction["result"]})
        cursor.execute("UPDATE servicing_cases SET predictions=%s,events=%s,revision=revision+1 WHERE case_id=%s",
                       (json.dumps(predictions), json.dumps(events), case_id))
        connection.commit()
        cursor.execute("SELECT * FROM servicing_cases WHERE case_id=%s", (case_id,))
        return {"case": serialize(cursor.fetchone())}
    except MySQLError as exc:
        connection.rollback()
        raise HTTPException(503, "Unable to save prediction. Refresh and retry.") from exc
    finally:
        connection.close()


@router.get("/{case_id}")
def case_detail(case_id: str, start: date | None = None, end: date | None = None):
    if start and end and start > end:
        raise HTTPException(422, "End date must follow start date.")
    connection = connect()
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute("SELECT * FROM servicing_cases WHERE case_id=%s", (case_id,))
        item = serialize(cursor.fetchone())
        if not item:
            raise HTTPException(404, "Case not found.")
        query = "SELECT * FROM customer_records WHERE customer_id=%s"
        args = [item["customer_id"]]
        if start:
            query += " AND record_date>=%s"
            args.append(start)
        if end:
            query += " AND record_date<=%s"
            args.append(end)
        cursor.execute(query + " ORDER BY record_date DESC,created_at DESC,record_id", args)
        records = cursor.fetchall()
        request = None
        if item["customer_request_id"]:
            cursor.execute("SELECT * FROM customer_requests WHERE request_id=%s", (item["customer_request_id"],))
            request = cursor.fetchone()
        return {"case": item, "records": records, "request": request}
    finally:
        connection.close()
