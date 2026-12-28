"""Offline synthetic documents only. Test actual parsers and role-specific calculations."""
import base64
from io import BytesIO
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile, ZIP_DEFLATED

from fastapi import HTTPException
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw, ImageFont

from backend.app.invoice_import import analyze_bytes, analyze_documents
from backend.app.main import app


def bundle_docs(received=5):
    common = dict(po_number="PO-28", sku="RED-71", vendor="Synthetic Tools")
    return {
        "invoice": {**common, "invoice_number": "INV-42", "currency": "INR", "quantity": 8,
                    "subtotal": 800, "tax": 144, "total": 944, "gstin": "09AABCK2219Q1Z1"},
        "po": {**common, "currency": "INR", "quantity": 10, "total": 1180},
        "grn": {**common, "quantity": received, "grn_number": "GRN-28"},
    }


def raw_docs(docs):
    return [(name, "json", json.dumps(row).encode()) for name, row in docs.items()]


def form(raw, fmt):
    return {"format": fmt, "data": base64.b64encode(raw).decode()}


def payload(docs):
    return {"format": "folder", "files": [{"role": role, **form(raw, fmt)} for role, fmt, raw in raw_docs(docs)]}


def zipped(files):
    data = BytesIO()
    with ZipFile(data, "w", ZIP_DEFLATED) as output:
        for name, raw in files.items():
            output.writestr(name, raw)
    return data.getvalue()


