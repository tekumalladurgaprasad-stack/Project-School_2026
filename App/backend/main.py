from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from mysql.connector import Error as MySQLError
from schemas import CustomerRecord, FinancialRecord
from uuid import UUID
from pydantic import ValidationError, BaseModel, Field
from schemas import Prediction
from database import (
    FIELD_NAMES,
    register_customer,
    list_assessments,
    get_customers,
    get_customer,
    add_customer_record,
    get_customer_records,
    get_customer_record,
    get_customer_assessments,
    get_record_assessments,
    add_assessment,
    update_customer_flag
)
import httpx

from servicing import router as servicing_router

app = FastAPI(title="CrediGuard")
app.include_router(servicing_router)
from customer_requests import router as requests_router
app.include_router(requests_router)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)
from prediction_service import get_prediction

class CustomerRegistration(FinancialRecord):
    name: str = Field(min_length=1, max_length=120)

@app.post("/customers")
def create_customer(customer_data: CustomerRegistration, registration_key: UUID | None = Header(default=None)):
    try:
        customer_id, record_id = register_customer(
            customer_data.model_dump(exclude={"name"}), registration_key, customer_data.name.strip()
        )

        return {
            "success": True,
            "customer_id": customer_id,
            "record_id": record_id,
            "message": "Customer added successfully"
        }

    except ValueError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except MySQLError:
        raise HTTPException(
            status_code=500,
            detail="Unable to add customer."
        )


@app.get("/customers")
def list_customers():
    try:
        return {"customers": get_customers()}

    except MySQLError:
        raise HTTPException(
            status_code=500,
            detail="Unable to fetch customers."
        )

@app.post("/customers/{customer_id}/records/{record_id}/assessments")
def create_assessment(customer_id: str, record_id: str):
    try:
        record = get_customer_record(customer_id, record_id)

        if record is None:
            raise HTTPException(status_code=404, detail="Customer record not found.")

        features = {key: record[key] for key in FIELD_NAMES}

        prediction = get_prediction(features)

        assessment_data = {
            "prediction": prediction["prediction"],
            "probability": prediction["probability"],
            "threshold": prediction["threshold"],
            "result": prediction["result"]
        }

        assessment_id = add_assessment(
            customer_id,
            record_id,
            assessment_data
        )

        if assessment_id is None:
            raise HTTPException(status_code=404, detail="Customer record no longer exists.")

        return {
            "success": True,
            "assessment_id": assessment_id,
            "assessment": assessment_data
        }

    except MySQLError:
        raise HTTPException(status_code=500, detail="Database operation failed.")

@app.post("/customers/{customer_id}/records")
def create_customer_record(customer_id: str, record_data: FinancialRecord):
    try:
        record_id = add_customer_record(
            customer_id,
            record_data.model_dump()
        )

        if record_id is None:
            raise HTTPException(
                status_code=404,
                detail="Customer not found."
            )

        return {
            "success": True,
            "record_id": record_id,
            "message": "Financial record added successfully."
        }

    except MySQLError:
        raise HTTPException(
            status_code=500,
            detail="Unable to add financial record."
        )


@app.get("/customers/{customer_id}")
def fetch_customer(customer_id: str):
    try:
        customer = get_customer(customer_id)

        if customer is None:
            raise HTTPException(
                status_code=404,
                detail="Customer not found."
            )

        return {"customer": customer}

    except MySQLError:
        raise HTTPException(
            status_code=500,
            detail="Unable to fetch customer."
        )


@app.get("/customers/{customer_id}/records")
def fetch_customer_records(customer_id: str):
    try:
        customer = get_customer(customer_id)

        if customer is None:
            raise HTTPException(
                status_code=404,
                detail="Customer not found."
            )

        return {
            "records": get_customer_records(customer_id)
        }

    except MySQLError:
        raise HTTPException(
            status_code=500,
            detail="Unable to fetch customer records."
        )


@app.get("/customers/{customer_id}/records/{record_id}")
def fetch_customer_record(customer_id: str, record_id: str):
    try:
        record = get_customer_record(customer_id, record_id)

        if record is None:
            raise HTTPException(
                status_code=404,
                detail="Customer record not found."
            )

        return {"record": record}

    except MySQLError:
        raise HTTPException(
            status_code=500,
            detail="Unable to fetch customer record."
        )


@app.get("/customers/{customer_id}/assessments")
def fetch_customer_assessments(customer_id: str):
    try:
        customer = get_customer(customer_id)

        if customer is None:
            raise HTTPException(
                status_code=404,
                detail="Customer not found."
            )

        return {
            "assessments": get_customer_assessments(customer_id)
        }

    except MySQLError:
        raise HTTPException(
            status_code=500,
            detail="Unable to fetch assessments."
        )


@app.get("/customers/{customer_id}/records/{record_id}/assessments")
def fetch_record_assessments(customer_id: str, record_id: str):
    try:
        record = get_customer_record(customer_id, record_id)

        if record is None:
            raise HTTPException(
                status_code=404,
                detail="Customer record not found."
            )

        return {
            "assessments": get_record_assessments(
                customer_id,
                record_id
            )
        }

    except MySQLError:
        raise HTTPException(
            status_code=500,
            detail="Unable to fetch assessments."
        )


@app.get("/assessments")
def portfolio_assessments():
    try:
        return {"assessments": list_assessments({})}
    except MySQLError:
        raise HTTPException(status_code=500, detail="Unable to fetch assessment history.")

class CustomerFlagInput(BaseModel):
    is_flagged: bool
    reason: str | None = Field(default=None, max_length=1000)


@app.put("/customers/{customer_id}/flag")
def set_customer_flag(customer_id: str, data: CustomerFlagInput):
    if data.is_flagged and not (data.reason or "").strip():
        raise HTTPException(422, "A reason is required when flagging a customer.")

    try:
        result = update_customer_flag(
            customer_id,
            data.is_flagged,
            data.reason.strip() if data.reason else None
        )

        if result is None:
            raise HTTPException(404, "Customer not found.")

        return {
            "success": True,
            "customer_id": customer_id,
            "is_flagged": data.is_flagged,
            "message": "Customer flagged." if data.is_flagged else "Customer unflagged."
        }

    except MySQLError:
        raise HTTPException(503, "Unable to update customer flag.")