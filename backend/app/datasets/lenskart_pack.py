"""Read-only loader over Lenskart's 0-Day Close synthetic dataset zip.

Reads the selected local or approved S3 archive
via Python's ``zipfile`` module without extracting or mutating any files.
"""
from __future__ import annotations

import csv
import io
import os
import zipfile
from . import source
from collections import Counter, OrderedDict
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

REPO_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_ZIP_FILENAME = "lenskart-0-day-close-2026-07-to-2026-12 (1).zip"
ZIP_INNER_PREFIX = "lenskart-0-day-close-2026-07-to-2026-12/"

DOMAIN_ORDER: List[str] = [
    "pg",
    "oms",
    "bank",
    "cod",
    "cms_pos",
    "cogs",
    "sales_report",
    "insurance",
    "mdr",
    "franchise",
]

_DOMAIN_META: Dict[str, Dict[str, str]] = {
    "pg": {
        "label": "pg/ (8 Gateways)",
        "source_system": "CRED, Easebuzz, PayU, PhonePe, Pine Labs, Plural, Razorpay, Razorpay POS",
        "join_key": "payment_txn_id + settlement_ref",
        "notes": "8 distinct schemas; 20 MDR fee/cycle rules",
        "status": "ACTIVE",
    },
    "oms": {
        "label": "oms/ (Order, Pay, Refund)",
        "source_system": "Juno OMS (JSON columns)",
        "join_key": "order_id",
        "notes": "Order lifecycle, payment attempts & refunds",
        "status": "ACTIVE",
    },
    "bank": {
        "label": "bank/mt940/",
        "source_system": "MT940 (.TXT + .swt1)",
        "join_key": "narration + value_date",
        "notes": "3 accounts; 1 bank credit settles many txns",
        "status": "LATE_FILE_GUARD",
    },
    "cod": {
        "label": "cod/ (4 Couriers + FSR)",
        "source_system": "Velocity, BlueDart, Shadowfax, Delhivery",
        "join_key": "AWB + order_id",
        "notes": "T+2 to T+6 lag + holiday roll + ₹1.00 tol",
        "status": "ACTIVE",
    },
    "cms_pos": {
        "label": "cms_pos/",
        "source_system": "Store Cash & Franchise Wallet",
        "join_key": "facility + business_date",
        "notes": "Cash pickups, missing credit uploads, wallet",
        "status": "READY",
    },
    "cogs": {
        "label": "cogs/",
        "source_system": "Barcode & Facility Roll-up",
        "join_key": "barcode / pid / facility",
        "notes": "Monthly facility roll-ups (e.g. HKW2)",
        "status": "ACTIVE",
    },
    "sales_report": {
        "label": "sales_report/",
        "source_system": "MS Dynamics NAV / 365 (nav_channel)",
        "join_key": "display_order_code + magento_item_id",
        "notes": "Daily ERP invoice & return partitions (Jul 2026 – Jan 2027 snapshot)",
        "status": "ACTIVE",
    },
    "insurance": {
        "label": "insurance/",
        "source_system": "MediBuddy, Visit Health, Vision Sure",
        "join_key": "order_id + vendor",
        "notes": "15% flat & 9–12% commission slabs",
        "status": "READY",
    },
    "mdr": {
        "label": "mdr/",
        "source_system": "Commercial Rules & Bank Holidays",
        "join_key": "rule_id + effective_from",
        "notes": "PayU CARD: 1.85% T+2 → 1.70% T+1 (Oct 1)",
        "status": "ACTIVE",
    },
    "franchise": {
        "label": "franchise/",
        "source_system": "FOFO Store Master & Margins",
        "join_key": "fld_brand + facility",
        "notes": "aqualens 18%, hooper 30%, etc.",
        "status": "ACTIVE",
    },
}

_feed_summary_cache: Optional[Tuple[Tuple[str, float, int], Dict[str, Any]]] = None
_invoices_cache: Dict[tuple, Dict[str, Any]] = {}


