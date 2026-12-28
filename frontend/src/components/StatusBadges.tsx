"use client";

import React from "react";
import {
  AlertOctagon,
  CheckCircle2,
  Clock,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import type { InvoiceDecision, Severity } from "@/types";
import { cn } from "@/lib/format";

export function DecisionBadge({ decision }: { decision: InvoiceDecision }) {
  const styles: Record<InvoiceDecision, { cls: string; icon: React.ReactNode; label: string }> = {
    READY_FOR_PAYMENT: {
      cls: "bg-emerald-50 text-emerald-700 border-emerald-200",
      icon: <ShieldCheck className="h-3.5 w-3.5" />,
      label: "Staged",
    },
    PAYMENT_RELEASED: {
      cls: "bg-[#E6F9FA] text-[#00737B] border-[#72C7C0]",
      icon: <CheckCircle2 className="h-3.5 w-3.5" />,
      label: "Demo approval",
    },
    HOLD: {
      cls: "bg-rose-50 text-rose-700 border-rose-200",
      icon: <ShieldAlert className="h-3.5 w-3.5" />,
      label: "On hold",
    },
    ASK: {
      cls: "bg-amber-50 text-amber-800 border-amber-200",
      icon: <Clock className="h-3.5 w-3.5" />,
      label: "Needs info",
    },
  };
  const cfg = styles[decision];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap",
        cfg.cls
      )}
    >
      {cfg.icon}
      {cfg.label}
    </span>
  );
}

export function SeverityBadge({ severity }: { severity: Severity }) {
  const map: Record<Severity, string> = {
    CRITICAL: "bg-rose-600 text-white border-rose-600",
    HIGH: "bg-rose-50 text-rose-700 border-rose-200",
    MEDIUM: "bg-amber-50 text-amber-800 border-amber-200",
    LOW: "bg-slate-100 text-slate-600 border-slate-200",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide",
        map[severity]
      )}
    >
      {severity === "CRITICAL" && <AlertOctagon className="h-3 w-3" />}
      {severity}
    </span>
  );
}

export function SourceChip({
  source,
}: {
  source: "LOCAL_GINESYS" | "LENSKART_SYNTHETIC" | "UPLOADED";
}) {
  if (source === "LOCAL_GINESYS") {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-700">
        Ginesys Scan
      </span>
    );
  }
  if (source === "UPLOADED") {
    return (
      <span className="inline-flex items-center gap-1 rounded border border-teal-200 bg-teal-50 px-1.5 py-0.5 text-[10px] font-semibold text-teal-700">
        <Sparkles className="h-2.5 w-2.5" />
        Uploaded
      </span>
    );
  }
  return (
    <span className="inline-flex items-center rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[10px] font-medium text-slate-600">
      Track 06 B2B
    </span>
  );
}
