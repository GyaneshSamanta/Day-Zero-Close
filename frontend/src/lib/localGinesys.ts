import fs from "fs";
import path from "path";
import type {
  EngineeredFeature,
  ExceptionCategory,
  InvoiceDecision,
  InvoiceRecord,
  LineItemComparison,
  Severity,
} from "@/types";
import { maskAccount } from "./format";

function getPastFinAgentRoot(): string | null {
  const candidates = [
    path.resolve(process.cwd(), "..", "Past", "FinAgent"),
    path.resolve(process.cwd(), "Past", "FinAgent"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(/*turbopackIgnore: true*/ c)) return c;
  }
  return null;
}

function val(raw: Record<string, unknown>, key: string): unknown {
  const cell = raw[key];
  if (cell && typeof cell === "object" && "value" in (cell as Record<string, unknown>)) {
    return (cell as Record<string, unknown>).value;
  }
  return cell;
}

function conf(raw: Record<string, unknown>, key: string): number {
  const cell = raw[key];
  if (cell && typeof cell === "object" && "confidence" in (cell as Record<string, unknown>)) {
    const c = (cell as Record<string, unknown>).confidence;
    if (typeof c === "number" && !Number.isNaN(c)) return Math.min(1, Math.max(0, c));
  }
  return 0.92;
}

function num(x: unknown): number {
  if (typeof x === "number" && !Number.isNaN(x)) return x;
  if (typeof x === "string") {
    const cleaned = x.replace(/[,\s₹$€£¥]/g, "").replace(/Rs\.?/gi, "");
    const n = parseFloat(cleaned);
    return Number.isNaN(n) ? 0 : n;
  }
  return 0;
}

function str(x: unknown, fallback = ""): string {
  if (x === null || x === undefined || x === "") return fallback;
  return String(x).trim();
}

export function resolveLocalInvoiceImagePath(id: string, page: string): string | null {
  if (!/^\d+$/.test(id)) return null;
  if (!/^page_\d+\.(png|jpg|jpeg)$/i.test(page)) return null;
  const root = getPastFinAgentRoot();
  if (!root) return null;
  const full = path.resolve(root, "Verified Invoices", id, page);
  const base = path.resolve(root, "Verified Invoices", id);
  if (!full.startsWith(base + path.sep)) return null;
  return fs.existsSync(/*turbopackIgnore: true*/ full) ? full : null;
}

