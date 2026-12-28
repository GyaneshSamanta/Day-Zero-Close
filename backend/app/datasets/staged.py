"""Pin one S3 file or three explicitly assigned versioned objects. No listing or writes."""
import hashlib
import json
import os
import re

from botocore.exceptions import BotoCoreError, ClientError
from fastapi import HTTPException

from .. import aws_clients as aws
from ..invoice_import import FORMATS, MAX_BYTES, analyze_bytes, analyze_documents, unique_pairs

ROOT = "raw/invoices/review/"


def _objects():
    raw = os.getenv("DZC_INTAKE_BUNDLE_JSON", "").strip()
    key = os.getenv("DZC_INTAKE_KEY", "")
    if raw:
        if key or os.getenv("DZC_INTAKE_VERSION_ID"):
            raise ValueError()
        specs = json.loads(raw, object_pairs_hook=unique_pairs)
        if not isinstance(specs, dict) or set(specs) != {"invoice", "po", "grn"}:
            raise ValueError()
        folders = set()
        for role, spec in specs.items():
            if not isinstance(spec, dict) or set(spec) != {"key", "version_id", "sha256"}:
                raise ValueError()
            match = re.fullmatch(ROOT + r"([a-zA-Z0-9_-]{1,80})/" + role + r"\.([a-z]{3,4})", spec["key"])
            if not match or match[2] not in FORMATS or not re.fullmatch(r"[0-9a-f]{64}", spec["sha256"]):
                raise ValueError()
            folders.add(match[1])
        if len(folders) != 1:
            raise ValueError()
    else:
        match = re.fullmatch(ROOT + r"([a-f0-9]{64})\.([a-z]{3,4})", key)
        if not match or match[2] not in FORMATS | {"zip"}:
            raise ValueError()
        specs = {"single": {"key": key, "version_id": os.getenv("DZC_INTAKE_VERSION_ID", ""), "sha256": match[1]}}
    for spec in specs.values():
        version = spec["version_id"]
        if not isinstance(version, str) or not version.strip() or version.lower() in ("null", "draft"):
            raise ValueError()
    return specs


def staged_entity():
    try:
        _objects()
    except (TypeError, ValueError, HTTPException):
        return None
    if (not os.getenv("DZC_S3_BUCKET") or os.getenv("DZC_AWS_READS_APPROVED") != "true"
            or not os.getenv("DZC_APP_ROLE_ARN")):
        return None
    return os.getenv("DZC_INTAKE_ENTITY_ID")


def _read(client, spec):
    obj = client.get_object(Bucket=os.environ["DZC_S3_BUCKET"], Key=spec["key"], VersionId=spec["version_id"])
    stream = obj["Body"]
    try:
        if obj.get("VersionId") != spec["version_id"] or not 0 < obj["ContentLength"] <= MAX_BYTES:
            raise HTTPException(422, "Unexpected staged document version or size.")
        data = stream.read(MAX_BYTES + 1)
    finally:
        stream.close()
    if len(data) != obj["ContentLength"] or hashlib.sha256(data).hexdigest() != spec["sha256"]:
        raise HTTPException(422, "Staged document failed checksum validation.")
    return data


def read_for_review(entity):
    if not entity or entity != staged_entity():
        raise HTTPException(403, "No approved invoice for this entity.")
    try:
        specs = _objects()
        aws.require_app_role()
        client = aws.get_boto_client("s3")
        docs = [(role, spec["key"].rsplit(".", 1)[1], _read(client, spec)) for role, spec in specs.items()]
    except PermissionError:
        raise HTTPException(403, "Approved application role required.") from None
    except ClientError as exc:
        code = exc.response.get("Error", {}).get("Code")
        if code in ("AccessDenied", "AccessDeniedException"):
            raise HTTPException(403, "AWS read denied. Verify identity and s3:GetObjectVersion.") from None
        if code in ("NoSuchKey", "NoSuchVersion"):
            raise HTTPException(404, "Staged invoice version not found.") from None
        raise HTTPException(502, "Staged read failed.") from None
    except (KeyError, OSError, BotoCoreError, TypeError, ValueError):
        raise HTTPException(503, "Staged read unavailable.") from None
    if "single" in specs:
        _, fmt, data = docs[0]
        return analyze_bytes(data, fmt, "s3")
    digest = hashlib.sha256()
    for role, fmt, raw in sorted(docs):
        digest.update((role + "." + fmt + ":").encode() + hashlib.sha256(raw).digest())
    return analyze_documents(docs, "folder", "s3", digest.hexdigest())
