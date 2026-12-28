import { cn, formatCurrency, formatINR, maskAccount } from "@/lib/format";
import type { InvoiceRecord } from "@/types";
import { SupportCheck } from "./SupportCheck";
import { isSalesPack } from "./InvoicePreview";

type Props = { invoice: InvoiceRecord };

const fieldLabels = { MATCH: "Match", MISMATCH: "Differs", MISSING: "Missing", NEUTRAL: "Check" };
const fieldPriority = { MATCH: 3, MISMATCH: 0, MISSING: 1, NEUTRAL: 2 };

export function Fields({ invoice }: Props) {
  const fields = [...invoice.field_comparisons].sort((a, b) => fieldPriority[a.status] - fieldPriority[b.status]);
  if (!fields.length) return <p className="p-4">No comparisons available.</p>;

  const flagged = fields.filter((field) => field.status !== "MATCH");
  const matches = fields.filter((field) => field.status === "MATCH");
  const table = (rows: typeof fields) => (
    <table className="w-full table-fixed text-left text-xs [overflow-wrap:anywhere]">
      <thead className="bg-slate-50 text-[11px] text-slate-600">
        <tr>
          <th className="w-[32%] px-3 py-2 font-medium">Field</th>
          <th className="px-2 py-2 font-medium">{isSalesPack(invoice) ? "Reported" : "Extracted"}</th>
          <th className="px-2 py-2 font-medium">Expected</th>
        </tr>
      </thead>
      <tbody className="divide-y divide-slate-100">
        {rows.map((field) => (
          <tr
            key={field.key}
            className={cn(
              "align-top",
              field.status === "MISMATCH" && "bg-rose-50/60",
              field.status === "MISSING" && "bg-amber-50/60"
            )}
          >
            <th scope="row" className="px-3 py-2.5 font-medium text-slate-800">
              {field.label}
              <div className={cn("mt-1 text-[11px] font-medium",
                field.status === "MATCH" ? "text-emerald-700" : field.status === "MISMATCH" ? "text-rose-700" : "text-amber-800"
              )}>
                {fieldLabels[field.status]}
              </div>
            </th>
            <td className="px-2 py-2.5 tabular-nums">
              {field.key === "iban" ? maskAccount(field.extracted) : field.extracted}
              {field.confidence != null && Number.isFinite(field.confidence) ? (
                <div className="mt-1 text-[11px] text-slate-500">{Math.round(field.confidence * 100)}% {isSalesPack(invoice) ? "sample confidence" : "confidence"}</div>
              ) : <div className="mt-1 text-[11px] text-slate-500">Confidence unavailable</div>}
            </td>
            <td className="px-2 py-2.5 tabular-nums text-slate-600">
              {field.key === "iban" ? maskAccount(field.expected) : field.expected}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
  return (
    <div className="text-xs">
      {invoice.extraction ? <section aria-label="Live extraction evidence" className="space-y-2 border-y border-teal-200 bg-teal-50 p-3 text-xs leading-5 [overflow-wrap:anywhere]">
        <strong className="text-teal-900">Bedrock extraction · {invoice.extraction.model}</strong>
        <p>{invoice.extraction.source} · {invoice.extraction.region} · ref {invoice.extraction.reference}</p>
        <p>Invoice {invoice.invoice_number} · Vendor {invoice.extraction.vendor_id || "unverified"}</p>
        <p>{invoice.po_number || "PO missing"} · Line {invoice.extraction.po_line_id || "missing"} · {invoice.extraction.sku || "SKU missing"} · {invoice.extraction.units || "?"} units</p>
        {invoice.extraction.uncertain_fields.length > 0 && <p className="text-rose-800">Uncertain · {invoice.extraction.uncertain_fields.join(", ")}</p>}
        <details><summary className="cursor-pointer font-semibold text-teal-900">Invocation evidence</summary>
          <p>{invoice.extraction.operation} · {invoice.extraction.observed_at} · {invoice.extraction.latency_ms} ms</p>
          <p>Tokens {invoice.extraction.input_tokens} in / {invoice.extraction.output_tokens} out · {invoice.extraction.auth}</p>
          <p>Source SHA-256 {invoice.extraction.sha256}</p>
          <p>Managed review {invoice.extraction.managed_review ? "on" : "off"}. No calibrated field confidence. Payment blocked.</p>
        </details>
        <SupportCheck invoice={invoice} />
      </section> : <p className="bg-slate-50 px-3 py-2 text-slate-600">{invoice.source === "UPLOADED" ? "Parser or device OCR · no LLM extraction" :
        invoice.source === "LOCAL_GINESYS" ? "Cached scan results · no live extraction" : isSalesPack(invoice) ? "Sales report fields · sample confidence" : "Sample invoice · fixture values"}</p>}
      {flagged.length > 0 ? (
        <section aria-label="Field exceptions">
          <h3 className="px-3 py-2 font-semibold text-amber-900">Needs review · {flagged.length}</h3>
          {table(flagged)}
        </section>
      ) : <p className="p-3 font-medium text-teal-800">All compared fields match</p>}
      {matches.length > 0 && (
        <details key={invoice.invoice_id} className="border-t border-slate-200">
          <summary className="cursor-pointer px-3 py-3 font-semibold text-teal-800 hover:bg-teal-50">
            Matched fields ({matches.length}) <span className="ml-1 font-normal text-slate-500">Values and confidence</span>
          </summary>
          {table(matches)}
        </details>
      )}
    </div>
  );
}

function quantity(value: number) {
  return value.toLocaleString("en-IN");
}

export function OrderLinks({ invoice }: Props) {
  if (invoice.bundle) {
    const b = invoice.bundle;
    return <section className="space-y-2 p-4 text-xs [overflow-wrap:anywhere]">
      <h3 className="font-semibold">{b.matched ? "Supplied documents agree" : "Supplied documents differ"}</h3>
      <p>{b.po_number} · {b.grn_number} · Single SKU</p>
      <p>{b.ordered} ordered · {b.received} received · {b.billed} billed</p>
      {Object.entries(b.sources).map(([role, doc]) => (
        <p key={role}>{role.toUpperCase()} · {doc.engine} · SHA-256 {doc.sha256.slice(0, 12)}</p>
      ))}
      <p className="text-slate-600">Compared within this bundle only. No live ERP or bank verification.</p>
    </section>;
  }
  const links = invoice.po_grn_links;
  if (!links || isSalesPack(invoice)) {
    return (
      <dl className="divide-y divide-slate-100 px-4 text-xs [overflow-wrap:anywhere]">
        <div className="flex justify-between gap-4 py-3">
          <dt className="text-slate-600">{isSalesPack(invoice) ? "Sample order" : "Purchase order"}</dt>
          <dd className="font-medium">{invoice.po_number || "Unavailable"}</dd>
        </div>
        <div className="flex justify-between gap-4 py-3">
          <dt className="text-slate-600">Goods receipt</dt>
          <dd className={cn("font-medium", !invoice.grn_number && "text-amber-800")}>{invoice.grn_number || "Missing"}</dd>
        </div>
        <div className="flex justify-between gap-4 py-3">
          <dt className="text-slate-600">Invoice</dt>
          <dd className="font-medium">{invoice.invoice_number}</dd>
        </div>
      </dl>
    );
  }

  const amountOver = links.cumulative_invoiced_inr - links.po_authorized_inr;
  const qtyOver = links.cumulative_invoiced_qty - links.cumulative_grn_qty;
  return (
    <div className="p-4 text-xs tabular-nums [overflow-wrap:anywhere]">
      <div className="flex flex-wrap items-center justify-between gap-1 font-medium text-[#000042]">
        <span>{links.po_number}</span>
        <span>{quantity(links.po_ordered_qty)} units ordered</span>
      </div>
      <div className="mt-3 flex justify-between border-y border-slate-100 py-3">
        <div><p className="mb-1 text-slate-600">Received</p><strong className="text-base">{quantity(links.cumulative_grn_qty)}</strong></div>
        <div><p className="mb-1 text-slate-600">Billed</p><strong className="text-base">{quantity(links.cumulative_invoiced_qty)}</strong></div>
        <div className="text-right">
          <p className="mb-1 text-slate-600">{qtyOver > 0 ? "Excess" : "Remaining"}</p>
          <strong className={cn("text-base", qtyOver > 0 && "text-rose-700")}>{quantity(Math.abs(qtyOver))}</strong>
        </div>
      </div>
      {[
        { title: "Goods receipts", rows: links.grns.map((g) => ({ id: g.grn_number, date: g.date, qty: g.received_qty })) },
        { title: "Invoices", rows: links.linked_invoices.map((i) => ({ id: i.invoice_number, date: i.date, qty: i.qty })) },
      ].map(({ title, rows }) => (
        <div key={title}>
          <h4 className="mt-4 mb-1 text-[11px] font-semibold text-slate-600">{title} ({rows.length})</h4>
          {rows.map((row) => (
            <div
              key={row.id}
              className={cn("grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 rounded-md py-1.5",
                row.id === invoice.invoice_number && "bg-blue-50 font-semibold text-blue-900"
              )}
            >
              <span>{row.id}{row.id === invoice.invoice_number && " · Current"}</span>
              <span className="text-slate-500">{row.date}</span>
              <span className="w-12 text-right">{quantity(row.qty)}</span>
            </div>
          ))}
        </div>
      ))}
      <div className="mt-3 space-y-1.5 border-t border-slate-200 pt-3">
        <div className="flex justify-between text-slate-600"><span>Order limit</span>{formatINR(links.po_authorized_inr)}</div>
        <div className="flex justify-between text-slate-600"><span>Total billed</span>{formatINR(links.cumulative_invoiced_inr)}</div>
        {amountOver > 0 && <div className="flex justify-between font-semibold text-rose-700"><span>Above limit</span>{formatINR(amountOver)}</div>}
      </div>
    </div>
  );
}

export function recordedChecks(invoice: InvoiceRecord) {
  // Keep the list tied to recorded evidence. Some fixtures only provide a subset.
  const checks = invoice.historical_checks?.length
    ? [...invoice.historical_checks]
    : invoice.features.map((feature) => ({
        check: feature.label,
        value: feature.value,
        rule: "",
        status: !feature.triggered ? "PASS" : feature.severity === "CRITICAL" ? "FAIL" : "WARN",
      }));
  if (invoice.review) {
    const review = invoice.review;
    const now = [
      { check: "Recalculated total", value: formatCurrency(review.computed_total, invoice.currency),
        rule: "Current subtotal plus tax", status: review.computed_total === review.values.printed_total ? "PASS" : "FAIL" },
      ...review.issues.map((issue) => ({ check: issue, value: "Blocked", rule: "Current review", status: "FAIL" })),
    ];
    return [...now, ...checks.map((c) => ({ ...c, check: "Original · " + c.check }))];
  }
  return checks.sort((a, b) => Number(a.status === "PASS") - Number(b.status === "PASS"));
}

export function Checks({ checks }: { checks: ReturnType<typeof recordedChecks> }) {
  if (!checks.length) return <p className="p-4">No check results recorded.</p>;
  const passed = checks.filter((check) => check.status === "PASS");
  const exceptions = checks.filter((check) => check.status !== "PASS");
  const list = (rows: typeof checks) => (
    <ul className="divide-y divide-slate-100 text-xs [overflow-wrap:anywhere]">
      {rows.map((check) => (
        <li key={check.check} className="grid grid-cols-[1.5fr_1fr_auto] items-center gap-3 px-3 py-3">
          <div>
            <div className="font-medium">{check.check}</div>
            {check.rule && <div className="mt-1 text-[11px] text-slate-600">{check.rule}</div>}
          </div>
          <div className="tabular-nums">{check.value}</div>
          <span className={cn("text-[11px] font-semibold",
            check.status === "PASS" ? "text-emerald-700" : check.status === "WARN" ? "text-amber-800" : "text-rose-700"
          )}>
            {check.status === "PASS" ? "Pass" : check.status === "WARN" ? "Review" : "Fail"}
          </span>
        </li>
      ))}
    </ul>
  );
  return (
    <>
      {list(exceptions)}
      {passed.length > 0 && <details className="border-t border-slate-200 text-xs">
        <summary className="cursor-pointer p-3 font-semibold text-teal-800">Passed checks ({passed.length})</summary>
        {list(passed)}
      </details>}
    </>
  );
}

export function Journal({ invoice }: Props) {
  const difference = invoice.proposed_je.reduce((net, row) => net + Math.round(row.debit * 100) - Math.round(row.credit * 100), 0);
  return (
    <div className="space-y-4 p-4 text-xs">
      {invoice.proposed_je.length > 0 && (
        <div>
          <div className="mb-2 flex flex-wrap justify-between gap-1 font-semibold">
            <span>Proposed entry</span>
            <span className={difference === 0 ? "text-emerald-700" : "text-rose-700"}>
              {difference === 0 ? "Balanced" : `Difference ${formatINR(Math.abs(difference) / 100)}`}
            </span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-right text-xs tabular-nums">
              <thead className="text-[11px] text-slate-600">
                <tr><th className="text-left">Account</th><th className="p-2">Debit</th><th>Credit</th></tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {invoice.proposed_je.map((row, index) => (
                  <tr key={index}>
                    <td className="py-2 text-left"><span className="text-slate-500">{row.account_code}</span> {row.account_name}</td>
                    <td className="px-2">{row.debit ? formatINR(row.debit) : "—"}</td>
                    <td>{row.credit ? formatINR(row.credit) : "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {invoice.email_thread.map((message) => (
        <article key={message.id} className={cn("space-y-2 rounded-lg border p-3 [overflow-wrap:anywhere]",
          message.suspicious ? "border-rose-200 bg-rose-50" : "border-slate-200 bg-slate-50"
        )}>
          {message.suspicious && <p className="font-semibold text-rose-800">Suspicious request · {message.flag_reason}</p>}
          <h4 className="font-medium">{message.subject}</h4>
          <div className="text-[11px] text-slate-600">{message.from} · {message.date}</div>
          <p className="whitespace-pre-wrap text-slate-700">{message.body}</p>
        </article>
      ))}
      {!invoice.proposed_je.length && !invoice.email_thread.length && <p>No entry or correspondence recorded.</p>}
    </div>
  );
}
