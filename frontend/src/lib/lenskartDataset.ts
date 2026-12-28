/**
 * Verified catalog derived from Lenskart's provided synthetic 0-Day Close pack
 * (`Invoice-Datasets/lenskart-0-day-close-2026-07-to-2026-12 (1).zip` — gitignored).
 * Contains aggregate counts and public rule metadata only; zero raw dump bloat.
 */

export const LENSKART_PACK_META = {
  snapshot_date: "2027-01-31",
  period: "Jul 2026 – Dec 2026",
  total_files: 3557,
  uncompressed_gb: 1.52,
  dec_2026_sales_lines: 77553,
  dec_2026_grand_total_inr: 78617148,
  synthetic_note: "100% synthetic pack (no real customer, store or bank PII)",
};

export interface CloseFeedDomain {
  domain: string;
  files: number;
  source_system: string;
  join_key: string;
  notes: string;
  status: "ACTIVE" | "READY" | "LATE_FILE_GUARD";
}

export const LENSKART_CLOSE_FEEDS: CloseFeedDomain[] = [
  { domain: "pg/ (8 Gateways)", files: 1439, source_system: "CRED, Easebuzz, PayU, PhonePe, Pine Labs, Plural, Razorpay, Razorpay POS", join_key: "payment_txn_id + settlement_ref", notes: "8 distinct schemas; 20 MDR fee/cycle rules", status: "ACTIVE" },
  { domain: "oms/ (Order, Pay, Refund)", files: 557, source_system: "Juno OMS (JSON columns)", join_key: "order_id", notes: "Order lifecycle, payment attempts & refunds", status: "ACTIVE" },
  { domain: "bank/mt940/", files: 489, source_system: "MT940 (.TXT + .swt1)", join_key: "narration + value_date", notes: "3 accounts; 1 bank credit settles many txns", status: "LATE_FILE_GUARD" },
  { domain: "cod/ (4 Couriers + FSR)", files: 449, source_system: "Velocity, BlueDart, Shadowfax, Delhivery", join_key: "AWB + order_id", notes: "T+2 to T+6 lag + holiday roll + ₹1.00 tol", status: "ACTIVE" },
  { domain: "cms_pos/", files: 214, source_system: "Store Cash & Franchise Wallet", join_key: "facility + business_date", notes: "Cash pickups, missing credit uploads, wallet", status: "READY" },
  { domain: "cogs/", files: 198, source_system: "Barcode & Facility Roll-up", join_key: "barcode / pid / facility", notes: "Monthly facility roll-ups (e.g. HKW2)", status: "ACTIVE" },
  { domain: "sales_report/", files: 192, source_system: "MS Dynamics NAV / 365 (nav_channel)", join_key: "display_order_code + magento_item_id", notes: "Dec 2026: 77,553 lines · ₹7.86 Cr", status: "ACTIVE" },
  { domain: "insurance/", files: 13, source_system: "MediBuddy, Visit Health, Vision Sure", join_key: "order_id + vendor", notes: "15% flat & 9–12% commission slabs", status: "READY" },
  { domain: "mdr/", files: 3, source_system: "Commercial Rules & Bank Holidays", join_key: "rule_id + effective_from", notes: "PayU CARD: 1.85% T+2 → 1.70% T+1 (Oct 1)", status: "ACTIVE" },
  { domain: "franchise/", files: 2, source_system: "FOFO Store Master & Margins", join_key: "fld_brand + facility", notes: "aqualens 18%, hooper 30%, etc.", status: "ACTIVE" },
];

export const COD_PARTNER_RULES = [
  { partner: "VELOCITY", lag: "T+2", cadence: "Daily", tolerance: "₹1.00", amount_col: "AMOUNT" },
  { partner: "BLUEDART", lag: "T+3", cadence: "Tue / Fri", tolerance: "₹1.00", amount_col: "CustPayAmt" },
  { partner: "SHADOWFAX", lag: "T+4", cadence: "Mon / Thu", tolerance: "₹1.00", amount_col: "COD Amount" },
  { partner: "DELHIVERY", lag: "T+6", cadence: "Wed", tolerance: "₹1.00", amount_col: "Amount Payable" },
];

export const PG_MDR_SAMPLE_RULES = [
  { provider: "PayU", mode: "UPI", rate: "0.00%", cycle: "T+1", effective: "2026-04-01" },
  { provider: "PayU", mode: "CARD (pre-Oct)", rate: "1.85%", cycle: "T+2", effective: "2026-04-01" },
  { provider: "PayU", mode: "CARD (Oct+)", rate: "1.70%", cycle: "T+1", effective: "2026-10-01" },
  { provider: "PayU", mode: "NETBANKING", rate: "1.55%", cycle: "T+2", effective: "2026-04-01" },
];
