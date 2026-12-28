"use client";

import { useState } from "react";
import { workspaceAction } from "@/lib/api";
import type { InvoiceRecord } from "@/types";

interface Result {
  source: "s3_pinned"; decision: "HOLD"; approval_eligible: false; comparison: "HOLD" | "REVIEW";
  reason: string; reference: string; invoice_sha256: string; duplicate: boolean; bucket: string;
  objects: { key: string; version: string; sha256: string }[];
  allocations: { grn: string; quantity: number; sku: string; po_line: string }[];
}

export function SupportCheck({ invoice }: { invoice: InvoiceRecord }) {
  const [result, setResult] = useState<Result | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const extraction = invoice.extraction;
  if (!extraction) return null;
  const inScope = invoice.entity_id === "LK-IN-01" && invoice.po_number === "PO-73192";
  async function check() {
    if (busy || !extraction) return;
    setBusy(true);
    setResult(null);
    setError("");
    try {
      const response = await workspaceAction<Result>("check-s3", { invoice_id: invoice.invoice_id });
      if (response.source !== "s3_pinned" || response.objects?.length !== 3 ||
        response.decision !== "HOLD" || response.approval_eligible !== false ||
        response.reference !== extraction.reference || response.invoice_sha256 !== extraction.sha256 ||
        !["HOLD", "REVIEW"].includes(response.comparison)) throw Error("S3 evidence could not be verified.");
      setResult(response);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Hold. S3 check unavailable.");
    } finally { setBusy(false); }
  }

  return <section className="mt-2 border-t border-teal-200 pt-2" aria-label="Pinned S3 check">
    <button onClick={check} disabled={busy || !inScope || !!invoice.review}
      className="rounded-lg border border-teal-700 bg-white px-3 py-2 font-semibold text-teal-800 disabled:opacity-50">
      {busy ? "Verifying S3 versions…" : "Check PO and receipts in S3"}
    </button>
    {invoice.review ? <p>Recorded case · Independent verification required.</p> :
      !inScope ? <p>Demo scope · LK-IN-01 / PO-73192 only</p> : <>
        {!result && !busy && !error && <p>Unchecked · Requires approved reads of one PO and two receipt versions.</p>}
        {error && <p role="alert" className="mt-1 text-rose-800">{error} Payment blocked.</p>}
        {result && <div aria-live="polite" className="mt-2 space-y-1">
          <strong>{result.comparison === "REVIEW" ? "Quantities and price agree · Review required" : "Hold · " + result.reason}</strong>
          <p>Three versioned S3 reads verified · Payment blocked</p>
          {result.duplicate && <p>Already indexed. No duplicate allocation.</p>}
          {result.allocations.map((r) => <p key={r.grn}>{r.grn} · {r.quantity} units · {r.sku} · PO line {r.po_line}</p>)}
          <details><summary className="cursor-pointer font-semibold">S3 versions and SHA-256</summary>
            {result.objects.map((o) => <p key={o.key}>s3://{result.bucket}/{o.key} · {o.version} · {o.sha256}</p>)}
          </details>
        </div>}
      </>}
  </section>;
}
