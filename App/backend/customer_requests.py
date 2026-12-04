"""External request intake and supervisor review."""
from datetime import datetime, timezone
from typing import Literal
from uuid import UUID
from fastapi import APIRouter, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from database import connect
from servicing import CaseInput, create_case

router = APIRouter(prefix="/requests", tags=["Customer requests"])


class RequestInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    request_id: UUID
    customer_id: str = Field(min_length=1, max_length=20)
    issue: Literal["Payment mismatch", "Hardship request", "Missing information"]
    description: str = Field(min_length=1, max_length=4000)
    evidence: str | None = Field(default=None, max_length=4000)


class ReviewInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    status: Literal["Accepted", "Rejected"]


@router.post("", status_code=201)
def submit_request(data: RequestInput):
    connection = connect()
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute("SELECT customer_id FROM customers WHERE customer_id=%s", (data.customer_id,))
        if not cursor.fetchone():
            raise HTTPException(422, "Customer not found.")
        cursor.execute("""INSERT INTO customer_requests
            (request_id,customer_id,issue,description,evidence,status,submitted_at)
            VALUES (%s,%s,%s,%s,%s,'Pending',%s)
            ON DUPLICATE KEY UPDATE request_id=request_id""",
            (str(data.request_id), data.customer_id, data.issue, data.description, data.evidence, datetime.now(timezone.utc)))
        cursor.execute("SELECT * FROM customer_requests WHERE request_id=%s", (str(data.request_id),))
        row = cursor.fetchone()
        if any(row[key] != getattr(data, key) for key in ("customer_id", "issue", "description", "evidence")):
            raise HTTPException(409, "Request identifier already used.")
        connection.commit()
        return {"request": row}
    finally:
        connection.close()


@router.get("")
def list_requests(status: Literal["Pending", "Accepted", "Rejected"] = "Pending"):
    connection = connect()
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute("""SELECT r.*, c.case_id, cu.name AS customer_name FROM customer_requests r
            LEFT JOIN servicing_cases c ON c.customer_request_id=r.request_id
            LEFT JOIN customers cu ON cu.customer_id=r.customer_id
            WHERE r.status=%s ORDER BY r.submitted_at DESC,r.request_id""", (status,))
        return {"requests": cursor.fetchall()}
    finally:
        connection.close()


@router.get("/{request_id}")
def request_detail(request_id: UUID):
    connection = connect()
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute("SELECT * FROM customer_requests WHERE request_id=%s", (str(request_id),))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(404, "Request not found.")
        return {"request": row}
    finally:
        connection.close()


@router.post("/{request_id}/review")
def review_request(request_id: UUID, data: ReviewInput):
    connection = connect()
    try:
        cursor = connection.cursor(dictionary=True)
        cursor.execute("SELECT * FROM customer_requests WHERE request_id=%s FOR UPDATE", (str(request_id),))
        row = cursor.fetchone()
        if not row:
            raise HTTPException(404, "Request not found.")
        if row["status"] not in ("Pending", data.status):
            raise HTTPException(409, "Request has already been reviewed.")
        if row["status"] == "Pending":
            cursor.execute("UPDATE customer_requests SET status=%s,reviewed_at=%s WHERE request_id=%s",
                           (data.status, datetime.now(timezone.utc), str(request_id)))
        connection.commit()
        cursor.execute("SELECT * FROM customer_requests WHERE request_id=%s", (str(request_id),))
        return {"request": cursor.fetchone()}
    finally:
        connection.close()


@router.post("/{request_id}/case", status_code=201)
def convert_request(request_id: UUID, data: CaseInput):
    if data.customer_request_id and data.customer_request_id != request_id:
        raise HTTPException(422, "Request identifiers do not match.")
    return create_case(data.model_copy(update={"customer_request_id": request_id}))
