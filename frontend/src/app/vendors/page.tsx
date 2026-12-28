"use client";

import React, { useMemo, useState } from "react";
import {
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { AlertTriangle } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useApp } from "@/components/AppProvider";
import { tourVendorId } from "@/lib/platformTour";
import { cn, formatINR } from "@/lib/format";

export default function VendorScorecardPage() {
  const { vendors, tourStep } = useApp();
  const [selection, setSelectedVendorId] = useState(vendors[0]?.vendor_id || "");
  const selectedVendorId = tourStep ? tourVendorId : selection;
  const [compareVendorId, setCompareVendorId] = useState<string>("NONE");
  const [flaggedOnly, setFlaggedOnly] = useState(false);
  const [showMoreMetrics, setShowMoreMetrics] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const activeVendor = useMemo(
    () => vendors.find((v) => v.vendor_id === selectedVendorId) || vendors[0],
    [vendors, selectedVendorId]
  );

  const compareVendor = useMemo(
    () => vendors.find((v) => v.vendor_id === compareVendorId) || null,
    [vendors, compareVendorId]
  );

  const chartData = useMemo(() => {
    if (!activeVendor) return [];
    return activeVendor.quarterly_series.map((pt, idx) => ({
      quarter: pt.quarter,
      selected: pt.score,
      group_avg: pt.group_avg,
      compare: compareVendor?.quarterly_series[idx]?.score,
    }));
  }, [activeVendor, compareVendor]);

  const flaggedCount = vendors.filter((v) => v.tier === "Flagged").length;
  const visibleVendors = useMemo(
    () =>
      [...vendors]
        .filter((v) => (!flaggedOnly ? true : v.tier === "Flagged"))
        .sort((a, b) => a.performance_score - b.performance_score),
    [vendors, flaggedOnly]
  );

  if (!activeVendor) return null;

  const tierStyle = {
    Preferred: "bg-emerald-50 text-emerald-700 border-emerald-200",
    Watchlist: "bg-amber-50 text-amber-800 border-amber-200",
    Flagged: "bg-rose-50 text-rose-700 border-rose-200",
  }[activeVendor.tier];

  const totalFlags = activeVendor.price_variance_count + activeVendor.duplicate_fraud_count;

  const coreMetrics = [
    { label: "3-Way Match", value: `${activeVendor.three_way_match_pct.toFixed(1)}%`, good: activeVendor.three_way_match_pct >= 90 },
    { label: "Tax accuracy", value: `${activeVendor.tax_compliance_pct.toFixed(1)}%`, good: activeVendor.tax_compliance_pct >= 95 },
    { label: "Issues", value: String(totalFlags), good: totalFlags <= 1 },
  ];

  const extraMetrics = [
    { label: "Price flags", value: String(activeVendor.price_variance_count), good: activeVendor.price_variance_count <= 1 },
    { label: "OCR Quality", value: activeVendor.avg_ocr_confidence.toFixed(2), good: activeVendor.avg_ocr_confidence >= 0.85 },
    { label: "Dispute time", value: `${activeVendor.dispute_resolution_days}d`, good: activeVendor.dispute_resolution_days <= 2 },
  ];

  return (
    <AppShell title="Vendors">
      <div className="space-y-6">
        {/* Top Control Bar: Primary Vendor + Compare */}
        <section className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <select
              aria-label="Select vendor"
              value={selectedVendorId}
              onChange={(e) => { setSelectedVendorId(e.target.value); if (e.target.value === compareVendorId) setCompareVendorId("NONE"); }}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#000042] focus:border-[#00BAC6] focus:outline-none max-w-[240px]"
            >
              {vendors.map((v) => (
                <option key={v.vendor_id} value={v.vendor_id}>
                  {v.vendor_name}
                </option>
              ))}
            </select>
            <span className="text-[11px] font-medium text-slate-400">vs</span>
            <select
              aria-label="Compare vendor"
              value={compareVendorId}
              onChange={(e) => setCompareVendorId(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 focus:border-[#00BAC6] focus:outline-none max-w-[200px]"
            >
              <option value="NONE">Group Avg</option>
              {vendors
                .filter((v) => v.vendor_id !== activeVendor.vendor_id)
                .map((v) => (
                  <option key={v.vendor_id} value={v.vendor_id}>
                    {v.vendor_name}
                  </option>
                ))}
            </select>
          </div>
          <span className="text-[11px] font-mono text-slate-500 tabular-nums">
            Spend: <strong className="text-[#000042]">{formatINR(activeVendor.total_spend_inr, true)}</strong>
          </span>
        </section>

        <section aria-label="Vendor summary" className="flex flex-wrap items-center gap-4 rounded-2xl border border-slate-200 bg-white px-5 py-4 tabular-nums">
          <div className="flex flex-1 items-center gap-3">
            <strong className="text-3xl text-[#000042]">{activeVendor.performance_score.toFixed(1)}</strong>
            <div className="text-xs text-slate-500">Sample score
              <div className={cn("mt-1 w-fit rounded-full border px-2 py-0.5 text-[11px] font-semibold", tierStyle)}>{activeVendor.tier}</div>
            </div>
          </div>
          <div className="text-xs text-slate-600"><strong className="mr-1 text-lg text-[#000042]">{activeVendor.invoices_pending}</strong> Pending</div>
          <div className="text-xs text-slate-600"><strong className="mr-1 text-lg text-[#000042]">{activeVendor.invoices_reconciled}</strong> Reconciled</div>
        </section>

        {/* Chart + Compact Metrics Card */}
        <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
          <div className="lg:col-span-8 rounded-2xl border border-slate-200 bg-white p-5">
            <h2 className="text-sm font-bold text-[#000042] mb-4">Quarterly Score</h2>
            <div className="h-[270px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                  <XAxis dataKey="quarter" tick={{ fontSize: 12, fill: "#334155", fontWeight: 600 }} axisLine={{ stroke: "#CBD5E1" }} />
                  <YAxis domain={[45, 100]} tick={{ fontSize: 11, fill: "#64748B" }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ borderRadius: 12, borderColor: "#E2E8F0", fontSize: 12 }} />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Line
                    type="monotone"
                    dataKey="selected"
                    name={activeVendor.vendor_name}
                    stroke="#000042"
                    strokeWidth={3}
                    dot={{ r: 5, fill: "#00BAC6", stroke: "#000042", strokeWidth: 2 }}
                  />
                  <Line
                    type="monotone"
                    dataKey="group_avg"
                    name="Group Avg"
                    stroke="#94A3B8"
                    strokeDasharray="5 5"
                    strokeWidth={2}
                    dot={false}
                  />
                  {compareVendor && (
                    <Line
                      type="monotone"
                      dataKey="compare"
                      name={compareVendor.vendor_name}
                      stroke="#E11D48"
                      strokeWidth={2.5}
                      dot={{ r: 4 }}
                    />
                  )}
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="lg:col-span-4 rounded-2xl border border-slate-200 bg-white p-5 flex flex-col justify-between gap-4">
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-bold text-[#000042]">Metrics</h2>
                <button
                  onClick={() => setShowMoreMetrics((v) => !v)}
                  className="text-[11px] font-semibold text-[#008C96] hover:underline"
                >
                  {showMoreMetrics ? "Less" : "More"}
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2">
                {coreMetrics.map((m) => (
                  <div
                    key={m.label}
                    className={cn(
                      "rounded-xl border p-2.5",
                      m.good ? "border-slate-200 bg-slate-50" : "border-rose-200 bg-rose-50/70"
                    )}
                  >
                    <div className="text-[10px] font-medium text-slate-500">{m.label}</div>
                    <div
                      className={cn(
                        "mt-1 font-mono text-base font-bold tabular-nums",
                        m.good ? "text-[#000042]" : "text-rose-700"
                      )}
                    >
                      {m.value}
                    </div>
                  </div>
                ))}
                {showMoreMetrics &&
                  extraMetrics.map((m) => (
                    <div
                      key={m.label}
                      className={cn(
                        "rounded-xl border p-2.5",
                        m.good ? "border-slate-200 bg-slate-50" : "border-rose-200 bg-rose-50/70"
                      )}
                    >
                      <div className="text-[10px] font-medium text-slate-500">{m.label}</div>
                      <div
                        className={cn(
                          "mt-1 font-mono text-base font-bold tabular-nums",
                          m.good ? "text-[#000042]" : "text-rose-700"
                        )}
                      >
                        {m.value}
                      </div>
                    </div>
                  ))}
              </div>

              <details key={activeVendor.vendor_id} className="border-t border-slate-100 pt-3 text-xs text-slate-600">
                <summary className="cursor-pointer font-semibold text-teal-800">Score details</summary>
                <p className="mt-2 leading-5">{activeVendor.issue_summary}</p>
                <p className="mt-1">{activeVendor.primary_entity} · {activeVendor.region}</p>
                <p className="mt-1">Factors include match rate, tax compliance, OCR quality and risk flags.</p>
              </details>
            </div>
          </div>
        </section>

        {/* Ranking Table */}
        <section className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-100 px-5 py-3.5">
            <h2 className="text-sm font-bold text-[#000042]">{flaggedOnly ? "Flagged vendors" : "Lowest scores first"}</h2>
            <button
              onClick={() => setFlaggedOnly((v) => !v)}
              className={cn(
                "inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition tabular-nums",
                flaggedOnly
                  ? "border-rose-600 bg-rose-600 text-white"
                  : "border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
              )}
            >
              <AlertTriangle className="h-3 w-3" />
              {flaggedCount} flagged
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-50 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-5 py-2.5">Vendor</th>
                  <th className="px-4 py-2.5">Tier</th>
                  <th className="px-4 py-2.5 text-right">Score</th>
                  <th className="px-4 py-2.5 text-right">3-Way</th>
                  <th className="px-4 py-2.5 text-right">Flags</th>
                  <th className="px-5 py-2.5 text-right"></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {(showAll ? visibleVendors : visibleVendors.slice(0, 4)).map((v) => (
                  <tr
                    key={v.vendor_id}
                    className={cn(
                      "hover:bg-slate-50 transition",
                      v.vendor_id === activeVendor.vendor_id && "bg-[#E6F9FA]/45"
                    )}
                  >
                    <td className="px-5 py-3">
                      <div className="font-semibold text-[#000042]">{v.vendor_name}</div>
                      <div className="text-[10px] text-slate-500">{v.region}</div>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={cn(
                          "rounded-full border px-2 py-0.5 text-[10px] font-bold",
                          v.tier === "Preferred" && "bg-emerald-50 text-emerald-700 border-emerald-200",
                          v.tier === "Watchlist" && "bg-amber-50 text-amber-800 border-amber-200",
                          v.tier === "Flagged" && "bg-rose-50 text-rose-700 border-rose-200"
                        )}
                      >
                        {v.tier}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-[#000042] tabular-nums">
                      {v.performance_score.toFixed(1)}
                    </td>
                    <td className="px-4 py-3 text-right font-mono tabular-nums">
                      {v.three_way_match_pct.toFixed(1)}%
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-bold text-rose-600 tabular-nums">
                      {v.price_variance_count + v.duplicate_fraud_count}
                    </td>
                    <td className="px-5 py-3 text-right">
                      <button
                        onClick={() => { setSelectedVendorId(v.vendor_id); setCompareVendorId("NONE"); window.scrollTo(0, 0); }}
                        className="text-[11px] font-semibold text-[#008C96] hover:underline"
                      >
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {visibleVendors.length > 4 && <button className="w-full border-t border-slate-100 py-3 text-xs font-semibold text-teal-800" onClick={() => setShowAll(!showAll)}>
            {showAll ? "Show fewer" : `Show all ${visibleVendors.length} vendors`}
          </button>}
        </section>
      </div>
    </AppShell>
  );
}