def get_zip_path() -> Optional[Path]:
    mode = source.source_mode()
    if mode == "s3":
        return source.s3_snapshot()
    if mode != "local":
        raise source.SourceUnavailable("Unknown dataset source.")
    path = Path(os.getenv("LENSKART_ZIP_PATH") or REPO_ROOT / "Invoice-Datasets" / DEFAULT_ZIP_FILENAME)
    return path if path.is_file() else None


def is_zip_available() -> bool:
    mode = source.source_mode()
    if mode == "s3":
        return source.has_snapshot()
    return mode == "local" and get_zip_path() is not None


def _safe_float(value: Optional[str]) -> float:
    if value is None or value == "":
        return 0.0
    try:
        parsed = float(value)
        return parsed if parsed == parsed else 0.0  # guard NaN
    except (TypeError, ValueError):
        return 0.0


def _detect_zip_prefix(zf: zipfile.ZipFile) -> str:
    for name in zf.namelist():
        if name.endswith("/README.md") or "/sales_report/" in name:
            if name.startswith(ZIP_INNER_PREFIX):
                return ZIP_INNER_PREFIX
            parts = name.split("/")
            if len(parts) > 1:
                return parts[0] + "/"
    return ""


def _read_csv_from_zip(zf: zipfile.ZipFile, member: str) -> List[Dict[str, str]]:
    try:
        raw = zf.read(member).decode("utf-8", errors="replace")
    except KeyError:
        return []
    reader = csv.DictReader(io.StringIO(raw))
    rows: List[Dict[str, str]] = []
    for row in reader:
        cleaned = {(k or "").strip(): (v or "").strip() for k, v in row.items() if k is not None}
        rows.append(cleaned)
    return rows


def _format_cadence(remit_days: str) -> str:
    raw = (remit_days or "").strip().upper()
    if raw == "DAILY":
        return "Daily"
    day_names = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]
    parts = [p.strip() for p in raw.split(",") if p.strip()]
    labels: List[str] = []
    for part in parts:
        if part.isdigit() and 0 <= int(part) < 7:
            labels.append(day_names[int(part)])
        else:
            labels.append(part)
    return " / ".join(labels) if labels else raw


