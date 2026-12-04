"""Servicing case API backed by MySQL."""
from datetime import date, datetime, timezone
import csv
import io
import json
from typing import Literal
from uuid import UUID, uuid5

from fastapi import APIRouter, HTTPException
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
    name: str = Field(min_length=1, max_length=120)
    issue: Literal["Payment mismatch", "Hardship request", "Missing information"]
    amount: float = Field(gt=0, le=1000000000, allow_inf_nan=False)
    due_date: date
    evidence: str = Field(min_length=1, max_length=4000)

    @field_validator("due_date")
    @classmethod
    def require_mysql_date(cls, value):
        if value.year < 1000:
            raise ValueError("Due date must be year 1000 or later.")
        return value


class CaseAction(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    revision: int = Field(ge=0)
    action: Literal["note", "close"]
    note: str = Field(min_length=1, max_length=1000)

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
    if result.get("created_at"):
        result["created_at"] = result["created_at"].isoformat()
    return result


@router.get("")
def list_cases():
    connection = connect()
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute("SELECT * FROM servicing_cases ORDER BY created_at DESC")
        return {"cases": [serialize(row) for row in cursor.fetchall()]}
    except MySQLError as exc:
        raise HTTPException(503, "Unable to load cases. Check the MySQL connection.") from exc
    finally:
        connection.close()


@router.get("/portfolio")
def portfolio():
    connection = connect()
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute("""SELECT DISTINCT customer_id, DATE(created_at) AS record_date
                          FROM customer_records""")
        dates = {}
        for row in cursor.fetchall():
            dates.setdefault(row["customer_id"], []).append(row["record_date"])
        cursor.execute("""SELECT r.* FROM customer_records r WHERE r.record_id = (
            SELECT latest.record_id FROM customer_records latest WHERE latest.customer_id=r.customer_id
            ORDER BY latest.created_at DESC, latest.record_id DESC LIMIT 1)""")
        return {"record_dates": dates, "latest_records": cursor.fetchall()}
    finally:
        connection.close()


def insert_case(cursor, data):
    cursor.execute("SELECT * FROM servicing_cases WHERE request_id=%s", (str(data.request_id),))
    existing = cursor.fetchone()
    if existing:
        if any(existing[key] != getattr(data, key) for key in
               ("name", "issue", "customer_id", "due_date", "evidence")) or float(existing["amount"]) != data.amount:
            raise HTTPException(409, "Submission already saved with different details.")
        return serialize(existing)
    cursor.execute("SELECT customer_id FROM customers WHERE customer_id=%s", (data.customer_id,))
    customer = cursor.fetchone()
    if not customer:
        raise HTTPException(422, f"Unknown customer ID: {data.customer_id}")
    now = datetime.now(timezone.utc)
    case_id = "SV-" + str(data.request_id)
    events = [{"at": now.isoformat(), "text": "Case opened by supervisor."}]
    cursor.execute("""INSERT INTO servicing_cases
        (case_id,request_id,customer_id,name,issue,amount,due_date,evidence,status,predictions,events,created_at)
        VALUES (%s,%s,%s,%s,%s,%s,%s,%s,'Open','[]',%s,%s)""",
        (case_id, str(data.request_id), customer["customer_id"], data.name, data.issue, data.amount,
         data.due_date, data.evidence, json.dumps(events), now))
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
        raise HTTPException(503, "Unable to save cases. Refresh and retry.") from exc
    finally:
        connection.close()


@router.post("", status_code=201)
def create_case(data: CaseInput):
    return {"case": save_cases([data])[0]}


class BulkInput(BaseModel):
    request_id: UUID
    content: str = Field(min_length=1, max_length=2000000)


@router.post("/bulk", status_code=201)
def import_cases(data: BulkInput):
    reader = csv.DictReader(io.StringIO(data.content.lstrip("\ufeff")), strict=True)
    fields = set(CaseInput.model_fields) - {"request_id"}
    rows = []
    try:
        if set(reader.fieldnames or []) != fields or len(reader.fieldnames) != len(fields):
            raise HTTPException(422, "CSV headers must be: customer_id,name,issue,amount,due_date,evidence")
        for line in reader:
            if len(rows) >= 1000:
                raise HTTPException(422, "Use at most 1,000 rows per upload.")
            rows.append(CaseInput.model_validate({**line, "request_id": uuid5(data.request_id, str(len(rows)))}))
    except (ValidationError, csv.Error) as exc:
        raise HTTPException(422, f"Invalid CSV at line {reader.line_num}: {exc}") from exc
    if not rows:
        raise HTTPException(422, "Include at least one case.")
    return {"cases": save_cases(rows)}


@router.post("/{case_id}/actions")
def update_case(case_id: str, data: CaseAction):
    now = datetime.now(timezone.utc).isoformat()
    text = ("Closed — " if data.action == "close" else "Investigation note — ") + data.note
    connection = connect()
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute("SELECT * FROM servicing_cases WHERE case_id=%s FOR UPDATE", (case_id,))
        current = cursor.fetchone()
        if current is None:
            raise HTTPException(404, "Case not found.")
        if current["revision"] != data.revision or current["status"] == "Closed":
            raise HTTPException(409, "Case changed or was closed. Refresh before trying again.")
        events = json.loads(current["events"] or "[]")
        events.append({"at": now, "text": text})
        status = "Closed" if data.action == "close" else "Under investigation"
        cursor.execute("UPDATE servicing_cases SET status=%s,revision=revision+1,events=%s WHERE case_id=%s",
                       (status, json.dumps(events), case_id))
        connection.commit()
        cursor.execute("SELECT * FROM servicing_cases WHERE case_id=%s", (case_id,))
        return {"case": serialize(cursor.fetchone())}
    except MySQLError as exc:
        connection.rollback()
        raise HTTPException(503, "Unable to update case. Refresh and retry.") from exc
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
