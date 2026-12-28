"""Create a deterministic, script-free static exhibit from synthetic ledger runs."""
import base64
from html import escape
import json
from pathlib import Path
import sys
import tempfile
from unittest.mock import patch
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED

from backend.app import documents, ledger


def scenarios():
    with tempfile.TemporaryDirectory() as folder, patch.object(ledger, "DEMO_DB", Path(folder) / "demo.db"):
        def add(kind, name, units):
            doc = {"kind": kind, "entity_id": "LK-IN-01", "po_number": "PO-204", "vendor_id": "V-TEST",
                   "document_id": name, "currency": "INR", "extraction": "structured"}
            line = {"line_id": "01", "sku": "FRAME-08", "quantity": units}
            if kind != "po":
                line["po_line_id"] = "01"
            if kind != "grn":
                line["amount_minor"] = doc["total_minor"] = units * 25000
            doc["lines"] = [line]
            req = documents.Request(entity_id=doc["entity_id"], action=kind, format="json",
                                    data=base64.b64encode(json.dumps(doc).encode()).decode())
            return ledger.run(req, hosted=False)

        add("po", "PO-204", 10)
        add("grn", "GRN-01", 4)
        first = add("invoice", "INV-01", 6)
        second = add("grn", "GRN-02", 6)
        third = add("invoice", "INV-02", 4)
        replay = add("invoice", "INV-02", 4)
        last = add("invoice", "INV-03", 1)
        assert replay["duplicate"]
        return [
            (first, "Short receipt", "Two units are missing", "Six units billed, four received. The invoice stays on hold as a whole.", 0),
            (second, "Late receipt", "One invoice spans two receipts", "The next delivery covers the shortage. Four units remain available on GRN-02.", 6),
            (third, "Second invoice", "Every received unit is allocated", "INV-02 uses the four remaining units. Both invoices need human review.", 10),
            (replay, "Duplicate", "The second upload adds nothing", "The same invoice was submitted twice. Its existing allocation is preserved.", 10),
            (last, "Overbilling", "The extra unit is blocked", "The order is fully billed. INV-03 stays on hold without disturbing either prior allocation.", 10),
        ]


def render():
    steps, panels, rules = [], [], []
    for index, (result, label, title, explanation, expected) in enumerate(scenarios(), 1):
        rows = result["records"]
        invoices = sorted([r for r in rows if r["role"] == "invoice"], key=lambda r: r["name"])
        used = sum(a["quantity"] for r in invoices for a in r["allocations"])
        assert used == expected and result["approval_enabled"] is False
        receipts = sum({"GRN-01": 4, "GRN-02": 6}[r["name"]] for r in rows if r["role"] == "grn")
        checked = "checked" if index == 1 else ""
        steps.append(f'<input type="radio" name="step" id="s{index}" {checked}><label for="s{index}">0{index} &nbsp; {label}</label>')
        rules.append(f'#s{index}:checked ~ #p{index} {{display:block}}')
        cards = ""
        for inv in invoices:
            links = " + ".join(f"{a['quantity']} from {a['grn']}" for a in inv["allocations"])
            status = "On hold" if inv["decision"] == "HOLD" else "Needs review"
            cards += f"""<div class="line"><b>{inv['name']}</b><span>{escape(links or inv['reason'])}</span>
              <strong class="{inv['decision']}">{status}</strong></div>"""
        panels.append(f"""<section id="p{index}"><div class="scope">PO-204 &nbsp; / &nbsp; FRAME-08 &nbsp; / &nbsp; ₹250 per unit</div>
        <h2>{title}</h2><p>{explanation}</p>
        <div class="metrics"><div>Ordered<b>10</b></div><div>Received<b>{receipts}</b></div>
        <div>Allocated<b>{used}</b></div><div>Available<b>{receipts-used}</b></div></div>
        <div class="bar"><i style="width:{used*10}%"></i><em style="width:{(receipts-used)*10}%"></em></div>
        <small>Dark teal shows allocated units. Light teal shows unused receipts.</small>
        <h3>Invoice allocations</h3>{cards}</section>""")
    return """<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
    <meta name="referrer" content="no-referrer"><title>Day-Zero Close · Synthetic review</title><style>
    *{box-sizing:border-box}body{margin:0;background:#f1f5f7;color:#10153d;font:16px/1.5 system-ui,sans-serif}
    main{max-width:1060px;margin:auto;padding:32px 5%}header,.line,.metrics{display:flex;gap:14px;align-items:center;justify-content:space-between}
    header{padding-bottom:22px;border-bottom:1px solid #ccd8df;font-size:14px}header b{letter-spacing:.07em}header span{color:#9b3d0d;font-weight:650}
    h1{font-size:clamp(28px,4vw,42px);line-height:1.1;letter-spacing:-.04em;margin:32px 0 8px}p,small,footer{color:#4a5a70}
    p{margin:6px 0 22px}article{display:flex;gap:7px;flex-wrap:wrap}input{position:absolute;opacity:0;width:1px;height:1px}
    label{padding:10px 13px;flex:auto;text-align:center;cursor:pointer;font-size:14px;background:#e2e9f0;border-radius:8px;font-weight:600}
    input:focus-visible+label{outline:3px solid #d87511}input:checked+label{background:#13194b;color:white}
    section{display:none;width:100%;padding:clamp(18px,4vw,36px);margin-top:10px;background:white;border-radius:16px;border:1px solid #dee5ec}
    .scope{color:#006864;font-size:13px;font-weight:650}h2{font-size:clamp(22px,3vw,31px);line-height:1.2;margin:14px 0 6px;letter-spacing:-.03em}
    .metrics{margin-top:24px;gap:4px;color:#52627a;font-size:14px}.metrics div{flex:1}.metrics b{display:block;color:#10153d;font-size:30px}
    .bar{display:flex;height:10px;border-radius:5px;background:#e5e9ef;overflow:hidden;margin:10px 0}
    i{background:#00726e}em{background:#83dfcd}small{font-size:12px}h3{font-size:16px;margin:28px 0 8px}
    .line{border-top:1px solid #e0e7eb;padding:14px 0;font-size:14px}.line span{flex:1;color:#455775}
    strong{border-radius:6px;padding:5px 9px;background:#dcf5ee;color:#00635d;font-size:12px}.HOLD{color:#942f25;background:#ffede9}
    footer{margin-top:20px;font-size:13px}@media(max-width:600px){.line{flex-wrap:wrap}.line span{order:3;flex-basis:100%}.metrics{font-size:11px}label{font-size:12px;padding:9px}header{font-size:12px}}
    """ + "".join(rules) + """</style></head><body><main><header><b>DAY-ZERO CLOSE</b><span>Payment blocked</span></header>
    <h1>One PO, multiple receipts</h1><p>Explore five recorded steps from a synthetic reconciliation.</p>
    <article aria-label="Reconciliation steps">""" + "".join(steps + panels) + """</article>
    <footer>Offline demonstration · Precomputed from synthetic inputs. No live processing, uploads, sign-in, AWS reads or payments.</footer>
    </main></body></html>"""


if __name__ == "__main__":
    target = Path(sys.argv[1])
    html = render().encode()
    target.mkdir(parents=True, exist_ok=True)
    (target / "index.html").write_bytes(html)
    with ZipFile(target / "day-zero-synthetic.zip", "w") as archive:
        archive.writestr(ZipInfo("index.html", (2026, 12, 19, 0, 0, 0)), html, compress_type=ZIP_DEFLATED)
