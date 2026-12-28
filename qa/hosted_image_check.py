"""Feed a synthetic invoice bundle to a local, network-disabled image using stdin.

The running hosted service remains unchanged. Cognito, STS and S3 in this separate
test process return fixtures. The document readers and HTTP application are real.
"""
import base64
import hashlib
import io
import json
import os
import sys
import time
from unittest.mock import Mock, patch
from zipfile import ZipFile

from fastapi.testclient import TestClient
from backend.app import hosted, aws_clients

blob = sys.stdin.buffer.read()
config = {
    "COGNITO_USER_POOL_ID": "us-east-1_Offline", "COGNITO_APP_CLIENT_ID": "syntheticclient",
    "DZC_ENTITY_GRANTS_JSON": '{"synthetic-sub":["LK-IN-01"]}',
    "DZC_INTAKE_ENTITY_ID": "LK-IN-01", "DZC_S3_BUCKET": "synthetic-reviews",
    "DZC_AWS_READS_APPROVED": "true", "DZC_APP_ROLE_ARN": "arn:aws:iam::000000000000:role/fixture",
}
docs = {}
versions = {}
with ZipFile(io.BytesIO(blob)) as z:
    for name in z.namelist():
        if name.endswith("/"):
            continue
        basename = name.split("/")[-1]
        role = basename.split(".")[0]
        key = "raw/invoices/review/fixture/" + basename
        docs[key] = z.read(name)
        versions[role] = {"key": key, "version_id": "fixture-1", "sha256": hashlib.sha256(docs[key]).hexdigest()}
config["DZC_INTAKE_BUNDLE_JSON"] = json.dumps(versions)
sts = Mock(spec=["get_caller_identity"])
sts.get_caller_identity.return_value = {"Account": "000000000000", "Arn": "arn:aws:sts::000000000000:assumed-role/fixture/task"}
s3 = Mock(spec=["get_object"])


def get(Bucket, Key, VersionId):
    assert Bucket == "synthetic-reviews" and VersionId == "fixture-1"
    return {"Body": io.BytesIO(docs[Key]), "ContentLength": len(docs[Key]), "VersionId": VersionId}


s3.get_object.side_effect = get
claims = {"sub": "synthetic-sub", "scope": "openid", "exp": int(time.time()) + 600, "cognito:groups": ["APOperator"]}
with TestClient(hosted.app) as client:
    assert client.get("/health").json() == {"status": "ok"}
    assert client.get("/api/auth/session").status_code == 401
    assert client.post("/api/auth/login", json={}).status_code == 404
    assert client.post("/api/demo/approve", json={}).status_code == 404
    client.headers["Authorization"] = "Bearer offline-marker"
    with (patch.dict(os.environ, config),
          patch.object(aws_clients, "_verify_jwt_with_jwks", return_value=claims),
          patch.object(aws_clients, "_has_iam_credentials", return_value=True),
          patch.object(aws_clients, "get_boto_client", side_effect=lambda name: {"s3": s3, "sts": sts}[name])):
        assert client.get("/api/auth/session").json()["can_release_payments"] is False
        body = {"format": "zip", "data": base64.b64encode(blob).decode()}
        assert client.post("/api/invoices/preview", json={**body, "entity_id": "LK-IN-02"}).status_code == 403
        for origin in ("browser", "s3"):
            response = (client.post("/api/invoices/preview", json={**body, "entity_id": "LK-IN-01"})
                        if origin == "browser" else client.post("/api/invoices/staged", json={"entity_id": "LK-IN-01"}))
            assert response.status_code == 200, response.status_code
            result = response.json()
            assert result["origin"] == origin
            row = result["invoices"][0]
            assert row["bundle"]["sources"]["invoice"]["engine"] == "PDF text"
            assert row["decision"] == sys.argv[1] and not row["approval_eligible"]
            assert client.post("/api/invoices/import", json={
                "entity_id": "LK-IN-01", "preview_id": result["preview_id"]}).status_code == 200
            assert len(client.get("/api/invoices").json()["uploads"]) == 1
            assert client.post("/api/auth/logout", json={}).status_code == 200
            assert not client.get("/api/invoices").json()["uploads"]
            print("Offline container test passed", origin, sys.argv[1], "approved=False")
        assert s3.get_object.call_count == 3
