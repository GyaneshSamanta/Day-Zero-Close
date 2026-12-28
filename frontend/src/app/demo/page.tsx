"use client";

import { sessionFetch } from "@/lib/api";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { TourLauncher } from "@/components/PlatformTour";
import {
  AlertTriangle, ArrowRight, Building2, CheckCircle2, CreditCard, Database,
  FileCheck2, Landmark, Layers, Loader2, RotateCcw, Scale, ShieldAlert, Sparkles, Truck,
} from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useApp } from "@/components/AppProvider";
import { GuardCheck } from "@/components/GuardCheck";
import { cn, formatINR } from "@/lib/format";
import type { LenskartDemoPayload, RealSalesInvoice } from "@/app/api/lenskart-demo/route";
import type { InvoiceRecord } from "@/types";

const scenarios = [
  { id: "LK-INV-9000-ZH", label: "Split overbill", language: "Mandarin" },
  { id: "LK-INV-9005", label: "Missing receipt", language: "German" },
  { id: "LK-INV-9002", label: "Bank change", language: "Arabic" },
  { id: "LK-INV-9006-TH", label: "Clean match", language: "Thai" },
];

const decisionLabels = {
  READY_FOR_PAYMENT: "Ready for review",
  PAYMENT_RELEASED: "Released in demo",
  HOLD: "On hold",
  ASK: "Needs information",
};

function invoiceHref(invoice: InvoiceRecord) {
  return `/reconcile?invoice=${encodeURIComponent(invoice.invoice_id)}`;
}

function ExampleCases() {
  const { invoices, loadingInvoices } = useApp();
  const cases = scenarios.flatMap((scenario) => {
    const invoice = invoices.find((i) => i.source === "LENSKART_SYNTHETIC" && i.invoice_id === scenario.id);
    return invoice ? [{ ...scenario, invoice }] : [];
  });
  return (
    <section id="examples" className="scroll-mt-20 rounded-2xl border border-slate-200 bg-white p-5">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-bold text-[#000042]">Try a payable example</h2>
        <Link className="inline-flex items-center gap-1 text-xs font-semibold text-[#00737B] hover:underline" href="/analytics?tab=evals">
          View evaluation results <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </div>
      {loadingInvoices ? (
        <p role="status" className="text-xs text-slate-600">Loading examples…</p>
      ) : cases.length ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {cases.map(({ id, label, language, invoice }) => (
            <Link key={id} href={invoiceHref(invoice)} className="group flex flex-col gap-1.5 rounded-xl border border-slate-200 p-3.5 text-xs transition hover:border-[#00BAC6] hover:bg-[#E6F9FA]/40">
              <span className="flex items-center justify-between gap-2 font-semibold text-[#000042]">
                {label} <ArrowRight className="h-3.5 w-3.5 text-[#00737B] transition group-hover:translate-x-0.5" />
              </span>
              <span className="text-[11px] text-slate-500">{language} · {invoice.invoice_number}</span>
              <span className={cn("font-semibold", invoice.decision === "HOLD" ? "text-rose-700" : invoice.decision === "ASK" ? "text-amber-800" : "text-emerald-700")}>
                {decisionLabels[invoice.decision]}
              </span>
            </Link>
          ))}
        </div>
      ) : (
        <p className="text-xs text-slate-600">These examples are outside the current queue. <Link href="/reconcile" className="underline">Review available invoices</Link></p>
      )}
    </section>
  );
}

function shortFile(p: string): string {
  return p.split("/").slice(-2).join("/");
}

function cleanNarration(n: string): string {
  return n.replace(/^NEFT Cr-[A-Z0-9]+-/i, "").replace(/-LENSKART SOLUTIONS.*$/i, "").trim();
}