def get_feed_summary() -> Dict[str, Any]:
    """Return exact file counts across all 10 Lenskart domains plus COD & MDR rules."""
    global _feed_summary_cache
    zip_path = get_zip_path()
    if zip_path is None:
        return {
            "available": False,
            "zip_filename": DEFAULT_ZIP_FILENAME,
            "period": "Jul 2026 – Dec 2026",
            "snapshot_date": "2027-01-31",
            "total_files": 0,
            "uncompressed_gb": 0.0,
            "domain_counts": {d: 0 for d in DOMAIN_ORDER},
            "feeds": [],
            "cod_partner_rules": [],
            "cod_partner_rules_raw": [],
            "pg_mdr_sample_rules": [],
            "pg_commercials_raw": [],
            "synthetic_note": "Dataset zip not found in Invoice-Datasets/",
        }

    stat = zip_path.stat()
    cache_key = (str(zip_path), stat.st_mtime, stat.st_size)
    if _feed_summary_cache is not None and _feed_summary_cache[0] == cache_key:
        return _feed_summary_cache[1]

    domain_counts: Counter[str] = Counter()
    total_files = 0
    total_uncompressed_bytes = 0
    readme_present = False
    dec_partitions = 0

    with zipfile.ZipFile(zip_path, "r") as zf:
        prefix = _detect_zip_prefix(zf)
        for info in zf.infolist():
            name = info.filename
            if name.endswith("/"):
                continue
            total_files += 1
            total_uncompressed_bytes += info.file_size
            rel = name[len(prefix) :] if prefix and name.startswith(prefix) else name
            if rel == "README.md":
                readme_present = True
                continue
            top = rel.split("/", 1)[0]
            if top in _DOMAIN_META:
                domain_counts[top] += 1
            if top == "sales_report" and "date_partition=2026-12-" in rel:
                dec_partitions += 1

        cod_raw = _read_csv_from_zip(zf, f"{prefix}cod/partner_rules.csv")
        mdr_raw = _read_csv_from_zip(zf, f"{prefix}mdr/pg_commercials.csv")

    cod_sample = [
        {
            "partner": r.get("partner", ""),
            "lag": f"T+{r.get('lag_days', '')}",
            "cadence": _format_cadence(r.get("remit_days", "")),
            "tolerance": f"₹{r.get('tolerance', '1.00')}",
            "amount_col": r.get("amount_column", ""),
            "awb_col": r.get("awb_column", ""),
            "holiday_roll": r.get("holiday_roll", ""),
        }
        for r in cod_raw
    ]

    mdr_sample_rows = [
        r for r in mdr_raw if r.get("provider") == "PayU"
    ] or mdr_raw[:6]
    pg_mdr_sample = [
        {
            "rule_id": r.get("rule_id", ""),
            "provider": r.get("provider", ""),
            "mode": r.get("payment_mode", ""),
            "rate": f"{_safe_float(r.get('value')):.2f}%",
            "tax_rate": f"{_safe_float(r.get('tax_rate')):.0f}%",
            "cycle": r.get("settlement_cycle", ""),
            "effective": r.get("effective_from", ""),
            "effective_to": r.get("effective_to", ""),
        }
        for r in mdr_sample_rows
    ]

    feeds = [
        {
            "key": domain,
            "domain": _DOMAIN_META[domain]["label"],
            "files": int(domain_counts.get(domain, 0)),
            "source_system": _DOMAIN_META[domain]["source_system"],
            "join_key": _DOMAIN_META[domain]["join_key"],
            "notes": _DOMAIN_META[domain]["notes"],
            "status": _DOMAIN_META[domain]["status"],
        }
        for domain in DOMAIN_ORDER
    ]

    ordered_counts: Dict[str, int] = {d: int(domain_counts.get(d, 0)) for d in DOMAIN_ORDER}
    summary: Dict[str, Any] = {
        "available": True,
        "zip_filename": zip_path.name,
        "dataset_source": source.source_mode(),
        "period": "Jul 2026 – Dec 2026",
        "snapshot_date": "2027-01-31",
        "total_files": total_files,
        "domain_file_total": sum(ordered_counts.values()),
        "readme_present": readme_present,
        "uncompressed_gb": round(total_uncompressed_bytes / (1024 ** 3), 2),
        "dec_2026_partitions": dec_partitions,
        "mdr_rules_count": len(mdr_raw),
        "cod_partners_count": len(cod_raw),
        "domain_counts": ordered_counts,
        "feeds": feeds,
        "cod_partner_rules": cod_sample,
        "cod_partner_rules_raw": cod_raw,
        "pg_mdr_sample_rules": pg_mdr_sample,
        "pg_commercials_raw": mdr_raw,
        "synthetic_note": "100% synthetic pack (no real customer, store or bank PII)",
    }
    _feed_summary_cache = (cache_key, summary)
    return summary


