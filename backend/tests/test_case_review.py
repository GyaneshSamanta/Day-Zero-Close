"""Offline, synthetic Controller and AP review tests against actual FastAPI handlers."""
import base64
import json
import os
from pathlib import Path
import tempfile
import time
import unittest
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.app import hosted, ledger

ENTITY = "LK-IN-01"


class CaseTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        mode = patch.dict(os.environ, DZC_DOCUMENT_DB=str(Path(tmp.name) / "case.db"))
        mode.start()
        self.addCleanup(mode.stop)
        self.client = TestClient(hosted.app)
        self.addCleanup(self.client.close)
        self.addCleanup(hosted.app.dependency_overrides.pop, hosted.reviewer)
        self.sign_in("APOperator")
        self.addCleanup(hosted._sessions.clear)

    def sign_in(self, role, entity=ENTITY):
        user = hosted.Reviewer("test-" + role + entity, role, (entity,), int(time.time()) + 600, "synthetic-" + role)
        hosted.app.dependency_overrides[hosted.reviewer] = lambda: user

    def submit(self, qty=4, total=400):
        common = dict(po_number="PO-99", sku="FRAME", vendor="Synthetic Tools")
        data = {"invoice": dict(common, invoice_number="INV-99", subtotal=400, tax=0, quantity=4, total=total, currency="INR"),
                "po": dict(common, currency="INR", quantity=5, total=500),
                "grn": dict(common, quantity=qty, grn_number="GRN-99")}
        files = [{"role": key, "format": "json", "data": base64.b64encode(json.dumps(value).encode()).decode()}
                 for key, value in data.items()]
        result = self.client.post("/api/invoices/preview", json=dict(entity_id=ENTITY, format="folder", files=files))
        confirmed = self.client.post("/api/invoices/import", json=dict(entity_id=ENTITY, preview_id=result.json()["preview_id"]))
        self.item = confirmed.json()["uploads"][0]
        self.change = dict(entity_id=ENTITY, invoice_id=self.item["invoice_id"], comment="Checked synthetic evidence", revision=0)

    def post(self, action, **kwargs):
        return self.client.post("/api/invoices/case", json={**self.change, "action": action, **kwargs})

    def test_scoped_request_and_comment_required_for_proceed(self):
        self.submit()
        for action in ("correct", "hold", "proceed"):
            self.assertEqual(self.post(action).status_code, 403)
        self.assertEqual(self.post("request", comment="  ").status_code, 422)
        self.assertTrue(self.post("request").json()["requested"])
        self.assertEqual(self.post("request", revision=1).status_code, 409)
        self.sign_in("FinanceController", "LK-IN-02")
        self.assertEqual(self.client.get("/api/invoices").json()["uploads"], [])
        self.assertEqual(self.post("hold", revision=1).status_code, 403)
        for role in ("GroupCFO", "Auditor"):
            self.sign_in(role)
            self.assertEqual(self.post("proceed", revision=1).status_code, 403)
        self.sign_in("FinanceController")
        self.assertEqual(len(self.client.get("/api/invoices").json()["uploads"]), 1)
        self.assertEqual(self.post("request").status_code, 403)
        self.assertEqual(self.post("proceed").status_code, 409)
        self.assertEqual(self.post("proceed", revision=1, comment=" ").status_code, 422)
        result = self.post("proceed", revision=1).json()
        self.assertTrue(result["closed"])
        self.assertFalse(result["approval_enabled"])
        self.assertEqual([e["action"] for e in result["history"]], ["request", "proceed"])
        self.assertEqual(self.post("correct", field="subtotal", value="101", revision=2).status_code, 409)

    def test_immutable_original_and_recomputed_checks_preserve_independent_holds(self):
        self.sign_in("FinanceController")
        self.submit(qty=2, total=401)
        self.assertEqual(self.post("correct", field="bank", value="x").status_code, 422)
        self.assertEqual(self.post("correct", field="printed_total", value="400.001").status_code, 422)
        corrected = self.post("correct", field="printed_total", value="400").json()
        self.assertEqual(corrected["original"]["printed_total"], 401)
        self.assertEqual(corrected["computed_total"], corrected["values"]["printed_total"])
        self.assertEqual(corrected["inr_equivalent"], 400)
        self.assertIn("Missing or mismatched PO and receipt", corrected["issues"])
        self.assertEqual(self.post("proceed", revision=1).status_code, 409)
        self.assertEqual(self.post("hold", field="subtotal", value="1", revision=1).status_code, 422)
        self.assertTrue(self.post("hold", revision=1).json()["closed"])
        saved = self.client.get("/api/invoices").json()
        self.assertEqual(saved["uploads"][0]["total_amount"], 401)
        self.assertEqual(len(saved["review_cases"][self.item["invoice_id"]]["history"]), 2)

    def test_v1_upgrade_preserves_index(self):
        with ledger.transaction(True) as db:
            db.execute("INSERT INTO orders(entity,po) VALUES('LK-IN-01','PO1')")
            db.execute("DROP TABLE review_events")
            db.execute("DROP TABLE review_cases")
            db.execute("PRAGMA user_version=1")
        with ledger.transaction(True) as db:
            self.assertEqual(db.execute("PRAGMA user_version").fetchone()[0], 2)
            self.assertEqual(db.execute("SELECT po FROM orders").fetchone()[0], "PO1")


if __name__ == "__main__":
    unittest.main()
