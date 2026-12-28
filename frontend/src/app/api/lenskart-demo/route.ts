import { callApi } from "@/lib/serverApi";
import { NextResponse } from "next/server";
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export interface RealSalesInvoice {
  source_file: string;
  invoice_no: string;
  display_order_code: string;
  grn_number: string;
  nav_channel: string;
  facility_code: string;
  invoice_date: string;
  bill_from_gst: string;
  bill_to_gst: string;
  sales_without_tax: number;
  cgst: number;
  sgst: number;
  igst: number;
  tax_collected: number;
  grand_total: number;
  brand: string;
  product_name: string;
  hsn: string;
  qty: number;
  line_count: number;
  city: string;
  state: string;
  payment_gateway: string;
  payment_method: string;
  sale_order_item_status: string;
  remark_raw: string;
  reverse_pickup_date: string;
}

export interface RealOmsOrder {
  source_file: string;
  order_id: string;
  matched_to_sales_invoice: boolean;
  store_id: string;
  facility_code: string;
  item_count: number;
  status: string;
  state: string;
  subtotal: number;
  total_discount: number;
  total: number;
  currency: string;
  payment_method: string;
  transaction_id: string;
  city: string;
  state_name: string;
  api_client: string;
  created_at: string;
}

export interface RealRazorpayRow {
  entity_id: string;
  order_id: string;
  amount: number;
  fee: number;
  tax: number;
  debit: number;
  credit: number;
  payment_method: string;
  settlement_id: string;
  settlement_utr: string;
  matched_to_order: boolean;
}

export interface RealRazorpayBatch {
  source_file: string;
  settlement_id: string;
  settlement_utr: string;
  rows: RealRazorpayRow[];
  batch_row_count: number;
  batch_gross_amount: number;
  batch_total_fee: number;
  batch_total_tax: number;
  batch_net_credit: number;
}

export interface Mt940Entry {
  source_file: string;
  value_date: string;
  dc: "CR" | "DR";
  amount: number;
  trx_type: string;
  reference: string;
  narration: string;
  is_razorpay_match?: boolean;
}

export interface Mt940Statement {
  source_file: string;
  account: string;
  statement_no: string;
  opening_balance: number;
  opening_date: string;
  closing_balance: number;
  closing_date: string;
  entries: Mt940Entry[];
}

export interface CodPartnerRule {
  partner: string;
  lag_days: number;
  lag_basis: string;
  remit_days: string;
  holiday_roll: string;
  tolerance: number;
  amount_column: string;
  awb_column: string;
}

export interface MdrCommercialRule {
  rule_id: string;
  provider: string;
  channel: string;
  payment_mode: string;
  value: number;
  tax_rate: number;
  settlement_cycle: string;
  effective_from: string;
  effective_to: string;
  active: boolean;
}

export interface LenskartDemoPayload {
  dataset_source: "local" | "s3";
  available: boolean;
  message?: string;
  dataset_date: string;
  archive_name: string;
  stats: {
    archive_file_count: number;
    sales_rows_in_day: number;
    unique_invoices_in_day: number;
    returned_rows_in_day: number;
    oms_orders_in_day: number;
    quad_link_verified: boolean;
    tieout_delta_inr: number | null;
  };
  clean_invoice: RealSalesInvoice | null;
  returned_invoice: RealSalesInvoice | null;
  oms_order: RealOmsOrder | null;
  razorpay: RealRazorpayBatch | null;
  mt940_razorpay: Mt940Statement | null;
  mt940_cod: Mt940Statement | null;
  cod_rules: CodPartnerRule[];
  mdr_payu_change: MdrCommercialRule[];
  mdr_razorpay_matched_rule: MdrCommercialRule | null;
  mdr_total_rules: number;
}

function num(v: string | undefined): number {
  if (!v) return 0;
  const parsed = Number.parseFloat(v.replace(/,/g, ""));
  return Number.isFinite(parsed) ? parsed : 0;
}