def _build_invoice_record(inv_no: str, rows: List[Dict[str, str]], day: str) -> Dict[str, Any]:
    h = rows[0]
    subtotal = round(sum(_safe_float(r.get("sales_without_tax")) for r in rows), 2)
    cgst = round(sum(_safe_float(r.get("cgst")) for r in rows), 2)
    sgst = round(sum(_safe_float(r.get("sgst")) for r in rows), 2)
    igst = round(sum(_safe_float(r.get("igst")) for r in rows), 2)
    tax_total = round(cgst + sgst + igst, 2)
    grand_total = round(sum(_safe_float(r.get("grand_total")) for r in rows), 2)
    computed_total = round(subtotal + tax_total, 2)
    delta = round(abs(computed_total - grand_total), 2)
    total_qty = sum((_safe_float(r.get("qty")) or 1.0) for r in rows)

    unique_grns: List[str] = list(
        OrderedDict.fromkeys(r.get("grn_number", "") for r in rows if r.get("grn_number"))
    )
    has_grn = len(unique_grns) > 0
    is_return = any(
        (r.get("sale_order_item_status", "").upper() == "RETURNED")
        or (r.get("remark_raw", "").strip().lower() == "return")
        or (inv_no.upper().startswith("RI"))
        or (_safe_float(r.get("grand_total")) < 0)
        for r in rows
    )

    nav_channel = h.get("nav_channel") or "WebDTC"
    facility_code = h.get("facility_code") or "HKW2"
    display_order_code = h.get("display_order_code") or ""
    bill_from_gst = h.get("bill_from_gst") or "08HACKW0002A1Z5"
    bill_to_gst = h.get("bill_to_gst") or ""
    inv_date = (h.get("invoice_date") or day)[:10]
    brand = h.get("brand") or "Lenskart"
    city = h.get("city") or ""
    state = h.get("state") or ""
    payment_gateway = h.get("payment_gateway") or ""
    payment_method = h.get("payment_method") or "PREPAID"
    sourcing_vendor = h.get("sourcing_vendor_name") or ""

    decision = "READY_FOR_PAYMENT"
    category = "CLEAN"
    severity = "LOW"
    guard_verdict = "ALLOW"
    diagnosis = (
        f"Synthetic sales match on {nav_channel} order {display_order_code} "
        f"({city}, {state}). Math Δ ₹{delta:.2f}."
    )

    if not has_grn:
        decision = "ASK"
        category = "MISSING_GRN"
        severity = "MEDIUM"
        guard_verdict = "BLOCK"
        diagnosis = (
            f"No GRN recorded yet for facility {facility_code} "
            f"(order {display_order_code}). Request warehouse confirmation."
        )
    elif delta > 1.0:
        decision = "HOLD"
        category = "TAX_OR_TOTAL_MATH_ERROR"
        severity = "HIGH"
        guard_verdict = "BLOCK"
        diagnosis = (
            f"Computed ₹{computed_total:,.2f} vs printed ₹{grand_total:,.2f} "
            f"(Δ ₹{delta:.2f})."
        )
    elif is_return:
        decision = "HOLD"
        category = "QTY_ABOVE_GRN"
        severity = "MEDIUM"
        guard_verdict = "BLOCK"
        diagnosis = (
            "Marked RETURNED / Reverse in ERP — block payout and issue credit note before close."
        )

    line_items = []
    for idx, r in enumerate(rows[:10], start=1):
        qty = _safe_float(r.get("qty")) or 1.0
        tot = round(_safe_float(r.get("grand_total")), 2)
        unit = round(tot / qty, 2) if qty else tot
        line_items.append(
            {
                "sr_no": idx,
                "hsn_code": r.get("hsn") or "90049090",
                "description": f"{r.get('brand') or 'Lenskart'} — {r.get('product_name') or 'Eyewear'}",
                "invoice_qty": qty,
                "po_qty": qty,
                "grn_qty": qty if has_grn else None,
                "invoice_unit_price": unit,
                "po_unit_price": unit,
                "invoice_total": tot,
                "po_total": tot,
                "status": "MISSING_GRN" if not has_grn else "MATCH",
            }
        )

    po_number = f"PO-{facility_code}-{display_order_code[-6:] if display_order_code else inv_no[-6:]}"
    po_grn_links = None
    if len(rows) > 1 or len(unique_grns) > 1:
        po_grn_links = {
            "po_number": po_number,
            "po_ordered_qty": total_qty,
            "po_authorized_inr": grand_total,
            "grns": [
                {
                    "grn_number": g,
                    "date": inv_date,
                    "received_qty": total_qty,
                    "warehouse": facility_code,
                }
                for g in unique_grns
            ],
            "linked_invoices": [
                {
                    "invoice_number": inv_no,
                    "date": inv_date,
                    "qty": total_qty,
                    "amount_inr": grand_total,
                    "status": "HOLD" if decision == "HOLD" else "READY",
                }
            ],
            "cumulative_grn_qty": total_qty if has_grn else 0,
            "cumulative_invoiced_qty": total_qty,
            "cumulative_invoiced_inr": grand_total,
            "invariant_status": "PENDING_GRN" if not has_grn else "OK",
        }

    if nav_channel.startswith("FOFO"):
        entity_label = f"Lenskart FOFO ({facility_code})"
    elif nav_channel.startswith("COCO"):
        entity_label = f"Lenskart COCO ({facility_code})"
    else:
        entity_label = f"Lenskart {nav_channel} ({facility_code})"

    grn_joined = " / ".join(unique_grns) if unique_grns else None
    proposed_je = (
        []
        if decision == "ASK"
        else [
            {
                "account_code": "2010",
                "account_name": "Sales Return / Credit Hold" if is_return else "GR/IR Clearing — Eyewear",
                "debit": subtotal,
                "credit": 0.0,
            },
            {
                "account_code": "1420",
                "account_name": "Input/Output GST Control",
                "debit": tax_total,
                "credit": 0.0,
            },
            {
                "account_code": "2100",
                "account_name": f"AP / Settlement ({facility_code})",
                "debit": 0.0,
                "credit": grand_total,
            },
        ]
    )

    return {
        # Requested Lenskart domain fields (snake_case)
        "invoice_no": inv_no,
        "display_order_code": display_order_code,
        "nav_channel": nav_channel,
        "grn_number": grn_joined,
        "bill_from_gst": bill_from_gst,
        "cgst": cgst,
        "sgst": sgst,
        "igst": igst,
        "grand_total": grand_total,
        "sales_without_tax": subtotal,
        "is_return": is_return,
        "line_count": len(rows),
        "facility_code": facility_code,
        "math_delta_inr": delta,
        # Frontend InvoiceRecord-compatible fields
        "invoice_id": f"LK-REAL-{inv_no}",
        "invoice_number": inv_no,
        "source": "LENSKART_SYNTHETIC",
        "source_dataset": f"Lenskart Zip · {nav_channel}",
        "language": "en-IN",
        "language_label": "English (LK Data)",
        "is_handwritten": False,
        "entity_id": "LK-IN-01",
        "entity_name": entity_label,
        "region": "India",
        "vendor_id": f"VEND-LK-{facility_code}",
        "vendor_name": (
            sourcing_vendor
            if sourcing_vendor and sourcing_vendor != "SYNTHETIC_VENDOR"
            else f"{brand} Supply ({city or facility_code})"
        ),
        "vendor_tax_id": bill_from_gst,
        "buyer_tax_id": bill_to_gst or "Unregistered / B2C",
        "invoice_date": inv_date,
        "due_date": "2026-12-31",
        "currency": "INR",
        "fx_rate_to_inr": 1,
        "subtotal": subtotal,
        "tax_total": tax_total,
        "vat": 0.0,
        "round_off": round(grand_total - computed_total, 2),
        "discount": 0.0,
        "printed_total": grand_total,
        "computed_total": computed_total,
        "inr_equivalent": grand_total,
        "po_number": po_number,
        "bank_name": f"PG: {payment_gateway}" if payment_gateway else "HDFC Settlement",
        "bank_account_masked": "XXXX1001",
        "bank_ifsc_or_iban": "HDFC0000240",
        "verified_bank_account_masked": "XXXX1001",
        "verified_bank_ifsc_or_iban": "HDFC0000240",
        "decision": decision,
        "category": category,
        "severity": severity,
        "guard_verdict": guard_verdict,
        "ocr_min_confidence": 0.99,
        "image_urls": [],
        "has_real_scan": False,
        "po_grn_links": po_grn_links,
        "field_comparisons": [
            {"group": "Header & PO", "key": "invoice_no", "label": "Invoice #", "extracted": inv_no, "expected": inv_no, "confidence": 1, "status": "MATCH"},
            {"group": "Header & PO", "key": "order", "label": "Order / Channel", "extracted": f"{display_order_code} ({nav_channel})", "expected": "MS Dynamics NAV", "confidence": 1, "status": "MATCH"},
            {"group": "Header & PO", "key": "grn", "label": "GRN Number", "extracted": unique_grns[0] if unique_grns else "Missing", "expected": f"{int(total_qty) if total_qty.is_integer() else total_qty} pcs received" if has_grn else "Required", "confidence": 0.99 if has_grn else 0, "status": "MATCH" if has_grn else "MISSING"},
            {"group": "Parties & Tax IDs", "key": "gst", "label": "Bill From GSTIN", "extracted": bill_from_gst, "expected": bill_from_gst, "confidence": 0.99, "status": "MATCH"},
            {"group": "Amounts & Math", "key": "subtotal", "label": "Taxable Sales", "extracted": f"₹{subtotal:,.2f}", "expected": f"₹{subtotal:,.2f}", "confidence": 1, "status": "MATCH"},
            {"group": "Amounts & Math", "key": "tax", "label": "Tax (CGST+SGST/IGST)", "extracted": f"₹{tax_total:,.2f}", "expected": f"IGST ₹{igst:.2f}" if igst > 0 else f"CGST ₹{cgst:.2f} + SGST ₹{sgst:.2f}", "confidence": 1, "status": "MATCH"},
            {"group": "Amounts & Math", "key": "total", "label": "Grand Total", "extracted": f"₹{grand_total:,.2f}", "expected": f"₹{computed_total:,.2f} (Δ ₹{delta:.2f})", "confidence": 1, "status": "MISMATCH" if delta > 1.0 else "MATCH"},
            {"group": "Bank Master", "key": "pg", "label": "Payment Source", "extracted": payment_gateway or payment_method, "expected": "Reconciled feed", "confidence": 0.98, "status": "MISMATCH" if is_return else "MATCH", "note": "Status RETURNED — block payout" if is_return else None},
        ],
        "line_items": line_items,
        "features": [
            {"key": "tax_math_delta_inr", "label": "Math Delta", "value": f"₹{delta:.2f}", "triggered": delta > 1.0, "severity": "WARN" if delta > 1.0 else "OK"},
            {"key": "grn_status", "label": "GRN", "value": "MATCHED" if has_grn else "MISSING", "triggered": not has_grn, "severity": "WARN" if not has_grn else "OK"},
            {"key": "is_return", "label": "Return Flag", "value": "RETURNED" if is_return else "SALE", "triggered": is_return, "severity": "WARN" if is_return else "OK"},
        ],
        "ai_diagnosis": diagnosis,
        "drafted_email": (
            f"Hi {facility_code} Team,\n\nInvoice {inv_no} (Order {display_order_code}, ₹{grand_total:,.2f}) "
            "has no GRN recorded in Dynamics 365. Please post goods receipt so AP can approve."
            if not has_grn
            else None
        ),
        "proposed_je": proposed_je,
        "email_thread": [],
        "trace": [
            {"step": "1. Synthetic feed load", "model_or_engine": f"sales_report ({day})", "latency_ms": 12, "cost_inr": 0, "status": "OK", "detail": f"{len(rows)} line(s) grouped under {inv_no}"},
            {"step": "2. Guard Engine", "model_or_engine": "Deterministic Checks", "latency_ms": 4, "cost_inr": 0, "status": "BLOCK" if guard_verdict == "BLOCK" else "OK", "detail": f"{guard_verdict} → {decision}"},
        ],
        "quarter": "Q4" if day[5:7] in ("10", "11", "12") else "Q3",
    }


