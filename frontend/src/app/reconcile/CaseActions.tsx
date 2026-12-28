"use client";

import { useState, type ReactNode } from "react";
import { Pencil, Send, ShieldCheck } from "lucide-react";
import { useApp } from "@/components/AppProvider";
import { workspaceAction } from "@/lib/api";
import { formatCurrency } from "@/lib/format";
import type { AmountField, CaseReview, InvoiceRecord } from "@/types";

type Props = { invoice: InvoiceRecord };
const names = { subtotal: "Subtotal", tax_total: "Tax", printed_total: "Invoice total" };
const labels = { request: "Review requested", hold: "Kept on hold", proceed: "Proceed to further review", correct: "Corrected" };
const submit = "rounded-lg bg-[#000042] px-3 py-2 font-semibold text-white disabled:opacity-40";
const input = "w-full rounded-lg border border-slate-300 bg-white p-2 text-slate-900";

function supported(i: InvoiceRecord) {
  return i.source === "UPLOADED" || (i.source === "LENSKART_SYNTHETIC" && i.invoice_id.startsWith("LK-INV-"));
}

function ReviewForm({ invoice, field, request, cancel }: Props & { field?: AmountField; request?: boolean; cancel: () => void }) {
  const { applyReview, showToast } = useApp();
  const [comment, setComment] = useState("");
  const [value, setValue] = useState(field ? String(invoice.review?.values[field] ?? invoice[field]) : "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const canProceed = invoice.review ? !invoice.review.issues.length :
    (invoice.decision === "READY_FOR_PAYMENT" && invoice.guard_verdict === "ALLOW" && !!invoice.grn_number) ||
    (invoice.decision === "ASK" && !!invoice.bundle?.matched && /CSV parser|JSON parser/.test(invoice.source_dataset));
  const [decision, setDecision] = useState("hold");

  return <form className="w-full space-y-2 rounded-xl bg-indigo-50 p-3 text-xs" onSubmit={async (e) => {
    e.preventDefault();
    if (busy || !comment.trim()) return;
    setBusy(true);
    setError("");
    try {
      const result = await workspaceAction<CaseReview>("case", {
        invoice_id: invoice.invoice_id, entity_id: invoice.entity_id, revision: invoice.review?.revision ?? 0,
        comment, action: field ? "correct" : request ? "request" : decision,
        ...(field ? { field, value } : {}),
      });
      applyReview(invoice.invoice_id, result);
      showToast(request ? "Review requested · Payment blocked" : "Saved to case history · Payment blocked");
      cancel();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save this review.");
    } finally { setBusy(false); }
  }}>
    {field ? <label className="block font-semibold">{names[field]} ({invoice.currency})
      <input className={input} inputMode="decimal" required value={value} onChange={(e) => setValue(e.target.value)} />
    </label> : request ? <p>Share this case and its extracted fields with the entity’s Finance Controller. No message is sent.</p> :
      <label className="block font-semibold">Review outcome
        <select className={input} value={decision} onChange={(e) => setDecision(e.target.value)}>
          <option value="hold">Keep on hold</option>
          <option disabled={!canProceed} value="proceed">Proceed to further review</option>
        </select>
      </label>}
    {!request && !field && !canProceed && <p>Resolve all exceptions and verify the supporting documents before proceeding.</p>}
    <label className="block">Review comment
      <textarea required rows={2} maxLength={500} className={input} value={comment} onChange={(e) => setComment(e.target.value)} />
    </label>
    <p>Saved with extracted fields and reviewer history. {field ? "Checks run again." : request ? "" : "This closes the review."} Payment stays blocked.</p>
    {error && <p role="alert" className="text-rose-800">{error}</p>}
    <div className="flex gap-3">
      <button type="submit" className={submit} disabled={busy || !comment.trim()}>{field ? "Save correction" : request ? "Submit request" : "Save decision"}</button>
      <button type="button" disabled={busy} onClick={cancel}>Cancel</button>
    </div>
  </form>;
}

export function CaseActions({ invoice, children }: Props & { children: ReactNode }) {
  const { session, hosted } = useApp();
  const [open, setOpen] = useState<"request" | "decision" | null>(null);
  const controller = session?.role === "Finance Controller (Manager)";
  const operator = session?.role === "AP Operator";
  const r = invoice.review;
  const locked = !supported(invoice) || invoice.decision === "PAYMENT_RELEASED" || !!r?.closed;
  return <div className="w-full space-y-2 border-t border-slate-100 pt-3 text-xs">
    <div aria-label="Case actions" role="group" className="flex flex-wrap gap-2 [&>*]:inline-flex [&>*]:items-center [&>*]:gap-1 [&>*]:rounded-lg [&>*]:border [&>*]:border-slate-200 [&>*]:px-2.5 [&>*]:py-2 [&>*]:font-semibold [&>*]:text-teal-800 [&>button:disabled]:cursor-not-allowed [&>button:disabled]:text-slate-400">
      {children}
      <button disabled={locked || !operator || r?.requested} onClick={() => setOpen("request")}><Send size={13}/>Request review</button>
      <button disabled={locked || !controller} onClick={() => setOpen("decision")}><ShieldCheck size={13}/>Record decision</button>
    </div>
    <details className="leading-5 text-slate-600">
      <summary className="cursor-pointer font-medium">Why are some actions unavailable?</summary>
      <p>{locked ? "Closed reviews, simulated approvals, sales reports and local scans are read-only for corrections and decisions." :
        "AP Operators may request review once. Only Finance Controllers can correct amounts or record a decision."}</p>
      <p>{hosted ? "Demo hold, draft and batch actions are disabled in hosted mode." :
        "Confirm hold applies to unconfirmed demo holds. Drafts need an open information request. Batch review requires an eligible, unreviewed demo invoice and Controller access."}</p>
    </details>
    {open && !locked && <ReviewForm key={open} invoice={invoice} request={open === "request"} cancel={() => setOpen(null)}/>}
    {r && <details className="rounded-lg bg-slate-50 p-2">
      <summary className="cursor-pointer font-semibold text-indigo-900">Case history ({r.revision}) · {labels[r.history[r.history.length - 1].action]}</summary>
      {r.history.map((event, i) => <div key={i} className="mt-2 border-t border-slate-200 pt-2 [overflow-wrap:anywhere]">
        <p>{event.role === "APOperator" ? "AP Operator" : "Finance Controller"} · {new Date(event.at).toLocaleString()}</p>
        <strong>{labels[event.action]} {event.field && names[event.field] + " · " + event.before + " → " + event.after}</strong>
        <p>{event.comment}</p>
      </div>)}
    </details>}
  </div>;
}

export function WorkingFields({ invoice }: Props) {
  const { session } = useApp();
  const [edit, setEdit] = useState<AmountField | null>(null);
  if (!supported(invoice) || invoice.decision === "PAYMENT_RELEASED") return null;
  const r = invoice.review;
  const canEdit = session?.role === "Finance Controller (Manager)" && !r?.closed;
  const money = (n: number) => formatCurrency(n, invoice.currency);
  return <section className="space-y-2 border-b border-slate-200 p-3 text-xs" aria-label="Working amounts">
    <div className="flex flex-wrap justify-between gap-2">
      {(Object.keys(names) as AmountField[]).map((field) => <div key={field}>
        <span className="text-slate-600">{names[field]}</span>
        <div className="flex items-center gap-1 font-semibold">
          {money(r?.values[field] ?? invoice[field])}
          {canEdit && <button aria-label={"Edit " + names[field].toLowerCase()} onClick={() => setEdit(field)}
            className="rounded p-1.5 text-teal-800 hover:bg-teal-50"><Pencil size={13}/></button>}
        </div>
        {r && r.values[field] !== r.original[field] && <p>Original {money(r.original[field])}</p>}
      </div>)}
    </div>
    {edit && canEdit && <ReviewForm key={edit} invoice={invoice} field={edit} cancel={() => setEdit(null)}/>}
    {r && <>
      <p className="font-medium">Recalculated {money(r.computed_total)} · {r.computed_total === r.values.printed_total ? "Totals agree" : "Totals differ"}</p>
      {r.issues.map((message) => <p key={message} className="text-amber-900">{message}</p>)}
      <p className="text-slate-600">Original extraction and comparisons below</p>
    </>}
  </section>;
}
