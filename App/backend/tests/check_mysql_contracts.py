"""Opt-in MySQL contract check. All fixture writes roll back at the end."""
import sys
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from fastapi.testclient import TestClient
import database
import customer_requests
import servicing
import main


class TransactionConnection:
    def __init__(self, connection):
        self.connection = connection

    def cursor(self, *args, **kwargs):
        return self.connection.cursor(*args, **kwargs)

    def commit(self):
        pass

    def close(self):
        pass

    def rollback(self):
        self.connection.rollback()


def check():
    connection = database.connect()
    wrapped = TransactionConnection(connection)
    customer_id = "TEST" + uuid4().hex[:12]
    client = TestClient(main.app)
    features = {key: 1 for key in database.FIELD_NAMES}
    features["AGE"] = 30
    try:
        cursor = connection.cursor()
        columns = ",".join(["customer_id"] + database.FIELD_NAMES + ["created_at"])
        placeholders = ",".join(["%s"] * (len(database.FIELD_NAMES) + 1))
        cursor.execute(f"INSERT INTO customers ({columns}) VALUES ({placeholders},UTC_TIMESTAMP())",
                       [customer_id, *database.values(features)])
        with patch.object(database, "connect", return_value=wrapped), patch.object(servicing, "connect", return_value=wrapped), patch.object(customer_requests, "connect", return_value=wrapped):
            for reporting_date in ("2026-01-31","2026-02-28","2026-07-31"):
                response = client.post(f"/customers/{customer_id}/records",
                    json={**features,"record_date":reporting_date})
                assert response.status_code == 200, response.text
            request_id = str(uuid4())
            response = client.post("/requests",json=dict(request_id=request_id,customer_id=customer_id,
                issue="Payment mismatch",description="Review receipt",evidence="Payment receipt"))
            assert response.status_code == 201, response.text
            body = dict(request_id=str(uuid4()),customer_id=customer_id,name=customer_id,
                issue="Payment mismatch",amount=10,due_date="2026-01-01",evidence="Receipt")
            response = client.post(f"/requests/{request_id}/case",json=body)
            assert response.status_code == 409, response.text
            response = client.post(f"/requests/{request_id}/review",json={"status":"Accepted"})
            assert response.status_code == 200, response.text
            response = client.post(f"/requests/{request_id}/case",json=body)
            assert response.status_code == 201, response.text
            item = response.json()["case"]
            assert item["customer_request_id"] == request_id
            assert item["request_id"] == body["request_id"]
            response = client.post(f"/requests/{request_id}/case",json={**body,"request_id":str(uuid4())})
            assert response.json()["case"]["id"] == item["id"]
            for action, expected_status, expected_flag in [
                ("flag","Open",True),("note","In Progress",True),
                ("unflag","In Progress",False),("close","Closed",False)]:
                response = client.post(f"/cases/{item['id']}/actions",
                    json=dict(revision=item["revision"],action=action,note="Reviewed"))
                assert response.status_code == 200, response.text
                item = response.json()["case"]
                assert item["status"] == expected_status
                assert item["is_flagged"] == expected_flag
            assert item["resolution_note"] == "Reviewed" and item["closed_at"]
            content = "customer_id,name,issue,amount,due_date,evidence\n"
            content += "".join(f"{customer_id},{customer_id},Payment mismatch,{i+1},2026-01-01,Row {i}\n" for i in range(101))
            content += f"{customer_id},{customer_id},Payment mismatch,-1,2026-01-01,Invalid amount\n"
            import_body = dict(request_id=str(uuid4()),filename="contract.csv",content=content)
            response = client.post("/cases/bulk",json=import_body)
            assert response.status_code == 201, response.text
            imported = response.json()
            assert imported["total_rows"] == 102 and imported["successful_rows"] == 101 and imported["failed_rows"] == 1, imported
            retry = client.post("/cases/bulk",json=import_body)
            assert retry.status_code == 201, retry.text
            assert {r["id"] for r in retry.json()["cases"]} == {r["id"] for r in imported["cases"]}
            params = dict(search=customer_id,issue="Payment mismatch",start="2026-01-01",end="2026-06-30",page=1)
            first = client.get("/cases",params=params)
            assert first.status_code == 200, first.text
            assert first.json()["total"] == 102, first.text
            assert len(first.json()["cases"]) == 100
            second = client.get("/cases",params={**params,"page":2}).json()
            assert len(second["cases"]) == 2
            assert not ({r["id"] for r in first.json()["cases"]} & {r["id"] for r in second["cases"]})
            detail = client.get(f"/cases/{item['id']}",params={"start":"2026-01-01","end":"2026-06-30"}).json()
            assert [r["record_date"] for r in detail["records"]] == ["2026-02-28","2026-01-31"]
            assert detail["request"]["request_id"] == request_id
            print("Real MySQL contracts passed: requests, unique conversion, flags, statuses, closure, partial CSV import, retries, combined filters, pagination, matching repayment records.",flush=True)
    finally:
        connection.rollback()
        connection.close()
        print("Test transaction rolled back.",flush=True)


if __name__ == "__main__":
    check()
