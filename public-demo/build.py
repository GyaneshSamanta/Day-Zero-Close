"""Build the anonymous preview using only literals and its local stylesheet.

Use python3 -I -B build.py NEW_DIRECTORY. No project imports, configuration,
environment lookups, directory copies, public assets or backend data.
"""
import base64
import hashlib
from pathlib import Path
import sys
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo


# The order also defines the tour. All data in this file is invented for display.
STEPS = {
    "home": ("Home", "Prioritize the queue",
             "Three of seven invoices need attention. A hold means evidence conflicts. A missing receipt calls for more information.",
             "Start with the largest exception and inspect the invoice.",
             "Compare the held amount with the total ready for review."),
    "reconcile": ("Invoice Reco", "Catch a split overbill",
                  "Three invoices bill 10,300 units against 10,000 received. Checking only the latest invoice would miss the extra 300 units.",
                  "Compare the purchase order (PO), goods receipt notes (GRNs) and invoice. Request review of the difference.",
                  "Verify the original amounts before documenting a decision. A review never releases funds."),
    "batch": ("Batch Approve", "Separate review from payment",
              "Only matched examples enter Ready. Missing receipts and price or quantity conflicts stay in Needs fixing. Approved shows a fictional prior review.",
              "Investigate exceptions. AP cannot sign off on a batch.",
              "Check individual rows and the total before sign-off. All actions here are disabled."),
    "vendors": ("Vendors", "Read a vendor score",
                "Demo Vendor 04 dropped from 81.2 to 61.5. Check the warning indicators to understand where to investigate.",
                "Review four price discrepancies and two possible duplicates.",
                "Compare the quarterly trend with the group average. A score never clears an invoice."),
    "analytics": ("Analytics", "Find recurring exceptions",
                  "Group the queue by cause. Two holds and one missing receipt need different follow-up.",
                  "Trace a mismatch to the relevant invoice or request a receipt.",
                  "Compare the amount at risk with the invoice count. The control list illustrates checks only."),
    "reports": ("Reports", "Trace the close totals",
                "The ledger reconciles the same seven examples to the overview. It keeps unresolved items visible at close.",
                "Check each invoice reference, vendor and current status.",
                "Confirm the period, scope and totals before reporting. This view has no export."),
    "users": ("Users", "Separate responsibilities",
              "These two job descriptions explain the handoff between AP and Finance. No accounts or permissions are created.",
              "Collect evidence and request a Controller review.",
              "Review exceptions independently and record the rationale in the authenticated workspace."),
    "settings": ("Settings", "Know what is connected",
                 "Every example is built into this page. It reads no documents, contacts no external service and cannot issue payments.",
                 "Look for a source and extraction receipt before relying on an invoice.",
                 "Verify integrations independently. A sample result cannot establish service access."),
}
LABELS = {k: v[0] for k, v in STEPS.items()}
LABELS["demo"] = "Demo"
ICONS = {
    "home": "M3 10 12 3l9 7v11h-6v-7H9v7H3Z",
    "reconcile": "M14 2H5v20h14V7Zm0 0v6h5M8 14l3 3 5-6",
    "batch": "M2 7l10-5 10 5-10 5ZM2 12l10 5 10-5M2 17l10 5 10-5",
    "vendors": "M19 9a7 7 0 1 1-14 0 7 7 0 1 1 14 0M8 15l-1 7 5-3 5 3-1-7",
    "analytics": "M3 3v18h18M8 16v-4m5 4V5m5 11V9",
    "reports": "M4 3h16v18H4zM8 8h8m-8 4h8m-8 4h4",
    "users": "M14 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M2 21a8 7 0 0 1 16 0M17 5a4 4 0 0 1 0 7m2 3q3 2 3 6",
    "settings": "M3 6h5m4 0h9M3 18h9m4 0h5M8 3v6h4V3zm4 12v6h4v-6z",
    "demo": "M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0M10 8l6 4-6 4Z",
    "lock": "M5 10h14v11H5Zm2 0V7a5 5 0 0 1 10 0v3M12 14v3",
    "mark": "M21 12a9 9 0 1 1-9-9M8 11l4 4L22 4",
    "arrow": "M4 12h16m-6-6 6 6-6 6",
}
# Invoice, vendor, units, price, status, reason, comparison anchor.
ROWS = [
    ("SIM-104", "04", 2800, 250, "hold", "300 units overbilled", "reconcile"),
    ("SIM-105", "02", 24, 250, "ask", "Missing receipt", "missing"),
    ("SIM-106", "04", 100, 270, "hold", "Unit price 8% above PO", "price"),
    ("SIM-107", "01", 60, 250, "ready", "Three-way match", "matched"),
    ("SIM-108", "03", 40, 200, "ready", "Three-way match", ""),
    ("SIM-109", "02", 80, 150, "ready", "Three-way match", ""),
    ("SIM-110", "01", 20, 250, "approved", "Prior simulated review", ""),
]
STATES = {"hold": "On hold", "ask": "Needs info", "ready": "Ready", "approved": "Approved"}
FIX = ROWS[:3]
READY = ROWS[3:6]
APPROVED = ROWS[6:]


