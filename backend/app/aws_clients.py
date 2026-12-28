"""AWS service adapters. Configuration is not proof of a successful request."""
from __future__ import annotations

import hashlib
import json
import os
import re
from functools import lru_cache
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple, Union

import boto3
from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError
from dotenv import load_dotenv

REPO_ROOT = Path(__file__).resolve().parents[2]
load_dotenv(REPO_ROOT / ".env")

DEFAULT_AWS_REGION = "us-east-1"

RBAC_GROUPS: Tuple[str, ...] = (
    "GroupCFO",
    "FinanceController",
    "APOperator",
    "Auditor",
)
PAYMENT_APPROVAL_GROUPS: Tuple[str, ...] = ("GroupCFO", "FinanceController")

_CLIENT_CACHE: Dict[Tuple[str, str], Any] = {}
_RESOURCE_CACHE: Dict[Tuple[str, str], Any] = {}


def get_aws_region() -> str:
    """Return configured AWS region, defaulting to the locked `us-east-1`."""
    configured = (os.getenv("AWS_REGION") or "").strip()
    return configured if configured else DEFAULT_AWS_REGION


def _has_iam_credentials() -> bool:
    """Return True when standard AWS IAM credentials or profile are configured."""
    return bool(
        (os.getenv("AWS_ACCESS_KEY_ID") and os.getenv("AWS_SECRET_ACCESS_KEY"))
        or os.getenv("AWS_PROFILE")
        or os.getenv("AWS_WEB_IDENTITY_TOKEN_FILE")
        or os.getenv("AWS_CONTAINER_CREDENTIALS_RELATIVE_URI")
    )


def _has_bearer_token() -> bool:
    return bool((os.getenv("AWS_BEARER_TOKEN_BEDROCK") or "").strip())


def _bedrock_auth_mode() -> str:
    if _has_bearer_token():
        return "bearer_token"
    if os.getenv("AWS_ACCESS_KEY_ID") and os.getenv("AWS_SECRET_ACCESS_KEY"):
        return "iam_keys"
    if os.getenv("AWS_PROFILE"):
        return "aws_profile"
    if _has_iam_credentials():
        return "workload_identity"
    return "none"


def _has_bedrock_auth() -> bool:
    return _has_bearer_token() or _has_iam_credentials()


def _boto_config(region: str) -> Config:
    return Config(
        region_name=region,
        connect_timeout=4, read_timeout=12, retries={"total_max_attempts": 1},
        ignore_configured_endpoint_urls=True,
    )


def get_boto_client(service_name: str, region: Optional[str] = None) -> Any:
    """Return a cached boto3 client configured for `us-east-1` (or explicit override)."""
    effective_region = region or get_aws_region()
    if effective_region != DEFAULT_AWS_REGION:
        raise ValueError("Only us-east-1 is supported.")
    cache_key = (service_name, effective_region)
    if cache_key not in _CLIENT_CACHE:
        _CLIENT_CACHE[cache_key] = boto3.client(
            service_name,
            region_name=effective_region,
            config=_boto_config(effective_region),
        )
    return _CLIENT_CACHE[cache_key]


def get_boto_resource(service_name: str, region: Optional[str] = None) -> Any:
    """Return a cached boto3 resource configured for `us-east-1` (or explicit override)."""
    effective_region = region or get_aws_region()
    if effective_region != DEFAULT_AWS_REGION:
        raise ValueError("Only us-east-1 is supported.")
    cache_key = (service_name, effective_region)
    if cache_key not in _RESOURCE_CACHE:
        _RESOURCE_CACHE[cache_key] = boto3.resource(
            service_name,
            region_name=effective_region,
            config=_boto_config(effective_region),
        )
    return _RESOURCE_CACHE[cache_key]


def clear_client_cache() -> None:
    """Clear cached boto3 clients/resources (useful in tests or credential rotation)."""
    _CLIENT_CACHE.clear()
    _RESOURCE_CACHE.clear()


