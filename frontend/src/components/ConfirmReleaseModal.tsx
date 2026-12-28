"use client";

import { useEffect, useRef, useState } from "react";
import { Lock, X } from "lucide-react";
import type { InvoiceRecord } from "@/types";
import { formatINR } from "@/lib/format";
import { isReleaseEligible } from "@/lib/api";
import { useApp } from "./AppProvider";

interface ConfirmReleaseModalProps {
  open: boolean;
  invoices: InvoiceRecord[];
  onClose: () => void;
  onReleased?: (count: number) => void;
}

export function ConfirmReleaseModal(props: ConfirmReleaseModalProps) {
  if (!props.open) return null;
  const key = props.invoices.map((i) => `${i.invoice_id}:${i.inr_equivalent}`).join("|");
  return <BatchReview key={key} {...props} />;
}

function BatchReview({ invoices, onClose, onReleased }: ConfirmReleaseModalProps) {
  const { session, releasePayments } = useApp();
  const [signing, setSigning] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);

  const allowed = session?.can_release_payments && invoices.length > 0 && invoices.every(isReleaseEligible);
  const total = invoices.reduce((sum, i) => sum + Math.round(i.inr_equivalent * 100), 0) / 100;
  const vendors = new Set(invoices.map((i) => i.vendor_id)).size;

  async function confirm() {
    if (!allowed || !signing || !acknowledged || pending) return;
    setPending(true);
    const result = await releasePayments(invoices.map((i) => i.invoice_id));
    if (!result.ok) {
      setError(result.error || "Approval failed. Review the queue and try again.");
      setPending(false);
      setAcknowledged(false);
      return;
    }
    const batch = {
      batch_id: `LK-DEMO-${Date.now()}`,
      simulation: true,
      approver: session?.name,
      approver_role: session?.role,
      approved_at: result.approvedAt,
      total_inr: total,
      instructions: invoices.map((i) => ({
        invoice_id: i.invoice_id,
        invoice_number: i.invoice_number,
        vendor_name: i.vendor_name,
        bank_account_masked: i.verified_bank_account_masked,
        currency: i.currency,
        amount_inr: i.inr_equivalent,
        channel: i.currency === "INR" ? "RTGS" : "SWIFT",
      })),
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(batch, null, 2)], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${batch.batch_id}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    onReleased?.(result.count);
    onClose();
  }

  return (
    <dialog ref={dialog} aria-labelledby="review-heading" onCancel={(e) => {
      e.preventDefault();
      if (!pending) onClose();
    }} className="m-auto max-h-[90dvh] w-[calc(100%-2rem)] max-w-lg rounded-2xl bg-white p-5 text-sm text-slate-800 shadow-xl backdrop:bg-[#000042]/50 sm:p-6">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-xs font-medium text-teal-800">Local simulation · Step {signing ? 2 : 1} of 2</p>
          <h2 id="review-heading" className="mt-1 text-lg font-semibold text-[#000042]">{signing ? "Confirm approval" : "Review batch"}</h2>
        </div>
        <button disabled={pending} aria-label="Close" onClick={onClose} className="rounded-lg p-2 hover:bg-slate-100"><X size={16} /></button>
      </div>
      <div className="my-4 flex flex-wrap items-center justify-between gap-2 border-y border-slate-200 py-3 text-xs">
        <span>{invoices.length} invoice{invoices.length === 1 ? "" : "s"} · {vendors} vendor{vendors === 1 ? "" : "s"}</span>
        <strong className="text-base tabular-nums text-[#000042]">{formatINR(total)}</strong>
      </div>
      {!signing ? (
        <ul className="max-h-[40dvh] divide-y divide-slate-100 overflow-y-auto">
          {invoices.map((i) => (
            <li key={i.invoice_id} className="flex items-center justify-between gap-3 py-2.5 text-xs">
              <div className="min-w-0 break-words">
                <div className="font-semibold">{i.vendor_name}</div>
                <div className="mt-1 text-slate-600">{i.invoice_number} · {i.verified_bank_account_masked}</div>
              </div>
              <span className="shrink-0 tabular-nums">{formatINR(i.inr_equivalent)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <label className="flex items-start gap-3 rounded-xl border border-slate-200 p-4 text-sm leading-6">
          <input type="checkbox" checked={acknowledged} disabled={pending} onChange={(e) => setAcknowledged(e.target.checked)} className="mt-1 size-4 shrink-0 accent-[#000042]" />
          I reviewed this batch as {session?.name} and approve the demo total of {formatINR(total)}.
        </label>
      )}
      <p className="mt-4 flex items-start gap-2 text-xs leading-5 text-slate-600">
        <Lock size={14} className="mt-0.5 shrink-0" /> Approval downloads a demo JSON file. No money moves and no journal is posted.
      </p>
      {error && <p role="alert" className="mt-3 text-sm text-rose-700">{error}</p>}
      <div className="mt-5 flex items-center justify-end gap-3">
        <button disabled={pending} onClick={onClose} className="rounded-lg px-3 py-2 hover:bg-slate-100">Cancel</button>
        <button disabled={!allowed || pending || (signing && !acknowledged)} onClick={signing ? confirm : () => setSigning(true)}
          className="rounded-lg bg-[#000042] px-4 py-2.5 text-sm font-semibold text-white disabled:opacity-40">
          {pending ? "Approving…" : signing ? "Approve demo batch" : "Continue to sign-off"}
        </button>
      </div>
    </dialog>
  );
}
