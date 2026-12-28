"""Offline projection of a single synthetic close day. This module has no upload operation."""
from __future__ import annotations

import csv
import hashlib
import io
import json
from pathlib import Path
import re
from zipfile import ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parents[3]
PREFIX = "lenskart-0-day-close-2026-07-to-2026-12/"
SALES = "sales_report/date_partition=2026-12-01/data-000000000000.csv"
ORDERS = "oms/order/date_partition=2026-12-01/data-000000000000.csv"
PG = "pg/razorpay/Razorpay_Settlement_2026-12-03.csv"
BANK = "bank/mt940/99990000002002_337_03122026.TXT"
BANK_ALIAS = "bank/mt940/pilot-credit.TXT"
PILOT_KEY = "raw/zero-day-close/pilot-v1/close-2026-12-01.zip"
SOURCE = ROOT / "Invoice-Datasets" / "lenskart-0-day-close-2026-07-to-2026-12 (1).zip"
SOURCE_SHA = "7e61092c81dad2af509e71d7563c4ca3e4a49b85bf5f7370d57237736d54eb5d"


def _csv(rows):
    out = io.StringIO()
    writer = csv.DictWriter(out, fieldnames=list(rows[0]), lineterminator="\n")
    writer.writeheader()
    writer.writerows(rows)
    return out.getvalue()


def _numeric(value):
    text = str(value or "0")
    if not re.fullmatch(r"-?\d{1,12}(?:\.\d{1,12})?", text):
        raise ValueError("Unexpected numeric format")
    return text


def project(source: Path = SOURCE) -> bytes:
    if hashlib.sha256(source.read_bytes()).hexdigest() != SOURCE_SHA:
        raise ValueError("Unreviewed input archive")
    with ZipFile(source) as archive:
        def rows(member):
            with archive.open(PREFIX + member) as stream:
                return list(csv.DictReader(io.TextIOWrapper(stream, encoding="utf-8-sig")))

        sales = rows(SALES)
        orders = {r["order_id"]: r for r in rows(ORDERS)}
        pg = rows(PG)
        bank = archive.read(PREFIX + BANK).decode("utf-8")

    # Re-key identifiers consistently without exporting any mapping.
    aliases = {}
    def alias(kind, value):
        if not value:
            return ""
        pool = aliases.setdefault(kind, {})
        return pool.setdefault(value, f"{kind}{len(pool) + 1:06d}")

    output = []
    clean = set()
    dirty = set()
    for r in sales:
        oid = r["display_order_code"]
        status = r["sale_order_item_status"]
        if status not in {"DISPATCHED", "RETURNED"}:
            raise ValueError("Unexpected sales state")
        if status == "DISPATCHED" and r["grn_number"] and float(r["grand_total"]) > 0:
            clean.add(oid)
        else:
            dirty.add(oid)
        output.append({
            "invoice_no": alias("I", r["invoice_no"]), "display_order_code": alias("O", oid),
            "grn_number": alias("G", r["grn_number"]), "sale_order_item_status": status,
            "invoice_date": "2026-12-01", "nav_channel": "Synthetic", "facility_code": "PILOT",
            "brand": "Demo", "product_name": "Optical item", "bill_from_gst": "WITHHELD",
            **{k: _numeric(r[k]) for k in ("qty", "sales_without_tax", "cgst", "sgst", "igst", "grand_total")},
        })
    matched = next(r for r in pg if r["order_id"] in (clean - dirty) and r["order_id"] in orders
                   and r["settlement_utr"] and r["settlement_utr"] in bank)
    utr = matched["settlement_utr"]
    settlements = []
    for r in pg:
        if r["settlement_utr"] == utr:
            settlements.append({
                "entity_id": alias("T", r["entity_id"]), "order_id": alias("O", r["order_id"]),
                "settlement_id": "PILOT-BATCH", "settlement_utr": "PILOTREF",
                "payment_method": "Sample",
                **{k: _numeric(r[k]) for k in ("amount", "fee (exclusive tax)", "tax", "debit", "credit")},
            })
    order = orders[matched["order_id"]]
    amounts = json.loads(order["amount"])
    order_rows = [{
        "order_id": alias("O", matched["order_id"]), "itemCount": _numeric(order["itemCount"]),
        "amount": json.dumps({k: _numeric(amounts[k]) for k in ("subTotal", "totalDiscount", "total")}),
        "payments": json.dumps({"paymentList": [{"transactionId": alias("T", matched["entity_id"])}]}),
        "status": json.dumps({"status": "SAMPLE", "state": "SAMPLE"}),
    }]
    # Preserve only the matching credit amount and value date, never bank text or balances.
    credit = next(line for line in bank.splitlines() if line.startswith(":61:") and utr in line)
    hit = re.match(r"^:61:(\d{6})(?:\d{4})?CR?([\d,]+)[A-Z]{4}", credit)
    if not hit:
        raise ValueError("Expected a matching bank credit")
    statement = f":61:{hit[1]}C{hit[2]}NTRFPILOTREF\n:86:SIMULATED CREDIT\n"
    data = io.BytesIO()
    with ZipFile(data, "w") as archive:
        for name, body in [(SALES, _csv(output)), (ORDERS, _csv(order_rows)),
                           (PG, _csv(settlements)), (BANK_ALIAS, statement)]:
            archive.writestr(ZipInfo(PREFIX + name), body)
    return data.getvalue()


if __name__ == "__main__":
    blob = project()
    print(json.dumps({"source": str(SOURCE.relative_to(ROOT)), "candidate_key": PILOT_KEY,
                      "bytes": len(blob), "sha256": hashlib.sha256(blob).hexdigest(),
                      "uploaded": False}, indent=2))
