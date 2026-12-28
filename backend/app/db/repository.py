"""Persistence repositories for Lenskart Day-Zero Close.

Provides a unified interface backed by either:
- `DynamoDBRepository` (auto-selected when `DZC_STORAGE_BACKEND=dynamodb` and IAM creds exist)
- `SQLiteRepository` (real persistent SQLite WAL database at `backend/data/dzc.db`)

Covers all four Plan/human.md tables:
1. `invoices` (`dzc_invoices` with `decision-index` GSI)
2. `po_grn_links` (`dzc_po_grn_links` — powers real `1:N:N` cumulative overbill detection)
3. `audit_log` (`dzc_audit_log` — append-only application trail with SHA-256 hash chain)
4. `vendors` (`dzc_vendors` — 90-day mean/std price baseline + SHA-256 bank hash)
"""
from __future__ import annotations

import abc
import hashlib
import hmac
import json
import os
import re
import sqlite3
import threading
import uuid
from datetime import datetime, timezone
from decimal import Decimal
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple, Union

from boto3.dynamodb.conditions import Attr, Key

try:
    from backend.app.aws_clients import get_aws_readiness, get_aws_region, get_boto_resource
except ImportError:
    from ..aws_clients import get_aws_readiness, get_aws_region, get_boto_resource  # type: ignore[no-redef]

REPO_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_SQLITE_PATH = REPO_ROOT / "backend" / "data" / "dzc.db"

QTY_EPSILON = 1e-6
INR_EPSILON = 0.01
VALID_LINK_DOC_TYPES = ("PO", "GRN", "INVOICE")
_SHA256_RE = re.compile(r"^[0-9a-f]{64}$")
_EVENT_TS_LOCK = threading.Lock()
_LAST_TS_STR = ""
_EVENT_SEQ = 0


def _utc_now_iso() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.%fZ")


def _new_event_ts(explicit_ts: Optional[str] = None) -> str:
    """Return a strictly sortable unique UTC timestamp key for append-only audit rows."""
    global _LAST_TS_STR, _EVENT_SEQ
    base = (explicit_ts or _utc_now_iso()).strip()
    if "#" in base:
        return base
    with _EVENT_TS_LOCK:
        if base == _LAST_TS_STR:
            _EVENT_SEQ += 1
        else:
            _LAST_TS_STR = base
            _EVENT_SEQ = 0
        seq = _EVENT_SEQ
    return f"{base}#{seq:06d}-{uuid.uuid4().hex[:4]}"


def hash_bank_identifier(raw_bank_identifier: str) -> str:
    """Normalize and SHA-256 hash a vendor bank account identifier (never store raw)."""
    normalized = re.sub(r"[^A-Za-z0-9]", "", raw_bank_identifier or "").upper()
    if not normalized:
        raise ValueError("Bank identifier must contain at least one alphanumeric character.")
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()


def _resolve_bank_hash(vendor: Dict[str, Any]) -> str:
    existing = str(vendor.get("bank_account_hash") or "").strip().lower()
    if existing:
        if _SHA256_RE.match(existing):
            return existing
        return hash_bank_identifier(existing)
    for raw_key in ("bank_account_number", "bank_account", "iban"):
        raw_val = vendor.get(raw_key)
        if raw_val:
            return hash_bank_identifier(str(raw_val))
    return ""


