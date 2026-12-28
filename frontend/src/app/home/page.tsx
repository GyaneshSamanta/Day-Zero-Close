"use client";

import React from "react";
import Link from "next/link";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { ArrowRight, Lock } from "lucide-react";
import { AppShell, useScopedQueue } from "@/components/AppShell";
import { useApp } from "@/components/AppProvider";
import { DecisionBadge } from "@/components/StatusBadges";
import { HOME_QUARTERLY_TREND, QOQ_COMPARISON_BARS } from "@/lib/mockData";
import { formatINR } from "@/lib/format";

export default function HomePage() {
  const { vendors, selectedEntityId } = useApp();
  const { scoped, byId, ready, holds, asks, activity, loading } = useScopedQueue();
  const groupView = selectedEntityId === "ALL";
  const released = scoped.filter((inv) => inv.decision === "PAYMENT_RELEASED");
  const reconciled = ready.length + released.length;
  const blockedValue = holds.reduce((sum, inv) => sum + inv.inr_equivalent, 0);
  const releasedValue = released.reduce((sum, inv) => sum + inv.inr_equivalent, 0);
  const topVendor = [...vendors].sort((a, b) => b.performance_score - a.performance_score)[0];

  return (
    <AppShell title="Overview">
      <div className="flex flex-col gap-4 sm:gap-5">
        <section aria-label="Invoice overview" aria-busy={loading} className="grid grid-cols-2 gap-3 md:grid-cols-3 md:gap-4">
          <div className="col-span-2 rounded-2xl border border-slate-200 bg-white p-4 md:col-span-1 xl:p-5">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Reconciled
            </h2>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-3xl font-bold text-[#000042] tabular-nums">
                {loading ? "—" : reconciled}
              </span>
              <span className="text-xs text-slate-500 tabular-nums">
                {loading ? "Loading queue…" : `of ${scoped.length} invoices`}
              </span>
            </div>
            <div className="mt-3 flex items-center justify-between gap-1 text-xs tabular-nums">
              <span className="text-slate-600">{loading ? "—" : ready.length} staged</span>
              <Link href="/reconcile" className="inline-flex items-center gap-1 font-semibold text-[#00737B] hover:underline">
                Inspect <ArrowRight className="h-3 w-3" />
              </Link>
            </div>
          </div>

          <div className="min-w-0 rounded-2xl border border-slate-200 bg-white p-3 sm:p-4 xl:p-5">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              {groupView && topVendor ? "Top vendor" : "Released"}
            </h2>
            {groupView && topVendor ? (
              <>
                <div className="mt-2 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                  <span className="text-2xl font-bold text-[#000042] tabular-nums sm:text-3xl">
                    {topVendor.performance_score.toFixed(1)}
                  </span>
                  <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-800 tabular-nums">
                    {topVendor.three_way_match_pct}% 3-way
                  </span>
                </div>
                <div className="mt-3 flex flex-col gap-1 text-xs text-slate-600 md:flex-row md:items-center md:justify-between md:gap-2">
                  <span className="truncate" title={topVendor.vendor_name}>{topVendor.vendor_name}</span>
                  <Link href="/vendors" className="inline-flex shrink-0 items-center gap-1 font-semibold text-[#00737B] hover:underline">
                    Scorecard <ArrowRight className="h-3 w-3" />
                  </Link>
                </div>
              </>
            ) : (
              <>
                <div className="mt-2 text-xl font-bold text-[#000042] tabular-nums sm:text-2xl xl:text-3xl">
                  {loading ? "—" : formatINR(releasedValue, true)}
                </div>
                <div className="mt-3 text-xs text-slate-600">{loading ? "—" : released.length} released</div>
              </>
            )}
          </div>

          <div className="min-w-0 rounded-2xl border border-slate-200 border-l-4 border-l-[#000042] bg-white p-3 sm:p-4 xl:p-5">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              Value on hold
            </h2>
            <div className="mt-2 text-xl font-bold text-[#000042] tabular-nums sm:text-2xl xl:text-3xl" title={formatINR(blockedValue)}>
              {loading ? "—" : formatINR(blockedValue, true)}
            </div>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-1 text-xs font-medium tabular-nums">
              <Link href="/reconcile?filter=HOLD" className="text-rose-700 hover:underline">
                {loading ? "—" : holds.length} on hold
              </Link>
              <Link href="/reconcile?filter=ASK" className="text-amber-800 hover:underline">
                {loading ? "—" : asks.length} need info
              </Link>
            </div>
          </div>
        </section>

        {/* Only the group has a historical series. Entity views show the selected queue. */}
        {groupView && (
          <section aria-label="Illustrative group trends" className="order-last grid grid-cols-1 gap-4 lg:order-none lg:grid-cols-2">
            <div className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 xl:p-5">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-sm font-bold text-[#000042]">Group match rates</h2>
                <span className="text-xs font-medium text-slate-500">Q3 vs Q4</span>
              </div>
              <div className="h-[220px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={QOQ_COMPARISON_BARS} layout="vertical" barGap={2} barSize={10} margin={{ right: 16 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" horizontal={false} />
                    <XAxis type="number" domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tick={{ fontSize: 11, fill: "#64748B" }} axisLine={false} tickLine={false} unit="%" />
                    <YAxis
                      type="category"
                      dataKey="metric"
                      tickFormatter={(label: string) => label.replace(" %", "")}
                      width={102}
                      tick={{ fontSize: 11, fill: "#475569" }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip contentStyle={{ borderRadius: 12, borderColor: "#E2E8F0", fontSize: 12 }} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Bar dataKey="prev" name="Q3" unit="%" fill="#CBD5E1" radius={[0, 4, 4, 0]} />
                    <Bar dataKey="current" name="Q4" unit="%" fill="#000042" radius={[0, 4, 4, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 xl:p-5">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-sm font-bold text-[#000042]">Quarterly invoice volume</h2>
                <Link href="/analytics" className="text-xs font-semibold text-[#00737B] hover:underline">
                  Analytics →
                </Link>
              </div>
              <div className="h-[220px] w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={HOME_QUARTERLY_TREND} margin={{ right: 18 }}>
                    <defs>
                      <linearGradient id="lkClean" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#00BAC6" stopOpacity={0.35} />
                        <stop offset="95%" stopColor="#00BAC6" stopOpacity={0.02} />
                      </linearGradient>
                      <linearGradient id="lkNavy" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#000042" stopOpacity={0.22} />
                        <stop offset="95%" stopColor="#000042" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" vertical={false} />
                    <XAxis dataKey="quarter" tick={{ fontSize: 11, fill: "#475569" }} axisLine={false} tickLine={false} />
                    <YAxis width={35} tick={{ fontSize: 11, fill: "#64748B" }} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={{ borderRadius: 12, borderColor: "#E2E8F0", fontSize: 12 }} />
                    <Legend wrapperStyle={{ fontSize: 11 }} />
                    <Area type="monotone" dataKey="passed_clean" name="Clean" stroke="#00BAC6" strokeWidth={2.5} fill="url(#lkClean)" />
                    <Area type="monotone" dataKey="released" name="Released" stroke="#000042" strokeWidth={2} fill="url(#lkNavy)" />
                    <Area type="monotone" dataKey="hold" name="Held" stroke="#E11D48" strokeWidth={2} fillOpacity={0} />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>
          </section>
        )}

        <section aria-busy={loading} className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-3 py-3.5 sm:px-5">
            <h2 className="text-sm font-bold text-[#000042]">Recent payment activity</h2>
            <Link
              href="/batch"
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#00737B] tabular-nums hover:underline"
            >
              {ready.length ? `Review ${ready.length} staged` : "View batch"} <ArrowRight className="h-3.5 w-3.5" />
            </Link>
          </div>

          <table className="w-full table-fixed text-left text-xs md:table-auto">
            <thead className="bg-slate-50 text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-3 py-2.5 sm:px-5">Invoice</th>
                <th className="hidden px-4 py-2.5 md:table-cell">Vendor</th>
                <th className="px-3 py-2.5 text-right sm:px-4">Amount</th>
                <th className="hidden px-4 py-2.5 md:table-cell">Status</th>
                <th className="hidden px-5 py-2.5 text-right xl:table-cell">When</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {!loading && activity.slice(0, 8).map((item) => {
                const invoice = byId.get(item.invoice_id);
                const status = invoice?.decision ?? item.status;
                const staged = status === "READY_FOR_PAYMENT";
                const badge = (
                  <span className="inline-flex items-center gap-1">
                    <DecisionBadge decision={status} />
                    {staged && (
                      <span title="Awaiting human release" className="hidden text-slate-500 lg:inline">
                        <Lock className="h-3 w-3" />
                      </span>
                    )}
                  </span>
                );
                return (
                  <tr
                    key={item.id}
                    className="transition hover:bg-slate-50/70"
                    title={`${item.entity_name} · ${item.timestamp}${item.approver ? ` · ${item.approver} (${item.channel})` : ""}`}
                  >
                    <td className="px-3 py-3 sm:px-5">
                      <div className="break-words font-mono font-semibold text-[#000042]">
                        {invoice ? (
                          <Link href={`/reconcile?invoice=${encodeURIComponent(invoice.invoice_id)}`} className="hover:text-[#00737B] hover:underline">
                            {invoice.invoice_number}
                          </Link>
                        ) : item.invoice_number}
                      </div>
                      <div className="mt-1 truncate text-[11px] text-slate-600 md:hidden">{item.vendor_name}</div>
                      <div className="mt-1 text-[11px] text-slate-500 xl:hidden">{item.timestamp}</div>
                    </td>
                    <td className="hidden max-w-[220px] truncate px-4 py-3 font-medium text-slate-800 md:table-cell">{item.vendor_name}</td>
                    <td className="px-3 py-3 text-right sm:px-4">
                      <span className="font-mono font-bold text-[#000042] tabular-nums">
                        {formatINR(invoice?.inr_equivalent ?? item.amount_inr)}
                      </span>
                      <div className="mt-1 md:hidden">{badge}</div>
                    </td>
                    <td className="hidden px-4 py-3 md:table-cell">{badge}</td>
                    <td className="hidden whitespace-nowrap px-5 py-3 text-right text-[11px] text-slate-500 tabular-nums xl:table-cell">
                      {item.timestamp}
                    </td>
                  </tr>
                );
              })}
              {(loading || activity.length === 0) && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                    {loading ? "Loading activity…" : "No payment activity for this entity."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </section>
      </div>
    </AppShell>
  );
}
