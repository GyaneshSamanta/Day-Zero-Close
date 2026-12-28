"use client";

import React, { Suspense, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { ArrowRight, Lock } from "lucide-react";
import { AppShell, useScopedQueue } from "@/components/AppShell";
import { useApp } from "@/components/AppProvider";
import { ConfirmReleaseModal } from "@/components/ConfirmReleaseModal";
import { isReleaseEligible } from "@/lib/api";
import { categoryLabel, cn, formatINR } from "@/lib/format";

export default function BatchApprovePage() {
  return (
    <Suspense fallback={<AppShell title="Batch Approve">Loading batch…</AppShell>}>
      <BatchQueue />
    </Suspense>
  );
}

function BatchQueue() {
  const { session, selectedEntityId } = useApp();
  const { scoped, ready, loading } = useScopedQueue();
  const requestedId = useSearchParams().get("invoice");
  const target = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [modalOpen, setModalOpen] = useState(false);
  const [bucket, setBucket] = useState<"Ready" | "Approved" | "Needs fixing">("Ready");
  const approved = scoped.filter((inv) => inv.decision === "PAYMENT_RELEASED");
  const fixing = scoped.filter((inv) => inv.decision !== "PAYMENT_RELEASED" && !isReleaseEligible(inv));
  const buckets = { Ready: ready, Approved: approved, "Needs fixing": fixing };
  const current = buckets[bucket];
  const canApprove = Boolean(session?.can_release_payments);
  const chosenInvoices = ready.filter((i) => selected.has(i.invoice_id));
  const chosenTotal = chosenInvoices.reduce((a, i) => a + i.inr_equivalent, 0);
  const allChecked = ready.length > 0 && chosenInvoices.length === ready.length;
  const targetAvailable = ready.some((inv) => inv.invoice_id === requestedId);

  useEffect(() => {
    setSelected(new Set());
    setModalOpen(false);
    setBucket("Ready");
  }, [selectedEntityId, requestedId]);

  useEffect(() => {
    // Deep links locate the invoice. Approval always requires a fresh, explicit selection.
    if (!targetAvailable || !target.current) return;
    target.current.scrollIntoView({ block: "center" });
    if (canApprove) target.current.focus({ preventScroll: true });
  }, [requestedId, targetAvailable, canApprove]);

  const toggle = (id: string) => {
    if (!canApprove) return;
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <AppShell
      title="Batch Approve"
      headerSlot={bucket === "Ready" && (
        <button
          disabled={!chosenInvoices.length || !canApprove}
          onClick={() => setModalOpen(true)}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#00BAC6] px-3 py-2 text-xs font-bold text-[#000042] tabular-nums transition hover:bg-[#00a6b1] disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500"
        >
          <Lock className="h-3.5 w-3.5" />
          Approve ({chosenInvoices.length}){chosenInvoices.length > 0 && ` · ${formatINR(chosenTotal, true)}`}
        </button>
      )}
    >
      <div className="space-y-4 sm:space-y-5">
        <div role="group" aria-label="Invoice status" className="grid grid-cols-3 gap-2 sm:gap-3">
          {(["Ready", "Approved", "Needs fixing"] as const).map((name) => {
            const group = buckets[name];
            const total = group.reduce((sum, item) => sum + item.inr_equivalent, 0);
            const active = name === bucket;
            return (
              <button key={name} type="button" aria-pressed={active}
                onClick={() => { if (!active) { setSelected(new Set()); setModalOpen(false); setBucket(name); } }}
                className={cn("flex min-w-0 flex-col gap-1 rounded-xl border px-2.5 py-3 text-left tabular-nums transition sm:p-4",
                  active ? "border-[#000042] bg-[#000042] text-white" : "border-slate-200 bg-white text-slate-700 hover:border-teal-600")}>
                <span className="flex items-center gap-1.5 text-[11px] font-semibold sm:text-sm">
                  <span className={cn("size-2 shrink-0 rounded-full", name === "Ready" ? "bg-cyan-400" : name === "Approved" ? "bg-emerald-400" : "bg-amber-400")} />
                  {name}
                </span>
                <span className="flex w-full flex-wrap items-baseline justify-between gap-x-2">
                  <strong className="text-xl sm:text-2xl">{loading ? "—" : group.length}</strong>
                  <span className={cn("text-[11px] sm:text-xs", active ? "text-cyan-100" : "text-slate-500")} title={formatINR(total)}>
                    {loading ? "—" : formatINR(total, true)}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
        {bucket === "Ready" ? (
        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white" aria-busy={loading}>
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3 py-3 text-xs sm:px-5">
            <span role="status" className="font-semibold text-slate-600 tabular-nums">
              {!canApprove
                ? "View only. A finance controller or CFO must approve."
                : chosenInvoices.length > 0
                  ? `${chosenInvoices.length} selected · ${formatINR(chosenTotal)}`
                  : ready.length > 0 ? "Select rows to approve" : "Approval queue"}
            </span>
            <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-600">
              <Lock className="h-3 w-3 text-[#00737B]" /> Human sign-off
            </span>
          </div>
          {!loading && requestedId && !targetAvailable && (
            <p role="status" className="bg-slate-50 px-4 py-2 text-xs text-slate-600">
              The linked invoice is no longer in this approval queue.
            </p>
          )}

          <table className="w-full table-fixed text-left text-xs md:table-auto">
            <thead className="border-b border-slate-100 bg-slate-50 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="w-11 text-center sm:w-14">
                  <label className="flex min-h-11 items-center justify-center">
                    <input
                      type="checkbox"
                      disabled={!canApprove || !ready.length}
                      checked={allChecked}
                      ref={(el) => {
                        if (el) el.indeterminate = !allChecked && chosenInvoices.length > 0;
                      }}
                      onChange={() => setSelected(new Set(allChecked ? [] : ready.map((i) => i.invoice_id)))}
                      className="h-4 w-4 rounded accent-[#000042] enabled:cursor-pointer"
                      aria-label="Select all verified"
                      title="Select all verified"
                    />
                  </label>
                </th>
                <th className="py-2.5 md:px-3">Invoice</th>
                <th className="hidden px-3 py-2.5 md:table-cell">Vendor</th>
                <th className="hidden px-3 py-2.5 xl:table-cell">Entity</th>
                <th className="hidden px-3 py-2.5 md:table-cell">Bank</th>
                <th className="w-[38%] py-2.5 pr-3 text-right sm:pr-5 md:w-auto">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {ready.map((inv) => {
                const linked = requestedId === inv.invoice_id;
                return (
                  <tr
                    key={inv.invoice_id}
                    onClick={() => toggle(inv.invoice_id)}
                    className={cn(
                      "transition",
                      canApprove && "cursor-pointer",
                      selected.has(inv.invoice_id) ? "bg-[#E6F9FA]" : "hover:bg-slate-50",
                      linked && "shadow-[inset_3px_0_#00737B]"
                    )}
                  >
                    <td className="text-center">
                      <input
                        ref={linked ? target : undefined}
                        type="checkbox"
                        disabled={!canApprove}
                        aria-label={`Select invoice ${inv.invoice_number}`}
                        checked={selected.has(inv.invoice_id)}
                        onClick={(e) => e.stopPropagation()}
                        onChange={() => toggle(inv.invoice_id)}
                        className="h-4 w-4 rounded accent-[#000042] enabled:cursor-pointer"
                      />
                    </td>
                    <td className="py-3 md:px-3">
                      <Link
                        href={`/reconcile?invoice=${encodeURIComponent(inv.invoice_id)}`}
                        onClick={(e) => e.stopPropagation()}
                        className="break-all font-mono font-semibold text-[#000042] hover:text-[#00737B] hover:underline"
                      >
                        {inv.invoice_number}
                      </Link>
                      <div className="mt-1 break-words font-medium text-slate-800 md:hidden">{inv.vendor_name}</div>
                      <div className="mt-1 break-words text-[11px] text-slate-500 xl:hidden">{inv.entity_name}</div>
                    </td>
                    <td className="hidden px-3 py-3 font-medium text-slate-900 md:table-cell">{inv.vendor_name}</td>
                    <td className="hidden px-3 py-3 text-slate-600 xl:table-cell">{inv.entity_name}</td>
                    <td className="hidden px-3 py-3 font-mono text-[11px] text-slate-600 md:table-cell">{inv.verified_bank_account_masked}</td>
                    <td className="py-3 pr-3 text-right sm:pr-5">
                      <span className="font-mono font-bold text-[#000042] tabular-nums">{formatINR(inv.inr_equivalent)}</span>
                      <div className="mt-1 font-mono text-[11px] text-slate-600 md:hidden">{inv.verified_bank_account_masked}</div>
                    </td>
                  </tr>
                );
              })}
              {!ready.length && (
                <tr>
                  <td colSpan={6} className="px-5 py-10 text-center text-xs text-slate-600">
                    {loading ? "Loading invoices…" : "No invoices are ready for approval in this scope."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>

        ) : (
          <section aria-label={bucket} className="divide-y divide-slate-100 overflow-hidden rounded-2xl border border-slate-200 bg-white text-xs">
            <h2 className="p-4 font-semibold text-slate-600">
              {bucket === "Approved" ? "Simulated approvals · This session" : "Review the exception before approval"}
            </h2>
            {current.length === 0 && <p className="p-7 text-center text-slate-500">
              {loading ? "Loading…" : bucket === "Approved" ? "No approvals in this scope yet." : "No outstanding exceptions."}
            </p>}
            {current.map((item) => (
              <Link key={item.invoice_id} href={`/reconcile?invoice=${encodeURIComponent(item.invoice_id)}`}
                className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2 px-4 py-3 hover:bg-slate-50 md:grid-cols-[1fr_1fr_auto_auto]">
                <div className="min-w-0 [overflow-wrap:anywhere]">
                  <strong className="font-mono text-[#000042]">{item.invoice_number}</strong>
                  <div className="mt-1 text-slate-700">{item.vendor_name}</div>
                </div>
                <div className="col-span-2 text-slate-600 md:col-span-1">
                  {bucket === "Approved" ? <>{item.released_at} · {item.released_by}</> : <>
                    <span className={cn("mr-2 font-semibold", item.decision === "HOLD" ? "text-rose-700" : "text-amber-800")}>
                      {item.decision === "HOLD" ? "On hold" : item.decision === "ASK" ? "Needs info" : "Review"}
                    </span>
                    {item.invoice_id.startsWith("LK-REAL-") && item.category === "QTY_ABOVE_GRN" ? "Sales return" : categoryLabel(item.category)}
                  </>}
                </div>
                <strong className="col-start-2 row-start-1 text-right tabular-nums text-[#000042] md:col-auto md:row-auto">{formatINR(item.inr_equivalent)}</strong>
                <ArrowRight className="hidden size-4 text-teal-800 md:block" />
              </Link>
            ))}
          </section>
        )}
      </div>

      <ConfirmReleaseModal
        open={modalOpen}
        invoices={chosenInvoices}
        onClose={() => setModalOpen(false)}
        onReleased={() => setSelected(new Set())}
      />
    </AppShell>
  );
}
