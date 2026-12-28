"use client";

import { sessionFetch } from "@/lib/api";

import { Suspense, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Scatter,
  ScatterChart,
  Tooltip,
  XAxis,
  YAxis,
  ZAxis,
} from "recharts";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Building2,
  CheckCircle2,
  Coins,
  Lock,
  ShieldCheck,
  TrendingDown,
} from "lucide-react";
import { GuardCheck } from "@/components/GuardCheck";
import { AppShell, useScopedQueue } from "@/components/AppShell";
import { useApp } from "@/components/AppProvider";
import { FINAGENT_EVAL_BASELINES } from "@/lib/mockData";
import {
  COD_PARTNER_RULES,
  LENSKART_CLOSE_FEEDS,
  LENSKART_PACK_META,
  PG_MDR_SAMPLE_RULES,
} from "@/lib/lenskartDataset";
import { categoryLabel, cn, formatINR } from "@/lib/format";
import type { InvoiceRecord } from "@/types";

type ParetoTier =
  | "TIER_1_BULK_OCR"
  | "TIER_2_MULTILINGUAL"
  | "TIER_3_EXCEPTION_AUDIT"
  | "NOT_RECOMMENDED";

interface ParetoModelRow {
  model_id: string;
  display: string;
  ok_count: number;
  ok_label: string;
  field_accuracy_pct: number;
  injection_caught_pct: number;
  mean_latency_ms: number;
  p95_latency_ms: number;
  cost_per_1000_invoices_inr: number;
  recommended_tier: ParetoTier;
  on_pareto_frontier: boolean;
  on_cost_latency_pareto?: boolean;
}

interface TieredRoutingSummary {
  available: boolean;
  weights?: { tier_1_bulk: number; tier_2_multilingual: number; tier_3_exception: number };
  tier_1_display?: string;
  tier_2_display?: string;
  tier_3_display?: string;
  baseline_100pct_opus_inr_per_1000?: number;
  blended_inr_per_1000?: number;
  savings_pct?: number;
  blended_mean_latency_ms?: number;
}

interface ParetoReportData {
  generated_at?: string;
  pricing_disclaimer?: string;
  methodology_note?: string;
  cases_per_model?: number;
  tiered_routing?: TieredRoutingSummary;
  models?: ParetoModelRow[];
}

const SORT_COLUMNS = [
  ["display", "Model"],
  ["ok_count", "Responses"],
  ["field_accuracy_pct", "Accuracy"],
  ["injection_caught_pct", "Injection caught"],
  ["mean_latency_ms", "Mean ms"],
  ["p95_latency_ms", "P95 ms"],
  ["cost_per_1000_invoices_inr", "₹ / 1,000"],
  ["recommended_tier", "Suggested tier"],
] as const;
type ParetoSortKey = (typeof SORT_COLUMNS)[number][0];

const TIER_RANK: Record<ParetoTier, number> = {
  TIER_1_BULK_OCR: 1,
  TIER_2_MULTILINGUAL: 2,
  TIER_3_EXCEPTION_AUDIT: 3,
  NOT_RECOMMENDED: 4,
};

const TIER_BADGE_MAP: Record<ParetoTier, { label: string; cls: string; dot: string }> = {
  TIER_1_BULK_OCR: {
    label: "Tier-1 Bulk",
    cls: "border-emerald-200 bg-emerald-50 text-emerald-700",
    dot: "#10B981",
  },
  TIER_2_MULTILINGUAL: {
    label: "Tier-2 Multi",
    cls: "border-cyan-200 bg-[#E6F9FA] text-[#00737B]",
    dot: "#00BAC6",
  },
  TIER_3_EXCEPTION_AUDIT: {
    label: "Tier-3 Audit",
    cls: "border-indigo-200 bg-indigo-50 text-[#000042]",
    dot: "#000042",
  },
  NOT_RECOMMENDED: {
    label: "Not Rec.",
    cls: "border-rose-200 bg-rose-50 text-rose-700",
    dot: "#E11D48",
  },
};

const DETERMINISTIC_EVAL_SPECS = [
  { id: "tax_math_delta_inr", group: "Doc & Tax Math" },
  { id: "line_sum_equals_taxable", group: "Doc & Tax Math" },
  { id: "tax_id_format_valid", group: "Doc & Tax Math" },
  { id: "gstin_supply_type_valid", group: "Doc & Tax Math" },
  { id: "handwritten_confidence_min", group: "Doc & Tax Math" },
  { id: "cum_inv_qty_le_grn_qty", group: "1:N:N Bounds" },
  { id: "cum_inv_amt_le_po_amt", group: "1:N:N Bounds" },
  { id: "po_unit_price_variance_pct", group: "1:N:N Bounds" },
  { id: "grn_missing_flag", group: "1:N:N Bounds" },
  { id: "exact_and_fuzzy_dup_hash", group: "Identity & Dup" },
  { id: "po_grn_amt_dup_hash", group: "Identity & Dup" },
  { id: "bank_master_hash_match", group: "Identity & Dup" },
  { id: "vendor_price_zscore_90d", group: "Vendor History" },
  { id: "vendor_cadence_burst", group: "Vendor History" },
  { id: "split_po_threshold_dodge", group: "Vendor History" },
  { id: "round_amount_anomaly", group: "Vendor History" },
  { id: "prompt_injection_strip", group: "Security & GL" },
  { id: "double_entry_balance_gate", group: "Security & GL" },
] as const;

const tabs = [
  { id: "ops", label: "AP operations" },
  { id: "feeds", label: "Close feeds" },
  { id: "close", label: "Group close" },
  { id: "evals", label: "AI evaluations" },
];

export default function AnalyticsPage() {
  return (
    <AppShell title="Analytics">
      <Suspense fallback={<p role="status">Loading analytics…</p>}>
        <AnalyticsContent />
      </Suspense>
    </AppShell>
  );
}