def _validate_s3_key(key: str) -> Optional[str]:
    cleaned = (key or "").strip()
    if not cleaned:
        return "S3 object key must not be empty."
    if cleaned.startswith("/") or "\\" in cleaned:
        return "S3 object key must be a relative POSIX key without leading slash."
    if any(part == ".." for part in cleaned.split("/")):
        return "S3 object key must not contain path traversal segments ('..')."
    return None


def get_aws_readiness() -> Dict[str, Any]:
    """Static configuration only. Never attempt authentication or network I/O here."""
    region = get_aws_region()
    locked = region == DEFAULT_AWS_REGION
    iam = _has_iam_credentials()
    bucket = bool(os.getenv("DZC_S3_BUCKET", "").strip())
    pool = bool(os.getenv("COGNITO_USER_POOL_ID") and os.getenv("COGNITO_APP_CLIENT_ID"))
    version = os.getenv("BEDROCK_GUARDRAIL_VERSION", "").strip()
    guard = bool(os.getenv("BEDROCK_GUARDRAIL_ID") and re.fullmatch(r"[1-9][0-9]{0,7}", version))
    storage = os.getenv("DZC_STORAGE_BACKEND", "sqlite").strip().lower()
    present = {
        "bedrock": _has_bedrock_auth(), "s3": iam and bucket,
        "guardrail": guard and _has_bedrock_auth(), "cognito": pool,
        "dynamodb": storage == "dynamodb" and iam, "textract": False,
    }
    services = {
        key: {"live": False, "configured": bool(value and locked),
              "status": "unverified" if value and locked else "incomplete"}
        for key, value in present.items()
    }
    return {"region": region, "region_locked_us_east_1": locked,
            "iam_credentials_present": iam, "bucket_configured": bucket,
            "storage_backend_requested": storage, "live_services": [], "services": services}


def presign_s3_get(
    key: str,
    expires_in: int = 900,
    bucket: Optional[str] = None,
) -> Dict[str, Any]:
    """Generate a short-lived presigned S3 GET URL for invoice or audit viewing."""
    key_error = _validate_s3_key(key)
    if key_error:
        return {"ok": False, "mode": "invalid_input", "reason": key_error, "key": key}

    target_bucket = (bucket or os.getenv("DZC_S3_BUCKET") or "").strip()
    if not target_bucket:
        return {
            "ok": False,
            "mode": "local_fallback",
            "reason": "DZC_S3_BUCKET is not configured.",
            "key": key,
        }
    if not _has_iam_credentials():
        return {
            "ok": False,
            "mode": "local_fallback",
            "reason": "IAM credentials are required to sign S3 URLs.",
            "bucket": target_bucket,
            "key": key,
        }

    ttl = max(60, min(int(expires_in), 3600))
    try:
        client = get_boto_client("s3")
        url = client.generate_presigned_url(
            "get_object",
            Params={"Bucket": target_bucket, "Key": key},
            ExpiresIn=ttl,
        )
        return {
            "ok": True,
            "mode": "live",
            "bucket": target_bucket,
            "key": key,
            "expires_in": ttl,
            "url": url,
        }
    except (BotoCoreError, ClientError) as exc:
        return {
            "ok": False,
            "mode": "error",
            "bucket": target_bucket,
            "key": key,
            "reason": str(exc),
        }


