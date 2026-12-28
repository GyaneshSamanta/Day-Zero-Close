"use client";

import { useEffect, useRef, useState } from "react";
import { FileUp, FolderOpen, Loader2, X } from "lucide-react";
import { workspaceAction } from "@/lib/api";
import { formatCurrency } from "@/lib/format";
import { uploadedRecord, type CheckedInvoice, type ImportedInvoice } from "@/lib/upload";
import { DocumentMatcher } from "./DocumentMatcher";
import { useApp } from "./AppProvider";

const formats = ["csv", "json", "txt", "pdf", "png", "jpg", "jpeg", "zip"];
const template = "vendor_name,invoice_no,currency,subtotal,tax_amount,total_amount,gstin\nExample Optics,TEST-102,INR,2500,450,2950,09AABCK2219Q1Z1\n";
interface Preview {
  mode: "local_rules" | "bedrock_fields"; live_bedrock: boolean; origin: "browser" | "s3"; preview_id: string; sha256: string;
  invoices: CheckedInvoice[]; latency_ms: number;
}

async function readFile(file: File) {
  if (!file.size || file.size > 3 * 1024 * 1024) throw new Error("Choose a non-empty file up to 3 MiB.");
  const format = file.name.split(".").pop()?.toLowerCase();
  if (!format || !formats.includes(format)) throw new Error("Unsupported format. Choose an invoice or ZIP as listed above.");
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(new Error("Could not read this file."));
    reader.readAsDataURL(file);
  });
  return { format, data };
}

function roleOf(file: File) {
  return file.name.split(".")[0].toLowerCase();
}

function folderFiles(list: FileList | null) {
  const files = Array.from(list ?? []).filter((file) => file.name !== ".DS_Store");
  if (!files.length) return [];
  if (files.length !== 3 || files.map(roleOf).sort().join(",") !== "grn,invoice,po" ||
      files.some((f) => !/^(invoice|po|grn)\.(csv|json|txt|pdf|png|jpe?g)$/i.test(f.name))) {
    throw new Error("Choose exactly invoice.*, po.* and grn.* with one SKU each. Remove extra or duplicate documents.");
  }
  if (files.reduce((sum, f) => sum + f.size, 0) > 3 * 1024 * 1024) throw new Error("Folder exceeds 3 MiB.");
  return files;
}

