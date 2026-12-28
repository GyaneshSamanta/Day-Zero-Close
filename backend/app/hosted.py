"""Private, single-replica invoice review API. Never mounts the demo router."""
from __future__ import annotations

from dataclasses import dataclass, field
from threading import Lock
import time
from typing import Any

from fastapi import Depends, FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field

from . import documents, ledger, case_review
from . import invoice_import as intake
from .datasets import staged
from .hosted_auth import Reviewer, reviewer, ROLES
from .integrations import shadow

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.include_router(shadow)


@dataclass
class IntakeSession:
    expires: int
    preview: Any = None
    uploads: list = field(default_factory=list)
    lock: Any = field(default_factory=Lock)


# Token digest and authorized entity form the entire session namespace.
_sessions: dict = {}
_lock = Lock()


def session_for(user, entity):
    user.require_entity(entity, intake=True)
    key = (user.session_key, entity)
    with _lock:
        now = time.time()
        for old in [k for k, s in _sessions.items() if s.expires <= now]:
            del _sessions[old]
        if key not in _sessions and len(_sessions) >= 512:
            raise HTTPException(429, "Review service at capacity.")
        return _sessions.setdefault(key, IntakeSession(user.expires))


@app.middleware("http")
async def private_responses(request: Request, call_next):
    if request.method == "POST":
        size = request.headers.get("content-length", "")
        if not size.isdigit() or len(size) > 7 or int(size) > 4300000:
            return JSONResponse({"detail": "Request exceeds the intake limit."}, status_code=413)
        if request.headers.get("content-type", "").split(";")[0] != "application/json":
            return JSONResponse({"detail": "JSON required."}, status_code=415)
    result = await call_next(request)
    result.headers["Cache-Control"] = "private, no-store"
    result.headers["X-Content-Type-Options"] = "nosniff"
    return result


@app.exception_handler(RequestValidationError)
async def validation_error(request, exc):
    # Never echo a document, bearer token or raw validation inputs.
    return JSONResponse({"detail": "Invalid invoice request or entity."}, status_code=422)


@app.get("/health")
def health():
    # Internal container / load balancer liveness only. Never bridged to the browser.
    return {"status": "ok"}


@app.get("/api/auth/session")
def current(user: Reviewer = Depends(reviewer)):
    entity = staged.staged_entity()
    return {"auth_method": "SSO", "name": "Cognito reviewer", "role": ROLES[user.role],
            "username": "reviewer", "email": "", "entity_ids": user.entities,
            "entity_scope": ", ".join(user.entities), "can_release_payments": False,
            "can_lock_close": False, "inference_enabled": False, "can_upload": user.role != "Auditor",
            "staged_entity": entity if entity in user.entities and user.role != "Auditor" else None}


@app.post("/api/auth/logout")
def logout(user: Reviewer = Depends(reviewer)):
    with _lock:
        for key in [k for k in _sessions if k[0] == user.session_key]:
            del _sessions[key]
    return {"ok": True}


@app.get("/api/invoices")
def invoices(user: Reviewer = Depends(reviewer)):
    with _lock:
        uploads = [row for (token, entity), session in _sessions.items()
                   if token == user.session_key and entity in user.entities and session.expires > time.time()
                   for row in session.uploads if row["entity_id"] == entity]
    # No historical fixtures or inferred assignments in hosted entity queues.
    cases = case_review.queue(uploads, [], hosted=True, user=user)
    return {"review_cases": cases, "uploads": uploads, "invoices": [], "demo_approvals": {}, "lenskart_real_count": 0,
            "persistence": "session_memory", "approval_enabled": False}


class ScopedFile(intake.FileInput):
    entity_id: str = Field(pattern=intake.ENTITY_PATTERN)


class StagedRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    entity_id: str = Field(pattern=intake.ENTITY_PATTERN)


@app.post("/api/invoices/case")
def review_case(payload: case_review.Change, user: Reviewer = Depends(reviewer)):
    session = session_for(user, payload.entity_id)
    with session.lock:
        return case_review.record(payload, user.role, user.actor, session.uploads, True)


@app.post("/api/invoices/match")
def match_documents(payload: documents.Request, user: Reviewer = Depends(reviewer)):
    user.require_entity(payload.entity_id, intake=True)
    return ledger.run(payload, hosted=True)


@app.post("/api/invoices/preview")
def preview(payload: ScopedFile, user: Reviewer = Depends(reviewer)):
    return intake.preview(payload, session_for(user, payload.entity_id))


@app.post("/api/invoices/staged")
def preview_staged(payload: StagedRequest, user: Reviewer = Depends(reviewer)):
    session = session_for(user, payload.entity_id)
    return intake.save_preview(staged.read_for_review(payload.entity_id), session)


@app.post("/api/invoices/import")
def confirm(payload: intake.Confirm, user: Reviewer = Depends(reviewer)):
    result = intake.confirm(payload, session_for(user, payload.entity_id))
    return {**result, "persistence": "session_memory"}
