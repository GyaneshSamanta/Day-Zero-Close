"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowRight, Check, ClipboardList, Lock, Play, Search, Upload, X } from "lucide-react";
import { isReleaseEligible } from "@/lib/api";
import { AppShell } from "@/components/AppShell";
import { useApp } from "@/components/AppProvider";
import { UploadInvoiceModal } from "@/components/UploadInvoiceModal";
import { categoryLabel, cn, formatINR } from "@/lib/format";
import type { InvoiceRecord } from "@/types";
import { CaseActions, WorkingFields } from "./CaseActions";
import { Checks, Fields, Journal, OrderLinks, recordedChecks } from "./Evidence";
import { InvoicePreview, isSalesPack, sourceLabel } from "./InvoicePreview";

const filters = {
  ALL: "All",
  HOLD: "On hold",
  ASK: "Needs info",
  READY: "Ready",
  RELEASED: "Approved",
  GINESYS: "Local scans",
};

function matchesFilter(invoice: InvoiceRecord, filter: string) {
  if (invoice.source === "LOCAL_GINESYS") return filter === "GINESYS";
  switch (filter) {
    case "ALL": return true;
    case "HOLD": return invoice.decision === "HOLD";
    case "ASK": return invoice.decision === "ASK";
    case "READY": return isReleaseEligible(invoice);
    case "RELEASED": return invoice.decision === "PAYMENT_RELEASED";
    default: return filter === invoice.category;
  }
}

// Row and status links survive a reload and preserve the entry point from Demo or Analytics.
function updateSelection(filter: string, invoiceId?: string) {
  const params = new URLSearchParams();
  if (filter !== "ALL") params.set("filter", filter);
  if (invoiceId) params.set("invoice", invoiceId);
  window.history.replaceState(null, "", params.size ? `/reconcile?${params}` : "/reconcile");
}

function requested(invoice: InvoiceRecord) {
  return invoice.decision === "ASK" && !!invoice.drafted_email
    && invoice.email_thread.some((message) => message.body === invoice.drafted_email);
}

function status(invoice: InvoiceRecord) {
  if (invoice.review) return { label: invoice.review.requested ? "Review requested" : invoice.review.closed ? "Reviewed" : "In review", tone: "text-indigo-800 bg-indigo-50" };
  if (invoice.decision === "PAYMENT_RELEASED") return { label: "Approved", tone: "text-teal-800 bg-teal-50" };
  if (invoice.decision === "HOLD") return { label: invoice.hold_confirmed ? "Held" : "On hold", tone: "text-rose-800 bg-rose-50" };
  if (invoice.decision === "ASK") return { label: requested(invoice) ? "Requested" : "Needs info", tone: "text-amber-900 bg-amber-50" };
  if (isReleaseEligible(invoice)) return { label: "Ready", tone: "text-emerald-800 bg-emerald-50" };
  return { label: "Review only", tone: "text-slate-700 bg-slate-100" };
}

function reason(invoice: InvoiceRecord) {
  if (invoice.review) return (invoice.review.issues[0] || "Review recorded") + " · Payment blocked";
  if (invoice.decision === "PAYMENT_RELEASED") return `Approved by ${invoice.released_by || "Finance"} · ${invoice.released_at || "Demo"}`;
  if (isReleaseEligible(invoice)) return "Ready for manual approval";
  if (invoice.decision === "READY_FOR_PAYMENT") return "Excluded from batch approval";
  if (requested(invoice)) return "Request logged · Payment remains blocked";
  if (invoice.hold_confirmed) return "Hold confirmed · Payment blocked";
  if (invoice.extraction) return invoice.ai_diagnosis || "Verify the model output · Payment blocked";
  if (invoice.bundle) return invoice.ai_diagnosis;
  switch (invoice.category) {
    case "QTY_ABOVE_GRN": {
      if (isSalesPack(invoice)) return "Returned order · Credit note required";
      const link = invoice.po_grn_links;
      const excess = link && link.cumulative_invoiced_qty - link.cumulative_grn_qty;
      return excess && excess > 0 ? `${excess.toLocaleString("en-IN")} units overbilled` : "Billed quantity exceeds receipts";
    }
    case "BEC_BANK_FRAUD": return "Bank account differs from vendor record";
    case "MISSING_GRN": return "Goods receipt missing";
    case "PROMPT_INJECTION": return "Payment instructions detected in document";
    case "ILLEGIBLE_HANDWRITING": return `Clearer scan needed · ${Math.round((invoice.ocr_min_confidence ?? 0) * 100)}% confidence`;
    case "TAX_OR_TOTAL_MATH_ERROR": return "Tax and subtotal differ from the invoice total";
    case "CLEAN": return "Additional verification required";
    default: return categoryLabel(invoice.category);
  }
}