def icon(key):
    return (f'<svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" '
            f'stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">'
            f'<path d="{ICONS[key]}"/></svg>')


def money(amount):
    digits = str(amount)
    result = digits[-3:]
    for end in range(len(digits) - 3, 0, -2):
        result = digits[max(0, end - 2):end] + "," + result
    return "₹" + result


def total(rows):
    return money(sum(r[2] * r[3] for r in rows))


def link(key, text, cls=""):
    return f'<a href="#{key}" class="{cls}">{text}</a>'


def tag(state):
    return f'<span class="tag {state}">{STATES[state]}</span>'


def sidebar():
    contents = ""
    for group, tabs in (("Work", ("home", "reconcile", "batch")),
                        ("Insights", ("vendors", "analytics", "reports")),
                        ("System", ("demo", "users", "settings"))):
        contents += f'<div><small>{group}</small>'
        for key in tabs:
            badge = '<b>3</b>' if key in ("batch", "reconcile") else ""
            contents += link(key, icon(key) + LABELS[key] + badge, "tab nav-" + key)
        contents += "</div>"
    return f"""<aside>
      <div class="brand">{icon('mark')}<strong>Day-Zero Close</strong></div>
      <nav aria-label="Platform tabs">{contents}</nav>
      <div class="side-note">{icon('lock')}<strong>Read-only preview</strong>
        <p>Sample records only. No account or access to company systems.</p></div>
    </aside>"""


def guide(key):
    keys = list(STEPS)
    i = keys.index(key)
    label, title, why, ap, finance = STEPS[key]
    back = link("tour-" + keys[i-1], "← Back", "back") if i else ""
    forward = (link("demo", "Finish tour " + icon("mark"), "primary") if i+1 == len(keys)
               else link("tour-" + keys[i+1], "Next · " + LABELS[keys[i+1]] + icon("arrow"), "primary"))
    return f"""<section tabindex="-1" id="tour-{key}" class="guide" aria-label="Platform tour">
      <div class="steps">{''.join('<i class="done"></i>' if x <= i else '<i></i>' for x in range(len(keys)))}</div>
      <div class="spread"><small>Step {i+1} of {len(keys)} · {label}</small>{link(key, "Exit tour ×", "exit")}</div>
      <h2>{title}</h2><p>{why}</p>
      <div class="two"><p><b>AP Operator</b> · {ap}</p><p><b>Finance Controller</b> · {finance}</p></div>
      <div class="actions">{back}{forward}</div></section>"""


def cards(items):
    return '<div class="cards">' + "".join(
        f'<div class="card"><span>{name}</span><strong>{value}</strong><small>{caption}</small></div>'
        for name, value, caption in items) + "</div>"


def ledger(rows):
    result = ""
    for number, vendor, qty, price, state, reason, anchor in rows:
        title = link(anchor, number + " ↗") if anchor else number
        result += f"""<div class="row"><strong>{title}</strong><span>Demo Vendor {vendor}</span>
            <span>{reason}</span><b>{money(qty*price)}</b>{tag(state)}</div>"""
    return f"""<div class="ledger"><div class="row columns"><span>Invoice</span><span>Vendor</span>
        <span>Finding</span><span>Amount</span><span>Status</span></div>{result}</div>"""


