"""Fixed projection for the local Next.js walkthrough, using the same archive as the queue."""
import json
from zipfile import BadZipFile, ZipFile
from . import pilot, source
from .lenskart_pack import _detect_zip_prefix, _read_csv_from_zip, get_zip_path


def _select(row, names):
    return {key: row.get(key, "") for key in names.split()}


def _project_order(row):
    out = _select(row, "order_id storeId facilityCode itemCount createdAt")
    for key, cols in [("status", "status state"), ("amount", "subTotal totalDiscount total currencyCode"),
                      ("metadata", "apiClient")]:
        out[key] = json.dumps(_select(json.loads(row.get(key) or "{}") or {}, cols))
    payments = json.loads(row.get("payments") or "{}") or {}
    first = (payments.get("paymentList") or [{}])[0]
    out["payments"] = json.dumps({"paymentList": [_select(first, "mode method transactionId")]})
    return out


def demo_inputs():
    path = get_zip_path()
    if not path:
        raise source.SourceUnavailable("No sales archive selected.")
    try:
        with ZipFile(path) as archive:
            prefix = _detect_zip_prefix(archive)
            def rows(name):
                return _read_csv_from_zip(archive, prefix + name)

            def statement(name):
                if prefix + name not in archive.namelist():
                    return ""
                return archive.read(prefix + name).decode("utf-8")

            sales = [_select(r, "qty sales_without_tax cgst sgst igst tax_collected grand_total invoice_no "
                              "display_order_code grn_number nav_channel facility_code invoice_date bill_from_gst "
                              "brand product_name hsn payment_gateway payment_method sale_order_item_status")
                     for r in rows(pilot.SALES)]
            pg_fields = ["entity_id", "order_id", "amount", "fee (exclusive tax)", "tax", "debit",
                         "credit", "payment_method", "settlement_id", "settlement_utr"]
            pg_rows = [{key: row.get(key, "") for key in pg_fields} for row in rows(pilot.PG)]
            order_ids = {row["order_id"] for row in pg_rows}
            oms = [_project_order(r) for r in rows(pilot.ORDERS) if r.get("order_id") in order_ids]
            bank = pilot.BANK_ALIAS if prefix + pilot.BANK_ALIAS in archive.namelist() else pilot.BANK
            return {
                "source": source.source_mode(), "archive": path.name, "files": len(archive.infolist()),
                "sales": sales, "orders": oms, "settlements": pg_rows, "bank_file": bank,
                "statement": statement(bank), "cod_statement": statement("bank/mt940/99990000001001_336_02122026.TXT"),
                "cod_rules": rows("cod/partner_rules.csv"), "fees": rows("mdr/pg_commercials.csv"),
            }
    except (OSError, BadZipFile, ValueError, KeyError, TypeError, AttributeError):
        raise source.SourceUnavailable("Invalid walkthrough archive.") from None
