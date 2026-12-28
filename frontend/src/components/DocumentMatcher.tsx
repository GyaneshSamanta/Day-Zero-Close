"use client";

import { useState } from "react";
import { workspaceAction } from "@/lib/api";

type Allocation = { line: string; sku: string; po_line: string; grn: string; receipt_line: string; quantity: number };
type RecordRow = {
  id: number; name: string | null; role: string; po: string | null; decision: "REVIEW" | "HOLD" | "INDEXED";
  reason: string; seen: string; synced: string | null; sha256: string; bucket: string; object_key: string;
  version: string; allocations: Allocation[];
};
type Report = { records: RecordRow[]; duplicate: boolean; issue: string; po_number: string | null };

function template(entity: string, role: string) {
  return JSON.stringify({
    entity_id: entity, kind: role, extraction: "structured", vendor_id: "V1", currency: "INR",
    document_id: role === "po" ? "PO1" : role === "invoice" ? "INV1" : "GRN1",
    po_number: "PO1", total_minor: role === "grn" ? undefined : 1000,
    lines: [{ line_id: "L1", po_line_id: role === "po" ? undefined : "L1", sku: "FRAME",
      quantity: 2, amount_minor: role === "grn" ? undefined : 1000 }],
  }, null, 2);
}

export function DocumentMatcher({ entity, hosted, setBusy }: {
  entity: string; hosted: boolean; setBusy: (busy: boolean) => void;
}) {
  const [role, setRole] = useState("invoice");
  const [file, setFile] = useState<File | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [message, setMessage] = useState("");
  const [po, setPo] = useState("");

  async function run(action: string) {
    setBusy(true);
    setMessage("Checking…");
    setReport(null);
    try {
      const body: { entity_id: string; action: string; po_number?: string; data?: string; format?: string } = { entity_id: entity, action };
      if (action === "sync" || action === "list") {
        if (po) body.po_number = po;
      } else {
        if (!file?.size || file.size > 262144) throw Error("Choose a non-empty file up to 256 KiB.");
        body.format = file.name.includes(".") ? file.name.split(".").pop()!.toLowerCase().slice(0, 32) : "";
        body.data = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result).split(",")[1]);
          reader.onerror = () => reject(Error("Could not read this file."));
          reader.readAsDataURL(file);
        });
      }
      const result = await workspaceAction<Report>("match", body);
      setReport(result);
      setPo(result.po_number || "");
      setMessage(result.duplicate ? "Already indexed. No duplicate reservation." :
        result.records.length ? "" : "No documents indexed for this selection.");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "Index unavailable.");
    } finally {
      setBusy(false);
    }
  }

  return <div className="space-y-3 text-xs leading-5">
    <p>{hosted ? "Upload an invoice to look up versioned POs and receipts in S3." :
      "Local synthetic index shared across demo sessions. Add a PO, receipts and invoices in any order."} Payment is always blocked.</p>
    {!hosted && <label className="block">Document role
      <select value={role} onChange={(e) => { setRole(e.target.value); setFile(null); }}
        className="ml-3 rounded-lg border border-slate-300 p-2">
        <option value="invoice">Invoice</option><option value="po">Purchase order</option><option value="grn">Goods receipt</option>
      </select>
    </label>}
    <p>Structured JSON · 256 KiB · integer quantities and minor currency units. Other formats and OCR go on hold.</p>
    <a className="font-semibold text-teal-800 underline" download={role + ".json"}
      href={"data:application/json;charset=utf-8," + encodeURIComponent(template(entity, role))}>Download {role.toUpperCase()} example</a>
    <input key={role} type="file" aria-label="Structured document" className="block w-full rounded-lg border p-2"
      onChange={(e) => setFile(e.target.files?.[0] || null)} />
    <button disabled={!file} onClick={() => run(role)} className="w-full rounded-lg bg-[#000042] p-3 font-semibold text-white disabled:opacity-50">
      {role === "invoice" ? "Index and match invoice" : "Index supporting document"}
    </button>
    <div className="flex flex-wrap items-center gap-2 border-t border-slate-200 pt-3">
      <input value={po} onChange={(e) => setPo(e.target.value.toUpperCase())} placeholder="PO number (optional)"
        aria-label="Filter by PO number" className="w-40 rounded-lg border p-2"/>
      <button onClick={() => run("list")} className="font-semibold text-teal-800 underline">View index</button>
      {hosted && <button disabled={!po} onClick={() => run("sync")} className="font-semibold text-teal-800 underline disabled:opacity-50">Refresh S3</button>}
    </div>
    {message && <p role="status">{message}</p>}
    {report?.issue && <p role="alert" className="text-rose-900">Hold · {report.issue}</p>}
    {!!report?.records.length && <p>Latest records{report.po_number ? " for " + report.po_number : ""} · up to 50 · review only</p>}
    {report?.records.map((r) => <article key={r.id} className="rounded-lg bg-slate-50 p-3 [overflow-wrap:anywhere]">
      <div className="flex justify-between gap-2 font-semibold">
        <span>{r.name || r.role.toUpperCase()} · {r.po || "No verified PO"}</span>
        <span className={r.decision === "HOLD" ? "text-rose-800" : "text-teal-800"}>{r.decision}</span>
      </div>
      {r.reason && <p>{r.reason}</p>}
      {r.decision === "REVIEW" && <p>Quantities and prices match. Verify the originals.</p>}
      {r.allocations.map((a, i) => <p key={i}>{a.sku} · {a.line} → PO {a.po_line} · {a.quantity} from {a.grn}/{a.receipt_line}</p>)}
      <details><summary className="cursor-pointer text-teal-800">Source and checksum</summary>
        <p>{r.bucket ? "s3://" + r.bucket + "/" + r.object_key + " · " + r.version : "Browser upload"} · {r.seen} UTC</p>
        <p>SHA-256 {r.sha256}</p>
        {r.synced && <p>Last successful S3 lookup · {r.synced} UTC</p>}
      </details>
    </article>)}
  </div>;
}
