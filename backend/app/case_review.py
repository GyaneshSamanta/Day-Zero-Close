"""Append-only review notes and amount corrections. No payment transition exists."""
from __future__ import annotations

from datetime import datetime, timezone
from decimal import Decimal, ROUND_HALF_UP
import json
import os
from typing import Literal, Optional

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field

from . import invoice_import, ledger

CONTROLLER = "FinanceController"
OPERATOR = "APOperator"


class Change(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    entity_id: str = Field(pattern=invoice_import.ENTITY_PATTERN)
    invoice_id: str = Field(pattern=r"^(UPL-[a-f0-9]{32}|LK-INV-[A-Z0-9-]{1,40})$")
    revision: int = Field(ge=0)
    action: Literal["correct", "request", "hold", "proceed"]
    comment: str = Field(min_length=1, max_length=500)
    field: Optional[Literal["subtotal", "tax_total", "printed_total"]] = None
    value: Optional[str] = Field(default=None, max_length=24)


def _amounts(row):
    return {"subtotal": row["subtotal"], "tax_total": row.get("tax_total", row.get("tax_amount")),
            "printed_total": row.get("printed_total", row.get("total_amount"))}


def _state(original, history):
    fields = _amounts(original)
    for event in history:
        if event["action"] == "correct":
            fields[event["field"]] = event["after"]
    subtotal, tax, total = (Decimal(str(x)) for x in fields.values())
    upload = original["invoice_id"].startswith("UPL-")
    issues = []
    if subtotal + tax != total:
        issues.append("Subtotal plus tax differs from total")
    if min(subtotal, tax) < 0 or total <= 0:
        issues.append("Amounts require review")
    if upload:
        gst = original.get("gst_or_tax_id", "")
        if original["currency"] == "INR" and tax > 0 and invoice_import.check_tax_id_format_valid(
                {"currency": "INR", "vendor_tax_id": gst}, {})["triggered"]:
            issues.append("Missing or invalid vendor GSTIN")
        bundle = original.get("bundle")
        if not bundle or not bundle["matched"]:
            issues.append("Missing or mismatched PO and receipt")
        if bundle and total != Decimal(str(original["total_amount"])):
            issues.append("Gross amount changed. Recheck the original bundle.")
        if original["engine"] not in ("CSV parser", "JSON parser"):
            issues.append("Extraction requires independent verification")
    elif original["decision"] != "READY_FOR_PAYMENT" or original["guard_verdict"] != "ALLOW" or not original.get("grn_number"):
        issues.append("Original exception or guard block still requires evidence")
    elif fields != _amounts(original):
        issues.append("Edited amounts require independent PO verification")
    if fields["tax_total"] != _amounts(original)["tax_total"]:
        issues.append("Edited tax requires independent verification")
    converted = (total * Decimal(str(original.get("rate", original.get("fx_rate_to_inr", 1))))).quantize(
        Decimal("0.01"), rounding=ROUND_HALF_UP)
    if abs(converted) > 9999999999999:
        raise HTTPException(422, "Converted total out of range.")
    action = history[-1]["action"] if history else None
    return {"original": _amounts(original), "values": fields, "computed_total": float(subtotal + tax),
            "inr_equivalent": float(converted), "issues": issues, "history": history, "revision": len(history),
            "requested": any(e["action"] == "request" for e in history) and action not in ("hold", "proceed"),
            "closed": action in ("hold", "proceed"), "approval_enabled": False}


def _history(db, key):
    return [json.loads(r[0]) for r in db.execute(
        "SELECT event FROM review_events WHERE entity=? AND invoice=? ORDER BY revision", key)]


def record(change, role, actor, catalog, hosted):
    if role != (OPERATOR if change.action == "request" else CONTROLLER):
        raise HTTPException(403, "This role cannot perform that review action.")
    comment = change.comment.strip()
    if not comment or any(ord(c) < 32 and c != "\n" for c in comment):
        raise HTTPException(422, "Give a review comment.")
    key = (change.entity_id, change.invoice_id)
    with ledger.transaction(hosted) as db:
        existing = db.execute("SELECT original FROM review_cases WHERE entity=? AND invoice=?", key).fetchone()
        history = _history(db, key)
        shared = any(e["action"] == "request" for e in history)
        source = next((r for r in catalog if (r["entity_id"], r["invoice_id"]) == key), None)
        if source is None and not (role == CONTROLLER and shared and existing):
            raise HTTPException(404, "Case unavailable in this workspace.")
        if existing:
            source = json.loads(existing[0])
        else:
            db.execute("INSERT INTO review_cases VALUES(?,?,?)", (*key, json.dumps(source)))
        state = _state(source, history)
        if state["closed"] or change.revision != len(history) or len(history) >= 50:
            raise HTTPException(409, "Review closed, changed or full. Refresh before continuing.")
        event = {"role": role, "actor": actor, "at": datetime.now(timezone.utc).isoformat(),
                 "action": change.action, "comment": comment}
        if change.action == "correct":
            if not change.field or not change.value:
                raise HTTPException(422, "Choose a field and correction.")
            value = invoice_import.number(change.value, source["currency"])
            before = state["values"][change.field]
            if value < 0 or (change.field == "printed_total" and not value) or value == Decimal(str(before)):
                raise HTTPException(422, "Enter a changed, non-negative amount with a positive total.")
            event.update(field=change.field, before=before, after=float(value))
        elif change.field is not None or change.value is not None:
            raise HTTPException(422, "Review actions cannot modify fields.")
        if change.action == "request" and shared:
            raise HTTPException(409, "Controller review already requested.")
        if change.action == "proceed" and state["issues"]:
            raise HTTPException(409, "Unresolved checks prevent proceeding.")
        db.execute("INSERT INTO review_events VALUES(?,?,?,?)", (*key, len(history) + 1, json.dumps(event)))
        return _state(source, history + [event])


def queue(uploads, fixtures, hosted=False, user=None, controller=False):
    """Only an explicit AP request shares a session upload with the entity's Controller."""
    if (hosted and not os.getenv("DZC_DOCUMENT_DB")) or (not hosted and not ledger.DEMO_DB.exists()):
        return {}
    known = {(x["entity_id"], x["invoice_id"]) for x in uploads + fixtures}
    cases = {}
    with ledger.transaction(hosted) as db:
        sql = "SELECT entity,invoice,original FROM review_cases"
        grants = user.entities if user else ()
        if user:
            sql += " WHERE entity IN (" + ",".join("?" for _ in grants) + ")"
        for row in db.execute(sql + " ORDER BY rowid DESC", grants):
            key = (row["entity"], row["invoice"])
            history = _history(db, key)
            if key not in known:
                if not ((controller or (user and user.role == CONTROLLER)) and key[1].startswith("UPL-")
                        and any(e["action"] == "request" for e in history) and history[-1]["action"] not in ("hold", "proceed")):
                    continue
                uploads.append(json.loads(row["original"]))
            cases[key[1]] = _state(json.loads(row["original"]), history)
    return cases