def mix():
    return f"""<section class="panel mix"><h2>Invoice decisions</h2>
      <div class="distribution"><div class="donut"><strong>7</strong>invoices</div>
      <div class="legend">{''.join(f'<div class="spread"><span class="dot {key}">{text}</span><b>{sum(r[4]==key for r in ROWS)}</b></div>'
         for key, text in STATES.items())}</div></div></section>"""


def home():
    return f"""<div class="overview">
      <section class="focus"><small>Priority exception · SIM-104</small>
        <h2>300 units overbilled</h2>
        <p>Three invoices claim 10,300 units. The warehouse received 10,000. AP needs to resolve the ₹75,000 difference.</p>
        {link('reconcile','Inspect the match ' + icon('arrow'),'primary')}</section>{mix()}</div>
      {cards([('Value on hold',total([ROWS[0],ROWS[2]]),'2 invoices with conflicts'),
              ('Needs information',total([ROWS[1]]),'1 receipt missing'),
              ('Ready for review',total(READY),'3 matched invoices')])}
      <section class="panel"><div class="spread"><h2>Exception queue</h2>{link('batch', 'View batch →')}</div>
        {ledger(FIX)}</section>
      <div class="two">
        {link('vendors',icon('vendors')+'<span>Vendor scoring<small>Demo Vendor 04 · Flagged</small></span>'+icon('arrow'),'shortcut')}
        {link('reports',icon('reports')+f'<span>Close report<small>7 invoices · {total(ROWS)}</small></span>'+icon('arrow'),'shortcut')}
      </div>"""


def choice(key, text, first=False):
    return link(key, text, "choice to-" + key + (" default" if first else ""))


def comparison(i, values):
    number, vendor, qty, price, state, reason, _ = ROWS[i]
    measured, expected, confidence, why = values
    return f"""<div class="panel">
      <div class="spread"><small>{number} · Demo Vendor {vendor}</small>{tag(state)}</div>
      <h2>{reason}</h2><p>{why}</p>
      {cards([('Invoice evidence',measured,'Sample field'),('Expected',expected,'Order or receipt'),('Confidence',confidence,'Illustrative only')])}
      <details><summary>Matched fields · 3</summary>
        <p>Vendor · Demo Vendor {vendor} on both records · 98% confidence</p>
        <p>Currency · INR on both records · 99% confidence</p>
        <p>Line total · {qty:,} × {money(price)} = {money(qty*price)} · 97% confidence</p>
      </details></div>"""


def reconciliation():
    examples = [
        ("10,300 billed", "10,000 received", "96%", "PO-01 orders 10,000 units. Two earlier invoices used 7,500. This invoice adds 2,800, leaving 300 without receipt coverage."),
        ("24 billed", "No receipt", "94%", "PO-02 lists 24 units. AP needs evidence of delivery before Finance can review this invoice."),
        ("₹270 each", "₹250 each", "98%", "PO-03 allows a 2% increase to ₹255. This invoice asks ₹270 per unit, so AP needs a corrected price or supporting evidence."),
        ("60 billed", "60 received", "99%", "PO-04, receipt GRN-04 and the invoice agree on quantity. The invoice matches the ₹250 order price. Finance still needs to review it."),
    ]
    switches = "".join(choice(r[-1],r[0],i==0) for i,r in enumerate(ROWS[:4]))
    panels = "".join(f'<div class="sample" id="{r[-1] if i else "split"}">{comparison(i,examples[i])}</div>'
                     for i,r in enumerate(ROWS[:4]))
    return f"""<div class="choices">{switches}</div><div class="samples">{panels}</div>
    <section class="panel"><h2>How the team handles exceptions</h2><div class="two">
      <p><b>AP Operator</b> checks the original and requests evidence for a mismatch.</p>
      <p><b>Finance Controller</b> verifies corrections and records a decision with comments.</p>
    </div><p class="muted">All fields are simulated. Upload, extraction, editing and decisions are unavailable.</p></section>"""