class DocumentTests(unittest.TestCase):
    def setUp(self):
        mode = patch.dict(os.environ, DZC_HOSTED="false", DZC_DEMO_AUTH="true", DZC_ALLOW_INFERENCE="false",
                          DZC_AWS_READS_APPROVED="false", DZC_DATASET_SOURCE="local")
        mode.start()
        self.addCleanup(mode.stop)
        self.client = TestClient(app, base_url="http://localhost", client=("127.0.0.1", 50000))
        self.addCleanup(self.client.close)
        self.client.post("/api/auth/login", json={"profile": "controller"})
        self.addCleanup(lambda: self.client.post("/api/auth/logout"))

    def test_single_invoice_fields_session_and_no_release(self):
        raw = "Vendor: Test Works\nInvoice Number: SYN-100\nCurrency: INR\nSubtotal: ₹1,200.25\nTax: 0\nTotal: 1200.25"
        request = form(raw.encode(), "txt")
        preview = self.client.post("/api/invoices/preview", json=request).json()
        item = preview["invoices"][0]
        self.assertEqual(item["decision"], "ASK")
        self.assertEqual(item["computed_total"], 1200.25)
        self.assertNotIn("bundle", item)
        self.assertFalse(preview["live_bedrock"])
        confirm = {"preview_id": preview["preview_id"], "entity_id": "LK-IN-01"}
        accepted = self.client.post("/api/invoices/import", json=confirm).json()
        record = accepted["uploads"][0]
        self.assertFalse(record["approval_eligible"])
        self.assertEqual(self.client.get("/api/invoices").json()["uploads"], [record])
        self.assertEqual(self.client.post("/api/invoices/import", json=confirm).status_code, 409)
        self.assertEqual(self.client.post("/api/invoices/preview", json=request).status_code, 409)
        self.assertEqual(self.client.post("/api/demo/approve", json={
            "invoice_ids": [record["invoice_id"]], "acknowledged": True, "total_paise": 120025}).status_code, 409)
        self.client.post("/api/auth/logout")
        self.assertEqual(self.client.post("/api/invoices/preview", json=request).status_code, 401)
        self.client.post("/api/auth/login", json={"profile": "operator"})
        self.assertEqual(self.client.get("/api/invoices").json()["uploads"], [])

    def test_rejects_ambiguous_missing_multisku_or_nested_inputs(self):
        for role, edit in [
            ("grn", {"quantity": 0}), ("invoice", {"sku": ["A", "B"]}),
            ("invoice", {"sku": "A,B"}), ("invoice", {"items": [{"sku": "B"}]}),
            ("po", {"quantity": None}), ("po", {"units": 1}), ("grn", {"grn_number": ""}),
            ("po", {"role": "invoice"}), ("invoice", {"total": "NaN"}),
        ]:
            with self.subTest(role=role, edit=edit):
                docs = bundle_docs()
                docs[role].update(edit)
                r = self.client.post("/api/invoices/preview", json=payload(docs))
                self.assertEqual(r.status_code, 422)
                self.assertIn(role.upper(), r.json()["detail"])
        docs = bundle_docs()
        docs["po"] = [docs["po"], docs["po"]]
        self.assertEqual(self.client.post("/api/invoices/preview", json=payload(docs)).status_code, 422)
        del docs["grn"]
        self.assertEqual(self.client.post("/api/invoices/preview", json=payload(docs)).status_code, 422)
        self.assertEqual(self.client.get("/api/invoices").json()["uploads"], [])

    def test_matched_and_mismatched_sources(self):
        for role, changes, expected in [
            ("grn", {}, "ASK"), ("grn", {"quantity": 5}, "HOLD"), ("grn", {"quantity": 11}, "HOLD"),
            ("po", {"currency": "USD"}, "HOLD"), ("po", {"po_number": "PO-99"}, "HOLD"),
            ("po", {"vendor": "Other Test Vendor"}, "HOLD"), ("po", {"sku": "BLUE-72"}, "HOLD"),
            ("invoice", {"gstin": None}, "HOLD"), ("po", {"total": 950}, "HOLD"),
        ]:
            docs = bundle_docs(8)
            docs[role].update(changes)
            result = analyze_documents(raw_docs(docs), "folder", "browser", "fixture")["invoices"][0]
            self.assertEqual(result["decision"], expected, changes)
            self.assertFalse(result["approval_eligible"])
            if not changes:
                self.assertTrue(result["bundle"]["matched"])
                self.assertEqual(len(result["bundle"]["checks"]), 7)

    def test_zip_batch_validation_and_currency_rates(self):
        csv = b"vendor,invoice_no,currency,subtotal,tax,total\nSynth,A,USD,50,5,55\nSynth,B,USD,20,0,20"
        data = zipped({"any/folder/A.csv": csv, "B.json": json.dumps(bundle_docs()["invoice"])})
        preview = self.client.post("/api/invoices/preview", json=form(data, "zip")).json()
        self.assertEqual(len(preview["invoices"]), 3)
        req = {"preview_id": preview["preview_id"], "entity_id": "LK-IN-01"}
        self.assertEqual(self.client.post("/api/invoices/import", json=req).status_code, 422)
        imported = self.client.post("/api/invoices/import", json={**req, "rates": {"USD": "85.5"}}).json()
        self.assertEqual(imported["uploads"][0]["inr_equivalent"], 4702.5)
        for files in [{"a.xlsx": csv}, {"nested.zip": data}, {"invoices/a.csv": csv, "po.json": "{}"},
                      {"one.csv": csv, "two.csv": csv}, {"../name.csv": csv}]:
            with self.assertRaises(HTTPException):
                analyze_bytes(zipped(files), "zip", "browser")

    def test_image_ocr_when_native_reader_available(self):
        path = Path("/System/Library/Fonts/Supplemental/Arial.ttf")
        if not path.exists():
            self.skipTest("Native macOS test font unavailable")
        page = Image.new("RGB", (1024, 640), "white")
        text = "Vendor: Aurora Test Optics\nInvoice No: SYN-5721\nCurrency: INR\nSubtotal: 1250.50\nTax: 0\nTotal: 1250.50"
        ImageDraw.Draw(page).multiline_text((55, 60), text, font=ImageFont.truetype(str(path), 40), fill="black", spacing=18)
        for ext in ("png", "jpeg", "pdf"):
            raw = BytesIO()
            page.save(raw, ext.upper())
            invoice = analyze_bytes(raw.getvalue(), ext, "browser")["invoices"][0]
            self.assertEqual(invoice["invoice_no"], "SYN-5721")
            self.assertEqual(invoice["total_amount"], 1250.50)
            self.assertIn("OCR", invoice["engine"])
