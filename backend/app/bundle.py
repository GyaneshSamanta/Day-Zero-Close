"""Deterministic single-SKU comparisons. References are supplied evidence, never an ERP assertion."""
from decimal import Decimal


def canonical(value):
    return " ".join(value.split()).casefold()


def match(invoice, po, receipt, sources):
    checks = []

    def compare(label, actual, expected, passed, failure):
        checks.append({"label": label, "actual": str(actual), "expected": expected, "passed": passed})
        if not passed:
            invoice["issues"].append(failure)

    for key, label in [("po_number", "PO number"), ("vendor_name", "Vendor"), ("sku", "SKU")]:
        values = [row[key] for row in (invoice, po, receipt)]
        compare(label, values[0], f"PO {values[1]} · GRN {values[2]}",
                len(set(map(canonical, values))) == 1, f"{label} differs across documents")

    currency = invoice["currency"]
    same_currency = currency == po["currency"]
    compare("Currency", currency, po["currency"], same_currency, "Invoice and PO currencies differ")
    billed, ordered, received = invoice["units"], po["units"], receipt["units"]
    compare("Invoiced units", billed, f"Received {received} · Ordered {ordered}", billed <= received <= ordered,
            f"{billed - received} units above receipt" if billed > received else "Received units exceed order")
    gross = Decimal(str(invoice["total_amount"]))
    cap = po["total_amount"]
    if same_currency:
        compare("Gross total", f"{currency} {gross:.2f}", f"PO limit {currency} {cap:.2f}",
                0 < gross <= cap, "Invoice outside the PO amount limit")
        compare("Gross unit price", f"{gross} / {billed}", f"PO {cap} / {ordered}",
                0 < gross * ordered <= cap * billed, "Gross unit price above PO or non-positive")
    invoice["bundle"] = {
        "po_number": po["po_number"], "grn_number": receipt["grn_number"],
        "ordered": ordered, "received": received, "billed": billed,
        "checks": checks, "matched": all(item["passed"] for item in checks),
        "sources": sources,
    }
    invoice["decision"] = "HOLD" if invoice["issues"] else "ASK"
    return invoice
