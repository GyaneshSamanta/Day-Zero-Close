"""Cognito access tokens and explicit entity grants for the private review service."""
from __future__ import annotations

from dataclasses import dataclass
import hashlib
import json
import os
import re
import time

from fastapi import Header, HTTPException

from . import aws_clients as aws
from .invoice_import import ENTITY_PATTERN

ROLES = {
    "APOperator": "AP Operator", "FinanceController": "Finance Controller (Manager)",
    "GroupCFO": "Group CFO (Owner)", "Auditor": "Group Auditor (Viewer)",
}


@dataclass(frozen=True)
class Reviewer:
    session_key: str
    role: str
    entities: tuple
    expires: int
    actor: str = ""

    def require_entity(self, entity_id, *, intake=False):
        if entity_id not in self.entities or (intake and self.role == "Auditor"):
            raise HTTPException(403, "This action requires an authorized entity and role.")


def reviewer(authorization: str = Header(default="")) -> Reviewer:
    if (os.getenv("DZC_HOSTED") != "true" or os.getenv("DZC_DEMO_AUTH", "false").lower() != "false"
            or os.getenv("DZC_ALLOW_INFERENCE", "false").lower() != "false"):
        raise HTTPException(503, "Hosted review configuration unavailable.")
    if not authorization.startswith("Bearer ") or not 8 < len(authorization) <= 8192:
        raise HTTPException(401, "Cognito sign-in required.")
    pool = os.getenv("COGNITO_USER_POOL_ID", "")
    client = os.getenv("COGNITO_APP_CLIENT_ID", "")
    if not pool or not client or aws.get_aws_region() != "us-east-1":
        raise HTTPException(503, "Cognito configuration unavailable.")
    token = authorization[7:]
    try:
        claims = aws._verify_jwt_with_jwks(token, pool, client, aws.get_aws_region())
        subject = claims["sub"]
        if (not isinstance(subject, str) or not subject or type(claims["exp"]) is not int
                or claims["exp"] <= time.time() or "openid" not in claims.get("scope", "").split()):
            raise ValueError()
    except Exception:
        raise HTTPException(401, "Access token could not be verified.") from None
    groups = claims.get("cognito:groups", [])
    if not isinstance(groups, list) or not all(isinstance(item, str) for item in groups):
        raise HTTPException(403, "Review group required.")
    roles = set(groups).intersection(ROLES)
    if len(roles) != 1:
        raise HTTPException(403, "Exactly one review role is required.")
    try:
        grants = json.loads(os.getenv("DZC_ENTITY_GRANTS_JSON", "{}")).get(subject, [])
        if not isinstance(grants, list) or not all(
            isinstance(item, str) and re.fullmatch(ENTITY_PATTERN, item) for item in grants
        ):
            raise ValueError()
    except (ValueError, TypeError, AttributeError):
        raise HTTPException(503, "Invalid entity grant configuration.") from None
    if not grants:
        raise HTTPException(403, "No entity assignment.")
    return Reviewer(hashlib.sha256(token.encode()).hexdigest(), roles.pop(), tuple(sorted(set(grants))), claims["exp"],
                    hashlib.sha256(subject.encode()).hexdigest())
