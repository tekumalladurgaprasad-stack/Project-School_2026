from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pymongo.errors import PyMongoError
from schemas import CustomerRecord
from bson import ObjectId
from bson.errors import InvalidId
from database import (
    add_customer,
    get_customers,
    add_customer_record,
    get_customer_record,
    add_assessment
)
import httpx

app = FastAPI(title="CrediGuard")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)
MODEL_API_URL = "https://crediguard.vercel.app/predict"

@app.post("/customers")
def create_customer(customer_data: CustomerRecord):
    try:
        customer_id = add_customer(
            customer_data.model_dump()
        )

        return {
            "success": True,
            "customer_id": customer_id,
            "message": "Customer added successfully"
        }

    except PyMongoError:
        raise HTTPException(
            status_code=500,
            detail="Unable to add customer."
        )


@app.get("/customers")
def list_customers():
    try:
        return {"customers": get_customers()}

    except PyMongoError:
        raise HTTPException(
            status_code=500,
            detail="Unable to fetch customers."
        )

def get_prediction(features: dict):
    try:
        response = httpx.post(
            MODEL_API_URL,
            json={"features": features},
            timeout=30.0
        )

        response.raise_for_status()
        return response.json()

    except httpx.TimeoutException:
        raise HTTPException(
            status_code=504,
            detail="Prediction service timed out."
        )

    except httpx.HTTPStatusError:
        raise HTTPException(
            status_code=502,
            detail="Prediction service returned an error."
        )

    except httpx.RequestError:
        raise HTTPException(
            status_code=503,
            detail="Prediction service is unavailable."
        )

@app.post("/customers/{customer_id}/records/{record_id}/assessments")
def create_assessment(customer_id: str, record_id: str):
    try:
        record = get_customer_record(customer_id, record_id)

        if record is None:
            raise HTTPException(status_code=404, detail="Customer record not found.")

        features = {
            key: value
            for key, value in record.items()
            if key not in ("_id", "customer_id")
        }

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

        return {
            "success": True,
            "assessment_id": assessment_id,
            "assessment": assessment_data
        }

    except InvalidId:
        raise HTTPException(status_code=400, detail="Invalid record ID.")

    except PyMongoError:
        raise HTTPException(status_code=500, detail="Database operation failed.")

@app.post("/customers/{customer_id}/records")
def create_customer_record(customer_id: str, record_data: CustomerRecord):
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

    except PyMongoError:
        raise HTTPException(
            status_code=500,
            detail="Unable to add financial record."
        )