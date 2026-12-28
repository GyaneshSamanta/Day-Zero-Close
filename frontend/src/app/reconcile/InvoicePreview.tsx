import { useState } from "react";
import { FileText, ZoomIn, ZoomOut } from "lucide-react";
import { cn, formatCurrency, formatINR } from "@/lib/format";
import type { InvoiceRecord } from "@/types";

export function isSalesPack(invoice: InvoiceRecord) {
  return invoice.source === "LENSKART_SYNTHETIC" && invoice.invoice_id.startsWith("LK-REAL-");
}

export function sourceLabel(invoice: InvoiceRecord) {
  if (invoice.source === "LOCAL_GINESYS") return "Local scan";
  if (invoice.source === "UPLOADED") return "Upload preview";
  return isSalesPack(invoice) ? "Lenskart sales pack" : "Sample invoice";
}

export function InvoicePreview({ invoice }: { invoice: InvoiceRecord }) {
  const [zoom, setZoom] = useState(100);
  const [scanError, setScanError] = useState(false);
  const scan = invoice.has_real_scan && invoice.image_urls[0];
  const [expanded, setExpanded] = useState(false);

  return (
    <section className="min-w-0 overflow-hidden rounded-xl border border-blue-200 bg-white">
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <h3 className="hidden xl:flex items-center gap-1.5 text-xs font-semibold text-blue-800">
          <FileText size={15} />{scan ? "Original scan" : "Document preview"}
        </h3>
        <button
          className="flex xl:hidden items-center gap-1.5 py-1 text-xs font-semibold text-blue-800"
          aria-expanded={expanded}
          aria-controls="document-preview"
          onClick={() => setExpanded(!expanded)}
        >
          <FileText size={15} />{expanded ? "Hide" : "View"} {scan ? "scan" : "document preview"}
        </button>
        <div className={cn("items-center text-slate-600", expanded ? "flex" : "hidden xl:flex")}>
          <button
            aria-label="Zoom out"
            disabled={zoom <= 75}
            onClick={() => setZoom(zoom - 25)}
            className="rounded p-1.5 hover:bg-slate-100 disabled:opacity-35"
          >
            <ZoomOut size={15} />
          </button>
          <button aria-label="Reset zoom" title="Reset zoom" className="w-10 rounded py-1 text-[11px] tabular-nums hover:bg-slate-100" onClick={() => setZoom(100)}>
            {zoom}%
          </button>
          <button
            aria-label="Zoom in"
            disabled={zoom >= 200}
            onClick={() => setZoom(zoom + 25)}
            className="rounded p-1.5 hover:bg-slate-100 disabled:opacity-35"
          >
            <ZoomIn size={15} />
          </button>
        </div>
      </div>
      <div id="document-preview" className={cn("border-t border-blue-100 bg-slate-50", !expanded && "hidden xl:block")}>
        <div className="max-h-[66dvh] overflow-auto p-3">
          {scan && !scanError ? (
            <img
              src={scan}
              alt={`Invoice ${invoice.invoice_number}`}
              onError={() => setScanError(true)}
              style={{ width: `${zoom}%`, maxWidth: "none" }}
              className="mx-auto rounded border border-slate-200 bg-white object-contain"
            />
          ) : (
            <div style={{ zoom: zoom / 100 }} className="min-w-[252px]">
              {scanError && <p role="status" className="mb-2 text-xs text-amber-800">Scan unavailable. Showing a summary.</p>}
              <PaperInvoicePreview invoice={invoice} />
            </div>
          )}
        </div>
        <p className="px-3 pb-3 text-[11px] leading-relaxed text-slate-600">
          {isSalesPack(invoice)
            ? "Synthetic sales data. Purchase orders and receipt allocations are illustrative."
            : invoice.source === "UPLOADED"
              ? "Preview only. Verify the source before approval."
              : scan && !scanError
                ? "Local scan with sample purchase and receipt records."
                : "Reconstructed from sample fields."}
        </p>
      </div>
    </section>
  );
}

