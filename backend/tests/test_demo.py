"""Offline regression tests of the localhost review and approval contract.
Run with backend/.venv/bin/python -m unittest backend.tests.test_demo
"""
import json
import os
import unittest
import tempfile
from pathlib import Path
from unittest.mock import patch

from fastapi.testclient import TestClient

from backend.app import main
from backend.app.features.engineer import check_double_entry_balance_gate


class DemoTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        mode = patch.dict(os.environ, DZC_ALLOW_INFERENCE="true", DZC_DATASET_SOURCE="local", DZC_DEMO_AUTH="true", BEDROCK_GUARDRAIL_ID="",
                          BEDROCK_GUARDRAIL_VERSION="", DZC_REQUIRE_GUARDRAIL="false",
                          DZC_DEMO_DB=str(Path(tmp.name) / "demo.db"))
        mode.start()
        self.addCleanup(mode.stop)
        from backend.app import ledger
        path = patch.object(ledger, "DEMO_DB", Path(tmp.name) / "documents.db")
        path.start()
        self.addCleanup(path.stop)
        self.client = TestClient(main.app, base_url="http://localhost", client=("127.0.0.1", 50000))
        self.addCleanup(self.client.close)
        self.addCleanup(lambda: self.client.post("/api/auth/logout"))
        self.batch = {
            "invoice_ids": ["LK-INV-9006-TH", "LK-INV-9003"],
            "acknowledged": True,
            "total_paise": (1087976 + 1509200) * 100,
        }

    def sign_in(self, profile="controller"):
        response = self.client.post("/api/auth/login", json={"profile": profile})
        self.assertEqual(response.status_code, 200)
        self.assertIn("HttpOnly", response.headers["set-cookie"])
        return response.json()

    def test_demo_requires_explicit_opt_in(self):
        with patch.dict(os.environ, DZC_DEMO_AUTH="false"):
            self.assertEqual(self.client.post("/api/auth/login", json={"profile": "operator"}).status_code, 403)

    def test_session_lifecycle(self):
        self.assertEqual(self.client.get("/api/invoices").status_code, 401)
        user = self.sign_in()
        self.assertEqual(user, self.client.get("/api/auth/session").json())
        self.client.post("/api/auth/logout")
        self.assertEqual(self.client.get("/api/auth/session").status_code, 401)

    def test_operator_has_review_only_access(self):
        self.assertFalse(self.sign_in("operator")["can_release_payments"])
        self.assertEqual(self.client.get("/api/invoices").status_code, 200)
        self.assertEqual(self.client.post("/api/demo/approve", json=self.batch).status_code, 403)

    def test_approved_once_per_session(self):
        self.sign_in()
        result = self.client.post("/api/demo/approve", json=self.batch)
        self.assertEqual(result.status_code, 200)
        self.assertTrue(result.json()["simulation"])
        self.assertEqual(self.client.post("/api/demo/approve", json=self.batch).status_code, 409)
        self.assertEqual(set(self.client.get("/api/invoices").json()["demo_approvals"]), set(self.batch["invoice_ids"]))
        self.sign_in()
        self.assertFalse(self.client.get("/api/invoices").json()["demo_approvals"])

    def test_batch_is_all_or_nothing(self):
        self.sign_in()
        for change, code in [
            ({"invoice_ids": ["LK-INV-9006-TH", "LK-INV-9000-ZH"]}, 409),
            ({"invoice_ids": ["LK-INV-9003", "LK-INV-9003"]}, 422),
            ({"total_paise": 100}, 409),
            ({"acknowledged": False}, 422),
        ]:
            with self.subTest(change=change):
                self.assertEqual(self.client.post("/api/demo/approve", json={**self.batch, **change}).status_code, code)
        self.assertFalse(self.client.get("/api/invoices").json()["demo_approvals"])

    def test_review_is_not_batch_authorization(self):
        self.sign_in()
        review = dict(invoice_id="LK-INV-9006-TH", entity_id="LK-SG-01", revision=0,
                      action="proceed", comment="Continue to independent verification.")
        result = self.client.post("/api/invoices/case", json=review)
        self.assertEqual(result.status_code, 200)
        self.assertFalse(result.json()["approval_enabled"])
        self.assertEqual(self.client.post("/api/demo/approve", json=self.batch).status_code, 409)
        self.assertFalse(self.client.get("/api/invoices").json()["demo_approvals"])

    def test_date_requires_a_calendar_day(self):
        self.sign_in()
        day = "2026-02-29"
        self.assertEqual(self.client.post("/api/reconcile/run", json={"day": day}).status_code, 422)
        self.assertEqual(self.client.get("/api/invoices", params={"day": day}).status_code, 422)

    def test_approval_roles(self):
        for role in [None, "", "Platform Admin", "AP Operator", "Finance Controller (Manager)", "Group CFO (Owner)"]:
            with self.subTest(role=role):
                result = check_double_entry_balance_gate({}, {"actor_role": role, "requested_action": "RELEASE_PAYMENT"})
                self.assertEqual(result["reason_code"] == "RBAC_FORBIDDEN", role not in ("Finance Controller (Manager)", "Group CFO (Owner)"))

    def test_guard_error_stops_extraction(self):
        self.sign_in()
        for response in [TimeoutError(), ('{}', 10, 1, 1, {}), ('{"verdict":"UNKNOWN"}', 10, 1, 1, {})]:
            with self.subTest(response=response), patch.object(main, "_converse_text", side_effect=[response]) as model:
                data = self.client.post("/api/bedrock/analyze", json={"text": "Invoice total INR 100"}).json()
                self.assertEqual(model.call_count, 1)
                self.assertFalse(data["ok"])
                self.assertEqual(data["guard"]["verdict"], "BLOCKED")
                self.assertEqual(data["analysis"]["recommended_decision"], "HOLD")

    def test_taxable_inr_requires_vendor_gstin(self):
        self.sign_in()
        for vendor_id, recommendation, expected in [
            (None, "ASK", "HOLD"),
            ("invalid", "READY_FOR_PAYMENT", "HOLD"),
            ("09AABCK2219Q1Z1", "ASK", "ASK"),
        ]:
            review = {
                "summary": "Read invoice", "recommended_decision": recommendation,
                "currency": "INR", "tax_amount": 1800, "gst_or_tax_id": vendor_id,
                "risk_flags": [],
            }
            with self.subTest(vendor_id=vendor_id), patch.object(main, "_converse_text", side_effect=[
                ('{"verdict":"ALLOWED","reason":"Review permitted"}', 10, 2, 3, {"model": "test-guard", "observed_at": "test"}),
                (json.dumps(review), 15, 2, 4, {"model": "test-analysis", "observed_at": "test"}),
            ]):
                data = self.client.post("/api/bedrock/analyze", json={"text": "Tax invoice"}).json()
                result = data["analysis"]
                self.assertEqual(result["recommended_decision"], expected)
                self.assertEqual(result["tax_id_check_failed"], expected == "HOLD")
                self.assertEqual("INVALID_TAX_ID" in result["risk_flags"], expected == "HOLD")

    def test_single_document_remains_advisory(self):
        self.sign_in()
        with patch.object(main, "_converse_text", side_effect=[
            ('{"verdict":"ALLOWED","reason":"Review permitted"}', 10, 2, 3, {"model": "test-guard", "observed_at": "test"}),
            ('{"recommended_decision":"READY_FOR_PAYMENT","summary":"Read invoice","risk_flags":[]}', 15, 2, 4, {"model": "test-analysis", "observed_at": "test"}),
        ]):
            data = self.client.post("/api/bedrock/analyze", json={"text": "Invoice total INR 100"}).json()
        self.assertTrue(data["ok"])
        self.assertEqual(data["analysis"]["recommended_decision"], "ASK")
