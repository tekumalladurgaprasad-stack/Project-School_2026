import sys
import unittest
from datetime import date
from pathlib import Path
from unittest.mock import MagicMock, patch
from fastapi import HTTPException

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import servicing
import main
from database import FIELD_NAMES
from schemas import FinancialRecord


class ServicingTests(unittest.TestCase):
    def test_date_filter_uses_exists_and_fixed_page_size(self):
        connection = MagicMock()
        cursor = connection.cursor.return_value
        cursor.fetchone.return_value = {"total": 123}
        cursor.fetchall.return_value = []
        with patch.object(servicing, "connect", return_value=connection):
            result = servicing.list_cases("Alice", "Hardship request", date(2026,1,1), date(2026,6,30), 2)
        query, args = cursor.execute.call_args.args
        self.assertIn("EXISTS", query)
        self.assertIn("r.record_date>=%s", query)
        self.assertIn("r.record_date<=%s", query)
        self.assertIn("LIMIT 100 OFFSET %s", query)
        self.assertNotIn("JOIN", query)
        self.assertEqual(args[-1], 100)
        self.assertEqual(result["total"], 123)

    def test_invalid_period_rejected_before_database_access(self):
        with patch.object(servicing, "connect") as connect:
            with self.assertRaises(HTTPException) as error:
                servicing.list_cases(start=date(2026,7,1), end=date(2026,1,1), page=1)
            self.assertEqual(error.exception.status_code, 422)
            connect.assert_not_called()

    def test_supervisor_flag_preserves_status(self):
        current = {"revision": 1, "status": "Open", "events": "[]", "is_flagged": 0,
                   "flag_reason": None, "resolution_note": None, "closed_at": None}
        connection = MagicMock()
        cursor = connection.cursor.return_value
        cursor.fetchone.side_effect = [current, None]
        with patch.object(servicing, "connect", return_value=connection):
            servicing.update_case("case", servicing.CaseAction(revision=1, action="flag", note="Check receipt"))
        query, args = cursor.execute.call_args_list[1].args
        self.assertEqual(args[0], "Open")
        self.assertTrue(args[1])
        self.assertEqual(args[2], "Check receipt")
        self.assertIsNone(args[4])

    def test_close_records_resolution(self):
        current = {"revision": 2, "status": "In Progress", "events": "[]", "is_flagged": 1,
                   "flag_reason": "Check", "resolution_note": None, "closed_at": None}
        connection = MagicMock()
        cursor = connection.cursor.return_value
        cursor.fetchone.side_effect = [current, None]
        with patch.object(servicing, "connect", return_value=connection):
            servicing.update_case("case", servicing.CaseAction(revision=2, action="close", note="Payment reconciled"))
        args = cursor.execute.call_args_list[1].args[1]
        self.assertEqual(args[0], "Closed")
        self.assertEqual(args[3], "Payment reconciled")
        self.assertIsNotNone(args[4])
        self.assertTrue(args[1])

    def test_record_metadata_is_excluded_from_model(self):
        record = {key: 1 for key in FIELD_NAMES}
        record.update(record_id="record", customer_id="customer", record_date=date(2026,1,1), created_at="today")
        prediction = {"prediction": 0, "probability": 0.1, "threshold": 0.1779198, "result": "No Default"}
        with patch.object(main, "get_customer_record", return_value=record), patch.object(main, "get_prediction", return_value=prediction) as model, patch.object(main, "add_assessment", return_value="1"):
            main.create_assessment("customer", "record")
        self.assertEqual(set(model.call_args.args[0]), set(FIELD_NAMES))

    def test_existing_request_case_is_reused(self):
        from uuid import uuid4
        request_id = uuid4()
        data = servicing.CaseInput(request_id=uuid4(), customer_request_id=request_id,
            customer_id="CG000001", name="Alice", issue="Payment mismatch",
            amount=100, due_date=date(2026,1,1), evidence="Receipt")
        cursor = MagicMock()
        cursor.fetchone.side_effect = [
            {"customer_id": data.customer_id},
            {"status": "Accepted", "customer_id": data.customer_id, "issue": data.issue},
            {"case_id": "existing", "predictions": "[]", "events": "[]"}]
        result = servicing.insert_case(cursor, data)
        self.assertEqual(result["id"], "existing")
        self.assertFalse(any("INSERT" in call.args[0] for call in cursor.execute.call_args_list))

    def test_unaccepted_request_cannot_create_case(self):
        from uuid import uuid4
        data = servicing.CaseInput(request_id=uuid4(), customer_request_id=uuid4(),
            customer_id="CG000001", name="Alice", issue="Payment mismatch",
            amount=100, due_date=date(2026,1,1), evidence="Receipt")
        cursor = MagicMock()
        cursor.fetchone.side_effect = [{"customer_id": data.customer_id}, {"status": "Pending"}]
        with self.assertRaises(HTTPException) as error:
            servicing.insert_case(cursor, data)
        self.assertEqual(error.exception.status_code, 409)

    def test_unknown_reporting_date_stays_unknown(self):
        features = {key: 1 for key in FIELD_NAMES}
        features["AGE"] = 30
        self.assertIsNone(FinancialRecord(**features).record_date)


if __name__ == "__main__":
    unittest.main()