def _compute_audit_entry_hash(
    entity_id: str,
    event_ts: str,
    action: str,
    actor: str,
    actor_role: Optional[str],
    decision: Optional[str],
    reason: Optional[str],
    payload: Dict[str, Any],
    prev_hash: str,
) -> str:
    canonical = json.dumps(
        {
            "entity_id": entity_id,
            "event_ts": event_ts,
            "action": action,
            "actor": actor,
            "actor_role": actor_role,
            "decision": decision,
            "reason": reason,
            "payload": payload,
            "prev_hash": prev_hash,
        },
        sort_keys=True,
        separators=(",", ":"),
        default=str,
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _compute_po_cumulative_totals(
    po_number: str,
    links: List[Dict[str, Any]],
) -> Dict[str, Any]:
    """Aggregate 1:N:N PO -> GRN -> Invoice documents and detect overbilling."""
    ordered_qty = 0.0
    ordered_amount_inr = 0.0
    sum_grn_qty = 0.0
    sum_grn_amount_inr = 0.0
    sum_invoiced_qty = 0.0
    sum_invoiced_inr = 0.0

    po_count = 0
    grn_count = 0
    invoice_count = 0

    for doc in links:
        doc_type = str(doc.get("doc_type") or "").upper()
        qty = float(doc.get("qty") or 0.0)
        amount_inr = float(doc.get("amount_inr") or 0.0)
        if doc_type == "PO":
            po_count += 1
            ordered_qty += qty
            ordered_amount_inr += amount_inr
        elif doc_type == "GRN":
            grn_count += 1
            sum_grn_qty += qty
            sum_grn_amount_inr += amount_inr
        elif doc_type == "INVOICE":
            invoice_count += 1
            sum_invoiced_qty += qty
            sum_invoiced_inr += amount_inr

    overbill_reasons: List[str] = []
    if po_count > 0 and sum_invoiced_qty > ordered_qty + QTY_EPSILON:
        overbill_reasons.append("INVOICED_EXCEEDS_PO_QTY")
    if grn_count > 0 and sum_invoiced_qty > sum_grn_qty + QTY_EPSILON:
        overbill_reasons.append("INVOICED_EXCEEDS_GRN_QTY")
    if po_count > 0 and ordered_amount_inr > 0.0 and sum_invoiced_inr > ordered_amount_inr + INR_EPSILON:
        overbill_reasons.append("INVOICED_EXCEEDS_PO_AMOUNT")

    overbilled_qty = 0.0
    if po_count > 0:
        overbilled_qty = max(overbilled_qty, sum_invoiced_qty - ordered_qty)
    if grn_count > 0:
        overbilled_qty = max(overbilled_qty, sum_invoiced_qty - sum_grn_qty)

    overbilled_inr = 0.0
    if po_count > 0 and ordered_amount_inr > 0.0:
        overbilled_inr = max(0.0, sum_invoiced_inr - ordered_amount_inr)

    return {
        "po_number": po_number,
        "ordered_qty": round(ordered_qty, 4),
        "ordered_amount_inr": round(ordered_amount_inr, 2),
        "sum_grn_qty": round(sum_grn_qty, 4),
        "sum_grn_amount_inr": round(sum_grn_amount_inr, 2),
        "sum_invoiced_qty": round(sum_invoiced_qty, 4),
        "sum_invoiced_inr": round(sum_invoiced_inr, 2),
        "overbilled_qty": round(max(0.0, overbilled_qty), 4),
        "overbilled_inr": round(max(0.0, overbilled_inr), 2),
        "overbilled": len(overbill_reasons) > 0,
        "overbill_reasons": overbill_reasons,
        "missing_po": po_count == 0,
        "po_count": po_count,
        "grn_count": grn_count,
        "invoice_count": invoice_count,
        "documents": links,
    }


def _to_dynamo(value: Any) -> Any:
    """Recursively convert Python floats into Decimal for DynamoDB serialization."""
    if isinstance(value, bool):
        return value
    if isinstance(value, float):
        return Decimal(str(value))
    if isinstance(value, dict):
        return {str(k): _to_dynamo(v) for k, v in value.items() if v is not None}
    if isinstance(value, list):
        return [_to_dynamo(v) for v in value]
    return value


def _from_dynamo(value: Any) -> Any:
    """Recursively convert DynamoDB Decimal values back to int/float."""
    if isinstance(value, Decimal):
        if value == value.to_integral_value():
            return int(value)
        return float(value)
    if isinstance(value, dict):
        return {k: _from_dynamo(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_from_dynamo(v) for v in value]
    return value


class DZCRepository(abc.ABC):
    """Abstract persistence interface for Day-Zero Close."""

    backend_name: str = "abstract"

    # --- Invoices ---
    @abc.abstractmethod
    def upsert_invoice(self, invoice: Dict[str, Any]) -> Dict[str, Any]:
        raise NotImplementedError

    @abc.abstractmethod
    def get_invoice(self, invoice_id: str) -> Optional[Dict[str, Any]]:
        raise NotImplementedError

    @abc.abstractmethod
    def list_invoices(
        self,
        decision: Optional[str] = None,
        entity: Optional[str] = None,
        vendor_id: Optional[str] = None,
        limit: int = 100,
    ) -> List[Dict[str, Any]]:
        raise NotImplementedError

    # --- 1:N:N PO-GRN-Invoice links ---
    @abc.abstractmethod
    def upsert_po_grn_link(self, link: Dict[str, Any]) -> Dict[str, Any]:
        raise NotImplementedError

    @abc.abstractmethod
    def list_po_grn_links(self, po_number: str) -> List[Dict[str, Any]]:
        raise NotImplementedError

    def get_po_cumulative_totals(self, po_number: str) -> Dict[str, Any]:
        links = self.list_po_grn_links(po_number)
        return _compute_po_cumulative_totals(po_number, links)

    # --- Append-only Audit Log ---
    @abc.abstractmethod
    def append_audit_event(
        self,
        entity_id: str,
        action: str,
        actor: str,
        actor_role: Optional[str] = None,
        decision: Optional[str] = None,
        reason: Optional[str] = None,
        payload: Optional[Dict[str, Any]] = None,
        event_ts: Optional[str] = None,
    ) -> Dict[str, Any]:
        raise NotImplementedError

    @abc.abstractmethod
    def list_audit_events(
        self,
        entity_id: Optional[str] = None,
        action: Optional[str] = None,
        limit: int = 200,
    ) -> List[Dict[str, Any]]:
        raise NotImplementedError

    def verify_audit_chain(self, entity_id: str) -> Dict[str, Any]:
        """Verify per-entity SHA-256 hash chain integrity for tamper detection."""
        events = list(reversed(self.list_audit_events(entity_id=entity_id, limit=10000)))
        events.sort(key=lambda e: e["event_ts"])
        expected_prev = "GENESIS"
        for idx, ev in enumerate(events):
            if ev.get("prev_hash") != expected_prev:
                return {
                    "ok": False,
                    "entity_id": entity_id,
                    "checked_events": idx + 1,
                    "broken_event_ts": ev.get("event_ts"),
                    "reason": "prev_hash mismatch",
                }
            recomputed = _compute_audit_entry_hash(
                entity_id=ev["entity_id"],
                event_ts=ev["event_ts"],
                action=ev["action"],
                actor=ev["actor"],
                actor_role=ev.get("actor_role"),
                decision=ev.get("decision"),
                reason=ev.get("reason"),
                payload=ev.get("payload") or {},
                prev_hash=expected_prev,
            )
            if not hmac.compare_digest(ev.get("entry_hash", ""), recomputed):
                return {
                    "ok": False,
                    "entity_id": entity_id,
                    "checked_events": idx + 1,
                    "broken_event_ts": ev.get("event_ts"),
                    "reason": "entry_hash mismatch",
                }
            expected_prev = recomputed
        return {
            "ok": True,
            "entity_id": entity_id,
            "checked_events": len(events),
            "head_hash": expected_prev,
        }

    # --- Vendors ---
    @abc.abstractmethod
    def upsert_vendor(self, vendor: Dict[str, Any]) -> Dict[str, Any]:
        raise NotImplementedError

    @abc.abstractmethod
    def get_vendor(self, vendor_id: str) -> Optional[Dict[str, Any]]:
        raise NotImplementedError

    @abc.abstractmethod
    def list_vendors(self, limit: int = 200) -> List[Dict[str, Any]]:
        raise NotImplementedError

    def verify_vendor_bank_hash(self, vendor_id: str, candidate_bank_identifier: str) -> Dict[str, Any]:
        vendor = self.get_vendor(vendor_id)
        if not vendor:
            return {"ok": False, "matched": False, "reason": f"Vendor '{vendor_id}' not found."}
        stored_hash = str(vendor.get("bank_account_hash") or "").lower()
        if not stored_hash:
            return {"ok": False, "matched": False, "reason": "No master bank_account_hash on record."}
        candidate_hash = hash_bank_identifier(candidate_bank_identifier)
        matched = hmac.compare_digest(stored_hash, candidate_hash)
        return {
            "ok": True,
            "matched": matched,
            "vendor_id": vendor_id,
            "stored_hash_prefix": stored_hash[:12],
            "candidate_hash_prefix": candidate_hash[:12],
        }


class SQLiteRepository(DZCRepository):
    """Persistent SQLite WAL implementation (default local production-grade store)."""

    backend_name: str = "sqlite"

    def __init__(self, db_path: Optional[Union[str, Path]] = None) -> None:
        self._is_memory = str(db_path) == ":memory:"
        self.db_path = Path(db_path) if db_path and not self._is_memory else DEFAULT_SQLITE_PATH
        if not self._is_memory:
            self.db_path.parent.mkdir(parents=True, exist_ok=True)
            conn_target = str(self.db_path)
        else:
            conn_target = ":memory:"

        self._lock = threading.RLock()
        self._conn = sqlite3.connect(conn_target, check_same_thread=False)
        self._conn.row_factory = sqlite3.Row
        self._init_schema()

    def _init_schema(self) -> None:
        with self._lock:
            if not self._is_memory:
                self._conn.execute("PRAGMA journal_mode=WAL;")
                self._conn.execute("PRAGMA synchronous=NORMAL;")
            self._conn.execute("PRAGMA foreign_keys=ON;")
            self._conn.execute("PRAGMA busy_timeout=5000;")

            self._conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS invoices (
                    invoice_id   TEXT PRIMARY KEY,
                    po_number    TEXT,
                    vendor_id    TEXT,
                    entity       TEXT,
                    decision     TEXT NOT NULL DEFAULT 'PENDING',
                    currency     TEXT NOT NULL DEFAULT 'INR',
                    amount_inr   REAL NOT NULL DEFAULT 0.0,
                    invoice_date TEXT,
                    updated_at   TEXT NOT NULL,
                    payload_json TEXT NOT NULL DEFAULT '{}'
                );
                CREATE INDEX IF NOT EXISTS idx_invoices_decision_updated
                    ON invoices (decision, updated_at DESC);
                CREATE INDEX IF NOT EXISTS idx_invoices_entity
                    ON invoices (entity);
                CREATE INDEX IF NOT EXISTS idx_invoices_vendor
                    ON invoices (vendor_id);

                CREATE TABLE IF NOT EXISTS po_grn_links (
                    po_number      TEXT NOT NULL,
                    doc_id         TEXT NOT NULL,
                    doc_type       TEXT NOT NULL CHECK (doc_type IN ('PO', 'GRN', 'INVOICE')),
                    qty            REAL NOT NULL DEFAULT 0.0,
                    amount_inr     REAL NOT NULL DEFAULT 0.0,
                    unit_price_inr REAL,
                    vendor_id      TEXT,
                    entity         TEXT,
                    doc_date       TEXT,
                    status         TEXT,
                    metadata_json  TEXT NOT NULL DEFAULT '{}',
                    updated_at     TEXT NOT NULL,
                    PRIMARY KEY (po_number, doc_id)
                );
                CREATE INDEX IF NOT EXISTS idx_po_grn_po_type
                    ON po_grn_links (po_number, doc_type);

                CREATE TABLE IF NOT EXISTS audit_log (
                    entity_id    TEXT NOT NULL,
                    event_ts     TEXT NOT NULL,
                    action       TEXT NOT NULL,
                    actor        TEXT NOT NULL,
                    actor_role   TEXT,
                    decision     TEXT,
                    reason       TEXT,
                    payload_json TEXT NOT NULL DEFAULT '{}',
                    prev_hash    TEXT NOT NULL,
                    entry_hash   TEXT NOT NULL,
                    PRIMARY KEY (entity_id, event_ts)
                );
                CREATE INDEX IF NOT EXISTS idx_audit_action
                    ON audit_log (action, event_ts DESC);

                CREATE TRIGGER IF NOT EXISTS trg_audit_log_no_update
                BEFORE UPDATE ON audit_log
                BEGIN
                    SELECT RAISE(ABORT, 'audit_log is append-only and immutable');
                END;

                CREATE TRIGGER IF NOT EXISTS trg_audit_log_no_delete
                BEFORE DELETE ON audit_log
                BEGIN
                    SELECT RAISE(ABORT, 'audit_log is append-only and immutable');
                END;

                CREATE TABLE IF NOT EXISTS vendors (
                    vendor_id                    TEXT PRIMARY KEY,
                    vendor_name                  TEXT NOT NULL,
                    gstin                        TEXT,
                    country                      TEXT DEFAULT 'IN',
                    currency                     TEXT DEFAULT 'INR',
                    baseline_90d_mean_price_inr  REAL NOT NULL DEFAULT 0.0,
                    baseline_90d_std_price_inr   REAL NOT NULL DEFAULT 0.0,
                    baseline_90d_invoice_count   INTEGER NOT NULL DEFAULT 0,
                    bank_account_hash            TEXT NOT NULL DEFAULT '',
                    ifsc_or_swift                TEXT,
                    risk_score                   REAL NOT NULL DEFAULT 0.0,
                    updated_at                   TEXT NOT NULL,
                    metadata_json                TEXT NOT NULL DEFAULT '{}'
                );
                """
            )
            self._conn.commit()

    def close(self) -> None:
        with self._lock:
            self._conn.close()

    def __enter__(self) -> "SQLiteRepository":
        return self

    def __exit__(self, exc_type: Any, exc: Any, tb: Any) -> None:
        self.close()

    # --- Invoices ---
    @staticmethod
    def _row_to_invoice(row: sqlite3.Row) -> Dict[str, Any]:
        return {
            "invoice_id": row["invoice_id"],
            "po_number": row["po_number"],
            "vendor_id": row["vendor_id"],
            "entity": row["entity"],
            "decision": row["decision"],
            "currency": row["currency"],
            "amount_inr": float(row["amount_inr"]),
            "invoice_date": row["invoice_date"],
            "updated_at": row["updated_at"],
            "payload": json.loads(row["payload_json"] or "{}"),
        }

    def upsert_invoice(self, invoice: Dict[str, Any]) -> Dict[str, Any]:
        invoice_id = str(invoice.get("invoice_id") or "").strip()
        if not invoice_id:
            raise ValueError("invoice_id is required.")
        updated_at = str(invoice.get("updated_at") or _utc_now_iso())
        decision = str(invoice.get("decision") or "PENDING").upper()
        payload = invoice.get("payload") if isinstance(invoice.get("payload"), dict) else {}
        record = {
            "invoice_id": invoice_id,
            "po_number": invoice.get("po_number"),
            "vendor_id": invoice.get("vendor_id"),
            "entity": invoice.get("entity"),
            "decision": decision,
            "currency": str(invoice.get("currency") or "INR"),
            "amount_inr": float(invoice.get("amount_inr") or 0.0),
            "invoice_date": invoice.get("invoice_date"),
            "updated_at": updated_at,
            "payload": payload,
        }
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO invoices (
                    invoice_id, po_number, vendor_id, entity, decision,
                    currency, amount_inr, invoice_date, updated_at, payload_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(invoice_id) DO UPDATE SET
                    po_number    = excluded.po_number,
                    vendor_id    = excluded.vendor_id,
                    entity       = excluded.entity,
                    decision     = excluded.decision,
                    currency     = excluded.currency,
                    amount_inr   = excluded.amount_inr,
                    invoice_date = excluded.invoice_date,
                    updated_at   = excluded.updated_at,
                    payload_json = excluded.payload_json
                """,
                (
                    record["invoice_id"],
                    record["po_number"],
                    record["vendor_id"],
                    record["entity"],
                    record["decision"],
                    record["currency"],
                    record["amount_inr"],
                    record["invoice_date"],
                    record["updated_at"],
                    json.dumps(record["payload"], sort_keys=True, default=str),
                ),
            )
            self._conn.commit()
        return record

    def get_invoice(self, invoice_id: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM invoices WHERE invoice_id = ?",
                (invoice_id,),
            ).fetchone()
        return self._row_to_invoice(row) if row else None

    def list_invoices(
        self,
        decision: Optional[str] = None,
        entity: Optional[str] = None,
        vendor_id: Optional[str] = None,
        limit: int = 100,
    ) -> List[Dict[str, Any]]:
        clauses: List[str] = []
        params: List[Any] = []
        if decision:
            clauses.append("decision = ?")
            params.append(decision.upper())
        if entity:
            clauses.append("entity = ?")
            params.append(entity)
        if vendor_id:
            clauses.append("vendor_id = ?")
            params.append(vendor_id)
        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        params.append(max(1, min(int(limit), 1000)))
        sql = f"SELECT * FROM invoices {where_sql} ORDER BY updated_at DESC LIMIT ?"
        with self._lock:
            rows = self._conn.execute(sql, params).fetchall()
        return [self._row_to_invoice(r) for r in rows]

    # --- 1:N:N PO-GRN-Invoice links ---
    @staticmethod
    def _row_to_link(row: sqlite3.Row) -> Dict[str, Any]:
        return {
            "po_number": row["po_number"],
            "doc_id": row["doc_id"],
            "doc_type": row["doc_type"],
            "qty": float(row["qty"]),
            "amount_inr": float(row["amount_inr"]),
            "unit_price_inr": float(row["unit_price_inr"]) if row["unit_price_inr"] is not None else None,
            "vendor_id": row["vendor_id"],
            "entity": row["entity"],
            "doc_date": row["doc_date"],
            "status": row["status"],
            "metadata": json.loads(row["metadata_json"] or "{}"),
            "updated_at": row["updated_at"],
        }

    def upsert_po_grn_link(self, link: Dict[str, Any]) -> Dict[str, Any]:
        po_number = str(link.get("po_number") or "").strip()
        doc_id = str(link.get("doc_id") or "").strip()
        doc_type = str(link.get("doc_type") or "").strip().upper()
        if not po_number or not doc_id:
            raise ValueError("po_number and doc_id are required.")
        if doc_type not in VALID_LINK_DOC_TYPES:
            raise ValueError(f"doc_type must be one of {VALID_LINK_DOC_TYPES}.")

        updated_at = str(link.get("updated_at") or _utc_now_iso())
        metadata = link.get("metadata") if isinstance(link.get("metadata"), dict) else {}
        unit_price = link.get("unit_price_inr")
        record = {
            "po_number": po_number,
            "doc_id": doc_id,
            "doc_type": doc_type,
            "qty": float(link.get("qty") or 0.0),
            "amount_inr": float(link.get("amount_inr") or 0.0),
            "unit_price_inr": float(unit_price) if unit_price is not None else None,
            "vendor_id": link.get("vendor_id"),
            "entity": link.get("entity"),
            "doc_date": link.get("doc_date"),
            "status": link.get("status"),
            "metadata": metadata,
            "updated_at": updated_at,
        }
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO po_grn_links (
                    po_number, doc_id, doc_type, qty, amount_inr, unit_price_inr,
                    vendor_id, entity, doc_date, status, metadata_json, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(po_number, doc_id) DO UPDATE SET
                    doc_type       = excluded.doc_type,
                    qty            = excluded.qty,
                    amount_inr     = excluded.amount_inr,
                    unit_price_inr = excluded.unit_price_inr,
                    vendor_id      = excluded.vendor_id,
                    entity         = excluded.entity,
                    doc_date       = excluded.doc_date,
                    status         = excluded.status,
                    metadata_json  = excluded.metadata_json,
                    updated_at     = excluded.updated_at
                """,
                (
                    record["po_number"],
                    record["doc_id"],
                    record["doc_type"],
                    record["qty"],
                    record["amount_inr"],
                    record["unit_price_inr"],
                    record["vendor_id"],
                    record["entity"],
                    record["doc_date"],
                    record["status"],
                    json.dumps(record["metadata"], sort_keys=True, default=str),
                    record["updated_at"],
                ),
            )
            self._conn.commit()
        return record

    def list_po_grn_links(self, po_number: str) -> List[Dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM po_grn_links WHERE po_number = ? ORDER BY doc_type ASC, doc_id ASC",
                (po_number,),
            ).fetchall()
        return [self._row_to_link(r) for r in rows]

    def get_po_cumulative_totals(self, po_number: str) -> Dict[str, Any]:
        # Real SQL aggregation for 1:N:N PO-GRN-Invoice cumulative math + full doc lineage
        with self._lock:
            agg_rows = self._conn.execute(
                """
                SELECT doc_type,
                       COUNT(*) AS doc_count,
                       COALESCE(SUM(qty), 0.0) AS total_qty,
                       COALESCE(SUM(amount_inr), 0.0) AS total_amount_inr
                FROM po_grn_links
                WHERE po_number = ?
                GROUP BY doc_type
                """,
                (po_number,),
            ).fetchall()
            doc_rows = self._conn.execute(
                "SELECT * FROM po_grn_links WHERE po_number = ? ORDER BY doc_type ASC, doc_id ASC",
                (po_number,),
            ).fetchall()

        links = [self._row_to_link(r) for r in doc_rows]
        buckets: Dict[str, Tuple[int, float, float]] = {
            r["doc_type"]: (int(r["doc_count"]), float(r["total_qty"]), float(r["total_amount_inr"]))
            for r in agg_rows
        }
        po_count, ordered_qty, ordered_amount_inr = buckets.get("PO", (0, 0.0, 0.0))
        grn_count, sum_grn_qty, sum_grn_amount_inr = buckets.get("GRN", (0, 0.0, 0.0))
        invoice_count, sum_invoiced_qty, sum_invoiced_inr = buckets.get("INVOICE", (0, 0.0, 0.0))

        overbill_reasons: List[str] = []
        if po_count > 0 and sum_invoiced_qty > ordered_qty + QTY_EPSILON:
            overbill_reasons.append("INVOICED_EXCEEDS_PO_QTY")
        if grn_count > 0 and sum_invoiced_qty > sum_grn_qty + QTY_EPSILON:
            overbill_reasons.append("INVOICED_EXCEEDS_GRN_QTY")
        if po_count > 0 and ordered_amount_inr > 0.0 and sum_invoiced_inr > ordered_amount_inr + INR_EPSILON:
            overbill_reasons.append("INVOICED_EXCEEDS_PO_AMOUNT")

        overbilled_qty = 0.0
        if po_count > 0:
            overbilled_qty = max(overbilled_qty, sum_invoiced_qty - ordered_qty)
        if grn_count > 0:
            overbilled_qty = max(overbilled_qty, sum_invoiced_qty - sum_grn_qty)
        overbilled_inr = (
            max(0.0, sum_invoiced_inr - ordered_amount_inr)
            if po_count > 0 and ordered_amount_inr > 0.0
            else 0.0
        )

        return {
            "po_number": po_number,
            "ordered_qty": round(ordered_qty, 4),
            "ordered_amount_inr": round(ordered_amount_inr, 2),
            "sum_grn_qty": round(sum_grn_qty, 4),
            "sum_grn_amount_inr": round(sum_grn_amount_inr, 2),
            "sum_invoiced_qty": round(sum_invoiced_qty, 4),
            "sum_invoiced_inr": round(sum_invoiced_inr, 2),
            "overbilled_qty": round(max(0.0, overbilled_qty), 4),
            "overbilled_inr": round(max(0.0, overbilled_inr), 2),
            "overbilled": len(overbill_reasons) > 0,
            "overbill_reasons": overbill_reasons,
            "missing_po": po_count == 0,
            "po_count": po_count,
            "grn_count": grn_count,
            "invoice_count": invoice_count,
            "documents": links,
        }

    # --- Append-only Audit Log ---
    @staticmethod
    def _row_to_audit(row: sqlite3.Row) -> Dict[str, Any]:
        return {
            "entity_id": row["entity_id"],
            "event_ts": row["event_ts"],
            "action": row["action"],
            "actor": row["actor"],
            "actor_role": row["actor_role"],
            "decision": row["decision"],
            "reason": row["reason"],
            "payload": json.loads(row["payload_json"] or "{}"),
            "prev_hash": row["prev_hash"],
            "entry_hash": row["entry_hash"],
        }

    def append_audit_event(
        self,
        entity_id: str,
        action: str,
        actor: str,
        actor_role: Optional[str] = None,
        decision: Optional[str] = None,
        reason: Optional[str] = None,
        payload: Optional[Dict[str, Any]] = None,
        event_ts: Optional[str] = None,
    ) -> Dict[str, Any]:
        clean_entity = str(entity_id or "").strip()
        clean_action = str(action or "").strip().upper()
        clean_actor = str(actor or "").strip()
        if not clean_entity or not clean_action or not clean_actor:
            raise ValueError("entity_id, action, and actor are required for audit_log.")

        ts = _new_event_ts(event_ts)
        safe_payload = payload if isinstance(payload, dict) else {}

        with self._lock:
            prev_row = self._conn.execute(
                "SELECT entry_hash FROM audit_log WHERE entity_id = ? ORDER BY event_ts DESC LIMIT 1",
                (clean_entity,),
            ).fetchone()
            prev_hash = str(prev_row["entry_hash"]) if prev_row else "GENESIS"
            entry_hash = _compute_audit_entry_hash(
                entity_id=clean_entity,
                event_ts=ts,
                action=clean_action,
                actor=clean_actor,
                actor_role=actor_role,
                decision=decision,
                reason=reason,
                payload=safe_payload,
                prev_hash=prev_hash,
            )
            self._conn.execute(
                """
                INSERT INTO audit_log (
                    entity_id, event_ts, action, actor, actor_role,
                    decision, reason, payload_json, prev_hash, entry_hash
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    clean_entity,
                    ts,
                    clean_action,
                    clean_actor,
                    actor_role,
                    decision,
                    reason,
                    json.dumps(safe_payload, sort_keys=True, default=str),
                    prev_hash,
                    entry_hash,
                ),
            )
            self._conn.commit()

        return {
            "entity_id": clean_entity,
            "event_ts": ts,
            "action": clean_action,
            "actor": clean_actor,
            "actor_role": actor_role,
            "decision": decision,
            "reason": reason,
            "payload": safe_payload,
            "prev_hash": prev_hash,
            "entry_hash": entry_hash,
        }

    def list_audit_events(
        self,
        entity_id: Optional[str] = None,
        action: Optional[str] = None,
        limit: int = 200,
    ) -> List[Dict[str, Any]]:
        clauses: List[str] = []
        params: List[Any] = []
        if entity_id:
            clauses.append("entity_id = ?")
            params.append(entity_id)
        if action:
            clauses.append("action = ?")
            params.append(action.upper())
        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        params.append(max(1, min(int(limit), 10000)))
        sql = f"SELECT * FROM audit_log {where_sql} ORDER BY event_ts DESC LIMIT ?"
        with self._lock:
            rows = self._conn.execute(sql, params).fetchall()
        return [self._row_to_audit(r) for r in rows]

    # --- Vendors ---
    @staticmethod
    def _row_to_vendor(row: sqlite3.Row) -> Dict[str, Any]:
        return {
            "vendor_id": row["vendor_id"],
            "vendor_name": row["vendor_name"],
            "gstin": row["gstin"],
            "country": row["country"],
            "currency": row["currency"],
            "baseline_90d_mean_price_inr": float(row["baseline_90d_mean_price_inr"]),
            "baseline_90d_std_price_inr": float(row["baseline_90d_std_price_inr"]),
            "baseline_90d_invoice_count": int(row["baseline_90d_invoice_count"]),
            "bank_account_hash": row["bank_account_hash"],
            "ifsc_or_swift": row["ifsc_or_swift"],
            "risk_score": float(row["risk_score"]),
            "updated_at": row["updated_at"],
            "metadata": json.loads(row["metadata_json"] or "{}"),
        }

    def upsert_vendor(self, vendor: Dict[str, Any]) -> Dict[str, Any]:
        vendor_id = str(vendor.get("vendor_id") or "").strip()
        vendor_name = str(vendor.get("vendor_name") or "").strip()
        if not vendor_id or not vendor_name:
            raise ValueError("vendor_id and vendor_name are required.")
        bank_hash = _resolve_bank_hash(vendor)
        updated_at = str(vendor.get("updated_at") or _utc_now_iso())
        metadata = vendor.get("metadata") if isinstance(vendor.get("metadata"), dict) else {}
        record = {
            "vendor_id": vendor_id,
            "vendor_name": vendor_name,
            "gstin": vendor.get("gstin"),
            "country": str(vendor.get("country") or "IN"),
            "currency": str(vendor.get("currency") or "INR"),
            "baseline_90d_mean_price_inr": float(vendor.get("baseline_90d_mean_price_inr") or 0.0),
            "baseline_90d_std_price_inr": float(vendor.get("baseline_90d_std_price_inr") or 0.0),
            "baseline_90d_invoice_count": int(vendor.get("baseline_90d_invoice_count") or 0),
            "bank_account_hash": bank_hash,
            "ifsc_or_swift": vendor.get("ifsc_or_swift"),
            "risk_score": float(vendor.get("risk_score") or 0.0),
            "updated_at": updated_at,
            "metadata": metadata,
        }
        with self._lock:
            self._conn.execute(
                """
                INSERT INTO vendors (
                    vendor_id, vendor_name, gstin, country, currency,
                    baseline_90d_mean_price_inr, baseline_90d_std_price_inr,
                    baseline_90d_invoice_count, bank_account_hash, ifsc_or_swift,
                    risk_score, updated_at, metadata_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(vendor_id) DO UPDATE SET
                    vendor_name                 = excluded.vendor_name,
                    gstin                       = excluded.gstin,
                    country                     = excluded.country,
                    currency                    = excluded.currency,
                    baseline_90d_mean_price_inr = excluded.baseline_90d_mean_price_inr,
                    baseline_90d_std_price_inr  = excluded.baseline_90d_std_price_inr,
                    baseline_90d_invoice_count  = excluded.baseline_90d_invoice_count,
                    bank_account_hash           = excluded.bank_account_hash,
                    ifsc_or_swift               = excluded.ifsc_or_swift,
                    risk_score                  = excluded.risk_score,
                    updated_at                  = excluded.updated_at,
                    metadata_json               = excluded.metadata_json
                """,
                (
                    record["vendor_id"],
                    record["vendor_name"],
                    record["gstin"],
                    record["country"],
                    record["currency"],
                    record["baseline_90d_mean_price_inr"],
                    record["baseline_90d_std_price_inr"],
                    record["baseline_90d_invoice_count"],
                    record["bank_account_hash"],
                    record["ifsc_or_swift"],
                    record["risk_score"],
                    record["updated_at"],
                    json.dumps(record["metadata"], sort_keys=True, default=str),
                ),
            )
            self._conn.commit()
        return record

    def get_vendor(self, vendor_id: str) -> Optional[Dict[str, Any]]:
        with self._lock:
            row = self._conn.execute(
                "SELECT * FROM vendors WHERE vendor_id = ?",
                (vendor_id,),
            ).fetchone()
        return self._row_to_vendor(row) if row else None

    def list_vendors(self, limit: int = 200) -> List[Dict[str, Any]]:
        with self._lock:
            rows = self._conn.execute(
                "SELECT * FROM vendors ORDER BY vendor_id ASC LIMIT ?",
                (max(1, min(int(limit), 1000)),),
            ).fetchall()
        return [self._row_to_vendor(r) for r in rows]


class DynamoDBRepository(DZCRepository):
    """Amazon DynamoDB On-Demand implementation (matches infra/main.tf tables)."""

    backend_name: str = "dynamodb"

    def __init__(
        self,
        prefix: Optional[str] = None,
        region: Optional[str] = None,
        dynamodb_resource: Any = None,
    ) -> None:
        self.prefix = (prefix or os.getenv("DZC_DYNAMO_PREFIX") or "dzc_").strip() or "dzc_"
        self.region = region or get_aws_region()
        self._ddb = dynamodb_resource or get_boto_resource("dynamodb", region=self.region)

        self._invoices = self._ddb.Table(f"{self.prefix}invoices")
        self._links = self._ddb.Table(f"{self.prefix}po_grn_links")
        self._audit = self._ddb.Table(f"{self.prefix}audit_log")
        self._vendors = self._ddb.Table(f"{self.prefix}vendors")

    # --- Invoices ---
    def upsert_invoice(self, invoice: Dict[str, Any]) -> Dict[str, Any]:
        invoice_id = str(invoice.get("invoice_id") or "").strip()
        if not invoice_id:
            raise ValueError("invoice_id is required.")
        record = {
            "invoice_id": invoice_id,
            "po_number": invoice.get("po_number"),
            "vendor_id": invoice.get("vendor_id"),
            "entity": invoice.get("entity"),
            "decision": str(invoice.get("decision") or "PENDING").upper(),
            "currency": str(invoice.get("currency") or "INR"),
            "amount_inr": float(invoice.get("amount_inr") or 0.0),
            "invoice_date": invoice.get("invoice_date"),
            "updated_at": str(invoice.get("updated_at") or _utc_now_iso()),
            "payload": invoice.get("payload") if isinstance(invoice.get("payload"), dict) else {},
        }
        self._invoices.put_item(Item=_to_dynamo(record))
        return record

    def get_invoice(self, invoice_id: str) -> Optional[Dict[str, Any]]:
        resp = self._invoices.get_item(Key={"invoice_id": invoice_id})
        item = resp.get("Item")
        return _from_dynamo(item) if item else None

    def list_invoices(
        self,
        decision: Optional[str] = None,
        entity: Optional[str] = None,
        vendor_id: Optional[str] = None,
        limit: int = 100,
    ) -> List[Dict[str, Any]]:
        capped = max(1, min(int(limit), 1000))
        filter_expr: Any = None
        if entity:
            filter_expr = Attr("entity").eq(entity)
        if vendor_id:
            cond = Attr("vendor_id").eq(vendor_id)
            filter_expr = cond if filter_expr is None else (filter_expr & cond)

        items: List[Dict[str, Any]] = []
        last_key: Optional[Dict[str, Any]] = None
        while len(items) < capped:
            remaining = capped - len(items)
            if decision:
                kwargs: Dict[str, Any] = {
                    "IndexName": "decision-index",
                    "KeyConditionExpression": Key("decision").eq(decision.upper()),
                    "ScanIndexForward": False,
                    "Limit": remaining,
                }
                if filter_expr is not None:
                    kwargs["FilterExpression"] = filter_expr
                if last_key:
                    kwargs["ExclusiveStartKey"] = last_key
                resp = self._invoices.query(**kwargs)
            else:
                kwargs = {"Limit": remaining}
                if filter_expr is not None:
                    kwargs["FilterExpression"] = filter_expr
                if last_key:
                    kwargs["ExclusiveStartKey"] = last_key
                resp = self._invoices.scan(**kwargs)

            items.extend(_from_dynamo(i) for i in resp.get("Items", []))
            last_key = resp.get("LastEvaluatedKey")
            if not last_key:
                break

        items.sort(key=lambda x: str(x.get("updated_at") or ""), reverse=True)
        return items[:capped]

    # --- 1:N:N PO-GRN-Invoice links ---
    def upsert_po_grn_link(self, link: Dict[str, Any]) -> Dict[str, Any]:
        po_number = str(link.get("po_number") or "").strip()
        doc_id = str(link.get("doc_id") or "").strip()
        doc_type = str(link.get("doc_type") or "").strip().upper()
        if not po_number or not doc_id:
            raise ValueError("po_number and doc_id are required.")
        if doc_type not in VALID_LINK_DOC_TYPES:
            raise ValueError(f"doc_type must be one of {VALID_LINK_DOC_TYPES}.")
        unit_price = link.get("unit_price_inr")
        record = {
            "po_number": po_number,
            "doc_id": doc_id,
            "doc_type": doc_type,
            "qty": float(link.get("qty") or 0.0),
            "amount_inr": float(link.get("amount_inr") or 0.0),
            "unit_price_inr": float(unit_price) if unit_price is not None else None,
            "vendor_id": link.get("vendor_id"),
            "entity": link.get("entity"),
            "doc_date": link.get("doc_date"),
            "status": link.get("status"),
            "metadata": link.get("metadata") if isinstance(link.get("metadata"), dict) else {},
            "updated_at": str(link.get("updated_at") or _utc_now_iso()),
        }
        self._links.put_item(Item=_to_dynamo(record))
        return record

    def list_po_grn_links(self, po_number: str) -> List[Dict[str, Any]]:
        items: List[Dict[str, Any]] = []
        last_key: Optional[Dict[str, Any]] = None
        while True:
            kwargs: Dict[str, Any] = {
                "KeyConditionExpression": Key("po_number").eq(po_number),
            }
            if last_key:
                kwargs["ExclusiveStartKey"] = last_key
            resp = self._links.query(**kwargs)
            items.extend(_from_dynamo(i) for i in resp.get("Items", []))
            last_key = resp.get("LastEvaluatedKey")
            if not last_key:
                break
        items.sort(key=lambda d: (str(d.get("doc_type") or ""), str(d.get("doc_id") or "")))
        return items

    # --- Append-only Audit Log ---
    def append_audit_event(
        self,
        entity_id: str,
        action: str,
        actor: str,
        actor_role: Optional[str] = None,
        decision: Optional[str] = None,
        reason: Optional[str] = None,
        payload: Optional[Dict[str, Any]] = None,
        event_ts: Optional[str] = None,
    ) -> Dict[str, Any]:
        clean_entity = str(entity_id or "").strip()
        clean_action = str(action or "").strip().upper()
        clean_actor = str(actor or "").strip()
        if not clean_entity or not clean_action or not clean_actor:
            raise ValueError("entity_id, action, and actor are required for audit_log.")

        ts = _new_event_ts(event_ts)
        safe_payload = payload if isinstance(payload, dict) else {}

        latest = self._audit.query(
            KeyConditionExpression=Key("entity_id").eq(clean_entity),
            ScanIndexForward=False,
            Limit=1,
        ).get("Items", [])
        prev_hash = str(latest[0].get("entry_hash")) if latest else "GENESIS"
        entry_hash = _compute_audit_entry_hash(
            entity_id=clean_entity,
            event_ts=ts,
            action=clean_action,
            actor=clean_actor,
            actor_role=actor_role,
            decision=decision,
            reason=reason,
            payload=safe_payload,
            prev_hash=prev_hash,
        )
        record = {
            "entity_id": clean_entity,
            "event_ts": ts,
            "action": clean_action,
            "actor": clean_actor,
            "actor_role": actor_role,
            "decision": decision,
            "reason": reason,
            "payload": safe_payload,
            "prev_hash": prev_hash,
            "entry_hash": entry_hash,
        }
        # Append-only guard: refuse overwriting an existing (entity_id, event_ts) item.
        self._audit.put_item(
            Item=_to_dynamo(record),
            ConditionExpression="attribute_not_exists(entity_id) AND attribute_not_exists(event_ts)",
        )
        return record

    def list_audit_events(
        self,
        entity_id: Optional[str] = None,
        action: Optional[str] = None,
        limit: int = 200,
    ) -> List[Dict[str, Any]]:
        capped = max(1, min(int(limit), 10000))
        items: List[Dict[str, Any]] = []
        last_key: Optional[Dict[str, Any]] = None
        filter_expr = Attr("action").eq(action.upper()) if action else None

        while len(items) < capped:
            remaining = capped - len(items)
            if entity_id:
                kwargs: Dict[str, Any] = {
                    "KeyConditionExpression": Key("entity_id").eq(entity_id),
                    "ScanIndexForward": False,
                    "Limit": remaining,
                }
                if filter_expr is not None:
                    kwargs["FilterExpression"] = filter_expr
                if last_key:
                    kwargs["ExclusiveStartKey"] = last_key
                resp = self._audit.query(**kwargs)
            else:
                kwargs = {"Limit": remaining}
                if filter_expr is not None:
                    kwargs["FilterExpression"] = filter_expr
                if last_key:
                    kwargs["ExclusiveStartKey"] = last_key
                resp = self._audit.scan(**kwargs)

            items.extend(_from_dynamo(i) for i in resp.get("Items", []))
            last_key = resp.get("LastEvaluatedKey")
            if not last_key:
                break

        items.sort(key=lambda e: str(e.get("event_ts") or ""), reverse=True)
        return items[:capped]

    # --- Vendors ---
    def upsert_vendor(self, vendor: Dict[str, Any]) -> Dict[str, Any]:
        vendor_id = str(vendor.get("vendor_id") or "").strip()
        vendor_name = str(vendor.get("vendor_name") or "").strip()
        if not vendor_id or not vendor_name:
            raise ValueError("vendor_id and vendor_name are required.")
        record = {
            "vendor_id": vendor_id,
            "vendor_name": vendor_name,
            "gstin": vendor.get("gstin"),
            "country": str(vendor.get("country") or "IN"),
            "currency": str(vendor.get("currency") or "INR"),
            "baseline_90d_mean_price_inr": float(vendor.get("baseline_90d_mean_price_inr") or 0.0),
            "baseline_90d_std_price_inr": float(vendor.get("baseline_90d_std_price_inr") or 0.0),
            "baseline_90d_invoice_count": int(vendor.get("baseline_90d_invoice_count") or 0),
            "bank_account_hash": _resolve_bank_hash(vendor),
            "ifsc_or_swift": vendor.get("ifsc_or_swift"),
            "risk_score": float(vendor.get("risk_score") or 0.0),
            "updated_at": str(vendor.get("updated_at") or _utc_now_iso()),
            "metadata": vendor.get("metadata") if isinstance(vendor.get("metadata"), dict) else {},
        }
        self._vendors.put_item(Item=_to_dynamo(record))
        return record

    def get_vendor(self, vendor_id: str) -> Optional[Dict[str, Any]]:
        resp = self._vendors.get_item(Key={"vendor_id": vendor_id})
        item = resp.get("Item")
        return _from_dynamo(item) if item else None

    def list_vendors(self, limit: int = 200) -> List[Dict[str, Any]]:
        capped = max(1, min(int(limit), 1000))
        items: List[Dict[str, Any]] = []
        last_key: Optional[Dict[str, Any]] = None
        while len(items) < capped:
            kwargs: Dict[str, Any] = {"Limit": capped - len(items)}
            if last_key:
                kwargs["ExclusiveStartKey"] = last_key
            resp = self._vendors.scan(**kwargs)
            items.extend(_from_dynamo(i) for i in resp.get("Items", []))
            last_key = resp.get("LastEvaluatedKey")
            if not last_key:
                break
        items.sort(key=lambda v: str(v.get("vendor_id") or ""))
        return items[:capped]


def get_repository(sqlite_path: Optional[Union[str, Path]] = None) -> DZCRepository:
    """Explicit selections never silently cross the local/cloud boundary."""
    readiness = get_aws_readiness()
    requested = readiness["storage_backend_requested"]
    if requested == "sqlite":
        return SQLiteRepository(db_path=sqlite_path)
    if requested == "dynamodb" and readiness["services"]["dynamodb"]["configured"]:
        return DynamoDBRepository(region=readiness["region"])
    raise RuntimeError("Requested storage is unavailable.")
