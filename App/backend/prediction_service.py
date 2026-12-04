from fastapi import HTTPException
from pydantic import ValidationError
from schemas import Prediction
import httpx

MODEL_API_URL = "https://crediguard.vercel.app/predict"

def get_prediction(features: dict):
    try:
        response = httpx.post(
            MODEL_API_URL,
            json={"features": features},
            timeout=30.0
        )

        response.raise_for_status()
        prediction = Prediction.model_validate(response.json())
        decision = int(prediction.probability >= prediction.threshold)
        label = "Default" if decision else "No Default"
        if prediction.prediction != decision or prediction.result != label:
            raise ValueError("Inconsistent prediction")
        return prediction.model_dump()

    except (ValidationError, ValueError) as exc:
        raise HTTPException(status_code=502, detail="Prediction service returned an invalid result.") from exc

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

