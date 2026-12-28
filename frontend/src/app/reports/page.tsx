"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { ChevronDown, Download, Printer, SlidersHorizontal } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useApp } from "@/components/AppProvider";
import { LenskartLogo } from "@/components/LenskartLogo";
import { DecisionBadge } from "@/components/StatusBadges";
import { cn, formatINR } from "@/lib/format";
import { exportReportDOCX, exportReportPDF, type ReportPayload } from "@/lib/reportExport";

export default function QuarterlyReportsPage() {
  const { invoices, vendors, entities, icLocked, session, showToast, loadingInvoices } = useApp();

  const [vendorId, setVendorId] = useState("ALL");
  const [period, setPeriod] = useState("Q4 FY26");
  const [entityId, setEntityId] = useState("ALL");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [generating, setGenerating] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const filterRef = useRef<HTMLDivElement>(null);
  const exportRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onDocClick = (e: MouseEvent) => {
      if (filterRef.current && !filterRef.current.contains(e.target as Node)) {
        setFiltersOpen(false);
      }
      if (exportRef.current && !exportRef.current.contains(e.target as Node)) {
        setExportMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setFiltersOpen(false);
        setExportMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onDocClick);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDocClick);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  const filteredInvoices = useMemo(() => {
    return invoices.filter((inv) => {
      if (inv.source === "LOCAL_GINESYS") return false;
      if (period.startsWith("Q") && !period.startsWith(inv.quarter)) return false;
      if (vendorId !== "ALL" && inv.vendor_id !== vendorId) return false;
      if (entityId !== "ALL" && inv.entity_id !== entityId) return false;
      if (statusFilter !== "ALL" && inv.decision !== statusFilter) return false;
      return true;
    });
  }, [invoices, vendorId, entityId, statusFilter, period]);

  const filteredVendors = useMemo(() => {
    if (vendorId === "ALL") return vendors;
    return vendors.filter((v) => v.vendor_id === vendorId);
  }, [vendors, vendorId]);

  const selectedVendorName =
    vendorId === "ALL"
      ? "All Vendors"
      : vendors.find((v) => v.vendor_id === vendorId)?.vendor_name || vendorId;
  const selectedEntityName =
    entityId === "ALL"
      ? `All ${entities.length} Entities`
      : entities.find((e) => e.entity_id === entityId)?.entity_name || entityId;

  const extraFilterCount = (entityId !== "ALL" ? 1 : 0) + (statusFilter !== "ALL" ? 1 : 0);

  const ready = filteredInvoices.filter((i) => i.decision === "READY_FOR_PAYMENT");
  const released = filteredInvoices.filter((i) => i.decision === "PAYMENT_RELEASED");
  const holds = filteredInvoices.filter((i) => i.decision === "HOLD");
  const asks = filteredInvoices.filter((i) => i.decision === "ASK");

  const handleGenerate = async (fmt: "PDF" | "DOCX") => {
    setExportMenuOpen(false);
    setGenerating(true);
    try {
      const payload: ReportPayload = {
        title: `Lenskart Day-Zero Close — ${period}`,
        period,
        vendorFilter: selectedVendorName,
        entityFilter: selectedEntityName,
        statusFilter,
        generatedAt: new Date().toLocaleString("en-IN"),
        approverName: session?.name || "Finance Controller",
        invoices: filteredInvoices,
        vendors: filteredVendors,
        entities,
        icLocked,
      };
      if (fmt === "PDF") {
        await exportReportPDF(payload);
        showToast(`Downloaded ${period}.pdf`, "ok");
      } else {
        await exportReportDOCX(payload);
        showToast(`Downloaded ${period}.docx`, "ok");
      }
    } catch (err) {
      showToast(`Export failed: ${String(err)}`, "error");
    } finally {
      setGenerating(false);
    }
  };

  return (
    <AppShell
      title="Reports"
      headerSlot={
        <div className="relative inline-flex rounded-lg shadow-xs no-print" ref={exportRef}>
          <button
            onClick={() => handleGenerate("PDF")}
            disabled={generating || loadingInvoices}
            className="inline-flex items-center gap-1.5 rounded-l-lg bg-[#00BAC6] px-3 py-1.5 text-xs font-bold text-[#000042] hover:bg-[#00a6b1] transition disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            {generating ? "Exporting..." : "Export"}
          </button>
          <button
            onClick={() => setExportMenuOpen((v) => !v)}
            disabled={generating || loadingInvoices}
            aria-label="Export options"
            className="inline-flex items-center rounded-r-lg border-l border-[#000042]/15 bg-[#00BAC6] px-1.5 py-1.5 text-[#000042] hover:bg-[#00a6b1] transition disabled:opacity-50"
          >
            <ChevronDown className="h-3.5 w-3.5" />
          </button>
          {exportMenuOpen && (
            <div className="absolute right-0 top-full mt-1.5 w-36 rounded-xl border border-slate-200 bg-white p-1.5 shadow-lg z-40 animate-panel">
              <button
                onClick={() => handleGenerate("PDF")}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#000042] hover:bg-slate-50"
              >
                <Download className="h-3.5 w-3.5 text-[#00BAC6]" /> PDF
              </button>
              <button
                onClick={() => handleGenerate("DOCX")}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#000042] hover:bg-slate-50"
              >
                <Download className="h-3.5 w-3.5 text-[#000042]" /> DOCX
              </button>
              <button
                onClick={() => {
                  setExportMenuOpen(false);
                  window.print();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-xs font-medium text-[#000042] hover:bg-slate-50"
              >
                <Printer className="h-3.5 w-3.5 text-slate-500" /> Print
              </button>
            </div>
          )}
        </div>
      }
    >
      <div className="space-y-6">
        {/* Minimal Filter Row */}
        <section className="flex flex-wrap items-center gap-2.5 no-print">
          <select
            value={vendorId}
            onChange={(e) => setVendorId(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#000042] focus:border-[#00BAC6] focus:outline-none max-w-[220px]"
            aria-label="Vendor"
          >
            <option value="ALL">All Vendors</option>
            {vendors.map((v) => (
              <option key={v.vendor_id} value={v.vendor_id}>
                {v.vendor_name}
              </option>
            ))}
          </select>

          <select
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-[#000042] focus:border-[#00BAC6] focus:outline-none"
            aria-label="Period"
          >
            <option value="Q4 FY26">Q4 FY26</option>
            <option value="Q3 FY26">Q3 FY26</option>
            <option value="Q2 FY26">Q2 FY26</option>
            <option value="Q1 FY26">Q1 FY26</option>
            <option value="FY26 Full Year">FY26 Full Year</option>
          </select>

          <div className="relative" ref={filterRef}>
            <button
              onClick={() => setFiltersOpen((v) => !v)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition",
                extraFilterCount > 0
                  ? "border-[#00BAC6] bg-[#E6F9FA] text-[#000042]"
                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              )}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Filters{extraFilterCount > 0 ? ` (${extraFilterCount})` : ""}
            </button>
            {filtersOpen && (
              <div className="absolute right-0 sm:left-0 top-full mt-1.5 w-60 rounded-xl border border-slate-200 bg-white p-3.5 shadow-lg z-30 space-y-3 animate-panel">
                <div className="space-y-1">
                  <label className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Entity
                  </label>
                  <select
                    value={entityId} aria-label="Entity"
                    onChange={(e) => setEntityId(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-[#000042] focus:border-[#00BAC6] focus:outline-none"
                  >
                    <option value="ALL">All {entities.length} entities</option>
                    {entities.map((e) => (
                      <option key={e.entity_id} value={e.entity_id}>
                        {e.entity_id} · {e.region}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Status
                  </label>
                  <select
                    value={statusFilter} aria-label="Status"
                    onChange={(e) => setStatusFilter(e.target.value)}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-[#000042] focus:border-[#00BAC6] focus:outline-none"
                  >
                    <option value="ALL">All</option>
                    <option value="READY_FOR_PAYMENT">Ready</option>
                    <option value="PAYMENT_RELEASED">Released</option>
                    <option value="HOLD">Hold</option>
                    <option value="ASK">Ask</option>
                  </select>
                </div>
                {extraFilterCount > 0 && (
                  <button
                    onClick={() => {
                      setEntityId("ALL");
                      setStatusFilter("ALL");
                    }}
                    className="text-[11px] font-semibold text-[#008C96] hover:underline"
                  >
                    Reset filters
                  </button>
                )}
              </div>
            )}
          </div>
        </section>

        {/* A4 Report Sheet */}
        <section className="mx-auto max-w-[900px] rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden print-report">
          <div className="bg-[#000042] px-4 sm:px-8 py-6 text-white flex flex-wrap items-center justify-between gap-4 border-b-4 border-[#00BAC6]">
            <div>
              <LenskartLogo variant="light" size="md" />
              <h2 className="mt-2.5 text-lg font-bold tracking-tight">
                Quarterly Close Report · Demo
              </h2>
              <p className="text-xs text-white/70 mt-0.5">
                {period} · {selectedVendorName} · {selectedEntityName}
              </p>
            </div>
            <div className="text-right text-[11px] font-mono text-white/75 space-y-1">
              <span className="inline-flex rounded-full bg-white/10 px-2.5 py-0.5 text-[10px] font-bold text-[#72C7C0]">
                {icLocked ? "LOCKED" : "DRAFT"}
              </span>
              <div>{session?.name}</div>
            </div>
          </div>

          <div className="p-4 sm:p-7 lg:p-8 space-y-6">
            {/* Neutral 4-cell KPI Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 rounded-xl border border-slate-200 bg-slate-50/60">
              <div className="p-4">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">In Scope</div>
                <div className="mt-1 font-mono text-2xl font-bold text-[#000042] tabular-nums">
                  {filteredInvoices.length}
                </div>
              </div>
              <div className="p-4">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Ready / Approved</div>
                <div className="mt-1 font-mono text-2xl font-bold text-[#000042] tabular-nums">
                  {ready.length + released.length}
                </div>
              </div>
              <div className="p-4">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Hold</div>
                <div
                  className={cn(
                    "mt-1 font-mono text-2xl font-bold tabular-nums",
                    holds.length > 0 ? "text-rose-600" : "text-[#000042]"
                  )}
                >
                  {holds.length}
                </div>
              </div>
              <div className="p-4">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">Ask</div>
                <div
                  className={cn(
                    "mt-1 font-mono text-2xl font-bold tabular-nums",
                    asks.length > 0 ? "text-amber-600" : "text-[#000042]"
                  )}
                >
                  {asks.length}
                </div>
              </div>
            </div>

            {!loadingInvoices && !filteredInvoices.length && (
              <p role="status" className="text-sm text-slate-600">No queue records for these filters. The supplied December sample is in Q4.</p>
            )}

            {/* Reference vendor scores */}
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#000042] mb-2.5">
                Reference vendor scores
              </h3>
              <div className="rounded-xl border border-slate-200 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[10px] font-semibold uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-2">Vendor</th>
                      <th className="px-3 py-2">Tier</th>
                      <th className="px-3 py-2 text-right">Score</th>
                      <th className="px-3 py-2 text-right">3-Way</th>
                      <th className="px-4 py-2 text-right">Tax</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredVendors.map((v) => (
                      <tr key={v.vendor_id}>
                        <td className="px-4 py-2 font-medium text-slate-900">{v.vendor_name}</td>
                        <td className="px-3 py-2 text-[11px] font-semibold">{v.tier}</td>
                        <td className="px-3 py-2 text-right font-mono font-bold tabular-nums">
                          {v.performance_score.toFixed(1)}
                        </td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {v.three_way_match_pct.toFixed(1)}%
                        </td>
                        <td className="px-4 py-2 text-right font-mono tabular-nums">
                          {v.tax_compliance_pct.toFixed(1)}%
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Ledger Extract */}
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#000042] mb-2.5 tabular-nums">
                Invoice ledger ({filteredInvoices.length})
              </h3>
              <div className="rounded-xl border border-slate-200 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[10px] font-semibold uppercase text-slate-500">
                    <tr>
                      <th className="px-4 py-2">Invoice</th>
                      <th className="px-3 py-2">Vendor</th>
                      <th className="px-3 py-2 text-right">Amount</th>
                      <th className="px-4 py-2">Decision</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredInvoices.map((inv) => (
                      <tr key={inv.invoice_id}>
                        <td className="px-4 py-2 font-mono font-semibold text-[#000042]">
                          {inv.invoice_number}
                        </td>
                        <td className="px-3 py-2 max-w-[240px] truncate">{inv.vendor_name}</td>
                        <td className="px-3 py-2 text-right font-mono tabular-nums">
                          {formatINR(inv.inr_equivalent)}
                        </td>
                        <td className="px-4 py-2">
                          <DecisionBadge decision={inv.decision} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Collapsible Report scope */}
            <details className="border-t border-slate-200 pt-4 text-[11px] text-slate-600 group">
              <summary className="cursor-pointer font-bold text-[#000042] select-none list-none flex items-center gap-1.5">
                <ChevronDown className="h-3.5 w-3.5 text-slate-400 transition-transform group-open:rotate-180" />
                Report scope
              </summary>
              <div className="mt-2.5 flex flex-wrap items-center justify-between gap-4 pl-5">
                <p>
                  This local report records review decisions. No bank transfers or ERP postings took place.
                </p>
                <div className="text-right font-mono">
                  <div className="font-bold text-[#000042]">{session?.name}</div>
                  <div className="text-[10px] text-slate-400">{session?.role}</div>
                </div>
              </div>
            </details>
          </div>
        </section>
      </div>
    </AppShell>
  );
}