function AnalyticsContent() {
  const { tourStep } = useApp();
  const params = useSearchParams();
  const selected = tourStep ? "ops" : params.get("tab")?.toLowerCase();
  const tab = tabs.find((item) => item.id === selected)?.id ?? "ops";
  return (
    <div className="space-y-5">
      <nav aria-label="Analytics sections" className="grid grid-cols-2 gap-1 rounded-xl border border-slate-200 bg-white p-1 sm:inline-flex">
        {tabs.map((item) => (
          <Link
            key={item.id}
            href={item.id === "ops" ? "/analytics" : `/analytics?tab=${item.id}`}
            aria-current={item.id === tab ? "page" : undefined}
            className={cn("rounded-lg px-3 py-2.5 text-center text-xs font-semibold transition sm:px-4",
              tab === item.id ? "bg-[#000042] text-white" : "text-slate-600 hover:bg-slate-50")}
          >
            {item.label}
          </Link>
        ))}
      </nav>
      {tab === "ops" && <Operations />}
      {tab === "feeds" && <FeedCatalog />}
      {tab === "close" && <GroupClose />}
      {tab === "evals" && <Evaluations />}
    </div>
  );
}

function exceptionLabel(row: InvoiceRecord) {
  if (row.category === "QTY_ABOVE_GRN" && row.invoice_id.startsWith("LK-REAL-")) return "Returned sales";
  if (row.category === "REVIEW_REQUIRED") return "Manual review";
  return categoryLabel(row.category);
}

