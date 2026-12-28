import type { InvoiceRecord, FieldReceipt } from "@/types";
import { GROUP_ENTITIES } from "./mockData";
import { formatCurrency } from "./format";

export interface CheckedInvoice {
  extraction?: FieldReceipt; vendor_id?: string; po_line_id?: string; sku?: string; units?: number;
  uncertain_fields?: string[]; single_line?: boolean;
  bundle?: InvoiceRecord["bundle"];
  vendor_name: string; invoice_no: string; invoice_date?: string; gst_or_tax_id: string; po_number: string;
  currency: InvoiceRecord["currency"]; subtotal: number; tax_amount: number; total_amount: number;
  computed_total: number; mismatch: boolean; tax_id_check_failed: boolean; decision: "HOLD" | "ASK";
  issues: string[]; engine: string; sha256: string; approval_eligible: false;
}
export interface ImportedInvoice extends CheckedInvoice {
  origin: "s3" | "browser"; invoice_id: string; entity_id: string; rate: number; inr_equivalent: number; latency_ms: number;
}

// Render the same server-checked fields immediately and after a session reload.
export function uploadedRecord(a: ImportedInvoice, image?: string): InvoiceRecord {
  const entity = GROUP_ENTITIES.find((e) => e.entity_id === a.entity_id);
  if (!entity || !a.invoice_id.startsWith("UPL-") || !["HOLD", "ASK"].includes(a.decision) || a.approval_eligible !== false) {
    throw new Error("Invalid invoice review. Refresh the workspace.");
  }
  const held = a.decision === "HOLD";
  const summary = [...a.issues, a.bundle ? "Verify the originals and beneficiary independently." : "Verify the purchase order, goods receipt and bank details independently."].join(". ");
  const money = (n: number) => formatCurrency(n, a.currency);
  const row: InvoiceRecord = {
    extraction: a.extraction && { ...a.extraction, sha256: a.sha256, vendor_id: a.vendor_id,
      po_line_id: a.po_line_id, sku: a.sku, units: a.units, uncertain_fields: a.uncertain_fields ?? [],
      single_line: a.single_line === true },
    invoice_id: a.invoice_id, invoice_number: a.invoice_no, source: "UPLOADED",
    source_dataset: (a.origin === "s3" ? "S3 · " : "File · ") + a.engine + " · " + a.sha256.slice(0, 12), language: "en-IN", language_label: "Upload",
    is_handwritten: false, entity_id: a.entity_id, entity_name: entity.entity_name, region: entity.region,
    vendor_id: a.invoice_id, vendor_name: a.vendor_name, vendor_tax_id: a.gst_or_tax_id || "Unverified", buyer_tax_id: "",
    invoice_date: a.invoice_date || "Date unverified", due_date: "",
    currency: a.currency, fx_rate_to_inr: a.rate, subtotal: a.subtotal, tax_total: a.tax_amount,
    cgst: 0, sgst: 0, igst: 0, vat: 0, round_off: 0, discount: 0,
    printed_total: a.total_amount, computed_total: a.computed_total, inr_equivalent: a.inr_equivalent,
    bundle: a.bundle, po_number: a.po_number, grn_number: a.bundle?.grn_number ?? null, bank_name: "Unverified", bank_account_masked: "",
    bank_ifsc_or_iban: "", verified_bank_account_masked: "", verified_bank_ifsc_or_iban: "",
    decision: a.decision, severity: held ? "HIGH" : "MEDIUM", guard_verdict: "BLOCK",
    category: a.mismatch ? "TAX_OR_TOTAL_MATH_ERROR" : a.tax_id_check_failed ? "INVALID_TAX_ID" : "REVIEW_REQUIRED",
    ocr_min_confidence: null, image_urls: image ? [image] : [], has_real_scan: Boolean(image),
    field_comparisons: [
      { group: "Amounts & Math", key: "total", label: "Total", extracted: money(a.total_amount),
        expected: money(a.computed_total), status: a.mismatch ? "MISMATCH" : "MATCH", confidence: null },
      { group: "Header & PO", key: "receipt", label: "PO / receipt", extracted: a.po_number || "Unverified",
        expected: "Match supporting documents", status: "MISSING", confidence: null },
      { group: "Bank Master", key: "bank", label: "Bank", extracted: "Unverified",
        expected: "Verify against vendor master", status: "MISSING", confidence: null },
    ],
    line_items: [], features: [
      { key: "math", label: "Subtotal plus tax", value: money(a.computed_total), triggered: a.mismatch, severity: a.mismatch ? "WARN" : "OK" },
      { key: "duplicate", label: "Duplicate in this upload or session", value: "None", triggered: false, severity: "OK" },
      { key: "evidence", label: "Independent supporting evidence", value: "Required", triggered: true, severity: "WARN" },
    ],
    ai_diagnosis: summary, proposed_je: [], email_thread: [],
    drafted_email: held ? undefined : a.bundle ? "Please confirm independent verification of the originals and beneficiary." : "Please provide the purchase order and receipt for invoice " + a.invoice_no + ".",
    trace: [{ step: "Invoice checks", model_or_engine: a.engine, latency_ms: a.latency_ms,
      cost_inr: 0, status: held ? "BLOCK" : "WARN", detail: summary }],
    quarter: "Q4",
  };
  if (a.bundle) {
    row.field_comparisons = row.field_comparisons.filter((field) => field.key !== "receipt");
    for (const check of a.bundle.checks) {
      row.field_comparisons.push({
        group: "Header & PO", key: "bundle-" + check.label, label: check.label,
        extracted: check.actual, expected: check.expected, confidence: null,
        status: check.passed ? "MATCH" : "MISMATCH",
      });
      row.features.push({ key: "bundle-" + check.label, label: check.label, value: check.actual,
        triggered: !check.passed, severity: check.passed ? "OK" : "WARN" });
    }
  }
  if (a.currency === "INR" && a.tax_amount > 0) {
    row.features.push({ key: "tax_id_format_valid", label: "Vendor GSTIN format",
      value: a.tax_id_check_failed ? "Missing or invalid" : "Valid format",
      triggered: a.tax_id_check_failed, severity: a.tax_id_check_failed ? "WARN" : "OK" });
    if (a.tax_id_check_failed) row.field_comparisons.unshift({
      group: "Header & PO", key: "gstin", label: "Vendor GSTIN", extracted: row.vendor_tax_id,
      expected: "Valid 15-character GSTIN", status: a.gst_or_tax_id ? "MISMATCH" : "MISSING", confidence: null,
    });
  }
  return row;
}