function mt940Num(v: string | undefined): number {
  if (!v) return 0;
  const parsed = Number.parseFloat(v.replace(/,/g, "."));
  return Number.isFinite(parsed) ? parsed : 0;
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function parseMt940Date(yymmdd: string): string {
  if (yymmdd.length !== 6) return yymmdd;
  return `20${yymmdd.slice(0, 2)}-${yymmdd.slice(2, 4)}-${yymmdd.slice(4, 6)}`;
}

function parseMt940Balance(raw: string): { date: string; amount: number } {
  const m = raw.match(/^([CD])(\d{6})([A-Z]{3})([\d,]+)$/);
  if (!m) return { date: "", amount: 0 };
  const sign = m[1] === "D" ? -1 : 1;
  return {
    date: parseMt940Date(m[2]),
    amount: round2(sign * mt940Num(m[4])),
  };
}

function parseMt940(
  text: string,
  sourceFile: string,
  matchUtr?: string
): Mt940Statement {
  const lines = text.split(/\r?\n/).map((l) => l.trimEnd());
  let account = "";
  let statementNo = "";
  let openingBalance = 0;
  let openingDate = "";
  let closingBalance = 0;
  let closingDate = "";
  const entries: Mt940Entry[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.startsWith(":25:")) {
      account = line.slice(4).trim();
    } else if (line.startsWith(":28C:")) {
      statementNo = line.slice(5).trim();
    } else if (line.startsWith(":60F:")) {
      const bal = parseMt940Balance(line.slice(5).trim());
      openingBalance = bal.amount;
      openingDate = bal.date;
    } else if (line.startsWith(":62F:")) {
      const bal = parseMt940Balance(line.slice(5).trim());
      closingBalance = bal.amount;
      closingDate = bal.date;
    } else if (line.startsWith(":61:")) {
      const body = line.slice(4).trim();
      const m = body.match(/^(\d{6})(\d{4})?(CR|DR|C|D)([\d,]+)([A-Z]{4})(.*)$/);
      if (!m) continue;
      const valueDate = parseMt940Date(m[1]);
      const dc: "CR" | "DR" = m[3].startsWith("D") ? "DR" : "CR";
      const amount = round2(mt940Num(m[4]));
      const trxType = m[5];
      let reference = m[6].split("//")[0].trim();
      let narration = "";

      // Peek at next lines for supplementary reference line and :86: narration
      let j = i + 1;
      while (j < lines.length && j <= i + 3) {
        const next = lines[j].trim();
        if (next.startsWith(":61:") || next.startsWith(":62F:")) break;
        if (next.startsWith(":86:")) {
          narration = next.slice(4).trim();
          j++;
          break;
        }
        if (next && !next.startsWith(":")) {
          reference = next;
        }
        j++;
      }

      const isRazorpayMatch = Boolean(
        matchUtr && (body.includes(matchUtr) || reference === matchUtr)
      );
      entries.push({
        source_file: sourceFile,
        value_date: valueDate,
        dc,
        amount,
        trx_type: trxType,
        reference,
        narration,
        is_razorpay_match: isRazorpayMatch || undefined,
      });
    }
  }

  return {
    source_file: sourceFile,
    account,
    statement_no: statementNo,
    opening_balance: openingBalance,
    opening_date: openingDate,
    closing_balance: closingBalance,
    closing_date: closingDate,
    entries,
  };
}

