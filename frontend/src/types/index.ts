export type InvoiceDecision =
  | "READY_FOR_PAYMENT"
  | "HOLD"
  | "ASK"
  | "PAYMENT_RELEASED";

export type ExceptionCategory =
  | "CLEAN"
  | "BEC_BANK_FRAUD"
  | "DUPLICATE_INVOICE"
  | "WRONG_GST"
  | "INVALID_TAX_ID"
  | "PRICE_ABOVE_PO"
  | "QTY_ABOVE_GRN"
  | "TAX_OR_TOTAL_MATH_ERROR"
  | "MISSING_GRN"
  | "ILLEGIBLE_HANDWRITING"
  | "PROMPT_INJECTION"
  | "REVIEW_REQUIRED";

export type Severity = "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";

export type LanguageCode =
  | "en-IN"
  | "zh-CN"
  | "hi-IN"
  | "ar-AE"
  | "th-TH"
  | "kn-IN"
  | "ja-JP"
  | "de-DE"
  | "en-US";

export interface PoGrnInvoiceLink {
  po_number: string;
  po_ordered_qty: number;
  po_authorized_inr: number;
  grns: { grn_number: string; date: string; received_qty: number; warehouse: string }[];
  linked_invoices: {
    invoice_number: string;
    date: string;
    qty: number;
    amount_inr: number;
    status: "PAID" | "READY" | "HOLD" | "CURRENT";
  }[];
  cumulative_grn_qty: number;
  cumulative_invoiced_qty: number;
  cumulative_invoiced_inr: number;
  invariant_status: "OK" | "OVERBILLED" | "PENDING_GRN";
}

export interface LeafField<T = string | number | null> {
  value: T;
  confidence: number;
  expected?: T;
  match?: "MATCH" | "MISMATCH" | "MISSING" | "NEUTRAL";
  note?: string;
}

export interface LineItemComparison {
  sr_no: number;
  hsn_code: string;
  description: string;
  invoice_qty: number;
  po_qty: number;
  grn_qty: number | null;
  invoice_unit_price: number;
  po_unit_price: number;
  invoice_total: number;
  po_total: number;
  status: "MATCH" | "PRICE_VARIANCE" | "QTY_VARIANCE" | "MISSING_GRN";
}

export interface EngineeredFeature {
  key: string;
  label: string;
  value: string;
  triggered: boolean;
  severity: "OK" | "WARN" | "CRITICAL";
}

export interface JournalLine {
  account_code: string;
  account_name: string;
  debit: number;
  credit: number;
}

export interface EmailThreadMessage {
  id: string;
  from: string;
  to: string;
  date: string;
  subject: string;
  body: string;
  suspicious?: boolean;
  flag_reason?: string;
}

export interface TraceStep {
  step: string;
  model_or_engine: string;
  latency_ms: number;
  input_tokens?: number;
  output_tokens?: number;
  cost_inr: number;
  status: "OK" | "WARN" | "BLOCK";
  detail: string;
}

export interface BundleEvidence {
  matched: boolean;
  po_number: string;
  grn_number: string;
  billed: number;
  ordered: number;
  received: number;
  checks: { label: string; actual: string; expected: string; passed: boolean }[];
  sources: Record<"invoice" | "po" | "grn", { engine: string; sha256: string }>;
}

export type AmountField = "subtotal" | "tax_total" | "printed_total";
export interface CaseReview {
  original: Record<AmountField, number>;
  values: Record<AmountField, number>;
  computed_total: number;
  inr_equivalent: number;
  issues: string[];
  revision: number;
  requested: boolean;
  closed: boolean;
  approval_enabled: false;
  history: { role: string; at: string; action: "correct" | "request" | "hold" | "proceed";
    comment: string; field?: AmountField; before?: number; after?: number }[];
}

export interface FieldReceipt {
  operation: "Converse"; model: string; region: string; reference: string; observed_at: string;
  auth: string; input_tokens: number; output_tokens: number; source: string; latency_ms: number;
  managed_review: boolean;
}

export interface InvoiceRecord {
  extraction?: FieldReceipt & { sha256: string; vendor_id?: string; po_line_id?: string; sku?: string;
    units?: number; uncertain_fields: string[]; single_line: boolean };
  review?: CaseReview;
  bundle?: BundleEvidence;
  invoice_id: string;
  invoice_number: string;
  source: "LOCAL_GINESYS" | "LENSKART_SYNTHETIC" | "UPLOADED";
  source_dataset: string;
  language: LanguageCode;
  language_label: string;
  is_handwritten: boolean;
  entity_id: string;
  entity_name: string;
  region: "India" | "China" | "Thailand" | "Japan" | "Singapore" | "UAE" | "Europe" | "USA";
  vendor_id: string;
  vendor_name: string;
  vendor_tax_id: string;
  buyer_tax_id: string;
  invoice_date: string;
  due_date: string;
  currency: "INR" | "CNY" | "THB" | "JPY" | "EUR" | "USD" | "AED" | "SGD";
  batch_id?: string;
  po_grn_links?: PoGrnInvoiceLink;
  historical_checks?: {
    check: string;
    group: "Math & Tax" | "1:N:N Bounds" | "Identity & Dup" | "Vendor History" | "Security";
    value: string;
    rule: string;
    status: "PASS" | "WARN" | "FAIL";
  }[];
  fx_rate_to_inr: number;
  subtotal: number;
  tax_total: number;
  cgst: number;
  sgst: number;
  igst: number;
  vat: number;
  round_off: number;
  discount: number;
  printed_total: number;
  computed_total: number;
  inr_equivalent: number;
  po_number: string;
  grn_number: string | null;
  bank_name: string;
  bank_account_masked: string;
  bank_ifsc_or_iban: string;
  verified_bank_account_masked: string;
  verified_bank_ifsc_or_iban: string;
  decision: InvoiceDecision;
  category: ExceptionCategory;
  severity: Severity;
  guard_verdict: "ALLOW" | "BLOCK";
  ocr_min_confidence: number | null;
  image_urls: string[];
  has_real_scan: boolean;
  field_comparisons: {
    group: "Header & PO" | "Parties & Tax IDs" | "Amounts & Math" | "Bank Master";
    key: string;
    label: string;
    extracted: string;
    expected: string;
    confidence: number | null;
    status: "MATCH" | "MISMATCH" | "MISSING" | "NEUTRAL";
    note?: string;
  }[];
  line_items: LineItemComparison[];
  features: EngineeredFeature[];
  ai_diagnosis: string;
  drafted_email?: string;
  proposed_je: JournalLine[];
  email_thread: EmailThreadMessage[];
  trace: TraceStep[];
  released_at?: string;
  released_by?: string;
  hold_confirmed?: boolean;
  signed_off?: boolean;
  quarter: "Q1" | "Q2" | "Q3" | "Q4";
  model_eval_scores?: Record<
    string,
    {
      scalar_accuracy: number;
      critical_accuracy: number;
      recon_passes: boolean;
      latency_s: number;
    }
  >;
}

