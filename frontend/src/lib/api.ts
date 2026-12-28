import type { InvoiceRecord, CaseReview } from "@/types";
import { uploadedRecord, type ImportedInvoice } from "./upload";
import { SYNTHETIC_INVOICES } from "./mockData";

// All workspace fetches, including the separate eval and model routes, share expiry handling.
export async function sessionFetch(path: string, init?: RequestInit) {
  const response = await fetch(path, { ...init, cache: "no-store" });
  if (response.status === 401 && !init?.signal?.aborted) {
    window.dispatchEvent(new Event("dzc:expired"));
  }
  return response;
}

export async function workspaceAction<T>(action: string, body?: object): Promise<T> {
  const res = await sessionFetch(`/api/workspace/${action}`, {
    cache: "no-store",
    ...(body ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
  });
  const payload = await res.json().catch(() => null);
  if (!res.ok || !payload) {
    throw new Error(typeof payload?.detail === "string" ? payload.detail : "Workspace unavailable.");
  }
  return payload;
}

export function withCase(row: InvoiceRecord, review?: CaseReview): InvoiceRecord {
  if (!review || row.decision === "PAYMENT_RELEASED") return row;
  return { ...row, review, decision: "HOLD", guard_verdict: "BLOCK" };
}

interface InvoiceFeed {
  review_cases?: Record<string, CaseReview>;
  invoices: InvoiceRecord[];
  uploads: ImportedInvoice[];
  lenskart_real_count: number;
  demo_approvals: Record<string, string>;
}

export async function fetchAllInvoices(hosted = false) {
  const [feed, scans] = await Promise.all([
    workspaceAction<InvoiceFeed>("invoices"),
    hosted ? Promise.resolve([]) : sessionFetch("/api/local-invoices?limit=8", { cache: "no-store" })
      .then(async (res) => res.ok ? (await res.json()).invoices as InvoiceRecord[] : [])
      .catch(() => []),
  ]);
  // The first six server fixtures have abbreviated evidence. Retain their detailed UI
  // documents while taking eligibility, amounts and session state from the server.
  const rows = feed.invoices.map((row) => {
    const sample = SYNTHETIC_INVOICES.find((i) => i.invoice_id === row.invoice_id);
    const invoice = sample ? {
      ...sample, decision: row.decision, guard_verdict: row.guard_verdict,
      inr_equivalent: row.inr_equivalent,
    } : row;
    const stamp = feed.demo_approvals[row.invoice_id];
    return stamp ? {
      ...invoice, decision: "PAYMENT_RELEASED" as const,
      released_by: "Demo Controller", released_at: new Date(stamp).toLocaleString("en-IN"),
    } : invoice;
  });
  return {
    invoices: [...feed.uploads.map((row) => uploadedRecord(row)), ...rows, ...scans].map((i) => withCase(i, feed.review_cases?.[i.invoice_id])),
    localGinesysCount: scans.length,
    lenskartRealCount: feed.lenskart_real_count,
    backendConnected: true,
  };
}

export function isReleaseEligible(inv: InvoiceRecord) {
  return !inv.review && inv.source === "LENSKART_SYNTHETIC" && inv.decision === "READY_FOR_PAYMENT" &&
    inv.guard_verdict === "ALLOW" && inv.inr_equivalent > 0 && Boolean(inv.grn_number);
}
