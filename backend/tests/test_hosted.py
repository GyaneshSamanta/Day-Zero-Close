"""Offline API tests. Cognito claims, STS, DynamoDB and S3 responses are synthetic test doubles."""
import hashlib
import io
import json
import os
import time
import unittest
from unittest.mock import Mock, patch

from fastapi.testclient import TestClient
from botocore.exceptions import ClientError

from backend.app import aws_clients as aws, hosted, integrations, inference
from backend.app.datasets import source, pilot, walkthrough
from backend.tests.test_intake import bundle_docs, payload, raw_docs

ENTITY = "LK-IN-01"
SECOND = "LK-IN-02"
ROLE = "arn:aws:iam::000000000000:role/review-fixture"


def response(blob, version):
    return {"Body": io.BytesIO(blob), "ContentLength": len(blob), "VersionId": version}


class ReviewTests(unittest.TestCase):
    def setUp(self):
        self.config = {
            "DZC_HOSTED": "true", "DZC_DEMO_AUTH": "false", "DZC_ALLOW_INFERENCE": "false",
            "DZC_APP_ROLE_ARN": ROLE, "AWS_REGION": "us-east-1", "DZC_S3_BUCKET": "synthetic-reviews",
            "DZC_SHADOW_READS": "true", "DZC_AWS_READS_APPROVED": "true",
            "DZC_ENTITY_GRANTS_JSON": json.dumps({"synthetic-sub": [ENTITY, SECOND]}),
            "DZC_SHADOW_ENTITY_ID": ENTITY, "DZC_INTAKE_ENTITY_ID": ENTITY,
            "DZC_INTAKE_KEY": "", "DZC_INTAKE_VERSION_ID": "", "DZC_INTAKE_BUNDLE_JSON": "",
            "COGNITO_USER_POOL_ID": "us-east-1_Synthetic", "COGNITO_APP_CLIENT_ID": "syntheticclient",
        }
        self.claims = {"sub": "synthetic-sub", "exp": int(time.time()) + 900, "scope": "openid",
                       "cognito:groups": ["FinanceController"]}
        self.sts = Mock(spec=["get_caller_identity"])
        self.sts.get_caller_identity.return_value = {
            "Account": "000000000000", "Arn": "arn:aws:sts::000000000000:assumed-role/review-fixture/task"}
        self.s3 = Mock(spec=["get_object", "list_objects_v2"])
        self.db = Mock(spec=["get_item", "describe_table"])
        clients = {"sts": self.sts, "s3": self.s3, "dynamodb": self.db}
        for p in [patch.dict(os.environ, self.config),
                  patch.object(aws, "_verify_jwt_with_jwks", return_value=self.claims),
                  patch.object(aws, "_has_iam_credentials", return_value=True),
                  patch.object(aws, "get_boto_client", side_effect=lambda name: clients[name]),
                  patch.object(hosted, "_sessions", {}), patch.object(source, "_snapshot", None)]:
            p.start()
            self.addCleanup(p.stop)
        self.addCleanup(self.discard_snapshot)
        self.client = TestClient(hosted.app, headers={"Authorization": "Bearer synthetic-test-marker"})
        self.addCleanup(self.client.close)

    def discard_snapshot(self):
        if source._snapshot:
            source._snapshot[1].cleanup()
            source._snapshot = None

    def test_private_contract_missing_auth_disabled_demo_and_payments(self):
        self.assertEqual(self.client.get("/health").json(), {"status": "ok"})
        self.assertEqual(self.client.get("/api/invoices", headers={"Authorization": ""}).status_code, 401)
        for path in ("/api/demo/approve", "/api/auth/login", "/api/bedrock/analyze"):
            self.assertEqual(self.client.post(path, json={}).status_code, 404)
        self.assertEqual(self.client.get("/docs").status_code, 404)
        self.assertFalse(self.client.get("/api/auth/session").json()["can_release_payments"])
        with patch.dict(os.environ, DZC_DEMO_AUTH="true"):
            self.assertEqual(self.client.get("/api/auth/session").status_code, 503)

    def test_verified_claims_still_need_group_and_entity(self):
        for changes, status in [
            ({"exp": 0}, 401), ({"scope": ""}, 401), ({"sub": "unassigned"}, 403),
            ({"cognito:groups": []}, 403), ({"cognito:groups": ["APOperator", "Auditor"]}, 403),
        ]:
            with patch.dict(self.claims, changes):
                self.assertEqual(self.client.get("/api/auth/session").status_code, status)
        with patch.dict(self.claims, {"cognito:groups": ["Auditor"]}):
            self.assertEqual(self.client.post("/api/invoices/preview", json={
                **payload(bundle_docs()), "entity_id": ENTITY}).status_code, 403)
        with patch.dict(self.claims, {"cognito:groups": ["APOperator"]}):
            self.assertEqual(self.client.get("/api/shadow/s3").status_code, 403)
        self.sts.get_caller_identity.assert_not_called()

    def test_entity_scoped_import_and_logout(self):
        data = payload(bundle_docs())
        forbidden = self.client.post("/api/invoices/preview", json={**data, "entity_id": "LK-JP-01"})
        self.assertEqual(forbidden.status_code, 403)
        preview = self.client.post("/api/invoices/preview", json={**data, "entity_id": ENTITY})
        self.assertEqual(preview.status_code, 200)
        self.assertEqual(preview.json()["invoices"][0]["issues"], ["3 units above receipt"])
        confirm = {"preview_id": preview.json()["preview_id"], "entity_id": ENTITY}
        for target, expected in [("LK-JP-01", 403), (SECOND, 409), (ENTITY, 200)]:
            result = self.client.post("/api/invoices/import", json={**confirm, "entity_id": target})
            self.assertEqual(result.status_code, expected)
        self.assertEqual(len(self.client.get("/api/invoices").json()["uploads"]), 1)
        with patch.dict(os.environ, DZC_ENTITY_GRANTS_JSON=json.dumps({"synthetic-sub": [SECOND]})):
            self.assertEqual(self.client.get("/api/invoices").json()["uploads"], [])
        self.assertEqual(self.client.post("/api/auth/logout", json={}).status_code, 200)
        self.assertEqual(self.client.get("/api/invoices").json()["uploads"], [])
        self.sts.get_caller_identity.assert_not_called()

    def test_versioned_bundle_read_and_import(self):
        specs, objects = {}, {}
        for role, fmt, raw in raw_docs(bundle_docs(8)):
            key = "raw/invoices/review/synthetic-01/" + role + "." + fmt
            specs[role] = {"key": key, "version_id": "fixture-v1-" + role, "sha256": hashlib.sha256(raw).hexdigest()}
            objects[key] = raw
        os.environ["DZC_INTAKE_BUNDLE_JSON"] = json.dumps(specs)
        def get(Bucket, Key, VersionId):
            self.assertEqual(Bucket, self.config["DZC_S3_BUCKET"])
            self.assertEqual(VersionId, specs[Key.split("/")[-1].split(".")[0]]["version_id"])
            return response(objects[Key], VersionId)
        self.s3.get_object.side_effect = get
        path = "/api/invoices/staged"
        self.assertEqual(self.client.post(path, json={"entity_id": SECOND}).status_code, 403)
        self.sts.get_caller_identity.assert_not_called()
        r = self.client.post(path, json={"entity_id": ENTITY})
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.json()["origin"], "s3")
        self.assertTrue(r.json()["invoices"][0]["bundle"]["matched"])
        self.assertEqual(self.s3.get_object.call_count, 3)
        self.s3.list_objects_v2.assert_not_called()
        result = self.client.post("/api/invoices/import", json={"preview_id": r.json()["preview_id"], "entity_id": ENTITY})
        self.assertEqual(result.json()["uploads"][0]["decision"], "ASK")
        self.assertFalse(result.json()["uploads"][0]["approval_eligible"])
        objects[specs["po"]["key"]] += b" "
        self.assertEqual(self.client.post(path, json={"entity_id": ENTITY}).status_code, 422)
        self.s3.get_object.side_effect = ClientError({"Error": {"Code": "AccessDenied"}}, "GetObject")
        self.assertEqual(self.client.post(path, json={"entity_id": ENTITY}).status_code, 403)

    def test_identity_approval_and_version_enforced(self):
        data = json.dumps(bundle_docs()["invoice"]).encode()
        os.environ["DZC_INTAKE_KEY"] = "raw/invoices/review/" + hashlib.sha256(data).hexdigest() + ".json"
        os.environ["DZC_INTAKE_VERSION_ID"] = "synthetic-1"
        def stage():
            return self.client.post("/api/invoices/staged", json={"entity_id": ENTITY})
        with patch.dict(os.environ, DZC_AWS_READS_APPROVED="false"):
            self.assertEqual(stage().status_code, 403)
        self.sts.get_caller_identity.assert_not_called()
        with patch.object(self.sts, "get_caller_identity", return_value={"Account": "other"}):
            self.assertEqual(stage().status_code, 403)
        self.s3.get_object.assert_not_called()
        self.s3.get_object.return_value = response(data, "wrong")
        self.assertEqual(stage().status_code, 422)
        self.s3.get_object.return_value = response(data, "synthetic-1")
        self.assertEqual(stage().status_code, 200)

    @unittest.skipUnless(pilot.SOURCE.is_file(), "Requires the local synthetic sales pack")
    def test_full_archive_and_pilot_read_through_s3_adapter(self):
        for key, blob, checksum, count in [
            (source.SOURCE_KEY, pilot.SOURCE.read_bytes(), pilot.SOURCE_SHA, 3557),
            (pilot.PILOT_KEY, pilot.project(), source.PILOT_SHA256, 4),
        ]:
            self.discard_snapshot()
            with patch.dict(os.environ, DZC_DATASET_SOURCE="s3", DZC_DATASET_KEY=key,
                            DZC_DATASET_VERSION_ID="fixture-v2", DZC_DATASET_SHA256=checksum):
                self.s3.get_object.return_value = response(blob, "fixture-v2")
                r = self.client.get("/api/shadow/dataset")
                self.assertEqual(r.status_code, 200)
                self.assertEqual((r.json()["files"], r.json()["rows"], r.json()["invoices"]), (count, 2446, 1062))
                self.s3.get_object.assert_called_with(Bucket="synthetic-reviews", Key=key, VersionId="fixture-v2")
                self.assertEqual(len(walkthrough.demo_inputs()["settlements"]), 104)
                with patch.dict(os.environ, DZC_DATASET_VERSION_ID="other"):
                    self.s3.get_object.return_value = response(blob, "fixture-v2")
                    self.assertEqual(self.client.get("/api/shadow/dataset").status_code, 503)

    def test_list_only_dynamo_schema_and_exports(self):
        self.s3.list_objects_v2.side_effect = lambda **kw: {"Prefix": kw["Prefix"], "KeyCount": 1, "Contents": [{"Size": 0}]}
        result = self.client.get("/api/shadow/s3").json()
        self.assertEqual(result["check"], "list_only")
        self.assertEqual(sum(result["sampled_nonempty_objects"].values()), 0)
        def schema(fields):
            return [{"AttributeName": f, "KeyType": k} for f, k in zip(fields, ("HASH", "RANGE"))]
        def describe(TableName):
            fields = integrations.TABLES[TableName[4:]]
            index = ("decision", "updated_at")
            return {"Table": {"TableStatus": "ACTIVE", "KeySchema": schema(fields),
                    "AttributeDefinitions": [{"AttributeName": f, "AttributeType": "S"} for f in fields + index],
                    "GlobalSecondaryIndexes": [{"IndexName": "decision-index", "IndexStatus": "ACTIVE", "KeySchema": schema(index)}]}}
        self.db.describe_table.side_effect = describe
        self.assertEqual(self.client.get("/api/shadow/dynamodb").json()["tables"], 4)
        self.assertEqual(self.db.get_item.call_count, 4)
        for name in integrations.ERP_NAMES:
            raw = json.dumps({"source": name, "currency": "INR",
                "order": {"id": "P", "units": 5, "amount_paise": 500}, "receipts": [{"id": "G", "units": 3}],
                "invoices": [{"id": "I1", "units": 3, "amount_paise": 300}, {"id": "I2", "units": 1, "amount_paise": 100}]}).encode()
            self.s3.get_object.return_value = response(raw, "fixture-version")
            r = self.client.get("/api/shadow/" + name).json()
            self.assertEqual((r["check"], r["outcome"], r["approval_eligible"]), ("s3_export_only", "hold", False))

    def test_native_guardrail_fixture_and_converse_provenance(self):
        runtime = Mock()
        runtime.apply_guardrail.return_value = {"action": "NONE"}
        with patch.object(aws, "get_boto_client", return_value=runtime):
            self.assertTrue(aws.apply_bedrock_guardrail("synthetic", guardrail_id="fixture", guardrail_version="DRAFT")["blocked"])
            runtime.apply_guardrail.assert_not_called()
            self.assertTrue(aws.apply_bedrock_guardrail("synthetic", guardrail_id="fixture", guardrail_version="1")["ok"])
            self.assertEqual(runtime.apply_guardrail.call_args.kwargs["guardrailVersion"], "1")
        runtime.meta.region_name = "us-east-1"
        runtime.meta.endpoint_url = "https://bedrock-runtime.us-east-1.amazonaws.com"
        with self.assertRaises(inference.InferenceUnavailable):
            inference.receipt(runtime, {}, "test")
        record = inference.receipt(runtime, {"ResponseMetadata": {"HTTPStatusCode": 200, "RequestId": "synthetic"},
                        "usage": {"inputTokens": 7, "outputTokens": 2}, "stopReason": "end_turn"}, "test")
        self.assertEqual(record["operation"], "Converse")