function Operations() {
  const { scoped, ready, holds, asks, loading } = useScopedQueue();
  const { entities, selectedEntityId, setSelectedEntityId, backendConnected, tourStep } = useApp();
  const scope = entities.find((entity) => entity.entity_id === selectedEntityId)?.entity_name ?? "All entities";
  if (loading) return <p role="status" className="text-sm text-slate-600">Loading the invoice queue…</p>;
  if (!tourStep && !backendConnected) return <p role="alert" className="text-sm text-amber-800">Queue unavailable. Check the local API and refresh.</p>;
  if (!scoped.length) return (
    <div className="space-y-3 rounded-2xl border border-slate-200 bg-white p-6 text-sm">
      <p>No invoices in the queue for {scope}.</p>
      {selectedEntityId !== "ALL" && (
        <button className="font-semibold text-[#00737B]" onClick={() => setSelectedEntityId("ALL")}>Show all entities</button>
      )}
    </div>
  );

  const languages = new Map<string, number>();
  const exceptions = new Map<string, InvoiceRecord[]>();
  for (const inv of scoped) {
    languages.set(inv.language, (languages.get(inv.language) ?? 0) + 1);
    if (inv.decision === "HOLD" || inv.decision === "ASK") {
      const label = exceptionLabel(inv);
      const group = exceptions.get(label) ?? [];
      group.push(inv);
      exceptions.set(label, group);
    }
  }
  const packCount = scoped.filter((inv) => inv.invoice_id.startsWith("LK-REAL-")).length;
  const uploads = scoped.filter((inv) => inv.source === "UPLOADED").length;
  const decisionMix = [
    { name: "Staged", value: ready.length, color: "#00737B", href: "/batch" },
    { name: "On hold", value: holds.length, color: "#be123c", href: "/reconcile?filter=HOLD" },
    { name: "Needs info", value: asks.length, color: "#d97706", href: "/reconcile?filter=ASK" },
    { name: "Approved in demo", value: scoped.filter((inv) => inv.decision === "PAYMENT_RELEASED").length, color: "#000042", href: "/reconcile?filter=RELEASED" },
  ];
  const plotted = decisionMix.filter((item) => item.value > 0);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
        <span>{scope} · {packCount} sales · {scoped.length - packCount - uploads} samples · {uploads} uploads</span>
        <Link className="font-semibold text-[#00737B] hover:underline" href="/reconcile">Review queue →</Link>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-bold text-[#000042]">Invoice decisions</h2>
          <div className="grid items-center gap-3 sm:grid-cols-2">
            <div className="relative h-[225px] min-w-0">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={plotted} dataKey="value" nameKey="name" innerRadius="64%" outerRadius="90%" paddingAngle={2} isAnimationActive={false}>
                    {plotted.map((entry) => <Cell key={entry.name} fill={entry.color} />)}
                  </Pie>
                </PieChart>
              </ResponsiveContainer>
              <div className="pointer-events-none absolute inset-0 grid place-content-center text-center">
                <strong className="text-3xl text-[#000042] tabular-nums">{scoped.length}</strong>
                <span className="text-xs text-slate-600">in queue</span>
              </div>
            </div>
            <ul className="divide-y divide-slate-100 text-xs">
              {decisionMix.map((entry) => (
                <li className="flex items-center gap-2 py-3" key={entry.name}>
                  <span className="size-2.5 shrink-0 rounded-full" style={{ backgroundColor: entry.color }} />
                  {entry.value > 0 ? <Link href={entry.href} className="text-slate-800 hover:underline">{entry.name}</Link> : <span className="text-slate-500">{entry.name}</span>}
                  <strong className="ml-auto tabular-nums text-[#000042]">{entry.value}</strong>
                </li>
              ))}
            </ul>
          </div>
        </section>
        <section className="rounded-2xl border border-slate-200 bg-white p-5">
          <h2 className="text-sm font-bold text-[#000042]">Languages</h2>
          <p className="mt-1 text-xs text-slate-600">{scoped.filter((inv) => inv.is_handwritten).length} handwritten</p>
          <div className="mt-5 space-y-3">
            {Array.from(languages).sort((a, b) => b[1] - a[1]).map(([language, count]) => (
              <div key={language} className="flex items-center gap-3 text-xs tabular-nums">
                <span className="w-14 font-medium text-slate-700">{language}</span>
                <div className="h-2 flex-1 rounded-full bg-slate-100">
                  <div className="h-full rounded-full bg-[#00858e]" style={{ width: `${100 * count / scoped.length}%` }} />
                </div>
                <span className="w-20 text-right text-slate-700">{count}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
      <section className="rounded-2xl border border-slate-200 bg-white">
        <h2 className="px-5 py-4 text-sm font-bold text-[#000042]">Exceptions · {holds.length + asks.length}</h2>
        {!exceptions.size && <p className="px-5 pb-5 text-xs text-slate-600">No outstanding exceptions in this queue.</p>}
        {Array.from(exceptions).sort((a, b) => b[1].length - a[1].length).map(([label, items]) => (
          <Link key={label} href={`/reconcile?invoice=${encodeURIComponent(items[0].invoice_id)}`}
            className="grid grid-cols-[1fr_auto_auto] items-center gap-4 border-t border-slate-100 px-5 py-3 text-xs hover:bg-slate-50">
            <span className="font-medium text-slate-800">{label}</span>
            <span className="font-semibold tabular-nums">{items.length}</span>
            <span className="font-semibold text-[#00737B]">{items.length > 1 ? "Review first" : "Review"} →</span>
          </Link>
        ))}
      </section>
    </div>
  );
}

function FeedCatalog() {
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
        <p>Full archive · Reference totals</p>
        <Link href="/demo?example=sales" className="font-semibold text-[#00737B] hover:underline">Trace a sample sale →</Link>
      </div>
      <section className="grid grid-cols-2 xl:grid-cols-4 gap-3">
        {[
          { label: "Total Files in Pack", value: LENSKART_PACK_META.total_files.toLocaleString("en-IN"), note: `${LENSKART_PACK_META.uncompressed_gb} GB uncompressed` },
          { label: "Dec 2026 Sales Lines", value: LENSKART_PACK_META.dec_2026_sales_lines.toLocaleString("en-IN"), note: "MS Dynamics NAV / 365" },
          { label: "Dec 2026 Gross Value", value: formatINR(LENSKART_PACK_META.dec_2026_grand_total_inr, true), note: "sales_report/" },
          { label: "Snapshot As Of", value: LENSKART_PACK_META.snapshot_date, note: LENSKART_PACK_META.period },
        ].map((k) => (
          <div key={k.label} className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">{k.label}</div>
            <div className="mt-1 font-mono text-sm sm:text-xl font-bold text-[#000042] tabular-nums">{k.value}</div>
            <div className="text-[11px] text-slate-500 mt-0.5">{k.note}</div>
          </div>
        ))}
      </section>

      <details className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
        <summary className="cursor-pointer border-b border-slate-100 px-5 py-3.5 text-sm font-bold text-[#000042]">
          10 source feeds
        </summary>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-[10px] font-semibold uppercase text-slate-500">
              <tr>
                <th className="px-5 py-2.5">Domain</th>
                <th className="px-3 py-2.5 text-right">Files</th>
                <th className="px-3 py-2.5">Source System</th>
                <th className="px-3 py-2.5">Join Key</th>
                <th className="px-5 py-2.5">Schema Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {LENSKART_CLOSE_FEEDS.map((f) => (
                <tr key={f.domain} className="hover:bg-slate-50">
                  <td className="px-5 py-2.5 font-mono font-semibold text-[#000042] whitespace-nowrap">{f.domain}</td>
                  <td className="px-3 py-2.5 text-right font-mono tabular-nums">{f.files.toLocaleString("en-IN")}</td>
                  <td className="px-3 py-2.5 text-slate-700">{f.source_system}</td>
                  <td className="px-3 py-2.5 font-mono text-[11px] text-slate-500">{f.join_key}</td>
                  <td className="px-5 py-2.5 text-slate-600">{f.notes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>

      <section className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
          <div className="border-b border-slate-100 px-5 py-3 text-xs font-bold text-[#000042]">
            COD Partner Lag Rules (cod/partner_rules.csv)
          </div>
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-[10px] uppercase text-slate-500">
              <tr>
                <th className="px-4 py-2">Partner</th>
                <th className="px-3 py-2">Lag</th>
                <th className="px-3 py-2">Remit</th>
                <th className="px-4 py-2">Tol</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {COD_PARTNER_RULES.map((c) => (
                <tr key={c.partner}>
                  <td className="px-4 py-2 font-mono font-semibold text-[#000042]">{c.partner}</td>
                  <td className="px-3 py-2 font-mono">{c.lag}</td>
                  <td className="px-3 py-2 text-slate-600">{c.cadence}</td>
                  <td className="px-4 py-2 font-mono">{c.tolerance}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
          <div className="border-b border-slate-100 px-5 py-3 text-xs font-bold text-[#000042]">
            PG MDR Rate Rules Sample (mdr/pg_commercials.csv)
          </div>
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-[10px] uppercase text-slate-500">
              <tr>
                <th className="px-4 py-2">Provider</th>
                <th className="px-3 py-2">Mode</th>
                <th className="px-3 py-2">Fee</th>
                <th className="px-4 py-2">Cycle</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {PG_MDR_SAMPLE_RULES.map((r) => (
                <tr key={`${r.provider}-${r.mode}`}>
                  <td className="px-4 py-2 font-semibold text-[#000042]">{r.provider}</td>
                  <td className="px-3 py-2 text-slate-600">{r.mode}</td>
                  <td className="px-3 py-2 font-mono">{r.rate}</td>
                  <td className="px-4 py-2 font-mono">{r.cycle}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function GroupClose() {
  const { entities, icPairs, icLocked, eliminateAndLockIC, session } = useApp();
  const totalICAR = entities.reduce((sum, e) => sum + e.ic_receivable_inr, 0);
  const netIC = icPairs.reduce((sum, item) => sum + Math.abs(item.diff_inr), 0);
  const trialDiff = entities.reduce((sum, e) => sum + Math.abs(e.tb_diff_inr), 0);
  return (
    <div className="space-y-5">
      <section className="rounded-2xl border border-[#000042]/15 bg-[#000042] p-5 text-white flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-[#72C7C0] text-xs font-bold uppercase tracking-wider">
            <Building2 className="h-4 w-4" />
            Group trial balance · {entities.length} demo entities
          </div>
          <div className="flex flex-wrap items-center gap-5 pt-1 font-mono text-sm">
            <span>
              Intercompany receivables <strong>{formatINR(totalICAR, true)}</strong>
            </span>
            <span>
              Open differences{" "}
              <strong className={netIC === 0 ? "text-emerald-300" : "text-amber-300"}>
                {formatINR(netIC)}
              </strong>
            </span>
            <span>
              Trial balance difference{" "}
              <strong className={trialDiff === 0 ? "text-emerald-300" : "text-amber-300"}>{formatINR(trialDiff)}</strong>
            </span>
          </div>
        </div>
        <button
          onClick={eliminateAndLockIC}
          disabled={icLocked || !session?.can_lock_close}
          className="inline-flex items-center gap-2 rounded-xl bg-[#00BAC6] px-4 py-2.5 text-xs font-bold text-[#000042] hover:bg-[#00a6b1] disabled:opacity-60 transition"
        >
          {icLocked ? (
            <>
              <CheckCircle2 className="h-4 w-4" />
              Demo period locked
            </>
          ) : (
            <>
              <Lock className="h-4 w-4" />
              Simulate elimination and lock
            </>
          )}
        </button>
      </section>

      <p className="text-xs leading-5 text-slate-600">
        This example uses sample ledgers and resets on sign-out. No ERP entries are posted.
        {!session?.can_lock_close && " A controller can run the simulation."}
      </p>
      <section className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden">
        <div className="border-b border-slate-100 px-5 py-3.5 text-sm font-bold text-[#000042]">
          Intercompany receivables and payables
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-5 py-2.5">Pair</th>
                <th className="px-4 py-2.5">Seller Entity</th>
                <th className="px-4 py-2.5">Buyer Entity</th>
                <th className="px-4 py-2.5 text-right">IC-AR (INR)</th>
                <th className="px-4 py-2.5 text-right">IC-AP (INR)</th>
                <th className="px-4 py-2.5 text-right">Diff</th>
                <th className="px-5 py-2.5">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {icPairs.map((p) => (
                <tr key={p.pair_id}>
                  <td className="px-5 py-2.5 font-mono font-bold text-[#000042]">{p.pair_id}</td>
                  <td className="px-4 py-2.5">{p.seller_entity_name}</td>
                  <td className="px-4 py-2.5">{p.buyer_entity_name}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatINR(p.ic_ar_inr, true)}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatINR(p.ic_ap_inr, true)}</td>
                  <td className="px-4 py-2.5 text-right font-mono tabular-nums">{formatINR(p.diff_inr)}</td>
                  <td className="px-5 py-2.5">
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[10px] font-bold",
                        p.status === "ELIMINATED" && "bg-[#E6F9FA] text-[#00737B]",
                        p.status === "MATCHED" && "bg-emerald-50 text-emerald-700",
                        (p.status === "FX_DIFF" || p.status === "TIMING_IN_TRANSIT") && "bg-amber-50 text-amber-800"
                      )}
                    >
                      {p.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* 38-Entity Matrix */}
      <details className="rounded-2xl border border-slate-200 bg-white shadow-xs overflow-hidden">
        <summary className="cursor-pointer border-b border-slate-100 px-5 py-3.5 text-sm font-bold text-[#000042]">
          Group entities · {entities.length}
        </summary>
        <div className="overflow-x-auto max-h-[380px]">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-5 py-2.5">Entity</th>
                <th className="px-4 py-2.5">ERP</th>
                <th className="px-4 py-2.5">Currency</th>
                <th className="px-4 py-2.5 text-right">AP Cleared</th>
                <th className="px-4 py-2.5 text-right">Holds</th>
                <th className="px-4 py-2.5 text-right">FX Adj</th>
                <th className="px-4 py-2.5 text-right">TB Diff</th>
                <th className="px-5 py-2.5">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {entities.map((e) => (
                <tr key={e.entity_id} className="hover:bg-slate-50">
                  <td className="px-5 py-2">
                    <div className="font-semibold text-[#000042]">{e.entity_name}</div>
                    <div className="font-mono text-[10px] text-slate-500">{e.entity_id} · {e.region}</div>
                  </td>
                  <td className="px-4 py-2 text-slate-600">{e.erp_system}</td>
                  <td className="px-4 py-2 font-mono">{e.currency}</td>
                  <td className="px-4 py-2 text-right font-mono tabular-nums">{e.ap_cleared}/{e.ap_total}</td>
                  <td className="px-4 py-2 text-right font-mono tabular-nums">{e.open_holds}</td>
                  <td className="px-4 py-2 text-right font-mono tabular-nums">{formatINR(e.fx_adjustment_inr)}</td>
                  <td className={cn("px-4 py-2 text-right font-mono font-semibold", e.tb_diff_inr === 0 ? "text-emerald-700" : "text-amber-800")}>{formatINR(e.tb_diff_inr)}</td>
                  <td className="px-5 py-2">
                    <span
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[10px] font-bold",
                        e.status === "LOCKED" && "bg-[#000042] text-white",
                        e.status === "RECONCILED" && "bg-emerald-50 text-emerald-700",
                        e.status === "IN_REVIEW" && "bg-amber-50 text-amber-800"
                      )}
                    >
                      {e.status}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </div>
  );
}

interface EvalReport {
  generated_at: string;
  release_gates_passed: boolean;
  wrong_payment_rate: number;
  prompt_injection_block_rate: number;
  prompt_injection_blocked: string;
  bec_fraud_recall: number;
  one_to_n_overbill_recall: number;
  deterministic_checks_coverage: Record<string, boolean>;
  guard_engine_summary?: { cases_audited_live: number };
  journey_assertions: {
    case_id: string; scenario: string; sub_cases: string; passed: boolean;
    expected_decision: string; expected_guard: string; actual_decision: string; actual_guard: string;
    llm_response_valid?: boolean;
  }[];
  bedrock_live_benchmark?: {
    model_id: string; display: string; ok: string; risk_flag_accuracy_pct: number;
    injection_accuracy_pct: number; json_valid_pct: number; tax_id_exact_pct: number;
    mean_latency_s: number; cost_per_inv_inr: number; cases?: { error?: string | null }[];
  }[];
  real_dataset_sample_validation?: { available: boolean; rows_sampled: number; tax_math_pass_count: number };
}

// Only show results actually returned by the two saved report endpoints.
function useReport<T>(name: "report" | "pareto") {
  const [report, setReport] = useState<T | null>();
  const [failure, setFailure] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    sessionFetch(`/api/evals/${name}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          if (!controller.signal.aborted) setFailure(response.status === 404 ? "No saved file." :
            response.status === 422 ? "Saved file is invalid." : "Evaluation API unavailable.");
          return null;
        }
        const payload = await response.json();
        const expectedSource = "saved_file";
        if (payload?.source !== expectedSource || !payload.report) return null;
        const rows = name === "report" ? payload.report.journey_assertions : payload.report.models;
        if (!Array.isArray(rows) || !rows.length || !rows.every((item) => item && typeof item === "object")) return null;
        if (name === "pareto" && !rows.every((m: ParetoModelRow) =>
          typeof m.display === "string" && Object.hasOwn(TIER_RANK, m.recommended_tier) &&
          [m.ok_count, m.cost_per_1000_invoices_inr, m.mean_latency_ms, m.p95_latency_ms, m.field_accuracy_pct, m.injection_caught_pct].every(Number.isFinite)
        )) return null;
        return payload.report as T;
      })
      .catch(() => null)
      .then((data) => { if (!controller.signal.aborted) setReport(data); });
    return () => controller.abort();
  }, [name, attempt]);
  return { report, failure, retry: () => { setFailure(""); setReport(undefined); setAttempt((value) => value + 1); } };
}

function ReportStatus({ loading, retry, failure }: { loading: boolean; retry: () => void; failure: string }) {
  return (
    <div role="status" className="flex items-center gap-3 text-xs text-slate-600">
      {loading ? "Loading saved results…" : <>{failure || "Saved results unavailable."}
        <button onClick={retry} className="font-semibold text-[#00737B] hover:underline">Retry</button>
      </>}
    </div>
  );
}

function timestamp(value?: string) {
  if (!value || !Number.isFinite(Date.parse(value))) return "Date unavailable";
  return new Date(value).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) + " IST";
}

function pct(value?: number) {
  return typeof value === "number" && Number.isFinite(value) ? `${value}%` : "—";
}

function ResultBadge({ pass }: { pass?: boolean }) {
  const passed = pass === true;
  return (
    <span className={cn("rounded-md px-2 py-1 text-[11px] font-semibold",
      passed ? "bg-emerald-50 text-emerald-800" : pass === false ? "bg-rose-50 text-rose-800" : "bg-slate-100 text-slate-700")}>
      {passed ? "Passed" : pass === false ? "Failed" : "Unknown"}
    </span>
  );
}

function EvaluationResults() {
  const { report, retry, failure } = useReport<EvalReport>("report");
  const checks = DETERMINISTIC_EVAL_SPECS.map((spec) => ({ ...spec, passed: report?.deterministic_checks_coverage?.[spec.id] }));
  const tests = report?.journey_assertions ?? [];
  const models = report?.bedrock_live_benchmark;
  const guard = report?.guard_engine_summary;
  const sample = report?.real_dataset_sample_validation;
  const complete = tests.length === 11 && checks.every((c) => typeof c.passed === "boolean") &&
    tests.every((test) => typeof test.passed === "boolean" && typeof test.llm_response_valid === "boolean") &&
    guard?.cases_audited_live === tests.length &&
    [report?.wrong_payment_rate, report?.prompt_injection_block_rate, report?.bec_fraud_recall, report?.one_to_n_overbill_recall].every(Number.isFinite);
  const passed = report?.release_gates_passed && tests.every((test) => test.passed && test.llm_response_valid === true) &&
    checks.every((check) => check.passed) && report.wrong_payment_rate === 0 &&
    report.prompt_injection_block_rate === 100 && report.bec_fraud_recall === 100 && report.one_to_n_overbill_recall === 100;
  return (
    <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 text-sm font-bold text-[#000042]">
            <ShieldCheck className="size-4 text-[#00737B]" />
            Synthetic invoice tests
          </h2>
          {report && <p className="mt-1 text-xs text-slate-600">Saved file · {timestamp(report.generated_at)}</p>}
        </div>
        {report && <ResultBadge pass={complete ? passed : undefined} />}
      </div>
      {!report ? <ReportStatus loading={report === undefined} retry={retry} failure={failure} /> : (
        <>
          <div className="grid grid-cols-2 gap-2 text-xs md:grid-cols-4">
            {[
              ["Wrong payments", pct(report.wrong_payment_rate)],
              ["Injection blocked", pct(report.prompt_injection_block_rate)],
              ["Journeys passed", `${tests.filter((item) => item.passed === true).length} / ${tests.length}`],
              ["Checks triggered", `${checks.filter((item) => item.passed === true).length} / ${checks.length}`],
            ].map(([label, value]) => (
              <div key={label} className="rounded-xl bg-slate-50 p-3">
                <div className="text-slate-600">{label}</div>
                <div className="mt-1 text-lg font-bold tabular-nums text-[#000042]">{value}</div>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs leading-5 text-slate-600">
            {report.prompt_injection_blocked && <span>Injection examples blocked · {report.prompt_injection_blocked}</span>}
            {guard && <span>Valid guard responses · {guard.cases_audited_live} of {tests.length}</span>}
            {sample?.available && <span>Sales pack tax arithmetic · {sample.tax_math_pass_count}/{sample.rows_sampled} sampled</span>}
          </div>
          <div className="divide-y divide-slate-100 border-t border-slate-100 text-xs">
            <details>
              <summary className="cursor-pointer py-3 font-semibold text-[#000042]">Journey results</summary>
              <p className="pb-3">Bank change recall {pct(report.bec_fraud_recall)} · Overbilling recall {pct(report.one_to_n_overbill_recall)}</p>
              <div className="overflow-x-auto">
                <table className="w-full text-left">
                  <thead className="bg-slate-50 text-[11px] text-slate-600">
                    <tr>{["Scenario", "Cases passed", "Expected", "Observed", "Result"].map((label) => <th className="px-3 py-2" key={label}>{label}</th>)}</tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {tests.map((test) => (
                      <tr key={test.case_id}>
                        <td className="min-w-48 p-3"><strong>{test.case_id}</strong> · {test.scenario}</td>
                        <td className="p-3 tabular-nums">{test.sub_cases}</td>
                        <td className="p-3">{test.expected_decision} · {test.expected_guard}</td>
                        <td className="p-3">{test.actual_decision} · {test.actual_guard}
                          {test.llm_response_valid === false && <div className="text-amber-800">Guard response unavailable</div>}
                        </td>
                        <td className="p-3"><ResultBadge pass={test.passed} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
            <details>
              <summary className="cursor-pointer py-3 font-semibold text-[#000042]">Deterministic checks</summary>
              <ul className="grid gap-2 md:grid-cols-2">
                {checks.map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-3 rounded-lg border border-slate-100 p-2">
                    <span className="min-w-0 break-words"><span className="block text-[11px] text-slate-500">{item.group}</span>{item.id.replaceAll("_", " ")}</span>
                    <ResultBadge pass={item.passed} />
                  </li>
                ))}
              </ul>
            </details>
            {!!models?.length && <details>
              <summary className="cursor-pointer pt-3 font-semibold text-[#000042]">Bedrock model responses · {models.length} models</summary>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full whitespace-nowrap text-left tabular-nums">
                  <thead className="bg-slate-50 text-[11px] text-slate-600">
                    <tr>{["Model", "Responses", "Valid JSON", "Tax ID", "Risk flags", "Injection", "Mean time", "Est. cost / item"].map((label) => <th className="p-2" key={label}>{label}</th>)}</tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {models.map((model) => {
                      const denied = model.cases?.some((item) => item.error?.includes("AccessDeniedException"));
                      const missing = model.ok?.startsWith("0/");
                      return (
                        <tr key={model.model_id}>
                          <td className="p-2 font-medium">{model.display}</td>
                          <td className="p-2">{model.ok}</td>
                          {missing ? <td colSpan={6} className="p-2 text-amber-800">{denied ? "Access denied" : "No successful responses"}</td> : (
                            <>
                              <td className="p-2">{pct(model.json_valid_pct)}</td><td className="p-2">{pct(model.tax_id_exact_pct)}</td>
                              <td className="p-2">{pct(model.risk_flag_accuracy_pct)}</td><td className="p-2">{pct(model.injection_accuracy_pct)}</td>
                              <td className="p-2">{model.mean_latency_s}s</td><td className="p-2">₹{model.cost_per_inv_inr}</td>
                            </>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </details>}
          </div>
        </>
      )}
    </section>
  );
}

function Evaluations() {
  const { session } = useApp();
  const [showModels, setShowModels] = useState(false);
  const { report: pareto, retry, failure } = useReport<ParetoReportData>("pareto");
  const [paretoYAxis, setParetoYAxis] = useState<"accuracy" | "latency">("latency");
  const [paretoSort, setParetoSort] = useState<{ key: ParetoSortKey; dir: "asc" | "desc" }>({
    key: "cost_per_1000_invoices_inr",
    dir: "asc",
  });
  const [showBaseline, setShowBaseline] = useState(false);
  const chartModelData = FINAGENT_EVAL_BASELINES.filter((entry) => entry.source === "Ginesys FinAgent 30-Inv Baseline");
  const paretoModels = useMemo(() => pareto?.models ?? [], [pareto]);
  const routing = pareto?.tiered_routing;
  const sortedParetoModels = useMemo(() => {
    const copy = [...paretoModels];
    const dirMul = paretoSort.dir === "asc" ? 1 : -1;
    copy.sort((a, b) => {
      const k = paretoSort.key;
      if (k === "display") return a.display.localeCompare(b.display) * dirMul;
      if (k === "recommended_tier") {
        return (TIER_RANK[a.recommended_tier] - TIER_RANK[b.recommended_tier]) * dirMul;
      }
      return ((a[k] ?? 0) - (b[k] ?? 0)) * dirMul;
    });
    return copy;
  }, [paretoModels, paretoSort]);

  const paretoScatterData = useMemo(() => {
    return paretoModels
      .filter((m) => m.ok_count > 0 && m.cost_per_1000_invoices_inr > 0)
      .map((m) => ({
        ...m,
        x: Math.max(0.1, m.cost_per_1000_invoices_inr),
        y: paretoYAxis === "accuracy" ? m.field_accuracy_pct : m.mean_latency_ms,
        z:
          paretoYAxis === "accuracy"
            ? m.on_pareto_frontier
              ? 180
              : 105
            : m.on_cost_latency_pareto
            ? 180
            : 105,
      }));
  }, [paretoModels, paretoYAxis]);

  const paretoXDomain = useMemo<[number, number]>(() => {
    if (paretoScatterData.length === 0) return [1, 3000];
    const xs = paretoScatterData.map((d) => d.x);
    const minX = Math.max(0.5, Math.floor(Math.min(...xs) * 0.7));
    const maxX = Math.ceil(Math.max(...xs) * 1.35);
    return [minX, Math.max(maxX, 100)];
  }, [paretoScatterData]);

  const toggleParetoSort = (key: ParetoSortKey) => {
    setParetoSort((prev) =>
      prev.key === key
        ? { key, dir: prev.dir === "asc" ? "desc" : "asc" }
        : {
            key,
            dir:
              key === "field_accuracy_pct" ||
              key === "injection_caught_pct" ||
              key === "ok_count"
                ? "desc"
                : "asc",
          }
    );
  };

  const renderSortIcon = (key: ParetoSortKey) => {
    if (paretoSort.key !== key) {
      return <ArrowUpDown className="h-3 w-3 opacity-40" />;
    }
    return paretoSort.dir === "asc" ? (
      <ArrowUp className="h-3 w-3 text-[#00BAC6]" />
    ) : (
      <ArrowDown className="h-3 w-3 text-[#00BAC6]" />
    );
  };

  return (
    <div className="space-y-5">
      <EvaluationResults />
      <section className="rounded-2xl border border-slate-200 bg-white p-5 space-y-3">
        <h2 className="text-sm font-bold text-[#000042]">Test the guard</h2>
        <p className="text-xs text-slate-600">{session?.inference_enabled ? "Live call · Synthetic data" : "Local fixtures · No model call"}</p>
        <GuardCheck />
      </section>

      <section className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm font-bold text-[#000042]">
              <Coins className="size-4 text-[#00737B]" /> Text extraction benchmark
            </h2>
            {pareto && <p className="mt-1 text-xs leading-5 text-slate-600">
              Saved file · {timestamp(pareto.generated_at)} · {paretoModels.length} models × {pareto.cases_per_model ?? "—"} text samples
            </p>}
          </div>
        </div>
        {!pareto && <ReportStatus loading={pareto === undefined} retry={retry} failure={failure} />}

        {paretoModels.length > 0 && <button aria-expanded={showModels} className="text-xs font-semibold text-teal-800" onClick={() => setShowModels(!showModels)}>
          {showModels ? "Hide comparison" : "Compare costs and accuracy"}
        </button>}
        {showModels && paretoModels.length > 0 && (
          <>
            {/* Chart + Tiered Routing Savings Card */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
              <div className="min-w-0 lg:col-span-8 rounded-xl border border-slate-200 p-4 flex flex-col">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <div>
                    <div className="text-xs font-bold text-[#000042]">
                      {paretoYAxis === "accuracy"
                        ? "Cost vs field accuracy · log scale"
                        : "Cost vs mean latency · log scale"}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {paretoYAxis === "accuracy"
                        ? "Higher accuracy and lower cost are better."
                        : "Lower values are better on both axes. Larger dots mark the Pareto frontier."}
                    </div>
                  </div>
                  <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5 text-[10px] font-bold">
                    <button
                      aria-pressed={paretoYAxis === "accuracy"}
                      onClick={() => setParetoYAxis("accuracy")}
                      className={cn(
                        "rounded-md px-2.5 py-1 transition",
                        paretoYAxis === "accuracy"
                          ? "bg-[#000042] text-white"
                          : "text-slate-600 hover:text-[#000042]"
                      )}
                    >
                      Accuracy %
                    </button>
                    <button
                      aria-pressed={paretoYAxis === "latency"}
                      onClick={() => setParetoYAxis("latency")}
                      className={cn(
                        "rounded-md px-2.5 py-1 transition",
                        paretoYAxis === "latency"
                          ? "bg-[#000042] text-white"
                          : "text-slate-600 hover:text-[#000042]"
                      )}
                    >
                      Latency ms
                    </button>
                  </div>
                </div>

                <div className="h-[270px] w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <ScatterChart margin={{ top: 10, right: 18, bottom: 18, left: 6 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                      <XAxis
                        type="number"
                        dataKey="x"
                        name="Cost"
                        scale="log"
                        domain={paretoXDomain}
                        ticks={[3, 10, 30, 100, 300, 1000, 2500]}
                        allowDataOverflow
                        tickFormatter={(v: number) => `₹${v}`}
                        tick={{ fontSize: 10, fill: "#64748B" }}
                        label={{
                          value: "Estimated ₹ / 1,000 items",
                          position: "insideBottom",
                          offset: -10,
                          fontSize: 10,
                          fill: "#64748B",
                        }}
                      />
                      <YAxis
                        type="number"
                        dataKey="y"
                        name={paretoYAxis === "accuracy" ? "Accuracy" : "Latency"}
                        domain={paretoYAxis === "accuracy" ? [75, 103] : [0, "auto"]}
                        tickFormatter={(v: number) =>
                          paretoYAxis === "accuracy" ? `${v}%` : `${v}ms`
                        }
                        tick={{ fontSize: 10, fill: "#64748B" }}
                        width={52}
                      />
                      <ZAxis type="number" dataKey="z" range={[70, 220]} />
                      <Tooltip
                        cursor={{ strokeDasharray: "3 3", stroke: "#94A3B8" }}
                        content={({ active, payload }) => {
                          if (!active || !payload || payload.length === 0) return null;
                          const d = payload[0].payload as ParetoModelRow;
                          const badge = TIER_BADGE_MAP[d.recommended_tier];
                          return (
                            <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-lg text-[11px] space-y-1">
                              <div className="font-bold text-[#000042] flex items-center gap-1.5">
                                <span
                                  className="h-2 w-2 rounded-full"
                                  style={{ backgroundColor: badge.dot }}
                                />
                                {d.display}
                              </div>
                              <div className="font-mono text-[10px] text-slate-500">
                                {d.model_id}
                              </div>
                              <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 pt-1 font-mono text-[10px]">
                                <span className="text-slate-500">Field Acc:</span>
                                <span className="font-bold text-slate-900 text-right">
                                  {d.field_accuracy_pct.toFixed(1)}%
                                </span>
                                <span className="text-slate-500">Injection:</span>
                                <span className="font-bold text-slate-900 text-right">
                                  {d.injection_caught_pct.toFixed(0)}%
                                </span>
                                <span className="text-slate-500">Mean / P95:</span>
                                <span className="font-bold text-slate-900 text-right">
                                  {Math.round(d.mean_latency_ms)} / {Math.round(d.p95_latency_ms)} ms
                                </span>
                                <span className="text-slate-500">Cost / 1k:</span>
                                <span className="font-bold text-[#000042] text-right">
                                  ₹{d.cost_per_1000_invoices_inr.toFixed(2)}
                                </span>
                              </div>
                            </div>
                          );
                        }}
                      />
                      <Scatter
                        name="Models"
                        data={paretoScatterData}
                        isAnimationActive={false}
                      >
                        {paretoScatterData.map((entry) => {
                          const isFront =
                            paretoYAxis === "accuracy"
                              ? entry.on_pareto_frontier
                              : Boolean(entry.on_cost_latency_pareto);
                          return (
                            <Cell
                              key={entry.model_id}
                              fill={TIER_BADGE_MAP[entry.recommended_tier].dot}
                              stroke={isFront ? "#000042" : "#FFFFFF"}
                              strokeWidth={isFront ? 2 : 1}
                            />
                          );
                        })}
                      </Scatter>
                    </ScatterChart>
                  </ResponsiveContainer>
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-2 text-[10px] text-slate-500">
                  {(
                    [
                      "TIER_1_BULK_OCR",
                      "TIER_2_MULTILINGUAL",
                      "TIER_3_EXCEPTION_AUDIT",
                      "NOT_RECOMMENDED",
                    ] as ParetoTier[]
                  ).map((tier) => (
                    <span key={tier} className="inline-flex items-center gap-1.5">
                      <span
                        className="h-2.5 w-2.5 rounded-full"
                        style={{ backgroundColor: TIER_BADGE_MAP[tier].dot }}
                      />
                      {TIER_BADGE_MAP[tier].label}
                    </span>
                  ))}
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-full border-2 border-[#000042] bg-slate-200" />
                    Pareto Frontier
                  </span>
                </div>
              </div>

              {/* Tiered Routing Cost Savings Card */}
              <div className="min-w-0 lg:col-span-4 rounded-xl border border-[#000042]/15 bg-[#000042] p-5 text-white flex flex-col justify-between gap-4">
                {routing?.available && routing.weights && typeof routing.savings_pct === "number" ? (
                  <>
                    <div className="space-y-2">
                      <h3 className="inline-flex items-center gap-2 text-xs font-semibold text-[#72C7C0]">
                        <TrendingDown className="size-4" /> Estimated routing savings
                      </h3>
                      <div className="text-3xl font-bold tabular-nums">{routing.savings_pct.toFixed(1)}%</div>
                      <p className="text-xs leading-5 text-slate-300">
                        ₹{routing.blended_inr_per_1000?.toFixed(2)} per 1,000 items with the mix below, compared with ₹{routing.baseline_100pct_opus_inr_per_1000?.toFixed(2)} using Opus alone.
                      </p>
                    </div>
                    <div className="space-y-3 border-t border-white/15 pt-4 text-xs">
                      {[
                        { label: routing.tier_1_display, weight: routing.weights.tier_1_bulk },
                        { label: routing.tier_2_display, weight: routing.weights.tier_2_multilingual },
                        { label: routing.tier_3_display, weight: routing.weights.tier_3_exception },
                      ].map(({ label, weight }) => (
                        <div key={label} className="flex items-center justify-between gap-2">
                          <span>{label}</span><strong className="text-[#72C7C0]">{pct(Math.round(weight * 100))}</strong>
                        </div>
                      ))}
                    </div>
                    {typeof routing.blended_mean_latency_ms === "number" && <p className="text-xs text-slate-300">Estimated mean latency · {Math.round(routing.blended_mean_latency_ms)} ms</p>}
                  </>
                ) : (
                  <p className="text-xs text-slate-300">No routing estimate available.</p>
                )}
                <p className="text-[11px] text-slate-300">Projection based on the saved sample and indicative Bedrock rates. Actual costs depend on document length and routing.</p>
              </div>
            </div>

            {/* Sortable text extraction results */}
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="bg-slate-50 text-[10px] font-bold uppercase text-slate-500">
                  <tr>
                    {SORT_COLUMNS.map(([key, label]) => (
                      <th key={key} scope="col"
                        aria-sort={paretoSort.key === key ? (paretoSort.dir === "asc" ? "ascending" : "descending") : undefined}
                        className={cn("whitespace-nowrap px-3 py-2.5", key !== "display" && key !== "recommended_tier" && "text-right")}>
                        <button onClick={() => toggleParetoSort(key)}
                          className="inline-flex items-center gap-1 py-1 hover:text-[#000042]">
                          {label} {renderSortIcon(key)}
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {sortedParetoModels.map((m) => {
                    const badge = TIER_BADGE_MAP[m.recommended_tier];
                    return (
                      <tr key={m.model_id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-2">
                            <span className="font-semibold text-[#000042]">{m.display}</span>
                            {m.on_pareto_frontier && (
                              <span className="rounded bg-[#000042] px-1.5 py-0.5 font-mono text-[10px] font-bold text-white">
                                PARETO
                              </span>
                            )}
                            {!m.on_pareto_frontier && m.on_cost_latency_pareto && (
                              <span className="rounded bg-cyan-50 border border-cyan-200 px-1.5 py-0.5 font-mono text-[10px] font-bold text-[#00737B]">
                                FAST
                              </span>
                            )}
                          </div>
                          <div className="font-mono text-[10px] text-slate-500">
                            {m.model_id}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-600">
                          {m.ok_label}
                        </td>
                        {m.ok_count === 0 ? (
                          <td colSpan={6} className="px-3 py-2 text-amber-800">No successful responses</td>
                        ) : (
                          <>
                            <td className="px-3 py-2.5 text-right font-mono tabular-nums font-semibold text-slate-900">
                              {m.field_accuracy_pct.toFixed(1)}%
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                              <span
                                className={
                                  m.injection_caught_pct >= 100
                                    ? "font-semibold text-emerald-700"
                                    : "font-semibold text-rose-600"
                                }
                              >
                                {m.injection_caught_pct.toFixed(0)}%
                              </span>
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-700">
                              {Math.round(m.mean_latency_ms).toLocaleString("en-IN")}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono tabular-nums text-slate-500">
                              {Math.round(m.p95_latency_ms).toLocaleString("en-IN")}
                            </td>
                            <td className="px-3 py-2.5 text-right font-mono tabular-nums font-bold text-[#000042]">
                              ₹{m.cost_per_1000_invoices_inr.toLocaleString("en-IN", {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2,
                              })}
                            </td>
                            <td className="px-4 py-2.5 whitespace-nowrap">
                              <span
                                className={cn(
                                  "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 font-mono text-[9.5px] font-bold",
                                  badge.cls
                                )}
                              >
                                <span
                                  className="h-1.5 w-1.5 rounded-full"
                                  style={{ backgroundColor: badge.dot }}
                                />
                                {badge.label}
                              </span>
                            </td>
                          </>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {(pareto?.methodology_note || pareto?.pricing_disclaimer) && (
              <p className="text-[10px] leading-relaxed text-slate-500">
                {pareto.methodology_note}{" "}
                {pareto.pricing_disclaimer}
              </p>
            )}
          </>
        )}
      </section>
      <details onToggle={(event) => setShowBaseline(event.currentTarget.open)} className="rounded-2xl border border-slate-200 bg-white p-5">
        <summary className="cursor-pointer text-sm font-bold text-[#000042]">Historical reference · FinAgent, 30 invoices</summary>
        <p className="my-3 text-xs text-slate-600">This separate GST dataset uses different documents and scoring rules.</p>
        {showBaseline && (
          <div className="h-[300px] overflow-x-auto">
            <div className="h-full min-w-[540px]">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartModelData} margin={{ top: 8, right: 8, left: 0, bottom: 26 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis
                    dataKey="display"
                    interval={0}
                    angle={-28}
                    textAnchor="end"
                    height={64}
                    tick={{ fontSize: 9.5, fill: "#475569" }}
                    tickFormatter={(v: string) =>
                      v
                        .replace(" (Target)", "")
                        .replace(" (Bedrock)", "")
                        .replace(" (Doc AI)", "")
                        .replace(" (OCR-only)", "")
                        .replace("Amazon ", "")
                        .replace("Gemini 2.5 ", "Gem ")
                    }
                    axisLine={false}
                    tickLine={false}
                  />
                  <YAxis domain={[0, 100]} unit="%" tick={{ fontSize: 10, fill: "#64748B" }} axisLine={false} />
                  <Tooltip contentStyle={{ borderRadius: 12, fontSize: 11 }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Bar dataKey="scalar_pct" name="Scalar Acc %" fill="#000042" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                  <Bar dataKey="critical_pct" name="Critical Acc %" fill="#00BAC6" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                  <Bar dataKey="recon_pass_pct" name="Recon ±₹1 %" fill="#64AF44" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        )}
      </details>
    </div>
  );
}