function InvoiceQueue({ rows, active, onSelect }: {
  rows: InvoiceRecord[];
  active: InvoiceRecord;
  onSelect: (id: string) => void;
}) {
  const current = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const row = current.current;
    const queue = row?.parentElement;
    if (!row || !queue) return;
    const bounds = queue.getBoundingClientRect();
    const item = row.getBoundingClientRect();
    if (item.top < bounds.top) queue.scrollTop += item.top - bounds.top;
    if (item.bottom > bounds.bottom) queue.scrollTop += item.bottom - bounds.bottom;
  }, [active.invoice_id]);

  return (
    <>
      <select
        value={active.invoice_id}
        aria-label="Invoice queue"
        onChange={(event) => onSelect(event.target.value)}
        className="w-full min-w-0 truncate rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs md:hidden"
      >
        {rows.map((row) => (
          <option key={row.invoice_id} value={row.invoice_id}>
            {row.invoice_number} · {status(row).label} · {row.vendor_name}
          </option>
        ))}
      </select>
      <aside
        aria-label="Invoice queue"
        className="hidden max-h-[max(400px,calc(100dvh-176px))] min-w-0 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200 bg-white md:block"
      >
        {rows.map((row, index) => {
          const selected = row.invoice_id === active.invoice_id;
          const badge = status(row);
          return (
            <button
              key={row.invoice_id}
              ref={selected ? current : null}
              type="button"
              tabIndex={selected ? 0 : -1}
              aria-current={selected ? "true" : undefined}
              aria-keyshortcuts="ArrowUp ArrowDown Home End"
              onClick={() => onSelect(row.invoice_id)}
              onKeyDown={(event) => {
                const next = event.key === "ArrowUp" ? index - 1 : event.key === "ArrowDown" ? index + 1
                  : event.key === "Home" ? 0 : event.key === "End" ? rows.length - 1 : null;
                if (next === null) return;
                event.preventDefault();
                if (!rows[next]) return;
                (event.currentTarget.parentElement?.children[next] as HTMLButtonElement)?.focus();
                onSelect(rows[next].invoice_id);
              }}
              className={cn(
                "block w-full border-l-[3px] px-3 py-3 text-left transition-colors focus-visible:-outline-offset-2",
                selected ? "border-l-blue-600 bg-blue-50" : "border-l-transparent hover:bg-slate-50"
              )}
            >
              <div className="flex items-center justify-between gap-1">
                <span className="truncate text-xs font-semibold text-[#000042]" title={row.invoice_number}>{row.invoice_number}</span>
                <span className={cn("shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold", badge.tone)}>{badge.label}</span>
              </div>
              <div className="mt-1 truncate text-[11px] text-slate-600" title={row.vendor_name}>{row.vendor_name}</div>
              <div className="mt-1 flex items-center justify-between gap-2 text-[11px]">
                <span className="font-medium tabular-nums text-slate-800">{formatINR(row.review?.inr_equivalent ?? row.inr_equivalent, true)}</span>
                <span className="truncate text-slate-500">
                  {isSalesPack(row) ? "Sales pack" : row.source === "UPLOADED" ? "Upload" : row.language_label.split(" ")[0]}
                </span>
              </div>
            </button>
          );
        })}
      </aside>
    </>
  );
}

const actionClass = "inline-flex min-h-9 items-center justify-center gap-2 rounded-lg bg-[#000042] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1a1a66] disabled:opacity-40";
type Panel = "fields" | "links" | "checks" | "record";

