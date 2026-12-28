"""Offline synthetic validation only. No real Bedrock, STS or S3 requests."""
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest.mock import Mock, patch

from botocore.exceptions import ClientError
from fastapi.testclient import TestClient
from PIL import Image

from backend.app import aws_clients as aws, inference, ledger, live_fields, main
from backend.app.datasets import demo_support as support
from qa.prepare_s3_demo import build


class FieldsTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.manifest = build(self.root)
        self.pins = {obj["version_env"]: "approved-" + obj["version_env"] for obj in self.manifest["objects"]}
        self.env = dict(DZC_ALLOW_INFERENCE="true", DZC_FIELDS_ONLY="true", DZC_DATASET_SOURCE="local",
                        DZC_DEMO_AUTH="true", DZC_HOSTED="false", DZC_APP_ROLE_ARN=f"arn:aws:iam::{support.OWNER}:role/Review",
                        DZC_AWS_READS_APPROVED="true", DZC_S3_BUCKET=support.BUCKET, DZC_DEMO_PINNED_S3="true",
                        BEDROCK_GUARDRAIL_ID="", BEDROCK_GUARDRAIL_VERSION="", DZC_REQUIRE_GUARDRAIL="false", **self.pins)
        self.fake = Mock()
        self.fake.meta.region_name = "us-east-1"
        self.fake.meta.endpoint_url = "https://bedrock-runtime.us-east-1.amazonaws.com"
        self.s3 = Mock(spec=["get_object"])
        self.sts = Mock(spec=["get_caller_identity"])
        self.sts.get_caller_identity.return_value = {"Account": support.OWNER,
            "Arn": f"arn:aws:sts::{support.OWNER}:assumed-role/Review/offline"}
        self.s3.get_object.side_effect = self.get
        for item in [patch.dict(os.environ, self.env),
                     patch.object(ledger, "DEMO_DB", self.root / "demo.db"),
                     patch.object(aws, "_has_iam_credentials", return_value=True),
                     patch.object(aws, "_bedrock_auth_mode", return_value="offline_fixture"),
                     patch.object(aws, "get_boto_client", side_effect=lambda name: {"s3":self.s3,"sts":self.sts}[name]),
                     patch.object(main, "_get_bedrock_client", return_value=self.fake),
                     patch.object(inference, "_observations", {})]:
            item.start()
            self.addCleanup(item.stop)
        self.client = TestClient(main.app, base_url="http://localhost", client=("127.0.0.1", 50000))
        self.addCleanup(self.client.close)
        self.login()
        self.addCleanup(lambda: self.client.post("/api/auth/logout"))

    def login(self):
        self.assertEqual(self.client.post("/api/auth/login", json={"profile": "operator"}).status_code, 200)

    def get(self, Bucket, Key, VersionId, ExpectedBucketOwner):
        obj = next(o for o in self.manifest["objects"] if o["key"] == Key)
        self.assertEqual((Bucket, ExpectedBucketOwner, VersionId),
                         (self.manifest["bucket"], support.OWNER, self.pins[obj["version_env"]]))
        raw = (self.root / Key).read_bytes()
        return dict(VersionId=VersionId, ContentLength=len(raw), Body=io.BytesIO(raw))

    def model(self, name="INV-A", qty=6, **changes):
        result = dict(vendor_name="Cedar Test Optics", vendor_id="V-104", invoice_no=name, po_number=support.PO,
                      currency="INR", units=str(qty), po_line_id="L1", sku="FRAME-08", subtotal=str(qty*250),
                      tax_amount="0", total_amount=str(qty*250), single_invoice=True, single_line=True, uncertain_fields=[])
        self.fake.converse.return_value = {
            "ResponseMetadata": {"HTTPStatusCode":200, "RequestId":"fixture-" + name},
            "usage":{"inputTokens":120, "outputTokens":50}, "stopReason":"end_turn",
            "output":{"message":{"content":[{"text":json.dumps({**result, **changes})}]}}}

    def extract(self, raw=b"synthetic invoice for a mocked model", fmt="txt", consent=True):
        return self.client.post("/api/invoices/extract", json={"format":fmt,"data":base64.b64encode(raw).decode(),
                                                               "synthetic_only":consent})

    def submit(self, name="INV-A", qty=6, **changes):
        self.model(name,qty,**changes)
        preview=self.extract(raw=("synthetic " + name).encode())
        self.assertEqual(preview.status_code,200)
        response=self.client.post("/api/invoices/import",json={"preview_id":preview.json()["preview_id"],"entity_id":support.ENTITY})
        self.assertEqual(response.status_code,200)
        return response.json()["uploads"][0]

    def check(self, row, **extra):
        return self.client.post("/api/invoices/check-s3",json={"invoice_id":row["invoice_id"],**extra})

    def test_actual_fields_from_converse_response_only(self):
        with patch.object(main.invoice_import, "parse_rows", side_effect=AssertionError), \
             patch.object(main.invoice_import, "document_text", side_effect=AssertionError):
            item = self.submit()
            self.assertEqual(item["invoice_no"],"INV-A")
            self.assertEqual(item["decision"],"HOLD")
            self.assertFalse(item["approval_eligible"])
            self.assertEqual(item["extraction"]["model"],live_fields.TEXT_MODEL)
            self.assertEqual(item["extraction"]["auth"],"offline_fixture")
            self.assertEqual(item["sha256"],hashlib.sha256(b"synthetic INV-A").hexdigest())
            self.assertEqual(self.fake.converse.call_args.kwargs["modelId"],live_fields.TEXT_MODEL)
            buf=io.BytesIO()
            Image.new("RGB",(20,20),"white").save(buf,"PNG")
            self.model("INV-B")
            self.assertEqual(self.extract(buf.getvalue(),"png").status_code,200)
            call=self.fake.converse.call_args.kwargs
            self.assertEqual(call["modelId"], live_fields.VISION_MODEL)
            self.assertIn("image",call["messages"][0]["content"][1])

    def test_consent_access_and_malformed_response_fail_closed(self):
        self.model()
        self.assertEqual(self.extract(consent=False).status_code,422)
        self.assertEqual(self.extract(fmt="zip").status_code,422)
        with patch.dict(os.environ,DZC_ALLOW_INFERENCE="false"):
            self.assertEqual(self.extract().status_code,503)
        with patch.dict(os.environ,DZC_DATASET_SOURCE="s3"):
            self.assertEqual(self.extract().status_code,503)
        self.fake.converse.assert_not_called()
        self.fake.converse.side_effect=ClientError({"Error":{"Code":"AccessDeniedException"}},"Converse")
        self.assertEqual(self.extract().status_code,403)
        self.fake.converse.side_effect=None
        self.fake.converse.return_value["stopReason"]="max_tokens"
        self.assertEqual(self.extract().status_code,503)
        self.model()
        self.fake.converse.return_value["output"]["message"]["content"][0]["text"]='{"invoice_no":"Z","invoice_no":"B"}'
        self.assertEqual(self.extract().status_code,422)
        self.model(single_invoice=False)
        self.assertEqual(self.extract().status_code,422)
        self.assertFalse(self.client.get("/api/invoices").json()["uploads"])

    def test_no_implicit_reads_or_client_chosen_objects(self):
        for suffix,changes in [("A",dict(uncertain_fields=["sku"])), ("B",dict(total_amount="1501")),
                               ("C",dict(po_line_id=None)), ("D",dict(single_line=False))]:
            self.assertEqual(self.check(self.submit("INV-"+suffix,**changes)).status_code,422)
        row=self.submit("INV-E")
        self.assertEqual(self.check(row,key="other").status_code,422)
        with patch.dict(os.environ,DZC_AWS_READS_APPROVED="false"):
            self.assertEqual(self.check(row).status_code,503)
        with patch.dict(os.environ,DZC_DEMO_GRN2_VERSION="null"):
            self.assertEqual(self.check(row).status_code,503)
        self.sts.get_caller_identity.assert_not_called()
        self.sts.get_caller_identity.return_value["Arn"]="arn:aws:sts::000000000000:assumed-role/Other/fixture"
        self.assertEqual(self.check(row).status_code,403)
        self.login()
        self.assertEqual(self.check(row).status_code,404)
        self.s3.get_object.assert_not_called()

    def test_three_version_reads_then_split_replay_and_excess(self):
        a=self.submit()
        self.s3.get_object.assert_not_called()
        first=self.check(a).json()
        self.assertEqual(first["comparison"], "REVIEW")
        self.assertEqual([r["quantity"] for r in first["allocations"]],[4,2])
        self.assertEqual(first["decision"],"HOLD")
        self.assertFalse(first["approval_eligible"])
        self.assertEqual([r["sha256"] for r in first["objects"]],[x["sha256"] for x in self.manifest["objects"]])
        self.assertTrue(self.check(a).json()["duplicate"])
        b=self.check(self.submit("INV-B",4)).json()
        self.assertEqual(b["allocations"][0]["quantity"],4)
        c=self.check(self.submit("INV-C",1)).json()
        self.assertEqual(c["comparison"],"HOLD")
        self.assertIn("exceeds",c["reason"])
        self.assertEqual(self.s3.get_object.call_count,12)
        with sqlite3.connect(self.root / "pinned-s3-review.db") as db:
            self.assertEqual(db.execute("SELECT sum(quantity) FROM allocations").fetchone()[0],10)
            self.assertEqual(db.execute("SELECT count(*) FROM comparison_log").fetchone()[0],4)

    def test_access_denial_or_changed_evidence_never_uses_cache(self):
        row=self.submit()
        self.assertEqual(self.check(row).status_code,200)
        self.s3.get_object.side_effect=ClientError({"Error":{"Code":"AccessDenied"}},"GetObject")
        self.assertEqual(self.check(row).status_code,403)
        self.s3.get_object.side_effect=lambda **kw: {**self.get(**kw),"VersionId":"different"}
        self.assertEqual(self.check(row).status_code,422)
        self.s3.get_object.side_effect=self.get
        item=self.manifest["objects"][-1]
        (self.root/item["key"]).write_bytes(b"x"*item["bytes"])
        self.assertEqual(self.check(row).status_code,422)

    def test_case_changes_require_review_before_s3(self):
        row=self.submit()
        posted=self.client.post("/api/invoices/case",json=dict(entity_id=support.ENTITY, invoice_id=row["invoice_id"],
            revision=0,action="request",comment="Please review extracted data"))
        self.assertEqual(posted.status_code,200)
        self.assertEqual(self.check(row).status_code,409)
        self.s3.get_object.assert_not_called()