export interface VendorQuarterMetric {
  quarter: "Q1" | "Q2" | "Q3" | "Q4";
  score: number;
  group_avg: number;
  match_rate: number;
  tax_accuracy: number;
  invoices_reconciled: number;
  issues_flagged: number;
}

export interface VendorScorecard {
  vendor_id: string;
  vendor_name: string;
  category: string;
  region: string;
  primary_entity: string;
  performance_score: number;
  tier: "Preferred" | "Watchlist" | "Flagged";
  invoices_pending: number;
  invoices_reconciled: number;
  total_spend_inr: number;
  three_way_match_pct: number;
  tax_compliance_pct: number;
  price_variance_count: number;
  duplicate_fraud_count: number;
  avg_ocr_confidence: number;
  dispute_resolution_days: number;
  issue_summary: string;
  quarterly_series: VendorQuarterMetric[];
}

export interface GroupEntity {
  entity_id: string;
  entity_name: string;
  region: "India" | "China" | "Thailand" | "Japan" | "Singapore" | "UAE" | "Europe" | "USA";
  erp_system: "MS Dynamics 365" | "Oracle NetSuite" | "Ginesys" | "Local JP/UAE" | "SAP S/4HANA";
  currency: "INR" | "CNY" | "THB" | "JPY" | "EUR" | "USD" | "AED" | "SGD";
  ap_total: number;
  ap_cleared: number;
  open_holds: number;
  open_asks: number;
  ic_receivable_inr: number;
  ic_payable_inr: number;
  fx_adjustment_inr: number;
  tb_diff_inr: number;
  status: "RECONCILED" | "IN_REVIEW" | "LOCKED";
}

export interface IntercompanyPair {
  pair_id: string;
  seller_entity_id: string;
  seller_entity_name: string;
  buyer_entity_id: string;
  buyer_entity_name: string;
  ic_ar_inr: number;
  ic_ap_inr: number;
  diff_inr: number;
  status: "MATCHED" | "FX_DIFF" | "TIMING_IN_TRANSIT" | "ELIMINATED";
}

export interface PaymentActivityItem {
  id: string;
  invoice_id: string;
  invoice_number: string;
  vendor_name: string;
  entity_name: string;
  amount_inr: number;
  status: "PAYMENT_RELEASED" | "READY_FOR_PAYMENT" | "HOLD" | "ASK";
  approver?: string;
  timestamp: string;
  channel: "NEFT" | "RTGS" | "SWIFT" | "SEPA" | "PENDING";
}

export type UserRole =
  | "Platform Admin"
  | "Group CFO (Owner)"
  | "Finance Controller (Manager)"
  | "AP Operator"
  | "Group Auditor (Viewer)"
  | "IT Admin"
  | "ERP API User";

export interface PlatformUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  level: "Platform" | "Tenant" | "Entity";
  entity_scope: string;
  sso_enabled: boolean;
  can_release_payments: boolean;
  can_lock_close: boolean;
  status: "Active" | "Invited" | "Suspended";
  last_active: string;
}

export interface EvalModelBaseline {
  key: string;
  display: string;
  source: "Ginesys FinAgent 30-Inv Baseline" | "AWS Bedrock Track 06";
  ok: string;
  scalar_pct: number;
  critical_pct: number;
  recon_pass_pct: number;
  gst_set_match_pct: number;
  line_count_exact_pct: number;
  mean_latency_s: number;
  cost_per_inv_usd: number;
}

export interface AuthSession {
  entity_ids?: string[];
  staged_entity?: string | null;
  can_upload?: boolean;
  inference_enabled: boolean;
  live_fields_enabled?: boolean;
  username: string;
  name: string;
  email: string;
  role: UserRole;
  auth_method: "CREDENTIALS" | "SSO" | "DEMO";
  can_release_payments: boolean;
  can_lock_close: boolean;
  entity_scope: string;
}

export interface PlatformSettings {
  confidence_threshold: number;
  recon_tolerance_inr: number;
  po_price_variance_pct: number;
  hitl_gate_locked: true;
  aws_region: "us-east-1";
  vision_model: string;
  reasoning_model: string;
  guard_model: string;
  guardrails_enabled: boolean;
  bedrock_fallback_provider: "gemini-2.5-flash" | "mistral-ocr" | "none";
}
