"""Opt-in, single-process localhost demo. Never grants a production identity."""
from __future__ import annotations

import os
import secrets
import time
from dataclasses import dataclass, field
from threading import Lock
from typing import Any, Dict, Literal

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict

from . import inference
from .features.engineer import RBAC_CAN_RELEASE

COOKIE = "dzc_demo"
TTL = 4 * 60 * 60
router = APIRouter(prefix="/api/auth")
_lock = Lock()


@dataclass
class DemoSession:
    user: Dict[str, Any]
    expires: float
    audit_scope: str = field(default_factory=lambda: "demo-" + secrets.token_hex(12))
    preview: Any = None
    uploads: list = field(default_factory=list)
    approvals: Dict[str, str] = field(default_factory=dict)
    lock: Any = field(default_factory=Lock)


_sessions: Dict[str, DemoSession] = {}


def _local_only(request: Request) -> None:
    if os.getenv("DZC_DEMO_AUTH", "").lower() != "true" or os.getenv("DZC_HOSTED") == "true":
        raise HTTPException(403, "Local demo mode is disabled.")
    local = {"127.0.0.1", "::1", "localhost"}
    if not request.client or request.client.host not in local or request.url.hostname not in local:
        raise HTTPException(403, "The demo is available on localhost only.")
    origin = request.headers.get("origin")
    if origin and origin not in {"http://localhost:3000", "http://127.0.0.1:3000"}:
        raise HTTPException(403, "Use the local app.")


def require_session(request: Request) -> DemoSession:
    _local_only(request)
    with _lock:
        session = _sessions.get(request.cookies.get(COOKIE, ""))
        if not session or session.expires <= time.monotonic():
            raise HTTPException(401, "Open a local demo session first.")
        return session


class DemoLogin(BaseModel):
    model_config = ConfigDict(extra="forbid")
    profile: Literal["controller", "operator"]


@router.post("/login")
def login(payload: DemoLogin, request: Request, response: Response) -> Dict[str, Any]:
    _local_only(request)
    role = "Finance Controller (Manager)" if payload.profile == "controller" else "AP Operator"
    user = {
        "inference_enabled": inference.enabled(),
        "live_fields_enabled": inference.enabled(fields=True),
        "username": payload.profile, "role": role,
        "name": "Demo Controller" if payload.profile == "controller" else "Demo Operator",
        "email": f"{payload.profile}@demo.invalid", "auth_method": "DEMO",
        "can_release_payments": role in RBAC_CAN_RELEASE,
        "can_lock_close": role in RBAC_CAN_RELEASE, "entity_scope": "All 38 entities",
    }
    token = secrets.token_urlsafe(32)
    now = time.monotonic()
    with _lock:
        for key in [k for k, s in _sessions.items() if s.expires <= now]:
            del _sessions[key]
        _sessions.pop(request.cookies.get(COOKIE, ""), None)
        if len(_sessions) >= 128:
            raise HTTPException(429, "Local demo is at capacity.")
        _sessions[token] = DemoSession(user, now + TTL)
    response.set_cookie(COOKIE, token, max_age=TTL, httponly=True, samesite="strict", path="/")
    response.headers["Cache-Control"] = "no-store"
    return user


@router.get("/session")
def current(response: Response, session: DemoSession = Depends(require_session)) -> Dict[str, Any]:
    response.headers["Cache-Control"] = "no-store"
    return session.user


@router.post("/logout")
def logout(request: Request, response: Response) -> Dict[str, bool]:
    _local_only(request)
    with _lock:
        _sessions.pop(request.cookies.get(COOKIE, ""), None)
    response.delete_cookie(COOKIE, path="/", httponly=True, samesite="strict")
    return {"ok": True}