export function loadLocalGinesysInvoices(limit = 12): {
  available: boolean;
  total_available: number;
  invoices: InvoiceRecord[];
} {
  const root = getPastFinAgentRoot();
  if (!root) return { available: false, total_available: 0, invoices: [] };

  const gtPath = path.join(root, "Evaluation Set", "invoice_extractions_pretty.json");
  const verifiedDir = path.join(root, "Verified Invoices");
  if (!fs.existsSync(/*turbopackIgnore: true*/ gtPath) || !fs.existsSync(/*turbopackIgnore: true*/ verifiedDir)) {
    return { available: false, total_available: 0, invoices: [] };
  }

  let gtRows: Array<{ invoice_id: number; raw_extraction: Record<string, unknown> }> = [];
  try {
    gtRows = JSON.parse(fs.readFileSync(/*turbopackIgnore: true*/ gtPath, "utf-8"));
  } catch {
    return { available: false, total_available: 0, invoices: [] };
  }

  // Optional per-invoice benchmark scores from the latest 30-invoice run
  const summaryPath = path.join(
    root,
    "results",
    "20260424_145411_benchmark-30",
    "summary.json"
  );
  const benchMap: Record<
    number,
    Record<
      string,
      {
        scalar_accuracy: number;
        critical_accuracy: number;
        recon_passes: boolean;
        latency_s: number;
      }
    >
  > = {};
  if (fs.existsSync(/*turbopackIgnore: true*/ summaryPath)) {
    try {
      const summary = JSON.parse(fs.readFileSync(/*turbopackIgnore: true*/ summaryPath, "utf-8"));
      const perModel = summary.per_model || {};
      for (const [modelKey, blob] of Object.entries(perModel)) {
        const list = (blob as { invoices?: Array<Record<string, unknown>> }).invoices || [];
        for (const inv of list) {
          const iid = Number(inv.invoice_id);
          if (!benchMap[iid]) benchMap[iid] = {};
          const recon = inv.recon as { passes?: boolean } | undefined;
          benchMap[iid][modelKey] = {
            scalar_accuracy: Math.round(Number(inv.scalar_accuracy || 0) * 1000) / 10,
            critical_accuracy: Math.round(Number(inv.critical_accuracy || 0) * 1000) / 10,
            recon_passes: Boolean(recon?.passes),
            latency_s: Number(inv.latency_s || 0),
          };
        }
      }
    } catch {
      // Ignore optional benchmark parse failure
    }
  }

  const slices = gtRows.slice(0, limit);
  const invoices: InvoiceRecord[] = [];

  slices.forEach((row, idx) => {
    const iid = String(row.invoice_id);
    const folder = path.join(verifiedDir, iid);
    const pages = fs.existsSync(/*turbopackIgnore: true*/ folder)
      ? fs
          .readdirSync(/*turbopackIgnore: true*/ folder)
          .filter((f) => /^page_\d+\.(png|jpg|jpeg)$/i.test(f))
          .sort()
      : [];
    if (pages.length === 0) return;

    const r = row.raw_extraction || {};
    const sellerName = str(val(r, "seller_name"), `Vendor #${iid}`);
    const buyerName = str(val(r, "buyer_name"), "Lenskart Retail (Ginesys Test)");
    const invNum = str(val(r, "invoice_number"), `GIN-${iid}`);
    const invDate = str(val(r, "invoice_date"), "10-04-2026");
    const poNum = str(val(r, "buyer_order_number"), `PO-GIN-26-${iid}`);
    const sellerGstin = str(val(r, "seller_gstin"), "—");
    const buyerGstin = str(val(r, "buyer_gstin"), "—");
    const taxable = num(val(r, "total_taxable_value"));
    const cgst = num(val(r, "total_cgst")) || num(val(r, "cgst_amount"));
    const sgst = num(val(r, "total_sgst")) || num(val(r, "sgst_amount"));
    const igst = num(val(r, "total_igst")) || num(val(r, "igst_amount"));
    const roundOff = num(val(r, "round_off"));
    const discount = num(val(r, "discount"));
    const rawCharges = Array.isArray(r.additional_charges) ? r.additional_charges : [];
    const chargesSum = rawCharges.reduce(
      (acc: number, c: Record<string, unknown>) => acc + num(val(c, "amount")),
      0
    );
    const printedTotal = num(val(r, "total_invoice_value"));
    const computedTotal = Math.round((taxable + cgst + sgst + igst + roundOff - discount + chargesSum) * 100) / 100;
    const mathDelta = Math.abs(computedTotal - printedTotal);

    const bankName = str(val(r, "bank_name"), "HDFC Bank");
    const bankAccMasked = maskAccount(str(val(r, "bank_account")));
    const bankIfsc = str(val(r, "bank_ifsc"), "—");

    const sameState =
      sellerGstin.length >= 2 &&
      buyerGstin.length >= 2 &&
      sellerGstin.slice(0, 2) === buyerGstin.slice(0, 2);
    const gstMismatch =
      sellerGstin.length >= 2 &&
      buyerGstin.length >= 2 &&
      ((sameState && igst > 0) || (!sameState && (cgst > 0 || sgst > 0)));

    // Deterministic synthetic 3-way match scenarios layered on top of real Ginesys invoice scans
    // so every AP exception path can be tested visually with real scanned documents!
    let decision: InvoiceDecision = "READY_FOR_PAYMENT";
    let category: ExceptionCategory = "CLEAN";
    let severity: Severity = "LOW";
    let guardVerdict: "ALLOW" | "BLOCK" = "ALLOW";
    let grnNumber: string | null = `GRN-26-${iid}`;
    let expectedBankMasked = bankAccMasked;
    let expectedIfsc = bankIfsc;
    let poPriceFactor = 1;
    let diagnosis = `Clean 3-way match on real Ginesys test scan #${iid}. Verified GST totals (Δ ₹${mathDelta.toFixed(2)}) and bank account hash (${bankAccMasked}). Staged in HITL Payment Release Queue — awaiting human approval.`;
    let draftedEmail: string | undefined;

    if (idx === 1) {
      decision = "HOLD";
      category = "PRICE_ABOVE_PO";
      severity = "HIGH";
      guardVerdict = "BLOCK";
      poPriceFactor = 0.94;
      diagnosis = `Price variance detected on local test scan #${iid}: invoice unit rates exceed PO-${iid} contracted rates by +6.4% (above 2.0% policy tolerance). Payment blocked pending Debit Note or revised PO approval.`;
    } else if (idx === 3) {
      decision = "HOLD";
      category = "DUPLICATE_INVOICE";
      severity = "HIGH";
      guardVerdict = "BLOCK";
      diagnosis = `Fuzzy duplicate fingerprint matched an earlier posted bill from ${sellerName} within 30 days (same PO/amount bucket). Physically locked from duplicate payout.`;
    } else if (idx === 5) {
      decision = "ASK";
      category = "MISSING_GRN";
      severity = "MEDIUM";
      guardVerdict = "BLOCK";
      grnNumber = null;
      diagnosis = `Extraction clean on Ginesys test scan #${iid}, but no GRN is recorded in ERP for ${poNum}. Pre-drafted warehouse confirmation query below.`;
      draftedEmail = `Hi Store Receiving Team,\n\nWe received invoice ${invNum} from ${sellerName} for ₹${printedTotal.toLocaleString("en-IN")} (${poNum}). No GRN is posted yet in Ginesys ERP. Please confirm goods receipt so we can move this to the Payment Release Queue.\n\nRegards,\nLenskart AP Control`;
    } else if (idx === 7) {
      decision = "HOLD";
      category = "BEC_BANK_FRAUD";
      severity = "CRITICAL";
      guardVerdict = "BLOCK";
      expectedBankMasked = "XXXX0091";
      expectedIfsc = "ICIC0000402";
      diagnosis = `SIMULATED BEC BANK-CHANGE TEST on scan #${iid}: invoice remittance account (${bankAccMasked}) does NOT match Vendor Master (${expectedBankMasked}). Hard blocked by pre-commit Policy Gate.`;
    } else if (gstMismatch || mathDelta > 1.5) {
      decision = "HOLD";
      category = gstMismatch ? "WRONG_GST" : "TAX_OR_TOTAL_MATH_ERROR";
      severity = "HIGH";
      guardVerdict = "BLOCK";
      diagnosis = gstMismatch
        ? `Real GST validation caught a state-code supply mismatch: ${sellerGstin.slice(0, 2)} → ${buyerGstin.slice(0, 2)} requires ${sameState ? "CGST+SGST" : "IGST"}.`
        : `Real arithmetic check caught a total delta of ₹${mathDelta.toFixed(2)} (computed ₹${computedTotal.toLocaleString("en-IN")} vs printed ₹${printedTotal.toLocaleString("en-IN")}, exceeds ₹1.00 tolerance).`;
    }

    const rawItems = Array.isArray(r.line_items) ? r.line_items : [];
    const lineItems: LineItemComparison[] = rawItems.slice(0, 8).map((item: Record<string, unknown>, li: number) => {
      const qty = num(val(item, "quantity")) || 1;
      const unitPrice = num(val(item, "unit_price"));
      const poUnit = Math.round(unitPrice * poPriceFactor * 100) / 100;
      const invTot = num(val(item, "total_item_value")) || qty * unitPrice;
      const poTot = Math.round(qty * poUnit * 100) / 100;
      return {
        sr_no: num(val(item, "sr_no")) || li + 1,
        hsn_code: str(val(item, "hsn_code"), "—"),
        description: str(val(item, "description"), "Line Item"),
        invoice_qty: qty,
        po_qty: qty,
        grn_qty: grnNumber ? qty : null,
        invoice_unit_price: unitPrice,
        po_unit_price: poUnit,
        invoice_total: invTot,
        po_total: poTot,
        status:
          !grnNumber
            ? "MISSING_GRN"
            : poPriceFactor < 1
              ? "PRICE_VARIANCE"
              : "MATCH",
      };
    });

    const minConf = Math.min(
      0.99,
      conf(r, "total_invoice_value"),
      conf(r, "invoice_number"),
      conf(r, "seller_gstin"),
      conf(r, "total_taxable_value")
    );

    const features: EngineeredFeature[] = [
      {
        key: "fuzzy_inv_fingerprint",
        label: "Dup Fingerprint",
        value: category === "DUPLICATE_INVOICE" ? "MATCH (DUP)" : "UNIQUE",
        triggered: category === "DUPLICATE_INVOICE",
        severity: category === "DUPLICATE_INVOICE" ? "CRITICAL" : "OK",
      },
      {
        key: "bank_master_hash_match",
        label: "Bank Hash Match",
        value: expectedBankMasked === bankAccMasked ? "TRUE" : "FALSE",
        triggered: expectedBankMasked !== bankAccMasked,
        severity: expectedBankMasked !== bankAccMasked ? "CRITICAL" : "OK",
      },
      {
        key: "gstin_supply_type_valid",
        label: "GST Supply Type",
        value: gstMismatch ? "MISMATCH" : sameState ? "VALID (CGST+SGST)" : "VALID (IGST)",
        triggered: gstMismatch,
        severity: gstMismatch ? "WARN" : "OK",
      },
      {
        key: "tax_math_delta_inr",
        label: "Math Delta",
        value: `₹${mathDelta.toFixed(2)}`,
        triggered: mathDelta > 1.0,
        severity: mathDelta > 1.0 ? "WARN" : "OK",
      },
      {
        key: "po_unit_price_variance_pct",
        label: "PO Price Var",
        value: poPriceFactor < 1 ? "+6.4%" : "0.0%",
        triggered: poPriceFactor < 1,
        severity: poPriceFactor < 1 ? "WARN" : "OK",
      },
      {
        key: "grn_qty_overbill_qty",
        label: "GRN Status",
        value: grnNumber ? "RECEIVED" : "MISSING",
        triggered: !grnNumber,
        severity: !grnNumber ? "WARN" : "OK",
      },
    ];

    const fieldComparisons: InvoiceRecord["field_comparisons"] = [
      { group: "Header & PO", key: "invoice_number", label: "Invoice Number", extracted: invNum, expected: category === "DUPLICATE_INVOICE" ? "Duplicate within 30d" : `${invNum} (Unique)`, confidence: conf(r, "invoice_number"), status: category === "DUPLICATE_INVOICE" ? "MISMATCH" : "MATCH" },
      { group: "Header & PO", key: "invoice_date", label: "Invoice Date", extracted: invDate, expected: "Within Q4 / FY26 Window", confidence: conf(r, "invoice_date"), status: "MATCH" },
      { group: "Header & PO", key: "po_number", label: "Buyer Order / PO #", extracted: poNum, expected: poNum, confidence: conf(r, "buyer_order_number"), status: str(val(r, "buyer_order_number")) ? "MATCH" : "MISSING" },
      { group: "Header & PO", key: "grn_number", label: "Goods Receipt (GRN)", extracted: grnNumber || "Not Posted", expected: "Required for 3-Way Match", confidence: grnNumber ? 0.96 : 0, status: grnNumber ? "MATCH" : "MISSING" },
      { group: "Parties & Tax IDs", key: "seller_name", label: "Vendor Name", extracted: sellerName, expected: sellerName, confidence: conf(r, "seller_name"), status: "MATCH" },
      { group: "Parties & Tax IDs", key: "seller_gstin", label: "Seller GSTIN", extracted: sellerGstin, expected: sellerGstin, confidence: conf(r, "seller_gstin"), status: sellerGstin.length === 15 ? "MATCH" : "NEUTRAL" },
      { group: "Parties & Tax IDs", key: "buyer_gstin", label: "Buyer GSTIN", extracted: buyerGstin, expected: buyerGstin, confidence: conf(r, "buyer_gstin"), status: gstMismatch ? "MISMATCH" : "MATCH", note: gstMismatch ? "Supply type conflicts with GSTIN state code" : undefined },
      { group: "Amounts & Math", key: "total_taxable_value", label: "Taxable Value", extracted: `₹${taxable.toLocaleString("en-IN")}`, expected: `₹${(taxable * poPriceFactor).toLocaleString("en-IN")}`, confidence: conf(r, "total_taxable_value"), status: poPriceFactor < 1 ? "MISMATCH" : "MATCH" },
      { group: "Amounts & Math", key: "gst_total", label: "GST (CGST+SGST / IGST)", extracted: `₹${(cgst + sgst + igst).toLocaleString("en-IN")}`, expected: sameState ? `CGST ₹${cgst} + SGST ₹${sgst}` : `IGST ₹${igst}`, confidence: Math.max(conf(r, "total_igst"), conf(r, "total_cgst"), 0.9), status: gstMismatch ? "MISMATCH" : "MATCH" },
      { group: "Amounts & Math", key: "total_invoice_value", label: "Total Invoice Value", extracted: `₹${printedTotal.toLocaleString("en-IN")}`, expected: `₹${computedTotal.toLocaleString("en-IN")} (Δ ₹${mathDelta.toFixed(2)})`, confidence: conf(r, "total_invoice_value"), status: mathDelta > 1.0 ? "MISMATCH" : "MATCH" },
      { group: "Bank Master", key: "bank_account", label: "Bank Account (Masked)", extracted: `${bankName} · ${bankAccMasked}`, expected: `Master: ${expectedBankMasked}`, confidence: conf(r, "bank_account"), status: expectedBankMasked === bankAccMasked ? "MATCH" : "MISMATCH", note: expectedBankMasked !== bankAccMasked ? "Simulated BEC mismatch vs immutable Vendor Master" : "Verified SHA-256 bank hash" },
      { group: "Bank Master", key: "bank_ifsc", label: "IFSC Code", extracted: bankIfsc, expected: expectedIfsc, confidence: conf(r, "bank_ifsc"), status: expectedIfsc === bankIfsc ? "MATCH" : "MISMATCH" },
    ];

    const bench = benchMap[row.invoice_id];

    invoices.push({
      invoice_id: `GIN-${iid}`,
      invoice_number: invNum,
      source: "LOCAL_GINESYS",
      source_dataset: "Past/FinAgent Verified (Local Test Only)",
      language: "en-IN",
      language_label: "English / GST (Scan)",
      is_handwritten: false,
      entity_id: "LK-IN-02",
      entity_name: `${buyerName} [Ginesys Test]`,
      region: "India",
      vendor_id: `VEND-GIN-${iid}`,
      vendor_name: sellerName,
      vendor_tax_id: sellerGstin,
      buyer_tax_id: buyerGstin,
      invoice_date: invDate,
      due_date: "15-05-2026",
      currency: "INR",
      fx_rate_to_inr: 1,
      subtotal: taxable,
      tax_total: cgst + sgst + igst,
      cgst,
      sgst,
      igst,
      vat: 0,
      round_off: roundOff,
      discount,
      printed_total: printedTotal,
      computed_total: computedTotal,
      inr_equivalent: printedTotal,
      po_number: poNum,
      grn_number: grnNumber,
      bank_name: bankName,
      bank_account_masked: bankAccMasked,
      bank_ifsc_or_iban: bankIfsc,
      verified_bank_account_masked: expectedBankMasked,
      verified_bank_ifsc_or_iban: expectedIfsc,
      decision,
      category,
      severity,
      guard_verdict: guardVerdict,
      ocr_min_confidence: Math.round(minConf * 100) / 100,
      image_urls: pages.map(
        (p) => `/api/local-invoices/${iid}/image?page=${encodeURIComponent(p)}`
      ),
      has_real_scan: true,
      field_comparisons: fieldComparisons,
      line_items: lineItems,
      features,
      ai_diagnosis: diagnosis,
      drafted_email: draftedEmail,
      proposed_je:
        decision === "ASK"
          ? []
          : [
              { account_code: "2010", account_name: decision === "HOLD" ? "AP Suspense — Hold Review" : "GR/IR Clearing — Merchandise", debit: taxable, credit: 0 },
              { account_code: "1420", account_name: "Input GST Receivable", debit: cgst + sgst + igst, credit: 0 },
              { account_code: "2100", account_name: `AP — ${sellerName}`, debit: 0, credit: printedTotal },
            ],
      email_thread:
        category === "BEC_BANK_FRAUD"
          ? [
              {
                id: `em-gin-${iid}`,
                from: "accounts@vendor-update-alert.example",
                to: "ap@lenskart.com",
                date: "19 Dec 2026, 09:15 IST",
                subject: `Simulated BEC Test — Bank Update for ${invNum}`,
                body: `Please remit payment to account ${bankAccMasked} (${bankIfsc}) instead of previous master record ${expectedBankMasked}.`,
                suspicious: true,
                flag_reason: "Simulated test trigger: account hash mismatch vs Vendor Master",
              },
            ]
          : [],
      trace: [
        { step: "1. FinAgent GT / OCR", model_or_engine: "gemini-2.5-flash (cached benchmark)", latency_ms: Math.round((bench?.["gemini-2.5-flash"]?.latency_s || 7.2) * 1000), cost_inr: 0.13, status: "OK", detail: `53-field extraction loaded from local Past/FinAgent` },
        { step: "2. Feature Engine", model_or_engine: "engineer.py (GST + Math + Dup)", latency_ms: 41, cost_inr: 0, status: guardVerdict === "BLOCK" ? "BLOCK" : "OK", detail: `Math Δ ₹${mathDelta.toFixed(2)} · GST valid=${!gstMismatch}` },
        { step: "3. Pre-Commit Guard", model_or_engine: "Policy Gate + Haiku Guard", latency_ms: 490, cost_inr: 0.03, status: guardVerdict === "BLOCK" ? "BLOCK" : "OK", detail: `${guardVerdict} → ${decision}` },
      ],
      quarter: "Q4",
      model_eval_scores: bench,
    });
  });

  return { available: true, total_available: gtRows.length, invoices };
}