function InvoiceReview({ invoice, onNext }: { invoice: InvoiceRecord; onNext?: () => void }) {
  const { session, confirmHold, sendAskQuery } = useApp();
  const [panel, setPanel] = useState<Panel>("fields");
  const [draft, setDraft] = useState(invoice.drafted_email || "");
  const editor = useRef<HTMLTextAreaElement>(null);
  const logged = requested(invoice);
  const canAsk = invoice.decision === "ASK" && !logged;
  const canReview = session?.auth_method === "DEMO" && (session.role === "AP Operator" || session.can_release_payments);
  const badge = status(invoice);
  const checks = recordedChecks(invoice);
  const panels: { id: Panel; label: string }[] = [
    { id: "fields", label: "Fields" },
    { id: "links", label: invoice.po_grn_links && !isSalesPack(invoice) ? "1:N:N links" : "PO / GRN" },
    { id: "checks", label: `Checks (${checks.length})` },
    { id: "record", label: canAsk ? "Draft" : invoice.email_thread.length ? "History" : "Journal" },
  ];

  const openDraft = () => {
    setPanel("record");
    requestAnimationFrame(() => editor.current?.focus());
  };

  return (
    <section className="min-w-0 space-y-3" aria-label="Invoice review">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className="min-w-0 flex-[1_1_280px] space-y-1.5 [overflow-wrap:anywhere]" aria-live="polite">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-600">
            <span className="font-semibold text-[#000042]">{invoice.invoice_number}</span>
            <span>·</span>
            <span>{sourceLabel(invoice)}</span>
            <span>·</span>
            <span>{invoice.source === "UPLOADED" ? invoice.source_dataset : invoice.language}</span>
          </div>
          <h2 className="text-sm font-semibold text-[#000042]">{invoice.vendor_name} · {formatINR(invoice.review?.inr_equivalent ?? invoice.inr_equivalent)}</h2>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className={cn("inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-semibold", badge.tone)}>
              {invoice.hold_confirmed || logged ? <Check size={12} /> : invoice.guard_verdict === "BLOCK" && <Lock size={12} />}
              {badge.label}
            </span>
            <span className="text-slate-700">{reason(invoice)}</span>
          </div>
        </div>
        {onNext && <button className="inline-flex items-center gap-1 text-xs font-medium text-teal-800" onClick={onNext}>Next invoice <ArrowRight size={15} /></button>}
        <CaseActions invoice={invoice}>
          <button disabled={invoice.decision !== "HOLD" || invoice.hold_confirmed || !canReview || !!invoice.review}
            onClick={() => confirmHold(invoice.invoice_id)}><Lock size={13} /> Confirm hold</button>
          <button disabled={!canAsk || !canReview} onClick={openDraft}>
            <ClipboardList size={13} /> {panel === "record" && canAsk ? "Edit request" : "Open draft"}
          </button>
          {isReleaseEligible(invoice) && session?.can_release_payments ?
            <Link href={`/batch?invoice=${encodeURIComponent(invoice.invoice_id)}`}>Review in Batch <ArrowRight size={13} /></Link> :
            <button disabled>Review in Batch</button>}
        </CaseActions>
      </div>

      <div className="grid items-start gap-3 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
        <InvoicePreview invoice={invoice} />
        <section className="min-w-0 overflow-hidden rounded-xl border border-slate-200 bg-white text-xs" aria-label="Evidence">
          <div role="tablist" aria-label="Invoice evidence" className="flex justify-between gap-1 overflow-x-auto border-b border-slate-100 px-2">
            {panels.map(({ id, label }, index) => (
              <button
                key={id}
                id={`tab-${id}`}
                role="tab"
                aria-selected={panel === id}
                aria-controls="evidence-content"
                tabIndex={panel === id ? 0 : -1}
                onClick={() => setPanel(id)}
                onKeyDown={(event) => {
                  const next = event.key === "ArrowRight" ? (index + 1) % panels.length
                    : event.key === "ArrowLeft" ? (index + panels.length - 1) % panels.length
                    : event.key === "Home" ? 0 : event.key === "End" ? panels.length - 1 : null;
                  if (next === null) return;
                  event.preventDefault();
                  setPanel(panels[next].id);
                  document.getElementById(`tab-${panels[next].id}`)?.focus();
                }}
                className={cn(
                  "shrink-0 whitespace-nowrap border-b-2 px-1.5 py-3 text-[11px] font-medium sm:px-2 sm:text-xs",
                  panel === id ? "border-[#00BAC6] font-semibold text-[#000042]" : "border-transparent text-slate-600 hover:text-slate-900"
                )}
              >
                {label}
              </button>
            ))}
          </div>
          <div role="tabpanel" id="evidence-content" aria-labelledby={`tab-${panel}`} tabIndex={0}>
            {panel === "fields" && <><WorkingFields invoice={invoice}/><Fields invoice={invoice} /></>}
            {panel === "links" && <OrderLinks invoice={invoice} />}
            {panel === "checks" && <Checks checks={checks} />}
            {panel === "record" && (canAsk && canReview ? (
              <form
                className="space-y-3 p-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (draft.trim()) sendAskQuery(invoice.invoice_id, draft.trim());
                }}
              >
                <label htmlFor="request-draft" className="font-medium text-[#000042]">Request for missing evidence</label>
                <textarea
                  id="request-draft"
                  rows={8}
                  ref={editor}
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  required
                  className="w-full rounded-lg border border-slate-200 p-3 leading-relaxed"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-600">Local record only. No email will be sent.</span>
                  <button type="submit" disabled={!draft.trim()} className={actionClass}>Log request</button>
                </div>
              </form>
            ) : <Journal invoice={invoice} />)}
          </div>
        </section>
      </div>
    </section>
  );
}

