"""Strict structured document contract and deterministic, whole-invoice reservations."""
from __future__ import annotations

import json
from collections import defaultdict
from typing import Annotated, Literal, Optional

from pydantic import BaseModel, ConfigDict, Field, ValidationError, model_validator

from .invoice_import import ENTITY_PATTERN

MAX_BYTES = 256 * 1024
ID = Annotated[str, Field(pattern=r"^[A-Z0-9][A-Z0-9_-]{0,63}$")]
Amount = Annotated[int, Field(gt=0, le=10**14)]


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class Request(Strict):
    entity_id: str = Field(pattern=ENTITY_PATTERN)
    action: Literal["invoice", "po", "grn", "list", "sync"]
    po_number: Optional[ID] = None
    format: str = Field(default="", max_length=32)
    data: str = Field(default="", max_length=350000)


class Line(Strict):
    line_id: ID
    po_line_id: Optional[ID] = None
    sku: ID
    quantity: int = Field(gt=0, le=10**9)
    amount_minor: Optional[Amount] = None


class Document(Strict):
    kind: Literal["po", "grn", "invoice"]
    extraction: Literal["structured"]
    entity_id: str = Field(pattern=ENTITY_PATTERN)
    document_id: ID
    po_number: ID
    vendor_id: ID
    currency: str = Field(pattern=r"^[A-Z]{3}$")
    total_minor: Optional[Amount] = None
    lines: list[Line] = Field(min_length=1, max_length=100)

    @model_validator(mode="after")
    def coherent(self):
        if self.kind == "po" and self.document_id != self.po_number:
            raise ValueError("PO number must equal PO document ID.")
        if len({line.line_id for line in self.lines}) != len(self.lines):
            raise ValueError("Duplicate line ID.")
        for line in self.lines:
            if (line.po_line_id is None) != (self.kind == "po"):
                raise ValueError("Only PO lines omit the PO line reference.")
            if (line.amount_minor is None) != (self.kind == "grn"):
                raise ValueError("Amounts are required only for POs and invoices.")
        if self.kind == "grn":
            if self.total_minor is not None:
                raise ValueError("Receipt must be quantity only.")
        elif self.total_minor != sum(line.amount_minor for line in self.lines):
            raise ValueError("Total differs from line amounts.")
        self.lines.sort(key=lambda line: line.line_id)
        return self


def _unique(pairs):
    obj = dict(pairs)
    if len(obj) != len(pairs):
        raise ValueError()
    return obj


def parse(raw, fmt, kind, entity, po=None):
    if fmt != "json":
        return None, "Unsupported file or OCR input. Verify the original and provide structured JSON."
    try:
        values = json.loads(raw.decode("utf-8-sig"), object_pairs_hook=_unique)
        if isinstance(values, dict) and values.get("extraction") != "structured":
            return None, "Unverified extraction. OCR requires manual review."
        doc = Document.model_validate(values)
    except ValidationError as exc:
        error = exc.errors(include_input=False, include_url=False)[0]
        if error["type"] == "value_error":
            return None, error["msg"].removeprefix("Value error, ")
        loc = ".".join(str(x) for x in error["loc"] if isinstance(x, int) or x in
                       set(Line.model_fields) | set(Document.model_fields))
        return None, "Invalid or missing field. Check " + (loc or "the JSON schema") + "."
    except (ValueError, RecursionError):
        return None, "Invalid JSON or duplicate field name."
    if doc.entity_id != entity or doc.kind != kind or (po and po != doc.po_number):
        return None, "Entity, document role or PO reference differs from the intake location."
    return doc, ""


def allocate(records, blocked=""):
    """records are (database ID, Document) in immutable first-seen order for ONE entity/PO."""
    orders = [doc for _, doc in records if doc.kind == "po"]
    if blocked or len(orders) != 1:
        reason = blocked or "Missing or ambiguous purchase order."
        return {key: reason for key, _ in records}, []
    order = orders[0]
    lines = {line.line_id: line for line in order.lines}
    reasons = {}
    receipts = defaultdict(list)
    received = defaultdict(int)
    billed = defaultdict(int)
    allocations = []

    for kind in ("po", "grn", "invoice"):
        for key, doc in records:
            if doc.kind != kind:
                continue
            reasons[key] = ""
            if kind == "po":
                continue
            if (doc.vendor_id, doc.currency) != (order.vendor_id, order.currency):
                reasons[key] = "Vendor or currency differs from PO."
                continue
            demand = defaultdict(int)
            for line in doc.lines:
                ref = line.po_line_id
                item = lines.get(ref)
                demand[ref] += line.quantity
                if not item or line.sku != item.sku:
                    reasons[key] = f"{line.line_id} references an unknown PO line or different SKU."
                elif kind == "grn":
                    if received[ref] + demand[ref] > item.quantity:
                        reasons[key] = f"{ref} receipts exceed ordered quantity."
                elif line.amount_minor * item.quantity != item.amount_minor * line.quantity:
                    reasons[key] = f"{ref} invoice price differs from PO."
                elif billed[ref] + demand[ref] > item.quantity:
                    reasons[key] = f"{ref} cumulative billing exceeds PO quantity."
                elif billed[ref] + demand[ref] > received[ref]:
                    reasons[key] = f"{ref} insufficient unallocated receipts."
                if reasons[key]:
                    break
            if reasons[key]:
                continue  # No partial consumption of a held document.
            for line in doc.lines:
                ref = line.po_line_id
                if kind == "grn":
                    receipts[ref].append([key, line.line_id, line.quantity])
                    received[ref] += line.quantity
                    continue
                billed[ref] += line.quantity
                remaining = line.quantity
                for receipt in receipts[ref]:
                    take = min(remaining, receipt[2])
                    if take:
                        allocations.append((key, line.line_id, receipt[0], receipt[1], ref, take))
                        receipt[2] -= take
                        remaining -= take
                    if not remaining:
                        break
                assert remaining == 0
    return reasons, allocations