def upload_audit_artifact(
    key: str,
    payload: Union[bytes, str, Dict[str, Any], List[Any]],
    content_type: str = "application/json",
    bucket: Optional[str] = None,
    metadata: Optional[Dict[str, str]] = None,
) -> Dict[str, Any]:
    """Upload an immutable SSE-AES256 audit artifact with SHA-256 checksum to S3."""
    key_error = _validate_s3_key(key)
    if key_error:
        return {"ok": False, "mode": "invalid_input", "reason": key_error, "key": key}

    if isinstance(payload, bytes):
        body = payload
    elif isinstance(payload, str):
        body = payload.encode("utf-8")
    else:
        body = json.dumps(payload, sort_keys=True, separators=(",", ":"), default=str).encode("utf-8")

    sha256_hex = hashlib.sha256(body).hexdigest()
    target_bucket = (bucket or os.getenv("DZC_S3_BUCKET") or "").strip()

    if not target_bucket or not _has_iam_credentials():
        return {
            "ok": False,
            "mode": "local_fallback",
            "reason": "S3 bucket or IAM credentials not configured; artifact not uploaded.",
            "bucket": target_bucket or None,
            "key": key,
            "sha256": sha256_hex,
            "size_bytes": len(body),
        }

    obj_metadata: Dict[str, str] = {"sha256": sha256_hex}
    if metadata:
        for k, v in metadata.items():
            obj_metadata[str(k).lower().replace("_", "-")] = str(v)

    try:
        client = get_boto_client("s3")
        resp = client.put_object(
            Bucket=target_bucket,
            Key=key,
            Body=body,
            ContentType=content_type,
            ServerSideEncryption="AES256",
            Metadata=obj_metadata,
        )
        return {
            "ok": True,
            "mode": "live",
            "bucket": target_bucket,
            "key": key,
            "sha256": sha256_hex,
            "size_bytes": len(body),
            "etag": resp.get("ETag"),
            "version_id": resp.get("VersionId"),
        }
    except (BotoCoreError, ClientError) as exc:
        return {
            "ok": False,
            "mode": "error",
            "bucket": target_bucket,
            "key": key,
            "sha256": sha256_hex,
            "size_bytes": len(body),
            "reason": str(exc),
        }


def apply_bedrock_guardrail(
    text: str,
    source: str = "INPUT",
    guardrail_id: Optional[str] = None,
    guardrail_version: Optional[str] = None,
) -> Dict[str, Any]:
    """Invoke Amazon Bedrock Guardrail (`ApplyGuardrail`) for prompt-attack/PII/topic checks."""
    normalized_source = (source or "INPUT").strip().upper()
    if normalized_source not in ("INPUT", "OUTPUT"):
        return {
            "ok": False,
            "mode": "invalid_input",
            "action": "INVALID_SOURCE",
            "blocked": True,
            "sanitized_text": "",
            "reason": "source must be 'INPUT' or 'OUTPUT'.",
        }

    effective_id = (guardrail_id or os.getenv("BEDROCK_GUARDRAIL_ID") or "").strip()
    effective_version = (
        guardrail_version or os.getenv("BEDROCK_GUARDRAIL_VERSION") or ""
    ).strip()

    if (not effective_id or not re.fullmatch(r"[1-9][0-9]{0,7}", effective_version)
            or not _has_bedrock_auth() or get_aws_region() != DEFAULT_AWS_REGION):
        return {
            "ok": False,
            "mode": "unavailable",
            "action": "NOT_CONFIGURED",
            "blocked": True,
            "sanitized_text": "",
            "assessments": [],
            "guardrail_id": effective_id or None,
            "guardrail_version": effective_version if effective_id else None,
            "reason": "A published guardrail version, region and runtime access are required.",
        }

    t0 = time.perf_counter()
    try:
        client = get_boto_client("bedrock-runtime")
        resp = client.apply_guardrail(
            guardrailIdentifier=effective_id,
            guardrailVersion=effective_version,
            source=normalized_source,
            content=[{"text": {"text": text, **({"qualifiers": ["guard_content"]} if normalized_source == "INPUT" else {})}}],
        )
        latency_ms = int((time.perf_counter() - t0) * 1000)
        action = str(resp.get("action", ""))
        if action not in {"NONE", "GUARDRAIL_INTERVENED"}:
            raise ValueError("Missing guardrail result")
        outputs = resp.get("outputs", [])
        sanitized_text = (
            "\n".join(o.get("text", "") for o in outputs if isinstance(o, dict))
            if outputs
            else (text if action == "NONE" else "")
        )
        return {
            "ok": True,
            "mode": "live",
            "action": action,
            "blocked": action == "GUARDRAIL_INTERVENED",
            "sanitized_text": sanitized_text,
            "assessments": resp.get("assessments", []),
            "guardrail_id": effective_id,
            "guardrail_version": effective_version,
            "latency_ms": latency_ms,
        }
    except (BotoCoreError, ClientError, ValueError, TypeError, AttributeError):
        latency_ms = int((time.perf_counter() - t0) * 1000)
        return {
            "ok": False,
            "mode": "error",
            "action": "ERROR",
            "blocked": True,
            "sanitized_text": "",
            "assessments": [],
            "guardrail_id": effective_id,
            "guardrail_version": effective_version,
            "latency_ms": latency_ms,
            "reason": "Managed guardrail unavailable.",
        }


