"""Synthetic files, temporary databases and offline S3 responses only."""
import base64
from concurrent.futures import ThreadPoolExecutor
import hashlib
import io
import json
import os
from pathlib import Path
import sqlite3
import tempfile
import time
import unittest
from unittest.mock import Mock, patch

from botocore.exceptions import ClientError
from fastapi import HTTPException
from fastapi.testclient import TestClient

from backend.app import aws_clients as aws, documents, hosted, ledger

ENTITY = "LK-IN-01"


def doc(kind, name, *items):
    lines = []
    for n, (ref, qty) in enumerate(items):
        line = dict(line_id=ref if kind == "po" else str(n), sku="SKU-" + ref, quantity=qty)
        if kind != "po":
            line["po_line_id"] = ref
        if kind != "grn":
            line["amount_minor"] = qty * 125
        lines.append(line)
    data = dict(kind=kind, entity_id=ENTITY, document_id=name, po_number="PO1", vendor_id="V1",
                currency="INR", lines=lines, extraction="structured")
    if kind != "grn":
        data["total_minor"] = sum(line["amount_minor"] for line in lines)
    return data


def upload(data, fmt="json"):
    raw = data if isinstance(data, bytes) else json.dumps(data).encode()
    return dict(entity_id=ENTITY, action="invoice" if isinstance(data, bytes) else data["kind"],
                format=fmt, data=base64.b64encode(raw).decode())


def row(report, name):
    return next(x for x in report["records"] if x["name"] == name)


class LedgerTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.db = Path(temp.name) / "ledger.db"
        demo = patch.object(ledger, "DEMO_DB", self.db)
        demo.start()
        self.addCleanup(demo.stop)
        self.po = doc("po", "PO1", ("A", 10), ("B", 3))
        self.receipt = doc("grn", "R1", ("A", 4), ("B", 3))
        self.invoice = doc("invoice", "I1", ("A", 5), ("B", 2))

    def apply(self, data):
        return ledger.run(documents.Request(**upload(data)), hosted=False)

    def test_late_receipt_split_reopen_and_semantic_replay(self):
        self.assertIn("Missing", row(self.apply(self.invoice), "I1")["reason"])
        self.apply(self.po)
        self.assertEqual(row(self.apply(self.receipt), "I1")["allocations"], [])
        result = self.apply(doc("grn", "R2", ("A", 6)))
        self.assertEqual([a["quantity"] for a in row(result, "I1")["allocations"]], [4, 1, 2])
        self.assertTrue(self.apply(self.invoice)["duplicate"])
        self.invoice["lines"].reverse()
        replay = self.apply(self.invoice)
        self.assertTrue(replay["duplicate"])
        self.assertEqual(len(replay["records"]), 4)
        self.apply(doc("invoice", "I2", ("A", 5), ("B", 1)))
        result = self.apply(doc("invoice", "I3", ("B", 1)))
        self.assertIn("exceeds", row(result, "I3")["reason"])
        self.assertFalse(result["approval_enabled"])
        with sqlite3.connect(self.db) as db:
            self.assertEqual(db.execute("SELECT SUM(quantity) FROM allocations").fetchone()[0], 13)
            self.assertEqual(db.execute("PRAGMA foreign_key_check").fetchall(), [])
            self.assertEqual(db.execute("PRAGMA user_version").fetchone()[0], 2)

    def test_concurrent_competition_and_duplicate(self):
        self.apply(self.po)
        self.apply(self.receipt)
        with ThreadPoolExecutor(4) as pool:
            list(pool.map(self.apply, [doc("invoice", x, ("A", 4)) for x in ("I", "I", "J", "K")]))
        with sqlite3.connect(self.db) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM docs WHERE role='invoice'").fetchone()[0], 3)
            self.assertEqual(db.execute("SELECT sum(quantity) FROM allocations").fetchone()[0], 4)

    def test_held_lines_do_not_consume_or_displace_a_prior_reservation(self):
        self.apply(self.po)
        self.apply(self.receipt)
        bad = doc("invoice", "Z", ("B", 2), ("A", 5))
        self.assertEqual(row(self.apply(bad), "Z")["allocations"], [])
        self.apply(doc("invoice", "Y", ("B", 3)))
        result = self.apply(doc("grn", "R2", ("A", 6)))
        self.assertEqual(row(result, "Y")["decision"], "REVIEW")
        self.assertEqual(row(result, "Z")["decision"], "HOLD")

    def test_invalid_references_price_and_repeated_lines(self):
        self.apply(self.po)
        self.apply(self.receipt)
        price = doc("invoice", "PRICE", ("A", 1))
        price["total_minor"] = price["lines"][0]["amount_minor"] = 126
        for data in (price, doc("grn", "EXCESS", ("A", 7)), doc("invoice", "BAD", ("C", 1)),
                     doc("invoice", "REPEAT", ("A", 3), ("A", 2)),
                     dict(doc("invoice", "V", ("A", 1)), vendor_id="V2"),
                     dict(doc("invoice", "FX", ("A", 1)), currency="JPY")):
            item = row(self.apply(data), data["document_id"])
            self.assertEqual((item["decision"], item["allocations"]), ("HOLD", []))

    def test_untrusted_or_incomplete_inputs(self):
        del self.invoice["lines"][0]["po_line_id"]
        for req in (upload(b"synthetic scan", "pdf"), upload(self.invoice),
                    upload(b'{"kind":"invoice","kind":"po"}'), upload(dict(self.invoice, extraction="ocr")),
                    upload(dict(self.po, lines=self.po["lines"] * 2)),
                    upload(dict(self.po, total_minor=True)), upload(dict(self.po, extra="unknown"))):
            result = ledger.run(documents.Request(**req), hosted=False)
            self.assertTrue(result["issue"])
            self.assertEqual(result["records"][0]["decision"], "HOLD")

    def test_revision_conflict_freezes_allocations(self):
        self.apply(self.po)
        self.apply(self.receipt)
        self.apply(doc("invoice", "I", ("A", 2)))
        report = self.apply(doc("invoice", "I", ("A", 3)))
        self.assertIn("Conflicting", report["issue"])
        self.assertTrue(all(x["decision"] == "HOLD" and not x["allocations"] for x in report["records"]))

    def test_database_boundary(self):
        req = documents.Request(entity_id=ENTITY, action="list")
        with patch.dict(os.environ, DZC_DOCUMENT_DB=""):
            with self.assertRaises(HTTPException):
                ledger.run(req, hosted=True)
        with sqlite3.connect(self.db) as db:
            db.execute("CREATE TABLE unrelated(id INTEGER)")
        with self.assertRaises(HTTPException):
            ledger.run(req, hosted=False)

    def test_hosted_authorization(self):
        path = "/api/invoices/match"
        client = TestClient(hosted.app)
        self.addCleanup(client.close)
        with patch.dict(os.environ, DZC_HOSTED="true", DZC_DEMO_AUTH="false", DZC_ALLOW_INFERENCE="false"):
            self.assertEqual(client.post(path, json=upload(self.invoice)).status_code, 401)
        self.addCleanup(hosted.app.dependency_overrides.pop, hosted.reviewer)
        for role, entities, data in (("Auditor", (ENTITY,), self.invoice),
                                     ("APOperator", ("LK-IN-02",), self.invoice),
                                     ("APOperator", (ENTITY,), self.po)):
            user = hosted.Reviewer("test", role, entities, int(time.time()) + 100)
            hosted.app.dependency_overrides[hosted.reviewer] = lambda: user
            self.assertEqual(client.post(path, json=upload(data)).status_code, 403)

    def test_hosted_versioned_lookup_denial_and_recovery(self):
        s3 = Mock()
        files = {}
        def add(data, version):
            key = "raw/{}/{}/PO1/{}.json".format(data["kind"], ENTITY, data["document_id"])
            files[key] = (version, json.dumps(data).encode())

        def pages(Bucket, Prefix):
            self.assertIn(Prefix, ("raw/po/LK-IN-01/PO1/", "raw/grn/LK-IN-01/PO1/"))
            return [{"Versions": [dict(Key=k, VersionId=v, IsLatest=True, Size=len(b))]}
                    for k, (v, b) in files.items() if k.startswith(Prefix)]

        def get(Bucket, Key, VersionId):
            self.assertEqual(Bucket, "synthetic")
            vid, blob = files[Key]
            self.assertEqual(VersionId, vid)
            return dict(Body=io.BytesIO(blob), ContentLength=len(blob), VersionId=vid)

        add(self.po, "v1")
        add(self.receipt, "v1")
        s3.get_paginator.return_value.paginate.side_effect = pages
        s3.get_object.side_effect = get
        sync = documents.Request(entity_id=ENTITY, action="sync", po_number="PO1")
        with patch.dict(os.environ, DZC_DOCUMENT_DB=str(self.db.parent / "hosted.db"),
                        DZC_DOCUMENT_S3="true", DZC_S3_BUCKET="synthetic"), \
                patch.object(aws, "require_app_role") as guard, patch.object(aws, "get_boto_client", return_value=s3):
            req = documents.Request(**upload(self.invoice))
            report = ledger.run(req, hosted=True)
            self.assertEqual(row(report, "I1")["decision"], "HOLD")
            self.assertEqual(row(report, "PO1")["sha256"], hashlib.sha256(json.dumps(self.po).encode()).hexdigest())
            add(doc("grn", "R2", ("A", 6)), "v2")
            report = ledger.run(sync, hosted=True)
            self.assertEqual(row(report, "I1")["decision"], "REVIEW")
            self.assertEqual(row(report, "R2")["version"], "v2")
            self.assertTrue(ledger.run(req, hosted=True)["duplicate"])
            self.assertEqual(s3.get_object.call_count, 3)
            guard.side_effect = PermissionError
            self.assertEqual(row(ledger.run(sync, hosted=True), "I1")["allocations"], [])
            guard.side_effect = None
            add(self.receipt, "v3")
            s3.get_object.side_effect = ClientError({"Error": {"Code": "AccessDenied"}}, "GetObject")
            self.assertIn("denied GetObject", ledger.run(sync, hosted=True)["issue"])
            s3.get_object.side_effect = get
            self.assertEqual(row(ledger.run(sync, hosted=True), "I1")["decision"], "REVIEW")
            files.pop("raw/grn/LK-IN-01/PO1/R2.json")
            self.assertIn("missing", ledger.run(sync, hosted=True)["issue"])


if __name__ == "__main__":
    unittest.main()