export function UploadInvoiceModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { hosted, session, addUploadedInvoices, entities, selectedEntityId } = useApp();
  const available = !hosted && session?.live_fields_enabled === true;
  const [live, setLive] = useState(available);
  const [consent, setConsent] = useState(false);
  const [indexed, setIndexed] = useState(false);
  const [folder, setFolder] = useState<File[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [entityId, setEntityId] = useState(selectedEntityId === "ALL" ? entities[0].entity_id : selectedEntityId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [rates, setRates] = useState<Record<string, string>>({});
  const dialog = useRef<HTMLDialogElement>(null);
  const foreign = [...new Set(preview?.invoices.map((row) => row.currency))].filter((code) => code !== "INR");
  const validRates = foreign.every((code) => Number(rates[code]) >= 0.000001 && Number(rates[code]) <= 100000);

  useEffect(() => {
    const el = dialog.current!;
    if (open) el.showModal();
    return () => el.close();
  }, [open]);

  async function submit(staged = false) {
    if ((!preview && !staged && !file && !folder.length) || busy) return;
    setBusy(true);
    setError("");
    try {
      if (!preview) {
        const source = staged ? null : folder.length ? {
          format: "folder", files: await Promise.all(folder.map(async (f) => ({ role: roleOf(f), ...await readFile(f) }))),
        } : await readFile(file!);
        if (live && (!consent || !available || !file || folder.length || staged || file.name.toLowerCase().endsWith(".zip"))) {
          throw Error("Live extraction requires one confirmed synthetic invoice.");
        }
        const result = live ? await workspaceAction<Preview>("extract", { ...source, synthetic_only: true })
          : staged ? await workspaceAction<Preview>("staged", { entity_id: entityId })
          : await workspaceAction<Preview>("preview", { ...source, ...(hosted ? { entity_id: entityId } : {}) });
        if (result.mode !== (live ? "bedrock_fields" : "local_rules") ||
            (live && (result.live_bedrock !== true || result.invoices?.length !== 1 || !result.invoices[0].extraction?.reference ||
              result.invoices[0].decision !== "HOLD" || result.invoices[0].approval_eligible !== false)) || result.origin !== (staged ? "s3" : "browser") || !result.preview_id || !result.invoices?.length) {
          throw new Error("No checked invoices returned.");
        }
        setPreview(result);
      } else {
        const result = await workspaceAction<{ uploads: ImportedInvoice[] }>("import", {
          preview_id: preview.preview_id, entity_id: entityId, rates,
        });
        const image = preview.origin === "browser" && file && ["image/png", "image/jpeg"].includes(file.type) && /\.(png|jpe?g)$/i.test(file.name)
          ? URL.createObjectURL(file) : undefined;
        addUploadedInvoices(result.uploads.map((row) => uploadedRecord(row, image)));
        onClose();
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Check unavailable. Review the file and retry.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby="upload-title" onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
      className="m-auto max-h-[92dvh] w-[calc(100%-2rem)] max-w-md rounded-2xl bg-white p-6 text-sm text-slate-800 shadow-xl backdrop:bg-[#000042]/50">
      <div className="flex items-center justify-between">
        <h2 id="upload-title" className="text-lg font-semibold text-[#000042]">{indexed ? "Match against a PO" : preview ? "Review checked invoices" : "Check an invoice"}</h2>
        <button disabled={busy} aria-label="Close" onClick={onClose} className="rounded-lg p-2 hover:bg-slate-100"><X size={16} /></button>
      </div>
      <fieldset disabled={busy} className="mt-4 min-w-0 space-y-4">
        <label className="block text-xs font-medium">Reviewing entity
            <select disabled={Boolean(preview)} value={entityId} onChange={(e) => setEntityId(e.target.value)} className="mt-1 block w-full rounded-lg border border-slate-200 p-2">
              {entities.map((entity) => <option key={entity.entity_id} value={entity.entity_id}>{entity.entity_name}</option>)}
            </select>
          </label>
        {!preview && <button className="text-xs font-semibold text-teal-800 underline" onClick={() => setIndexed(!indexed)}>
          {indexed ? "Back to one-time checks" : "Match across invoices and receipts"}
        </button>}
        {indexed ? <DocumentMatcher key={entityId} entity={entityId} hosted={hosted} setBusy={setBusy}/> : <>
        {preview ? <>
          <p className="text-xs text-slate-600">{preview.mode === "bedrock_fields" ? "Live Bedrock" : preview.origin === "s3" ? "S3 read" : hosted ? "Server checks" : "Local checks"} · {preview.invoices.length} checked · {preview.latency_ms} ms · SHA-256 {preview.sha256.slice(0, 12)}</p>
          {preview.invoices.map((row, index) => (
            <div key={index} className="rounded-xl bg-slate-50 p-4 text-xs leading-5 [overflow-wrap:anywhere]">
              <strong className="text-sm">{row.vendor_name} · {row.invoice_no}</strong>
              <p>{row.engine} · {row.currency} · {row.gst_or_tax_id || "Tax ID not supplied"}</p>
              {row.extraction && <p className="text-teal-800">Converse · {row.extraction.region} · ref {row.extraction.reference} · {row.extraction.source}</p>}
              <p>Subtotal {formatCurrency(row.subtotal, row.currency)} · Tax {formatCurrency(row.tax_amount, row.currency)}</p>
              <p className="font-semibold">Total {formatCurrency(row.total_amount, row.currency)} · Calculated {formatCurrency(row.computed_total, row.currency)}</p>
              {row.bundle && <div className="mt-2 border-t border-slate-200 pt-2">
                <strong>{row.bundle.matched ? "Supplied documents agree" : "Supplied documents differ"}</strong>
                <p>{row.bundle.po_number} · {row.bundle.grn_number}</p>
                <p>{row.bundle.ordered} ordered · {row.bundle.received} received · {row.bundle.billed} billed</p>
                {row.bundle.checks.filter((c) => !c.passed).map((c) => (
                  <p className="text-rose-800" key={c.label}>{c.label} · {c.actual} · {c.expected}</p>
                ))}
                <details><summary className="cursor-pointer font-semibold text-teal-800">Matching values</summary>
                  {row.bundle.checks.filter((c) => c.passed).map((c) => (
                    <p key={c.label}>{c.label} · {c.actual} · {c.expected}</p>
                  ))}
                </details>
              </div>}
              {row.decision === "HOLD" ? <p className="mt-2 font-semibold text-rose-800">Hold · {row.issues.join(" · ") || "Verify the extracted fields and supporting documents."}</p>
                : <p className="mt-2 font-semibold text-amber-800">Needs info · Totals match. {row.bundle ? "Verify originals and beneficiary." : "Supporting documents required."}</p>}
            </div>
          ))}
          {foreign.map((code) => <label key={code} className="block text-xs font-medium">INR per {code}
            <input type="number" min="0.000001" step="any" value={rates[code] || ""} onChange={(e) => setRates({ ...rates, [code]: e.target.value })} className="mt-1 block w-full rounded-lg border border-slate-200 p-2" />
          </label>)}
          <p className="text-xs leading-5 text-slate-600">Verify the original, purchase order, receipt and bank independently. Imported items stay blocked. Session only unless a case action saves the extracted fields and history.</p>
          <button onClick={() => { setPreview(null); setRates({}); setError(""); setFile(null); setFolder([]); }} className="text-xs font-semibold text-teal-800">Choose another file</button>
        </> : <>
          {available && <div className="flex rounded-lg bg-slate-100 p-1 text-xs font-semibold">
            {["Live LLM extraction", "Local checks only"].map((label, i) => <button key={label} aria-pressed={live === !i}
              onClick={() => { setLive(!i); setConsent(false); setFile(null); setFolder([]); setError(""); }}
              className="flex-1 rounded-md p-2 aria-pressed:bg-white aria-pressed:text-teal-800 aria-pressed:shadow-sm">{label}</button>)}
          </div>}
          {live ? <>
            <label className="block rounded-xl border border-dashed border-teal-700 bg-teal-50 p-4 text-xs">
              <strong className="block text-sm">Choose one synthetic invoice</strong>
              <span>One-page PDF, PNG, JPG, TXT, JSON or CSV · 3 MiB</span>
              <input type="file" className="mt-3 block w-full" aria-label="Synthetic invoice for Bedrock"
                accept=".pdf,.png,.jpg,.jpeg,.txt,.json,.csv" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setConsent(false); setError(""); }}/>
            </label>
            <p className="text-xs leading-5">Nova Lite reads page images. Nova Micro reads text. Only the invoice is sent to Bedrock through us-east-1. A failed call stays blocked.</p>
            <label className="flex items-start gap-2 text-xs leading-5"><input type="checkbox" className="mt-1" checked={consent} disabled={!file}
              onChange={(e) => setConsent(e.target.checked)}/>I confirm this is synthetic data and authorize this Bedrock call.</label>
          </> : <>
          <label className="flex cursor-pointer flex-col items-center gap-2 rounded-xl border border-dashed border-teal-600 bg-teal-50/50 p-5 text-center focus-within:ring-2">
            <FileUp size={22} className="text-teal-800" />
            <span className="max-w-full truncate font-semibold">{file?.name || "Choose an invoice or ZIP"}</span>
            <span className="text-xs text-slate-600">CSV, JSON, TXT, PDF, PNG, JPG or ZIP · 3 MiB</span>
            <input type="file" accept={formats.map((f) => "." + f).join(",")} className="sr-only"
              onChange={(e) => { setFile(e.target.files?.[0] || null); setFolder([]); setError(""); e.target.value = ""; }} />
          </label>
          <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-teal-700 px-3 py-3 text-xs font-semibold text-teal-800 focus-within:ring-2">
            <FolderOpen size={16}/>Choose invoice + PO + GRN folder
            <input type="file" aria-label="Invoice bundle folder" multiple {...{ webkitdirectory: "" }} className="sr-only"
              onChange={(e) => {
                setFile(null); setFolder([]); setError("");
                try { setFolder(folderFiles(e.target.files)); }
                catch (err) { setError(err instanceof Error ? err.message : "Check the folder."); }
                e.target.value = "";
              }} />
          </label>
          {folder.length > 0 && <ul className="text-xs text-teal-800">{folder.map((f) => <li key={f.name}>{roleOf(f).toUpperCase()} · {f.name}</li>)}</ul>}
          <p className="text-xs leading-5 text-slate-600">For a three-way check, name the files <strong>invoice.*, po.*, grn.*</strong> in a folder or ZIP. One SKU only.</p>
          {hosted && !file && !folder.length && session?.staged_entity === entityId && <button onClick={() => submit(true)}
            className="block w-full rounded-lg border border-teal-700 p-2 text-sm font-semibold text-teal-800">Check staged S3 invoice</button>}
          <a className="block text-xs font-semibold text-teal-800 underline" href={"data:text/csv;charset=utf-8," + encodeURIComponent(template)} download="invoice-template.csv">Download CSV template</a>
          <p className="text-xs leading-5 text-slate-600">Include vendor, invoice number, currency, subtotal, tax and total. For taxable INR include GSTIN.</p>
          <details className="text-xs leading-5 text-slate-600">
            <summary className="cursor-pointer font-semibold">File requirements</summary>
            <p className="mt-1">Use UTF-8 CSV with headers, flat JSON objects or one label per line in TXT. Use clear printed English labels such as “Invoice No: TEST-102” for images and single-page PDFs. Check OCR values manually.</p>
            <p className="my-2">Bundles need vendor, PO number, SKU and quantity in all three files. Add currency and gross total to the PO, plus a GRN number to the receipt. Each file must contain one record.</p>
            <p>Up to 20 invoices, 3 images or PDFs and 12,000 text characters per document. ZIP folders are allowed, up to 12 MiB expanded. No nested ZIPs, XLSX or encrypted files.</p>
          </details>
          <p className="text-xs leading-5 text-slate-600">Local parsing only. No live LLM extraction. Synthetic inputs only. FastAPI checks totals, GSTIN format and duplicates in this session. {hosted ? "Your file goes to the private review API. No cloud writes or model calls." : "Files stay on localhost. No Bedrock, S3 or ERP call."}</p>
        </>}</>}
        {error && <p role="alert" className="rounded-xl bg-amber-50 p-3 text-xs leading-5 text-amber-900">{error}</p>}
        <button onClick={() => submit()} disabled={busy || (!file && !folder.length && !preview) || (live && !consent) || !validRates} className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#000042] py-3 font-semibold text-white disabled:opacity-50">
          {busy && <Loader2 size={16} className="animate-spin" />}{busy ? "Working…" : preview ? "Add for review" : live ? "Extract with Bedrock" : folder.length ? "Check bundle" : "Check invoice"}
        </button>
        </>}
      </fieldset>
    </dialog>
  );
}