function safeJsonParse(raw: string | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function aggregateSalesInvoice(
  rows: Record<string, string>[],
  sourceFile: string
): RealSalesInvoice {
  const h = rows[0];
  const qty = rows.reduce((acc, r) => acc + (num(r.qty) || 1), 0);
  const salesWithoutTax = round2(
    rows.reduce((acc, r) => acc + num(r.sales_without_tax), 0)
  );
  const cgst = round2(rows.reduce((acc, r) => acc + num(r.cgst), 0));
  const sgst = round2(rows.reduce((acc, r) => acc + num(r.sgst), 0));
  const igst = round2(rows.reduce((acc, r) => acc + num(r.igst), 0));
  const taxCollected = round2(
    rows.reduce((acc, r) => acc + num(r.tax_collected), 0) || cgst + sgst + igst
  );
  const grandTotal = round2(rows.reduce((acc, r) => acc + num(r.grand_total), 0));

  return {
    source_file: sourceFile,
    invoice_no: h.invoice_no,
    display_order_code: h.display_order_code,
    grn_number: Array.from(new Set(rows.map((r) => r.grn_number).filter(Boolean))).join(" / "),
    nav_channel: h.nav_channel,
    facility_code: h.facility_code,
    invoice_date: (h.invoice_date || "2026-12-01").slice(0, 10),
    bill_from_gst: h.bill_from_gst,
    bill_to_gst: h.bill_to_gst || "Unregistered / B2C",
    sales_without_tax: salesWithoutTax,
    cgst,
    sgst,
    igst,
    tax_collected: taxCollected,
    grand_total: grandTotal,
    brand: h.brand,
    product_name: h.product_name,
    hsn: h.hsn || "90049090",
    qty,
    line_count: rows.length,
    city: h.city,
    state: h.state,
    payment_gateway: h.payment_gateway,
    payment_method: h.payment_method,
    sale_order_item_status: h.sale_order_item_status,
    remark_raw: h.remark_raw,
    reverse_pickup_date: h.reverse_pickup_date,
  };
}

function parseOmsOrder(
  row: Record<string, string>,
  sourceFile: string,
  matchedToSalesInvoice: boolean
): RealOmsOrder {
  const statusObj = safeJsonParse(row.status);
  const amountObj = safeJsonParse(row.amount);
  const paymentsObj = safeJsonParse(row.payments);
  const shipObj = safeJsonParse(row.shippingAddress);
  const metaObj = safeJsonParse(row.metadata);
  const paymentList = Array.isArray(paymentsObj.paymentList)
    ? (paymentsObj.paymentList as Record<string, unknown>[])
    : [];
  const firstPay = paymentList[0] ?? {};

  return {
    source_file: sourceFile,
    order_id: row.order_id,
    matched_to_sales_invoice: matchedToSalesInvoice,
    store_id: row.storeId,
    facility_code: row.facilityCode,
    item_count: Number.parseInt(row.itemCount || "1", 10) || 1,
    status: String(statusObj.status || "UNKNOWN"),
    state: String(statusObj.state || "UNKNOWN"),
    subtotal: round2(num(String(amountObj.subTotal ?? "0"))),
    total_discount: round2(num(String(amountObj.totalDiscount ?? "0"))),
    total: round2(num(String(amountObj.total ?? "0"))),
    currency: String(amountObj.currencyCode || "INR"),
    payment_method: String(firstPay.mode || firstPay.method || "unknown"),
    transaction_id: String(firstPay.transactionId || ""),
    city: String(shipObj.city || ""),
    state_name: String(shipObj.state || ""),
    api_client: String(metaObj.apiClient || ""),
    created_at: row.createdAt,
  };
}

type SourceRow = Record<string, string>;
interface DemoInputs {
  source: "local" | "s3";
  archive: string;
  files: number;
  sales: SourceRow[];
  orders: SourceRow[];
  settlements: SourceRow[];
  statement: string;
  bank_file: string;
  cod_statement: string;
  cod_rules: SourceRow[];
  fees: SourceRow[];
}

function loadDemoPayload(input: DemoInputs): LenskartDemoPayload {
  const salesFile = "sales_report/date_partition=2026-12-01/data-000000000000.csv";
  const usedOmsFile = "oms/order/date_partition=2026-12-01/data-000000000000.csv";
  const rzpCandidates = ["pg/razorpay/Razorpay_Settlement_2026-12-03.csv"];
  const mtRzpFile = input.bank_file;
  const mtCodFile = "bank/mt940/99990000001001_336_02122026.TXT";
  const salesRows = input.sales;

  const groupedByInvoice = new Map<string, Record<string, string>[]>();
  const groupedByOrder = new Map<string, Record<string, string>[]>();
  let returnedRowCount = 0;

  for (const row of salesRows) {
    if (row.sale_order_item_status === "RETURNED") returnedRowCount++;
    if (row.invoice_no) {
      const invArr = groupedByInvoice.get(row.invoice_no);
      if (invArr) invArr.push(row);
      else groupedByInvoice.set(row.invoice_no, [row]);
    }
    if (row.display_order_code) {
      const ordArr = groupedByOrder.get(row.display_order_code);
      if (ordArr) ordArr.push(row);
      else groupedByOrder.set(row.display_order_code, [row]);
    }
  }

  const omsRows = input.orders;
  const omsByOrderId = new Map<string, Record<string, string>>();
  for (const r of omsRows) {
    if (r.order_id) omsByOrderId.set(r.order_id, r);
  }

  // Load MT940 Razorpay settlement statement (2026-12-03) and COD statement (2026-12-02)
  const mtRzpText = input.statement;
  const mtCodText = input.cod_statement;
  // Attempt TRUE 4-way cross-link: sales_report -> oms/order -> pg/razorpay -> bank/mt940
  let cleanInvoice: RealSalesInvoice | null = null;
  let omsOrder: RealOmsOrder | null = null;
  let razorpayBatch: RealRazorpayBatch | null = null;
  let matchedUtr = "";
  let quadLinkVerified = false;

  for (const rzpFile of rzpCandidates) {
    const rzpRows = input.settlements;
    if (rzpRows.length === 0) continue;

    // Look for a clean DISPATCHED order present in sales_report + oms/order + pg/razorpay + mt940
    let matchedRow: Record<string, string> | null = null;
    for (const r of rzpRows) {
      const oid = r.order_id;
      if (!oid) continue;
      const sRows = groupedByOrder.get(oid);
      const oRow = omsByOrderId.get(oid);
      if (!sRows || !oRow) continue;
      const isClean = sRows.every(
        (sr) =>
          sr.sale_order_item_status === "DISPATCHED" &&
          Boolean(sr.grn_number) &&
          num(sr.grand_total) > 0
      );
      if (!isClean) continue;
      if (mtRzpText && r.settlement_utr && mtRzpText.includes(r.settlement_utr)) {
        matchedRow = r;
        quadLinkVerified = true;
        break;
      }
      if (!matchedRow) {
        matchedRow = r;
      }
    }

    if (matchedRow) {
      const oid = matchedRow.order_id;
      const sRows = groupedByOrder.get(oid) ?? [];
      const invNo = sRows[0]?.invoice_no;
      const fullInvRows = (invNo && groupedByInvoice.get(invNo)) || sRows;
      cleanInvoice = aggregateSalesInvoice(fullInvRows, salesFile);

      const oRow = omsByOrderId.get(oid);
      if (oRow) omsOrder = parseOmsOrder(oRow, usedOmsFile, true);

      const targetUtr = matchedRow.settlement_utr;
      matchedUtr = targetUtr;
      const batchRows = rzpRows.filter(
        (r) => r.settlement_utr === targetUtr && targetUtr.length > 0
      );
      const effectiveBatch = batchRows.length > 0 ? batchRows : rzpRows.slice(0, 3);
      const others = effectiveBatch.filter((r) => r.entity_id !== matchedRow.entity_id);
      const sampleRows = [matchedRow, ...others.slice(0, 2)].map((r) => ({
        entity_id: r.entity_id,
        order_id: r.order_id,
        amount: round2(num(r.amount)),
        fee: round2(num(r["fee (exclusive tax)"])),
        tax: round2(num(r.tax)),
        debit: round2(num(r.debit)),
        credit: round2(num(r.credit)),
        payment_method: r.payment_method,
        settlement_id: r.settlement_id,
        settlement_utr: r.settlement_utr,
        matched_to_order: r.entity_id === matchedRow.entity_id,
      }));

      razorpayBatch = {
        source_file: rzpFile,
        settlement_id: matchedRow.settlement_id,
        settlement_utr: targetUtr,
        rows: sampleRows,
        batch_row_count: effectiveBatch.length,
        batch_gross_amount: round2(
          effectiveBatch.reduce((acc, r) => acc + num(r.amount), 0)
        ),
        batch_total_fee: round2(
          effectiveBatch.reduce((acc, r) => acc + num(r["fee (exclusive tax)"]), 0)
        ),
        batch_total_tax: round2(
          effectiveBatch.reduce((acc, r) => acc + num(r.tax), 0)
        ),
        batch_net_credit: round2(
          effectiveBatch.reduce((acc, r) => acc + (num(r.credit) - num(r.debit)), 0)
        ),
      };
      break;
    }

    // Fallback: grab first 3 rows from this settlement CSV if no overlap was found
    if (!razorpayBatch) {
      const sample = rzpRows.slice(0, 3);
      const firstUtr = sample[0]?.settlement_utr || "";
      const batchRows = rzpRows.filter((r) => r.settlement_utr === firstUtr);
      razorpayBatch = {
        source_file: rzpFile,
        settlement_id: sample[0]?.settlement_id || "",
        settlement_utr: firstUtr,
        rows: sample.map((r) => ({
          entity_id: r.entity_id,
          order_id: r.order_id,
          amount: round2(num(r.amount)),
          fee: round2(num(r["fee (exclusive tax)"])),
          tax: round2(num(r.tax)),
          debit: round2(num(r.debit)),
          credit: round2(num(r.credit)),
          payment_method: r.payment_method,
          settlement_id: r.settlement_id,
          settlement_utr: r.settlement_utr,
          matched_to_order: false,
        })),
        batch_row_count: batchRows.length || sample.length,
        batch_gross_amount: round2(
          (batchRows.length ? batchRows : sample).reduce((a, r) => a + num(r.amount), 0)
        ),
        batch_total_fee: round2(
          (batchRows.length ? batchRows : sample).reduce(
            (a, r) => a + num(r["fee (exclusive tax)"]),
            0
          )
        ),
        batch_total_tax: round2(
          (batchRows.length ? batchRows : sample).reduce((a, r) => a + num(r.tax), 0)
        ),
        batch_net_credit: round2(
          (batchRows.length ? batchRows : sample).reduce(
            (a, r) => a + (num(r.credit) - num(r.debit)),
            0
          )
        ),
      };
    }
  }

  // Fallback for clean invoice & OMS order if quad-link did not trigger
  if (!cleanInvoice) {
    for (const rows of groupedByInvoice.values()) {
      const ok =
        rows[0].sale_order_item_status === "DISPATCHED" &&
        Boolean(rows[0].grn_number) &&
        rows.reduce((a, r) => a + num(r.grand_total), 0) > 0;
      if (ok) {
        cleanInvoice = aggregateSalesInvoice(rows, salesFile);
        break;
      }
    }
  }
  if (!omsOrder && omsRows.length > 0) {
    omsOrder = parseOmsOrder(omsRows[0], usedOmsFile, false);
  }

  // Find a real RETURNED sales_report invoice (prefer grand_total > 0)
  let returnedInvoice: RealSalesInvoice | null = null;
  for (const rows of groupedByInvoice.values()) {
    const isRet = rows.some((r) => r.sale_order_item_status === "RETURNED");
    const total = rows.reduce((a, r) => a + num(r.grand_total), 0);
    if (isRet && total > 0) {
      returnedInvoice = aggregateSalesInvoice(rows, salesFile);
      break;
    }
  }

  // Parse MT940 statements (trim large Razorpay bank statement to matched entry + 4 sample CRs)
  const mt940RazorpayFull = mtRzpText
    ? parseMt940(mtRzpText, mtRzpFile, matchedUtr || razorpayBatch?.settlement_utr)
    : null;
  const mt940Razorpay: Mt940Statement | null = mt940RazorpayFull
    ? {
        ...mt940RazorpayFull,
        entries: [
          ...mt940RazorpayFull.entries.filter((e) => e.is_razorpay_match),
          ...mt940RazorpayFull.entries
            .filter((e) => !e.is_razorpay_match && e.dc === "CR")
            .slice(0, 4),
        ],
      }
    : null;
  const mt940Cod = mtCodText ? parseMt940(mtCodText, mtCodFile) : null;

  // Compute exact tie-out delta between Razorpay batch net credit & MT940 credit line
  let tieoutDelta: number | null = null;
  if (razorpayBatch && mt940Razorpay) {
    const hit = mt940Razorpay.entries.find((e) => e.is_razorpay_match);
    if (hit) {
      tieoutDelta = round2(Math.abs(razorpayBatch.batch_net_credit - hit.amount));
    }
  }

  // Parse cod/partner_rules.csv (4 rows)
  const codRules: CodPartnerRule[] = input.cod_rules
    .slice(0, 4)
    .map((r) => ({
      partner: r.partner,
      lag_days: Number.parseInt(r.lag_days || "0", 10) || 0,
      lag_basis: r.lag_basis,
      remit_days: r.remit_days,
      holiday_roll: r.holiday_roll,
      tolerance: num(r.tolerance),
      amount_column: r.amount_column,
      awb_column: r.awb_column,
    }));

  // Parse mdr/pg_commercials.csv (PayU Oct 1 change + Razorpay UPI matched rule)
  const mdrRaw = input.fees;
  const toMdrRule = (r: Record<string, string>): MdrCommercialRule => ({
    rule_id: r.rule_id,
    provider: r.provider,
    channel: r.channel,
    payment_mode: r.payment_mode,
    value: num(r.value),
    tax_rate: num(r.tax_rate),
    settlement_cycle: r.settlement_cycle,
    effective_from: r.effective_from,
    effective_to: r.effective_to,
    active: r.active === "true",
  });

  const mdrPayuChange = mdrRaw
    .filter((r) => r.provider === "PayU" && r.payment_mode === "CARD")
    .sort((a, b) => a.effective_from.localeCompare(b.effective_from))
    .map(toMdrRule);

  const matchedRzpMethod = (
    razorpayBatch?.rows[0]?.payment_method || "upi"
  ).toUpperCase();
  const rzpRuleRaw = mdrRaw.find(
    (r) =>
      r.provider.toLowerCase() === "razorpay" &&
      r.payment_mode.toUpperCase() === matchedRzpMethod
  );
  const mdrRazorpayMatchedRule = rzpRuleRaw ? toMdrRule(rzpRuleRaw) : null;

  const payload: LenskartDemoPayload = {
    available: true,
    dataset_date: "2026-12-01",
    archive_name: input.archive,
    dataset_source: input.source,
    stats: {
      archive_file_count: input.files,
      sales_rows_in_day: salesRows.length,
      unique_invoices_in_day: groupedByInvoice.size,
      returned_rows_in_day: returnedRowCount,
      oms_orders_in_day: omsRows.length,
      quad_link_verified: quadLinkVerified && tieoutDelta === 0,
      tieout_delta_inr: tieoutDelta,
    },
    clean_invoice: cleanInvoice,
    returned_invoice: returnedInvoice,
    oms_order: omsOrder,
    razorpay: razorpayBatch,
    mt940_razorpay: mt940Razorpay,
    mt940_cod: mt940Cod,
    cod_rules: codRules,
    mdr_payu_change: mdrPayuChange,
    mdr_razorpay_matched_rule: mdrRazorpayMatchedRule,
    mdr_total_rules: mdrRaw.length,
  };

  return payload;
}

export async function GET() {
  const data = await callApi("dataset/walkthrough");
  if (!data.ok) return data;
  return NextResponse.json(loadDemoPayload(await data.json()), {
    headers: { "Cache-Control": "private, no-store" },
  });
}