function ReconcileContent() {
  const searchParams = useSearchParams();
  const { hosted, session, invoices, loadingInvoices, selectedEntityId, setSelectedEntityId, runReconciliation, showToast } = useApp();
  const [vendor, setVendor] = useState("");
  const [search, setSearch] = useState("");
  const [uploadOpen, setUploadOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const requestedId = searchParams.get("invoice");
  const linked = requestedId
    ? invoices.find((row) => row.invoice_id === requestedId) ?? invoices.find((row) => row.invoice_number === requestedId)
    : null;
  const filter = searchParams.get("filter") || (linked?.source === "LOCAL_GINESYS" ? "GINESYS" : "ALL");
  const previous = useRef({ entity: selectedEntityId, first: invoices[0]?.invoice_id, initialized: !loadingInvoices });

  useEffect(() => {
    if (loadingInvoices) return;
    const first = invoices[0];
    const uploaded = previous.current.initialized && first?.source === "UPLOADED" && first.invoice_id !== previous.current.first;
    const scopeChanged = previous.current.entity !== selectedEntityId;
    previous.current = { entity: selectedEntityId, first: first?.invoice_id, initialized: true };

    // Show the explicit destination, never an unrelated invoice when a link is stale.
    if (uploaded || scopeChanged) {
      setVendor("");
      setSearch("");
      if (uploaded) updateSelection("ALL", first.invoice_id);
      else if (linked && selectedEntityId !== "ALL" && linked.entity_id !== selectedEntityId) {
        updateSelection(filter);
        return;
      }
    }
    const target = uploaded ? first : linked;
    if (target && selectedEntityId !== "ALL" && selectedEntityId !== target.entity_id) {
      setSelectedEntityId(target.entity_id);
      showToast(`Showing ${target.entity_name} for ${target.invoice_number}.`);
    }
  }, [invoices, loadingInvoices, linked, filter, selectedEntityId, setSelectedEntityId, showToast]);

  const scope = invoices.filter((i) => selectedEntityId === "ALL" || i.entity_id === selectedEntityId);
  const vendors = [...new Set(scope.filter((i) => (filter === "GINESYS") === (i.source === "LOCAL_GINESYS")).map((i) => i.vendor_name))].sort();
  const query = search.trim().toLowerCase();
  const searched = scope.filter((i) => (
    (!vendor || i.vendor_name === vendor) &&
    (!query || [i.invoice_number, i.vendor_name, i.po_number].some((field) => field.toLowerCase().includes(query)))
  ));
  const urgency = (row: InvoiceRecord) => row.decision === "PAYMENT_RELEASED" ? 2 : isReleaseEligible(row) ? 1 : 0;
  const rows = searched.filter((i) => matchesFilter(i, filter)).sort((a, b) => urgency(a) - urgency(b));
  const active = requestedId ? rows.find((i) => i.invoice_id === linked?.invoice_id) : rows[0];
  const next = active && rows[rows.indexOf(active) + 1];

  function changeFilter(value: string) {
    if (filter === "GINESYS" || value === "GINESYS") setVendor("");
    updateSelection(value);
  }

  function reset() {
    setSearch("");
    setVendor("");
    if (!scope.length) setSelectedEntityId("ALL");
    updateSelection("ALL");
  }

  return (
    <AppShell
      title="Invoice reconciliation"
      headerSlot={
        <>
          {(!hosted || session?.can_upload) && <button
            onClick={() => setUploadOpen(true)}
            disabled={loadingInvoices}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-2 text-xs font-medium text-[#000042] hover:bg-slate-50 disabled:opacity-40"
          >
            <Upload size={14} /> Upload
          </button>}
          {!hosted && <button
            onClick={async () => {
              setRunning(true);
              try {
                await runReconciliation();
              } catch {
                showToast("Reconciliation unavailable. Try again.", "error");
              } finally {
                setRunning(false);
              }
            }}
            title="Run server checks on 30 sales records from 1 December"
            disabled={loadingInvoices || running}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-[#000042] hover:bg-slate-50 disabled:opacity-40"
          >
            <Play size={13} className="text-teal-700" /> {running ? "Running…" : "Check sales pack"}
          </button>}
        </>
      }
    >
      {loadingInvoices ? (
        <p role="status" className="p-6 text-sm text-slate-600">Loading invoices…</p>
      ) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
            <div className="flex max-w-full items-center gap-1 overflow-x-auto" role="group" aria-label="Queue filters">
              {Object.entries(filters).map(([key, label]) => {
                const count = searched.filter((i) => matchesFilter(i, key)).length;
                if (key === "GINESYS" && !scope.some((i) => i.source === "LOCAL_GINESYS") && filter !== key) return null;
                if (key === "RELEASED" && !count && filter !== key) return null;
                return (
                  <button
                    key={key}
                    onClick={() => changeFilter(key)}
                    aria-pressed={filter === key}
                    className={cn(
                      "shrink-0 rounded-lg px-2.5 py-2 text-xs font-medium",
                      filter === key ? "bg-[#000042] text-white" : "text-slate-600 hover:bg-slate-200"
                    )}
                  >
                    {label} <span className="ml-1 tabular-nums">{count}</span>
                  </button>
                );
              })}
            </div>
            <div className="flex w-full min-w-0 gap-2 text-xs sm:w-auto">
              <select
                value={vendor}
                aria-label="Filter by vendor"
                onChange={(event) => {
                  setVendor(event.target.value);
                  updateSelection(filter);
                }}
                className="min-w-0 w-32 truncate rounded-lg border border-slate-200 bg-white px-2 py-2 sm:w-40"
              >
                <option value="">All vendors</option>
                {vendors.map((name) => <option key={name} value={name}>{name}</option>)}
              </select>
              <div className="relative min-w-0 flex-1 sm:w-52">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-500" size={14} />
                <input
                  type="search"
                  value={search}
                  onChange={(event) => {
                    setSearch(event.target.value);
                    if (requestedId) updateSelection(filter);
                  }}
                  aria-label="Search invoice, vendor or purchase order"
                  placeholder="Invoice, vendor or PO"
                  className="h-full w-full rounded-lg border border-slate-200 bg-white py-2 pl-8 pr-2"
                />
              </div>
            </div>
          </div>
          {!Object.hasOwn(filters, filter) && (
            <button onClick={() => changeFilter("ALL")} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700">
              {categoryLabel(filter)} · {rows.length} <X size={13} aria-label="Clear category" />
            </button>
          )}
          {active ? (
            <div className="grid items-start gap-3 md:grid-cols-[minmax(206px,23%)_minmax(0,1fr)]">
              <InvoiceQueue rows={rows} active={active} onSelect={(id) => updateSelection(filter, id)} />
              <InvoiceReview key={active.invoice_id} invoice={active} onNext={next ? () => updateSelection(filter, next.invoice_id) : undefined} />
            </div>
          ) : (
            <div className="rounded-xl border border-slate-200 bg-white px-4 py-14 text-center text-sm text-slate-700">
              <p role="status">
                {requestedId && !linked ? "This invoice is unavailable in the current dataset."
                  : !scope.length ? "No invoices for this entity." : "No invoices match these filters."}
              </p>
              <button className="mt-3 font-semibold text-blue-700 hover:underline" onClick={reset}>
                {!scope.length ? "Show all entities" : "Show all invoices"}
              </button>
            </div>
          )}
        </div>
      )}
      {uploadOpen && <UploadInvoiceModal open onClose={() => setUploadOpen(false)} />}
    </AppShell>
  );
}

export default function ReconcilePage() {
  return (
    <Suspense fallback={<div role="status" className="p-8 text-xs text-slate-600">Loading invoices…</div>}>
      <ReconcileContent />
    </Suspense>
  );
}