function PaperInvoicePreview({ invoice }: { invoice: InvoiceRecord }) {
  const isArabic = invoice.language === "ar-AE";
  const docTitle =
    isSalesPack(invoice)
      ? "Sales report · Summary"
      : invoice.language === "zh-CN"
      ? "增值税专用发票 · VAT Fapiao"
      : invoice.language === "th-TH"
        ? "ใบกำกับภาษี · Tax Invoice"
        : invoice.language === "ar-AE"
          ? "فاتورة ضريبية · Tax Invoice"
          : invoice.language === "ja-JP"
            ? "適格請求書 · Qualified Invoice"
            : invoice.language === "de-DE"
              ? "Rechnung · Tax Invoice"
              : invoice.language === "hi-IN" && invoice.is_handwritten
                ? "कर चालान · Handwritten Bill"
                : "TAX INVOICE";

  return (
    <div
      dir={isArabic ? "rtl" : "ltr"}
      className="mx-auto w-full max-w-[460px] rounded-md border border-slate-200 bg-white p-4 shadow-sm text-[11px] text-slate-800 space-y-4 [overflow-wrap:anywhere]"
    >
      <div className="flex flex-wrap gap-2 items-start justify-between border-b border-slate-200 pb-3">
        <div className="min-w-0 flex-[1_1_138px]">
          <div className="text-[10px] font-semibold uppercase tracking-widest text-slate-500">
            {docTitle} · {invoice.currency}
          </div>
          <div className="mt-1 text-[13px] font-semibold text-[#000042] leading-snug">
            {invoice.vendor_name}
          </div>
          <div className="mt-0.5 font-mono text-[10px] text-slate-500">{invoice.vendor_tax_id}</div>
        </div>
        <div className={cn("font-mono", isArabic ? "text-left" : "text-right")}>
          <div className="font-semibold text-[#000042]">{invoice.invoice_number}</div>
          <div className="text-[10px] text-slate-500 mt-0.5">{invoice.invoice_date}</div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 text-[10px]">
        <div>
          <div className="text-slate-500 uppercase font-medium">{isSalesPack(invoice) ? "Entity" : "Bill to"}</div>
          <div className="mt-0.5 font-medium text-slate-800">{invoice.entity_name}</div>
          <div className="font-mono text-slate-500">{!isSalesPack(invoice) && invoice.po_number}</div>
        </div>
        <div>
          <div className="text-slate-500 uppercase font-medium">{isSalesPack(invoice) ? "Payment source" : "Remittance"}</div>
          <div className="mt-0.5 font-medium text-slate-800">{invoice.bank_name}</div>
          <div
            className={cn(
              "font-mono",
              invoice.category === "BEC_BANK_FRAUD" ? "text-rose-600 font-semibold" : "text-slate-500"
            )}
          >
            {isSalesPack(invoice) ? "Settlement feed" : invoice.bank_account_masked}
          </div>
        </div>
      </div>

      <table className="w-full text-[11px]">
        <thead className="border-y border-slate-200 text-slate-500">
          <tr>
            <th className={cn("py-2 pr-1 font-medium", isArabic ? "text-right" : "text-left")}>{isSalesPack(invoice) ? "Item (incl. tax)" : "Item"}</th>
            <th className="py-2 px-1 text-right font-medium">Qty</th>
            <th className="py-2 pl-1 text-right font-medium">Total</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {invoice.line_items.map((li) => (
            <tr key={li.sr_no}>
              <td className="py-2 pr-1 text-slate-800">{li.description}</td>
              <td className="py-2 px-1 text-right font-mono tabular-nums whitespace-nowrap">{li.invoice_qty}</td>
              <td className="py-2 pl-1 text-right font-mono font-medium tabular-nums whitespace-nowrap">
                {formatCurrency(li.invoice_total, invoice.currency)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <div className={cn("flex pt-1", isArabic ? "justify-start" : "justify-end")}>
        <div className="w-52 max-w-full space-y-1.5 font-mono text-[10px]">
          <div className="flex justify-between text-slate-500">
            <span>Subtotal</span>
            <span>{formatCurrency(invoice.subtotal, invoice.currency)}</span>
          </div>
          <div className="flex justify-between text-slate-500">
            <span>Tax</span>
            <span>{formatCurrency(invoice.tax_total, invoice.currency)}</span>
          </div>
          <div className="flex justify-between border-t border-slate-200 pt-1.5 text-xs font-semibold text-[#000042]">
            <span>Total</span>
            <span>{formatCurrency(invoice.printed_total, invoice.currency)}</span>
          </div>
          {invoice.currency !== "INR" && (
            <div className="text-right text-[9.5px] text-slate-500">
              ≈ {formatINR(invoice.inr_equivalent)}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
