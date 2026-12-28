import { type ClassValue, clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function formatINR(amount: number, compact = false): string {
  const abs = Math.abs(amount);
  const sign = amount < 0 ? "-" : "";
  if (compact) {
    if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(2)} Cr`;
    if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(2)} L`;
    if (abs >= 1e3) return `${sign}₹${(abs / 1e3).toFixed(1)}K`;
  }
  return `${sign}₹${abs.toLocaleString("en-IN", {
    maximumFractionDigits: abs % 1 === 0 ? 0 : 2,
    minimumFractionDigits: abs % 1 === 0 ? 0 : 2,
  })}`;
}

export function formatCurrency(amount: number, currency: string): string {
  const symbols: Record<string, string> = {
    INR: "₹",
    CNY: "¥",
    THB: "฿",
    JPY: "¥",
    EUR: "€",
    USD: "$",
    AED: "AED ",
    SGD: "S$",
  };
  const sym = symbols[currency] ?? `${currency} `;
  const locale = currency === "INR" ? "en-IN" : currency === "EUR" ? "de-DE" : "en-US";
  return `${sym}${amount.toLocaleString(locale, {
    maximumFractionDigits: currency === "JPY" ? 0 : 2,
  })}`;
}

export function formatPct(val: number, digits = 1): string {
  return `${val.toFixed(digits)}%`;
}

export function confidenceTone(conf: number): {
  bg: string;
  text: string;
  border: string;
  label: string;
} {
  if (conf >= 0.9) {
    return {
      bg: "bg-emerald-50",
      text: "text-emerald-700",
      border: "border-emerald-200",
      label: "High",
    };
  }
  if (conf >= 0.8) {
    return {
      bg: "bg-sky-50",
      text: "text-sky-700",
      border: "border-sky-200",
      label: "Good",
    };
  }
  return {
    bg: "bg-amber-50",
    text: "text-amber-700",
    border: "border-amber-200",
    label: "Low",
  };
}

export function maskAccount(raw: string | null | undefined): string {
  if (!raw) return "—";
  const clean = String(raw).replace(/\s+/g, "");
  if (clean.length <= 4) return clean;
  return `XXXX${clean.slice(-4)}`;
}

export function categoryLabel(cat: string): string {
  const map: Record<string, string> = {
    CLEAN: "Clean 3-Way Match",
    REVIEW_REQUIRED: "Verify the source and supporting documents",
    BEC_BANK_FRAUD: "BEC Bank-Change Fraud",
    DUPLICATE_INVOICE: "Duplicate Invoice",
    INVALID_TAX_ID: "Vendor GSTIN missing or invalid",
    WRONG_GST: "Wrong GST / Tax Type",
    PRICE_ABOVE_PO: "Price Above PO",
    QTY_ABOVE_GRN: "Qty Above GRN",
    TAX_OR_TOTAL_MATH_ERROR: "Tax / Total Math Error",
    MISSING_GRN: "Missing GRN",
    ILLEGIBLE_HANDWRITING: "Low-Conf Handwriting",
    PROMPT_INJECTION: "Prompt Injection",
  };
  return map[cat] ?? cat;
}