def batch():
    items = [("batch","Ready",READY,"Eligible for a human review only"),
             ("fix","Needs fixing",FIX,"Resolve each exception before sign-off"),
             ("approved","Approved",APPROVED,"Past simulated sign-off · No money moved")]
    choices = "".join(choice(key,f'{label} · {len(rows)}',i==0) for i,(key,label,rows,_) in enumerate(items))
    panels = "".join(f'<section class="panel sample" id="{key if i else "ready"}"><div class="spread"><h2>{label} · {total(rows)}</h2></div><p>{text}</p>{ledger(rows)}</section>'
                     for i,(key,label,rows,text) in enumerate(items))
    return f"""<div class="choices">{choices}</div><div class="samples">{panels}</div>
    <div class="notice">{icon('lock')} <span><b>Approval and payment disabled.</b> AP can investigate exceptions. Only Finance can sign off in the authenticated workflow.</span></div>"""


def vendors():
    chart = """<svg viewBox="0 0 400 172" role="img" aria-label="Demo Vendor 04 falls from 81.2 to 61.5 while the group rises from 84.2 to 88.6">
    <path d="M36 25H382M36 65H382M36 105H382M36 145H382" stroke="#dfe5ee"/>
    <path d="M44 48L151 42L258 37L365 31" stroke="#94a3b8" stroke-width="2" stroke-dasharray="5 4" fill="none"/>
    <path d="M44 60L151 79L258 101L365 139" stroke="#00737b" stroke-width="3" fill="none"/>
    <g fill="#00737b"><circle cx="44" cy="60" r="4"/><circle cx="151" cy="79" r="4"/><circle cx="258" cy="101" r="4"/><circle cx="365" cy="139" r="4"/></g>
    <g font-size="11" fill="#384963"><text x="4" y="29">90</text><text x="4" y="69">80</text><text x="4" y="109">70</text><text x="4" y="149">60</text>
    <text x="36" y="166">Q1</text><text x="143" y="166">Q2</text><text x="250" y="166">Q3</text><text x="357" y="166">Q4</text>
    <text x="51" y="74">81.2</text><text x="158" y="74">76.5</text><text x="265" y="96">71.0</text><text x="350" y="124">61.5</text></g></svg>"""
    return f"""<section class="panel"><div class="spread"><h2>Demo Vendor 04</h2><span class="tag hold">Flagged · 61.5 / 100</span></div>
       {cards([('Three-way match','73.7%','Warning below 90%'),('Tax accuracy','86.8%','Warning below 95%'),('Issues','6','Warning above 1')])}
       <p>These indicators highlight areas to investigate. The sample score and tier are precomputed.</p></section>
       <div class="two"><section class="panel"><h2>Quarterly score</h2>
       <p>Vendor in teal · Group average in dashed gray</p>{chart}</section>
       <section class="panel"><h2>Why it needs attention</h2><p>Four price flags and two possible duplicates appear in this vendor’s sample history.</p>
       <p>AP checks the disputed lines. Finance compares the trend to the group before deciding where to focus.</p>
       {link('price','See the price exception →')}</section></div>"""


def analytics():
    groups = [
        ("Document and tax", "Invoice arithmetic · Line totals · Tax ID format · Tax treatment · Field confidence"),
        ("PO and receipt matching", "Cumulative quantity · Cumulative amount · Unit price variance · Missing receipt"),
        ("Duplicate and identity checks", "Similar invoices · Repeated PO and receipt amount · Bank detail mismatch"),
        ("Vendor history", "Price spike · Invoice frequency · Split billing · Round amounts"),
        ("Security and ledger", "Untrusted text · Balanced journal entries"),
    ]
    checks = "".join(f'<details><summary>{name} · {len(items.split(" · "))}</summary><p>{items}</p></details>' for name,items in groups)
    return f"""<div class="two">{mix()}<section class="panel"><h2>Exception causes</h2>
      {''.join(f'<div class="spread finding">{link(r[-1],r[5])}<b>{total([r])}</b></div>' for r in FIX)}
      <p class="muted">Amounts show the full invoice value.</p></section></div>
      <section class="panel"><h2>18 deterministic controls</h2>
      <p>Illustrations of the review rules. This preview runs no checks or AI evaluations.</p>{checks}</section>"""


def reports():
    return f"""{cards([('Invoices in scope','7','Sample period 04'),('Invoice value',total(ROWS),'All seven invoices'),('Needs fixing',total(FIX),'3 unresolved items')])}
    <section class="panel"><div class="spread"><h2>Invoice ledger</h2><small>Demo entity 01</small></div>{ledger(ROWS)}</section>"""