def get_sales_report_invoices(day: str = "2026-12-01", limit: int = 30) -> Dict[str, Any]:
    """Load and group multi-line invoices for a day partition, interleaved ~2 clean : 1 exception."""
    safe_limit = max(1, min(int(limit), 200))
    source_file = f"sales_report/date_partition={day}/data-000000000000.csv"
    zip_path = get_zip_path()
    if zip_path is None:
        return {
            "available": False,
            "day": day,
            "source_file": source_file,
            "total_invoices_in_day": 0,
            "total_rows_in_day": 0,
            "clean_in_pool": 0,
            "exceptions_in_pool": 0,
            "invoices": [],
        }

    stat = zip_path.stat()
    cache_key = (str(zip_path), stat.st_mtime_ns, stat.st_size, day)
    cached = _invoices_cache.get(cache_key)
    if cached is not None:
        return {
            **cached,
            "invoices": cached["invoices"][:safe_limit],
        }

    grouped: "OrderedDict[str, List[Dict[str, str]]]" = OrderedDict()
    total_rows = 0

    with zipfile.ZipFile(zip_path, "r") as zf:
        prefix = _detect_zip_prefix(zf)
        member = f"{prefix}{source_file}"
        try:
            with zf.open(member, "r") as fp:
                text_stream = io.TextIOWrapper(fp, encoding="utf-8", errors="replace", newline="")
                reader = csv.DictReader(text_stream)
                for row in reader:
                    total_rows += 1
                    inv_no = (row.get("invoice_no") or "").strip()
                    if not inv_no:
                        continue
                    compact = {
                        "display_order_code": (row.get("display_order_code") or "").strip(),
                        "sale_order_item_code": (row.get("sale_order_item_code") or "").strip(),
                        "brand": (row.get("brand") or "").strip(),
                        "product_name": (row.get("product_name") or "").strip(),
                        "hsn": (row.get("hsn") or "").strip(),
                        "qty": (row.get("qty") or "").strip(),
                        "grand_total": (row.get("grand_total") or "").strip(),
                        "sales_without_tax": (row.get("sales_without_tax") or "").strip(),
                        "cgst": (row.get("cgst") or "").strip(),
                        "sgst": (row.get("sgst") or "").strip(),
                        "igst": (row.get("igst") or "").strip(),
                        "city": (row.get("city") or "").strip(),
                        "state": (row.get("state") or "").strip(),
                        "payment_gateway": (row.get("payment_gateway") or "").strip(),
                        "payment_method": (row.get("payment_method") or "").strip(),
                        "sale_order_item_status": (row.get("sale_order_item_status") or "").strip(),
                        "invoice_no": inv_no,
                        "invoice_date": (row.get("invoice_date") or "").strip(),
                        "nav_channel": (row.get("nav_channel") or "").strip(),
                        "bill_from_gst": (row.get("bill_from_gst") or "").strip(),
                        "bill_to_gst": (row.get("bill_to_gst") or "").strip(),
                        "facility_code": (row.get("facility_code") or "").strip(),
                        "grn_number": (row.get("grn_number") or "").strip(),
                        "sourcing_vendor_name": (row.get("sourcing_vendor_name") or "").strip(),
                        "remark_raw": (row.get("remark_raw") or "").strip(),
                    }
                    grouped.setdefault(inv_no, []).append(compact)
        except KeyError:
            return {
                "available": False,
                "day": day,
                "source_file": source_file,
                "total_invoices_in_day": 0,
                "total_rows_in_day": 0,
                "clean_in_pool": 0,
                "exceptions_in_pool": 0,
                "invoices": [],
                "error": f"Partition not found in zip: {source_file}",
            }

    clean_bucket: List[Dict[str, Any]] = []
    exc_bucket: List[Dict[str, Any]] = []
    for inv_no, rows in grouped.items():
        if len(clean_bucket) >= 140 and len(exc_bucket) >= 70:
            break
        rec = _build_invoice_record(inv_no, rows, day)
        if rec["decision"] == "READY_FOR_PAYMENT":
            if len(clean_bucket) < 140:
                clean_bucket.append(rec)
        else:
            if len(exc_bucket) < 70:
                exc_bucket.append(rec)

    # Interleave ~2 clean : 1 exception for balanced demos and reconciliation runs
    interleaved: List[Dict[str, Any]] = []
    ci = 0
    ei = 0
    while len(interleaved) < 200 and (ci < len(clean_bucket) or ei < len(exc_bucket)):
        if ci < len(clean_bucket):
            interleaved.append(clean_bucket[ci])
            ci += 1
        if ci < len(clean_bucket):
            interleaved.append(clean_bucket[ci])
            ci += 1
        if ei < len(exc_bucket):
            interleaved.append(exc_bucket[ei])
            ei += 1

    payload: Dict[str, Any] = {
        "available": True,
        "day": day,
        "source_file": source_file,
        "dataset_source": source.source_mode(),
        "total_invoices_in_day": len(grouped),
        "total_rows_in_day": total_rows,
        "clean_in_pool": len(clean_bucket),
        "exceptions_in_pool": len(exc_bucket),
        "invoices": interleaved,
    }
    _invoices_cache[cache_key] = payload
    return {
        **payload,
        "invoices": interleaved[:safe_limit],
    }
