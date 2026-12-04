"""HTTP contracts using isolated database responses; no production writes."""
import json
import sys
import unittest
from contextlib import contextmanager
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from unittest.mock import MagicMock, patch
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from fastapi.testclient import TestClient
import main
import servicing
import customer_requests

CLIENT = TestClient(main.app)


def case_row(**changes):
    row = dict(case_id="SV-test", request_id=str(uuid4()), customer_request_id=None,
        customer_id="CG000001", name="Alice", issue="Payment mismatch", amount=Decimal("10.50"),
        due_date=date(2026,1,1), evidence="Receipt", status="Open", revision=0,
        is_flagged=0, flag_reason=None, resolution_note=None, closed_at=None, import_id=None,
        predictions="[]", events="[]", created_at=datetime(2026,1,2))
    return {**row, **changes}


def payload():
    return dict(request_id=str(uuid4()), customer_id="CG000001", name="Alice",
        issue="Payment mismatch", amount=10.5, due_date="2026-01-01", evidence="Receipt")


@contextmanager
def database(module, single=(), multiple=()):
    connection = MagicMock()
    cursor = connection.cursor.return_value
    cursor.fetchone.side_effect = list(single)
    cursor.fetchall.side_effect = list(multiple)
    with patch.object(module, "connect", return_value=connection):
        yield cursor


class ApiContracts(unittest.TestCase):
    def test_queue_json_and_combined_filters(self):
        with database(servicing, [{"total": 101}], [[case_row()]]) as cursor:
            response = CLIENT.get("/cases", params=dict(search="Alice",issue="Payment mismatch",
                start="2026-01-01",end="2026-06-30",page=2))
        self.assertEqual(response.status_code, 200)
        result = response.json()
        self.assertEqual(result["total"], 101)
        case = result["cases"][0]
        self.assertEqual(case["id"], "SV-test")
        self.assertIs(case["is_flagged"], False)
        self.assertEqual(case["due_date"], "2026-01-01")
        self.assertEqual(case["predictions"], [])
        self.assertEqual(case["events"], [])
        query, args = cursor.execute.call_args.args
        self.assertIn("EXISTS", query)
        self.assertIn("c.issue=%s", query)
        self.assertEqual(args[-1], 100)

    def test_invalid_http_filter_parameters(self):
        for params in [{"page":0}, {"start":"garbage"}, {"start":"2026-06-01","end":"2026-01-01"}]:
            self.assertEqual(CLIENT.get("/cases",params=params).status_code, 422)

    def test_record_details_use_matching_period_and_request(self):
        request_id = str(uuid4())
        record = {"record_id":"record", "customer_id":"CG000001","record_date":date(2026,2,1)}
        request = {"request_id":request_id, "description":"Disputed bill", "evidence":"Receipt"}
        with database(servicing, [case_row(customer_request_id=request_id), request], [[record]]) as cursor:
            response = CLIENT.get("/cases/SV-test?start=2026-01-01&end=2026-06-30")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["records"][0]["record_date"], "2026-02-01")
        self.assertEqual(response.json()["request"]["request_id"], request_id)
        self.assertIn("record_date>=%s", cursor.execute.call_args_list[1].args[0])

    def test_manual_creation_uses_idempotency_key(self):
        body = payload()
        row = case_row(request_id=body["request_id"])
        with database(servicing, [{"customer_id":"CG000001"},None,row]):
            response = CLIENT.post("/cases",json=body)
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["case"]["request_id"], body["request_id"])
        self.assertIsNone(response.json()["case"]["customer_request_id"])

    def test_accepted_conversion_binds_actual_request(self):
        body = payload()
        request_id = str(uuid4())
        with patch.object(customer_requests,"create_case",return_value={"case":{"id":"SV-test"}}) as create:
            response = CLIENT.post("/requests/"+request_id+"/case",json=body)
        self.assertEqual(response.status_code, 201)
        data = create.call_args.args[0]
        self.assertEqual(str(data.customer_request_id),request_id)
        self.assertEqual(str(data.request_id),body["request_id"])

    def test_request_submission_and_pending_list(self):
        body = dict(request_id=str(uuid4()),customer_id="CG000001",issue="Payment mismatch",
            description="Please investigate", evidence="Receipt")
        row = {**body,"status":"Pending","reviewed_at":None,"submitted_at":datetime(2026,1,1)}
        with database(customer_requests,[{"customer_id":"CG000001"},row]):
            response = CLIENT.post("/requests",json=body)
        self.assertEqual(response.status_code,201)
        self.assertEqual(response.json()["request"]["status"],"Pending")
        with database(customer_requests,multiple=[[{**row,"case_id":None}]]):
            response = CLIENT.get("/requests")
        self.assertIsNone(response.json()["requests"][0]["case_id"])

    def test_accept_and_reject_request_contracts(self):
        request_id = str(uuid4())
        for status in ("Accepted","Rejected"):
            with database(customer_requests,[{"status":"Pending"},{"request_id":request_id,"status":status}]):
                response = CLIENT.post("/requests/"+request_id+"/review",json={"status":status})
            self.assertEqual(response.status_code,200)
            self.assertEqual(response.json()["request"]["status"],status)

    def test_flag_unflag_and_close_responses(self):
        for action,changes in [
            ("flag",dict(is_flagged=1,flag_reason="Check receipt")),
            ("unflag",dict(is_flagged=0)),
            ("close",dict(status="Closed",resolution_note="Check receipt",closed_at=datetime(2026,2,1)))]:
            with database(servicing,[case_row(),case_row(**changes)]):
                response = CLIENT.post("/cases/SV-test/actions",
                    json=dict(revision=0,action=action,note="Check receipt"))
            self.assertEqual(response.status_code,200)
            self.assertIs(response.json()["case"]["is_flagged"],bool(changes.get("is_flagged",0)))

    def test_import_retry_returns_tracked_statistics(self):
        body = dict(request_id=str(uuid4()),filename="cases.csv",
            content="customer_id,name,issue,amount,due_date,evidence\nCG000001,Alice,Payment mismatch,10.5,2026-01-01,Receipt\n")
        import hashlib
        digest = hashlib.sha256(body["content"].encode()).hexdigest()
        batch = dict(import_id=body["request_id"],successful_rows=1,failed_rows=0,
                     errors="[]",case_ids='["SV-test"]')
        with database(servicing,[{"content_hash":digest},batch],[[case_row()]]) as cursor:
            response = CLIENT.post("/cases/bulk",json=body)
        self.assertEqual(response.status_code,201)
        result = response.json()
        for field in ("cases","import_id","total_rows","successful_rows","failed_rows","errors"):
            self.assertIn(field,result)
        self.assertEqual(result["successful_rows"],1)
        self.assertFalse(any("INSERT INTO servicing_cases" in call.args[0] for call in cursor.execute.call_args_list))

    def test_import_key_cannot_be_reused_for_different_file(self):
        with database(servicing,[{"content_hash":"different"}]):
            response = CLIENT.post("/cases/bulk",json=dict(request_id=str(uuid4()),
                content="customer_id,name,issue,amount,due_date,evidence\nCG000001,Alice,Payment mismatch,10.5,2026-01-01,Receipt\n"))
        self.assertEqual(response.status_code,409)

    def test_portfolio_includes_customers_without_known_dates(self):
        with database(servicing,multiple=[[],[],[{"customer_id":"CG000001"}]]):
            response = CLIENT.get("/cases/portfolio")
        self.assertEqual(response.json(),dict(record_dates={},latest_records=[],customer_ids=["CG000001"]))


if __name__ == "__main__":
    unittest.main()