function SaleCard({ sale, isReturn = false }: { sale: RealSalesInvoice | null; isReturn?: boolean }) {
  const { invoices, loadingInvoices } = useApp();
  const invoice = !loadingInvoices && sale && invoices.find(
    (i) => i.invoice_number === sale.invoice_no && i.source === "LENSKART_SYNTHETIC"
  );
  const Icon = isReturn ? RotateCcw : FileCheck2;
  return (
    <article id={isReturn ? "demo-step-2" : "demo-step-1"} className="flex min-w-0 scroll-mt-20 flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="inline-flex items-center gap-2 text-sm font-bold text-[#000042]">
          <Icon className={cn("h-4 w-4", isReturn ? "text-rose-700" : "text-[#00737B]")} />
          {isReturn ? "02 · Returned sale" : "01 · Dispatched sale"}
        </h3>
        {sale && (
          <span className={cn("rounded-full px-2.5 py-1 text-[10px] font-bold", isReturn ? "bg-rose-50 text-rose-700" : "bg-emerald-50 text-emerald-700")}>
            {sale.sale_order_item_status}
          </span>
        )}
      </div>
      {sale ? (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <span className="break-all font-mono text-xs text-slate-600">{sale.invoice_no}</span>
            <strong className="text-xl tracking-tight text-[#000042] tabular-nums">{formatINR(sale.grand_total)}</strong>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <KV label="Order ID" value={sale.display_order_code} mono />
            <KV label="Goods receipt" value={sale.grn_number} mono />
            <KV label="Taxable" value={formatINR(sale.sales_without_tax)} mono />
            <KV label={sale.igst > 0 ? "IGST" : "CGST + SGST"} value={sale.igst > 0 ? formatINR(sale.igst) : `${formatINR(sale.cgst)} + ${formatINR(sale.sgst)}`} mono />
          </div>
          <details className="text-xs">
            <summary className="cursor-pointer font-semibold text-[#00737B]">Source details</summary>
            <div className="mt-3 grid grid-cols-2 gap-3">
              <KV label="Channel" value={`${sale.nav_channel} · ${sale.facility_code}`} />
              <KV label="Origin GST" value={sale.bill_from_gst} mono />
              <KV label="Product" value={`${sale.brand} · ${sale.product_name}`} span2 />
              <KV label="Destination" value={`${sale.city}, ${sale.state}`} />
              <KV label="Payment" value={sale.payment_gateway || sale.payment_method} />
              <KV label="Lines / quantity" value={`${sale.line_count} / ${sale.qty}`} />
              <KV label="Remark" value={sale.remark_raw} />
              <KV label="File" value={shortFile(sale.source_file)} mono span2 />
            </div>
          </details>
          <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3 text-xs text-slate-600">
            {invoice ? (
              <>
                <span>{decisionLabels[invoice.decision]}</span>
                <Link href={invoiceHref(invoice)} className="inline-flex items-center gap-1 font-semibold text-[#00737B] hover:underline">
                  Review invoice <ArrowRight className="h-3 w-3" />
                </Link>
              </>
            ) : (
              <>
                <span>{loadingInvoices ? "Checking queue…" : "Outside the queue sample"}</span>
                <a href={isReturn ? "#demo-step-4" : "#demo-step-3"} className="inline-flex items-center gap-1 font-semibold text-[#00737B] hover:underline">
                  {isReturn ? "Check return" : "Review settlement"} <ArrowRight className="h-3 w-3" />
                </a>
              </>
            )}
          </div>
        </>
      ) : <p className="text-sm text-slate-500">No matching sale in this partition.</p>}
    </article>
  );
}

interface AuditResult {
  live_bedrock: boolean;
  evidence?: { reference: string; region: string };
  guard?: { managed_review: string; evidence?: { reference: string } };
  model: string;
  analysis: { summary: string; decision: string; risk_flags?: string[] };
  latency_ms?: number;
  input_tokens?: number;
  output_tokens?: number;
}

function ReturnAudit({ sale }: { sale: RealSalesInvoice | null }) {
  const [loading, setLoading] = useState(false);
  const { session } = useApp();
  const [result, setResult] = useState<AuditResult | null>(null);
  const [error, setError] = useState(false);
  // Preview exactly the subset the user can choose to send.
  const payload = sale && JSON.stringify({
    record_type: "ERP_SALES_RETURN_EXCEPTION",
    invoice_no: sale.invoice_no,
    invoice_date: sale.invoice_date,
    grn_number: sale.grn_number,
    qty: sale.qty,
    sales_without_tax: sale.sales_without_tax,
    cgst: sale.cgst,
    sgst: sale.sgst,
    igst: sale.igst,
    grand_total: sale.grand_total,
    sale_order_item_status: sale.sale_order_item_status,
    remark_raw: sale.remark_raw,
  }, null, 2);

  async function audit() {
    if (!payload || loading) return;
    setLoading(true);
    setError(false);
    setResult(null);
    try {
      const response = await sessionFetch("/api/bedrock/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "analyze_invoice", model_id: "us.anthropic.claude-opus-5-5", invoice_text: payload }),
      });
      if (!response.ok) throw new Error();
      const data: AuditResult = await response.json();
      if (typeof data.live_bedrock !== "boolean" || typeof data.analysis?.summary !== "string" ||
        typeof data.analysis.decision !== "string") throw new Error();
      setResult(data);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section id="demo-step-4" className="flex min-w-0 scroll-mt-20 flex-col justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5">
      <div className="space-y-3">
        <h3 className="flex items-center gap-2 text-sm font-bold text-[#000042]">
          <Sparkles className="h-4 w-4 text-[#00737B]" /> 04 · Return review
        </h3>
        <p className="text-xs leading-relaxed text-slate-600">
          {!session?.inference_enabled ? "Live inference is off. No invoice will be sent." : sale ? "Review the synthetic return with Bedrock. The queue stays unchanged." : "No returned sale available for review."}
        </p>
        {payload && (
          <details className="text-xs">
            <summary className="cursor-pointer font-semibold text-[#00737B]">Preview sample fields</summary>
            <pre className="mt-2 max-h-40 overflow-auto rounded-xl bg-slate-900 p-3 text-[11px] text-emerald-100">{payload}</pre>
          </details>
        )}
        <div aria-live="polite">
          {error && <p role="alert" className="text-xs text-rose-700">No review received. Check your connection and try again.</p>}
          {result && (
            <div className="space-y-2 rounded-xl bg-slate-50 p-3 text-xs text-slate-700">
              <p className="flex flex-wrap justify-between gap-2">
                <strong>{result.analysis.decision.replaceAll("_", " ")}</strong>
                <span className={result.live_bedrock ? "text-emerald-700" : "text-amber-800"}>
                  {result.live_bedrock ? "Bedrock Converse" : "Analysis skipped"}
                  {result.live_bedrock && typeof result.latency_ms === "number" && ` · ${result.latency_ms} ms`}
                </span>
              </p>
              <p className="leading-relaxed">{result.analysis.summary}</p>
              {Array.isArray(result.analysis.risk_flags) && <p>{result.analysis.risk_flags.map(String).join(" · ")}</p>}
              {result.live_bedrock && <p className="break-words text-[11px]">{result.model} · ref {result.evidence?.reference} · {result.evidence?.region} · Haiku ref {result.guard?.evidence?.reference} · Managed review {result.guard?.managed_review} · {result.input_tokens ?? "—"} in / {result.output_tokens ?? "—"} out</p>}
            </div>
          )}
        </div>
      </div>
      <button onClick={audit} disabled={loading || !payload || !session?.inference_enabled} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#000042] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#1a1a66] disabled:opacity-60">
        {loading && <Loader2 className="h-4 w-4 animate-spin" />}
        {loading ? "Reviewing…" : "Run Opus review"}
      </button>
    </section>
  );
}

const stepNames = ["Sale", "Return", "Settlement", "Review", "Guard", "Rules"];

export default function DemoPage() {
  const { hosted, session } = useApp();
  const sales = useSearchParams().get("example") === "sales";
  return (
    <AppShell title="Demo">
      {!hosted && session?.auth_method === "DEMO" && (
        <div className="mx-auto max-w-6xl space-y-5">
          {sales ? (
            <>
              <Link href="/demo" className="inline-flex items-center gap-2 text-sm font-semibold text-[#00737B] hover:underline">
                ← Back to the platform tour
              </Link>
              <SalesTrace />
            </>
          ) : (
            <>
              <TourLauncher />
              <ExampleCases />
              <Link href="/demo?example=sales" prefetch={false}
                className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white p-5 text-sm font-semibold text-[#000042] hover:border-[#00BAC6]">
                <span className="flex items-center gap-3"><Landmark size={18} /> Explore the separate sales-to-bank example</span>
                <ArrowRight size={16} className="shrink-0" />
              </Link>
            </>
          )}
        </div>
      )}
    </AppShell>
  );
}

function SalesTrace() {
  const { session } = useApp();
  const [data, setData] = useState<LenskartDemoPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [bankTab, setBankTab] = useState<"razorpay" | "cod">("razorpay");
  useEffect(() => {
    if (!session) return;
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setLoadError(null);
    setData(null);
    (async () => {
      try {
        const res = await sessionFetch("/api/lenskart-demo", { cache: "no-store", signal });
        if (!res.ok) throw new Error();
        const json = (await res.json()) as LenskartDemoPayload;
        if (signal.aborted) return;
        if (!json.available || !json.stats?.sales_rows_in_day) {
          setLoadError("The selected sales pack is missing or empty. You can still try a payable example below.");
        } else {
          setData(json);
        }
      } catch {
        if (!signal.aborted) setLoadError("Couldn’t load the selected sales pack. Retry or open an example below.");
      } finally {
        if (!signal.aborted) setLoading(false);
      }
    })();
    return () => {
      controller.abort();
    };
  }, [session, attempt]);

  const clean = data?.clean_invoice;
  const ret = data?.returned_invoice;
  const oms = data?.oms_order;
  const rzp = data?.razorpay;
  const mtRzp = data?.mt940_razorpay;
  const mtCod = data?.mt940_cod;
  const mtRzpMatch = mtRzp?.entries.find((e) => e.is_razorpay_match && e.dc === "CR");
  const payuBefore = data?.mdr_payu_change[0];
  const payuAfter = data?.mdr_payu_change[1];
  const delta = mtRzpMatch ? data?.stats.tieout_delta_inr ?? null : null;
  const matched = data?.stats.quad_link_verified && delta === 0 && oms?.matched_to_sales_invoice &&
    oms.order_id === clean?.display_order_code && rzp?.rows.some((row) => row.matched_to_order && row.order_id === oms.order_id);

  return (
      <div className="mx-auto max-w-6xl space-y-5">
        {loading && (
          <div role="status" className="flex items-center gap-2 rounded-2xl border border-slate-200 bg-white p-6 text-sm text-slate-600">
            <Loader2 className="h-4 w-4 animate-spin" /> Reading the sales pack…
          </div>
        )}
        {loadError && (
          <section role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border border-amber-200 bg-amber-50 p-5 text-amber-900">
            <AlertTriangle className="h-5 w-5" />
            <p className="flex-1 text-sm">{loadError}</p>
            <button className="rounded-lg border border-amber-300 bg-white px-4 py-2 text-xs font-semibold" onClick={() => setAttempt((n) => n + 1)}>Retry</button>
          </section>
        )}
        {!loading && data && (
          <>
            <section className="overflow-hidden rounded-2xl bg-[#000042] text-white">
              <div className="flex flex-wrap items-center justify-between gap-4 p-5 sm:px-7 sm:py-6">
                <div className="space-y-2">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-[#72C7C0]">
                    Synthetic sales · {data.dataset_source === "s3" ? "S3 archive" : "Local ZIP"} · {data.dataset_date}
                  </p>
                  <h2 className="text-xl font-bold tracking-tight sm:text-2xl">Trace a sale to the bank</h2>
                  <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-200 tabular-nums">
                    <span>{data.stats.unique_invoices_in_day.toLocaleString("en-IN")} invoices</span>
                    <span>{data.stats.returned_rows_in_day.toLocaleString("en-IN")} returned lines</span>
                    <span className={cn("inline-flex items-center gap-1", matched ? "text-[#72C7C0]" : "text-amber-200")}>
                      {matched ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
                      {matched ? "Four feeds matched" : "Match needs review"}
                    </span>
                  </p>
                </div>
              </div>
              <nav aria-label="Sales trace steps" className="grid grid-cols-3 gap-px border-t border-white/10 bg-white/10 sm:grid-cols-6">
                {stepNames.map((name, index) => (
                  <a key={name} href={`#demo-step-${index + 1}`} className="bg-[#101050] px-2 py-3 text-center text-[11px] font-semibold transition hover:bg-[#25256B] sm:text-xs">
                    <span className="mr-1 text-[#72C7C0]">0{index + 1}</span> {name}
                  </a>
                ))}
              </nav>
            </section>
            <section className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <SaleCard sale={data.clean_invoice} />
              <SaleCard sale={data.returned_invoice} isReturn />
            </section>
            {/* Step 03: Cross-Feed Tie-Out */}
            <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-5"
            >
              <div id="demo-step-3" className="flex scroll-mt-24 flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-50 text-indigo-700">
                    <Database className="h-4 w-4" />
                  </span>
                  <div>
                    <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      03 · Settlement
                    </div>
                    <h3 className="text-base font-bold text-[#000042]">
                      Order → Razorpay → Bank credit
                    </h3>
                  </div>
                </div>
                {delta !== null && (
                  <span className={cn("inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold tabular-nums", delta === 0 ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-amber-200 bg-amber-50 text-amber-900")}>
                    {delta === 0 ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
                    Settlement difference ₹{delta.toFixed(2)}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
                {/* OMS Card */}
                <div className="min-w-0 xl:col-span-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col justify-between gap-4">
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#000042]">
                        <Building2 className="h-3.5 w-3.5 text-indigo-600" />
                        OMS Order
                      </span>
                      {oms?.matched_to_sales_invoice && (
                        <span className="rounded-full bg-emerald-100 px-2 py-0.5 font-mono text-[9px] font-bold text-emerald-800">
                          LINKED
                        </span>
                      )}
                    </div>
                    {!oms && <p className="text-xs text-slate-500">Order unavailable.</p>}
                    {oms && (
                      <div className="space-y-2 text-xs">
                        <KV label="Order ID" value={oms.order_id} mono />
                        <KV label="status" value={`${oms.status} (${oms.state})`} mono />
                        <KV label="Store / items" value={`${oms.store_id} · ${oms.item_count} item`} mono />
                        <KV label="MRP → Net" value={`${formatINR(oms.subtotal)} − ${formatINR(oms.total_discount)} = ${formatINR(oms.total)}`} mono />
                        <KV label="Transaction ID" value={oms.transaction_id || "—"} mono />
                        <KV label="client" value={oms.api_client || "—"} mono />
                      </div>
                    )}
                  </div>
                  <div className="font-mono text-[9.5px] text-slate-500 truncate">
                    {oms ? shortFile(oms.source_file) : "—"}
                  </div>
                </div>

                {/* Razorpay Settlement Rows */}
                <div className="min-w-0 xl:col-span-5 rounded-xl border border-slate-200 bg-white p-4 flex flex-col justify-between gap-3">
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#000042]">
                        <CreditCard className="h-3.5 w-3.5 text-[#008C96]" />
                        Razorpay Settlement
                      </span>
                      <span className="font-mono text-[10px] text-slate-500">
                        {rzp?.settlement_id}
                      </span>
                    </div>

                    {!rzp && <p className="text-xs text-slate-500">Settlement unavailable.</p>}
                    {rzp && (
                      <>
                        <div className="overflow-x-auto">
                          <table className="w-full text-left border-collapse">
                            <caption className="pb-2 text-left text-[11px] text-slate-500">Showing {rzp.rows.length} of {rzp.batch_row_count} rows · totals cover the batch</caption>
                            <thead>
                              <tr className="border-b border-slate-100 text-[10px] uppercase tracking-wider text-slate-500">
                                <th className="py-1.5 pr-2 font-semibold">Payment ID</th>
                                <th className="py-1.5 px-2 font-semibold">mode</th>
                                <th className="py-1.5 px-2 text-right font-semibold">Amount</th>
                                <th className="py-1.5 px-2 text-right font-semibold">fee+tax</th>
                                <th className="py-1.5 pl-2 text-right font-semibold">credit</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 font-mono text-[11px] tabular-nums">
                              {rzp.rows.map((row) => (
                                <tr
                                  key={row.entity_id}
                                  className={cn(
                                    row.matched_to_order ? "bg-[#E6F9FA]/70" : ""
                                  )}
                                >
                                  <td className="py-2 pr-2 font-medium text-[#000042]">
                                    {row.entity_id}
                                    {row.matched_to_order && (
                                      <span className="ml-1.5 rounded bg-[#00BAC6] px-1 py-0.5 text-[8.5px] font-bold text-[#000042]">
                                        MATCH
                                      </span>
                                    )}
                                  </td>
                                  <td className="py-2 px-2 text-slate-600 uppercase">
                                    {row.payment_method}
                                  </td>
                                  <td className="py-2 px-2 text-right text-slate-700">
                                    {formatINR(row.amount)}
                                  </td>
                                  <td className="py-2 px-2 text-right text-amber-700">
                                    {formatINR(row.fee + row.tax)}
                                  </td>
                                  <td className="py-2 pl-2 text-right font-bold text-emerald-700">
                                    {formatINR(row.credit)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>

                        <div className="grid grid-cols-3 gap-2 rounded-lg bg-slate-50 border border-slate-100 p-2.5 text-center font-mono tabular-nums">
                          <div>
                            <div className="text-[9.5px] text-slate-500">Batch Rows</div>
                            <div className="text-xs font-bold text-[#000042]">
                              {rzp.batch_row_count}
                            </div>
                          </div>
                          <div>
                            <div className="text-[9.5px] text-slate-500">Fees + GST</div>
                            <div className="text-xs font-bold text-amber-700">
                              {formatINR(rzp.batch_total_fee + rzp.batch_total_tax)}
                            </div>
                          </div>
                          <div>
                            <div className="text-[9.5px] text-slate-500">Net Credit</div>
                            <div className="text-xs font-bold text-emerald-700">
                              {formatINR(rzp.batch_net_credit)}
                            </div>
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                  <div className="font-mono text-[9.5px] text-slate-500 truncate">
                    {rzp ? shortFile(rzp.source_file) : "—"}
                  </div>
                </div>

                {/* MT940 Bank Credits */}
                <div className="min-w-0 xl:col-span-4 rounded-xl border border-slate-200 bg-slate-50/70 p-4 flex flex-col justify-between gap-3">
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#000042]">
                        <Landmark className="h-3.5 w-3.5 text-emerald-700" />
                        MT940 Bank
                      </span>
                      <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-[10px] font-bold">
                        <button
                          onClick={() => setBankTab("razorpay")}
                          aria-pressed={bankTab === "razorpay"}
                          className={cn(
                            "rounded-md px-2 py-0.5 transition",
                            bankTab === "razorpay"
                              ? "bg-[#000042] text-white"
                              : "text-slate-500 hover:text-slate-800"
                          )}
                        >
                          PG UTR
                        </button>
                        <button
                          onClick={() => setBankTab("cod")}
                          aria-pressed={bankTab === "cod"}
                          className={cn(
                            "rounded-md px-2 py-0.5 transition",
                            bankTab === "cod"
                              ? "bg-[#000042] text-white"
                              : "text-slate-500 hover:text-slate-800"
                          )}
                        >
                          COD Credits
                        </button>
                      </div>
                    </div>

                    {((bankTab === "razorpay" && !mtRzpMatch) || (bankTab === "cod" && !mtCod?.entries.length)) && (
                      <p className="text-xs text-amber-800">No matching bank credit available.</p>
                    )}
                    {bankTab === "razorpay" && mtRzp && (
                      <div className="space-y-2">
                        <div className="flex justify-between font-mono text-[10px] text-slate-500 tabular-nums">
                          <span>:60F: {formatINR(mtRzp.opening_balance)}</span>
                          <span>:62F: {formatINR(mtRzp.closing_balance)}</span>
                        </div>
                        {mtRzpMatch && (
                          <div className={cn("rounded-lg border p-3 space-y-1", delta === 0 ? "border-emerald-200 bg-emerald-50" : "border-amber-200 bg-amber-50")}>
                            <div className="flex items-center justify-between font-mono text-[11px] font-bold text-emerald-800 tabular-nums">
                              <span>:61: CR {formatINR(mtRzpMatch.amount)}</span>
                              <span className="rounded bg-emerald-200/70 px-1.5 py-0.5 text-[9px]">
                                {delta === 0 ? "EXACT MATCH" : "REFERENCE MATCH"}
                              </span>
                            </div>
                            <div className="font-mono text-[10px] text-emerald-700">
                              UTR {mtRzpMatch.reference} · {mtRzpMatch.value_date}
                            </div>
                            <div className="text-[10px] text-emerald-900 truncate">
                              :86: {cleanNarration(mtRzpMatch.narration)}
                            </div>
                          </div>
                        )}
                        <div className="space-y-1 max-h-24 overflow-y-auto pr-1">
                          {mtRzp.entries
                            .filter((e) => !e.is_razorpay_match && e.dc === "CR")
                            .slice(0, 3)
                            .map((e, i) => (
                              <div
                                key={`${e.reference}-${i}`}
                                className="flex items-center justify-between gap-2 rounded-lg bg-white border border-slate-100 px-2.5 py-1.5 text-[10px]"
                              >
                                <span className="truncate text-slate-600">
                                  {cleanNarration(e.narration) || e.reference}
                                </span>
                                <span className="font-mono font-semibold text-slate-800 tabular-nums shrink-0">
                                  {formatINR(e.amount)}
                                </span>
                              </div>
                            ))}
                        </div>
                      </div>
                    )}

                    {bankTab === "cod" && mtCod && (
                      <div className="space-y-2">
                        <div className="flex justify-between font-mono text-[10px] text-slate-500 tabular-nums">
                          <span>:60F: {formatINR(mtCod.opening_balance)}</span>
                          <span>:62F: {formatINR(mtCod.closing_balance)}</span>
                        </div>
                        <div className="space-y-1.5">
                          {mtCod.entries.map((e, i) => (
                            <div
                              key={`${e.reference}-${i}`}
                              className="flex items-center justify-between gap-2 rounded-lg bg-white border border-slate-100 px-2.5 py-1.5 text-[10px]"
                            >
                              <div className="min-w-0">
                                <div className="font-semibold text-slate-800 truncate">
                                  {cleanNarration(e.narration)}
                                </div>
                                <div className="font-mono text-[9px] text-slate-500">
                                  {e.reference}
                                </div>
                              </div>
                              <span
                                className={cn(
                                  "font-mono font-bold tabular-nums shrink-0",
                                  e.dc === "CR" ? "text-emerald-700" : "text-slate-500"
                                )}
                              >
                                {e.dc} {formatINR(e.amount)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                  <div className="font-mono text-[9.5px] text-slate-500 truncate">
                    {bankTab === "razorpay"
                      ? mtRzp
                        ? shortFile(mtRzp.source_file)
                        : "—"
                      : mtCod
                        ? shortFile(mtCod.source_file)
                        : "—"}
                  </div>
                </div>
              </div>
            </section>

            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <ReturnAudit sale={data.returned_invoice} />
              <section id="demo-step-5" className="flex min-w-0 scroll-mt-20 flex-col justify-between gap-4 rounded-2xl border border-slate-200 bg-white p-5">
                <div className="space-y-3">
                  <h3 className="flex items-center gap-2 text-sm font-bold text-[#000042]">
                    <ShieldAlert className="h-4 w-4 text-[#00737B]" /> 05 · Guard check
                  </h3>
                  <p className="text-xs leading-relaxed text-slate-600">
                    {session?.inference_enabled ? "Run a separate synthetic Bedrock check." : "Local rules only. No Bedrock call."}
                  </p>
                </div>
                <GuardCheck single />
              </section>
            </div>

            {/* Step 06: Rule-Driven Close */}
            <section
              className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-5"
            >
              <div id="demo-step-6" className="flex scroll-mt-24 flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
                    <Scale className="h-4 w-4" />
                  </span>
                  <div>
                    <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      06 · Settlement rules
                    </div>
                    <h3 className="text-base font-bold text-[#000042]">
                      Courier delays and payment fees
                    </h3>
                  </div>
                </div>
                <span className="font-mono text-[10px] text-slate-500">
                  {data.mdr_total_rules} payment fee rules
                </span>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                {!data.cod_rules.length && !data.mdr_total_rules && <p className="col-span-full text-xs text-slate-500">No settlement rules in this sample.</p>}
                {/* COD Rules Table */}
                <div className="min-w-0 lg:col-span-7 rounded-xl border border-slate-200 overflow-hidden">
                  <div className="flex items-center gap-2 bg-slate-50 px-4 py-2.5 border-b border-slate-100 text-xs font-bold text-[#000042]">
                    <Truck className="h-3.5 w-3.5 text-[#008C96]" />
                    COD Partner Rules ({data.cod_rules.length})
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-100 text-[10px] uppercase tracking-wider text-slate-500">
                          <th className="py-2 px-4 font-semibold">Partner</th>
                          <th className="py-2 px-3 font-semibold">Lag</th>
                          <th className="py-2 px-3 font-semibold">Remit Days</th>
                          <th className="py-2 px-4 text-right font-semibold">Tolerance</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 font-mono text-[11px] tabular-nums">
                        {data.cod_rules.map((rule) => (
                          <tr key={rule.partner} className="hover:bg-slate-50">
                            <td className="py-2.5 px-4 font-bold text-[#000042]">
                              {rule.partner}
                            </td>
                            <td className="py-2.5 px-3 text-slate-700">
                              T+{rule.lag_days}
                            </td>
                            <td className="py-2.5 px-3 text-slate-500">
                              {rule.remit_days}
                            </td>
                            <td className="py-2.5 px-4 text-right text-slate-700">
                              ₹{rule.tolerance.toFixed(2)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* PayU Oct 1 Rate Change + Matched Razorpay Fee Proof */}
                <div className="min-w-0 lg:col-span-5 space-y-3">
                  {payuBefore && payuAfter && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-4 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-[#000042]">
                          PayU card fee change
                        </span>
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 font-mono text-[9.5px] font-bold text-amber-800">
                          {payuAfter.effective_from}
                        </span>
                      </div>
                      <div className="grid grid-cols-11 items-center gap-2 font-mono tabular-nums">
                        <div className="col-span-5 rounded-lg bg-white border border-slate-200 p-2.5">
                          <div className="text-[9.5px] text-slate-500">
                            to {payuBefore.effective_to}
                          </div>
                          <div className="text-lg font-bold text-slate-600">
                            {payuBefore.value.toFixed(2)}%
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {payuBefore.settlement_cycle}
                          </div>
                        </div>
                        <div className="col-span-1 flex justify-center">
                          <ArrowRight className="h-4 w-4 text-amber-600" />
                        </div>
                        <div className="col-span-5 rounded-lg bg-[#E6F9FA] border border-[#00BAC6]/40 p-2.5">
                          <div className="text-[9.5px] text-[#00737B]">
                            from {payuAfter.effective_from}
                          </div>
                          <div className="text-lg font-bold text-[#000042]">
                            {payuAfter.value.toFixed(2)}%
                          </div>
                          <div className="text-[10px] text-[#00737B]">
                            {payuAfter.settlement_cycle}
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {data.mdr_razorpay_matched_rule && rzp?.rows[0] && (
                    <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5 flex items-center justify-between gap-3 text-xs">
                      <div className="space-y-0.5">
                        <div className="font-bold text-emerald-900">
                          {data.mdr_razorpay_matched_rule.rule_id}
                        </div>
                        <div className="font-mono text-[10.5px] text-emerald-700 tabular-nums">
                          {data.mdr_razorpay_matched_rule.value}% + {data.mdr_razorpay_matched_rule.tax_rate}% GST ·{" "}
                          {data.mdr_razorpay_matched_rule.settlement_cycle}
                        </div>
                      </div>
                      <div className="text-right font-mono tabular-nums">
                        <div className="text-[10px] text-emerald-700">Recorded fee + tax</div>
                        <div className="text-sm font-bold text-emerald-900">
                          {formatINR(rzp.rows[0].fee)} + {formatINR(rzp.rows[0].tax)}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>

            </section>
          </>
        )}
        {!loading && (
          <>
            <ExampleCases />
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 text-xs text-slate-600">
              <p>Only ready invoices can go to manual approval.</p>
              <Link href="/batch" className="inline-flex items-center gap-2 rounded-xl bg-[#000042] px-4 py-2.5 font-semibold text-white hover:bg-[#1a1a66]">
                <Layers className="h-4 w-4" /> Review batch <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            </div>
          </>
        )}
      </div>
  );
}

function KV({
  label,
  value,
  mono = false,
  span2 = false,
}: {
  label: string;
  value: string;
  mono?: boolean;
  span2?: boolean;
}) {
  return (
    <div className={cn("min-w-0", span2 && "col-span-2")}>
      <div className="text-[10px] font-medium text-slate-500 uppercase tracking-wide">
        {label}
      </div>
      <div
        className={cn(
          "text-xs font-semibold text-slate-800 truncate",
          mono && "font-mono tabular-nums"
        )}
        title={value}
      >
        {value || "—"}
      </div>
    </div>
  );
}