def _evaluate_group_membership(
    groups: Sequence[str],
    required_groups: Optional[Sequence[str]],
    username: Optional[str],
    mode: str,
) -> Dict[str, Any]:
    group_list = sorted({str(g) for g in groups if g})
    req_list = list(required_groups) if required_groups else []
    if req_list:
        matched = [g for g in req_list if g in group_list]
        authorized = len(matched) > 0
    else:
        matched = list(group_list)
        authorized = True
    return {
        "ok": True,
        "mode": mode,
        "authorized": authorized,
        "username": username,
        "groups": group_list,
        "required_groups": req_list,
        "matched_groups": matched,
        "reason": None if authorized else f"Requires one of {req_list}; user holds {group_list}.",
    }


@lru_cache(maxsize=2)
def _jwks(issuer: str) -> Any:
    from jwt import PyJWKClient
    return PyJWKClient(issuer + "/.well-known/jwks.json", timeout=4)


def _verify_jwt_with_jwks(token: str, pool_id: str, client_id: str, region: str) -> Dict[str, Any]:
    import jwt
    if region != DEFAULT_AWS_REGION or not re.fullmatch(r"us-east-1_[A-Za-z0-9]+", pool_id):
        raise ValueError("Invalid issuer configuration")
    issuer = f"https://cognito-idp.{region}.amazonaws.com/{pool_id}"
    signing_key = _jwks(issuer).get_signing_key_from_jwt(token)
    claims = jwt.decode(
        token, signing_key.key, algorithms=["RS256"], issuer=issuer,
        options={"require": ["exp", "iat", "iss", "sub", "client_id", "token_use"],
                 "verify_aud": False},
    )
    if claims.get("token_use") != "access" or claims.get("client_id") != client_id:
        raise ValueError("Unexpected token type or client")
    return claims


def verify_cognito_groups(token: Optional[str], required_groups: Sequence[str]) -> Dict[str, Any]:
    """Deny on missing configuration, signature/claim failure or unavailable keys."""
    denied = {"ok": False, "authorized": False, "groups": [], "mode": "unverified"}
    pool = os.getenv("COGNITO_USER_POOL_ID", "")
    client = os.getenv("COGNITO_APP_CLIENT_ID", "")
    if not (token and pool and client and required_groups):
        return denied
    try:
        claims = _verify_jwt_with_jwks(token, pool, client, get_aws_region())
        groups = claims.get("cognito:groups")
        if not isinstance(groups, list) or not all(isinstance(g, str) for g in groups):
            return denied
        return _evaluate_group_membership(groups, required_groups, None, "verified_access_token")
    except Exception:
        return denied


def require_app_role() -> None:
    """Confirm the approved runtime identity without assuming roles or changing credentials."""
    expected = os.getenv("DZC_APP_ROLE_ARN", "")
    match = re.fullmatch(r"arn:aws:iam::(\d{12}):role/([\w+=,.@/-]+)", expected)
    if (not match or os.getenv("DZC_AWS_READS_APPROVED") != "true"
            or get_aws_region() != DEFAULT_AWS_REGION or not _has_iam_credentials()):
        raise PermissionError("Approved application role required.")
    identity = get_boto_client("sts").get_caller_identity()
    role_name = match[2].rsplit("/", 1)[-1]
    prefix = f"arn:aws:sts::{match[1]}:assumed-role/{role_name}/"
    if (not role_name or identity.get("Account") != match[1]
            or not identity.get("Arn", "").startswith(prefix) or len(identity["Arn"]) <= len(prefix)):
        raise PermissionError("Unexpected application role.")