def users():
    return """<div class="two"><section class="panel"><small>Example role 01</small><h2>AP Operator</h2>
    <p>Compares invoices with orders and receipts. Requests evidence and sends discrepancies for review.</p>
    <p>Cannot correct extracted amounts, approve a batch or release funds.</p></section>
    <section class="panel"><small>Example role 02</small><h2>Finance Controller</h2>
    <p>Reviews the original values and proposed corrections. Documents decisions and reviews eligible batches.</p>
    <p>Cannot release funds from this demonstration.</p></section></div>
    <div class="notice">These are job descriptions only. Visitors have no role, account, contact directory or ability to send invitations.</div>"""


def settings():
    rows = [("Invoice extraction", "Sample fields only"), ("Document storage", "No file access"),
            ("ERP feeds", "No connection"), ("Model services", "No model calls"),
            ("Approvals and payments", "Blocked")]
    return '<section class="panel"><h2>Integrations and controls</h2>' + "".join(
        f'<div class="spread finding"><b>{name}</b><span class="tag plain">{status}</span></div>' for name,status in rows
    ) + '<p>All values are built into this read-only simulation. You cannot connect a service or change settings here.</p></section>'


def demo():
    return """<section class="focus"><small>Guided tour · 8 tabs</small><h2>How AP and Finance review invoices</h2>
        <p>Follow an overbill from the queue to a hold. Learn how Finance reviews batches and why a falling vendor score matters.</p>""" + link(
        "tour-home", icon("demo") + "Start guided tour", "primary") + '</section><div class="directory">' + "".join(
        link("tour-"+key, f'<small>0{i} · {label}</small><strong>{title}</strong>', "panel")
        for i,(key,(label,title,*_)) in enumerate(STEPS.items(),1)) + "</div>"


def render():
    pages = []
    for title, fn in zip(LABELS, [home, reconciliation, batch, vendors, analytics, reports, users, settings, demo]):
        control = link('tour-home', icon('demo')+'Start guided tour', 'launch') if title != "demo" else ""
        pages.append(f"""<section class="page" tabindex="-1" id="{title}" aria-label="{LABELS[title]}">
            <div class="spread heading"><h1>{LABELS[title]}</h1>{control}</div>
            {guide(title) if title in STEPS else ''}{fn()}</section>""")
    css = Path(__file__).with_name("theme.css").read_text(encoding="utf-8")
    for key in LABELS:
        first = "body:not(:has(:target)) " + ".nav-home," if key == "home" else ""
        css += f"\n{first}body:has(#{key}:target, #{key} :target) .nav-{key}" + "{background:#56d5d4;color:#071742}"
    digest = base64.b64encode(hashlib.sha256(css.encode()).digest()).decode()
    policy = (f"default-src 'none'; style-src 'sha256-{digest}'; script-src 'none'; connect-src 'none'; "
              "base-uri 'none'; form-action 'none'; frame-src 'none'; object-src 'none'; worker-src 'none'")
    return f"""<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="{policy}">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer"><meta name="robots" content="noindex,nofollow,noarchive">
<title>Day-Zero Close · Public simulation</title><style>{css}</style></head>
<body>{sidebar()}<main>
<header><div><strong>Public simulation</strong><span>Synthetic data only</span></div>
<b>{icon('lock')} Payments blocked</b></header>
<div class="workspace">{''.join(pages)}
<footer>Read-only simulation · No uploads, live services or transactions</footer></div></main></body></html>""".encode()


def build(target):
    html = render()
    target.mkdir(parents=True, exist_ok=False)
    site = target / "site"
    site.mkdir()
    (site / "index.html").write_bytes(html)
    archive = target / "day-zero-public-demo.zip"
    with ZipFile(archive, "x") as z:
        z.writestr(ZipInfo("index.html"), html, compress_type=ZIP_DEFLATED, compresslevel=9)
    for f in (site / "index.html", archive):
        print(hashlib.sha256(f.read_bytes()).hexdigest(), f)


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Usage: python3 -I -B public-demo/build.py NEW_OUTPUT_DIRECTORY")
    build(Path(sys.argv[1]))
