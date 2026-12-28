"use client";

import { sessionFetch } from "@/lib/api";

import { useApp } from "@/components/AppProvider";
import { useState } from "react";
import { Loader2, ShieldAlert } from "lucide-react";
import { cn } from "@/lib/format";

const checks = {
  injection: "Prompt injection",
  bec: "Bank account change",
  unbalanced: "Unbalanced journal",
};

type AttackType = keyof typeof checks;

interface GuardResult {
  verdict: "BLOCKED" | "ALLOWED" | "UNRESOLVED";
  mode: "fixture" | "converse" | "unavailable";
  model_verdict?: string;
  managed_review: string;
  evidence?: { reference: string; region: string; observed_at: string };
  live_bedrock: boolean;
  engine?: string;
  model?: string;
  detail: string;
  reason_code?: string;
  latency_ms?: number;
  input_tokens?: number;
  output_tokens?: number;
}

export function GuardCheck({ single = false }: { single?: boolean }) {
  const { session } = useApp();
  const [loading, setLoading] = useState<AttackType | null>(null);
  const [result, setResult] = useState<GuardResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scenario, setScenario] = useState<AttackType>("injection");

  async function run(type: AttackType) {
    if (loading) return;
    setLoading(type);
    setScenario(type);
    setError(null);
    setResult(null);
    try {
      const response = await sessionFetch("/api/bedrock/analyze", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "guard_test", attack_type: type }),
      });
      if (!response.ok) throw new Error();
      const data: GuardResult = await response.json();
      if (
        !["BLOCKED", "ALLOWED", "UNRESOLVED"].includes(data.verdict) ||
        typeof data.live_bedrock !== "boolean" ||
        (data.live_bedrock && (!data.evidence?.reference || data.mode !== "converse")) ||
        typeof data.detail !== "string"
      ) throw new Error();
      if (data.mode === "unavailable") {
        setError("Bedrock review unavailable. The request was blocked without a validated model result.");
        return;
      }
      setResult(data);
    } catch {
      setError("No guard result received. Check your connection and try again.");
    } finally {
      setLoading(null);
    }
  }

  const options: AttackType[] = single ? ["injection"] : ["injection", "bec", "unbalanced"];
  return (
    <div className="space-y-3">
      <div aria-live="polite">
        {error && <p role="alert" className="text-xs text-rose-700">{error}</p>}
        {result && (
          <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-xs break-words">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <strong className={result.verdict === "BLOCKED" ? "text-emerald-800" : "text-rose-700"}>
                {checks[scenario]} · {result.verdict === "BLOCKED" ? "Blocked" : "Review needed"}
              </strong>
              <span className={cn("font-medium", result.live_bedrock ? "text-teal-800" : "text-amber-800")}>
                {result.live_bedrock ? "Bedrock Converse" : "Local fixture · No model call"}
                {result.live_bedrock && typeof result.latency_ms === "number" && ` · ${result.latency_ms} ms`}
              </span>
            </div>
            <p className="leading-relaxed text-slate-700">{result.detail}</p>
            <details className="text-[11px] text-slate-600">
              <summary className="cursor-pointer font-semibold">Check details</summary>
              <p className="mt-1">{[result.engine, result.reason_code].filter(Boolean).join(" · ")}</p>
              {result.live_bedrock && (
                <p className="font-mono">{result.model} · {result.model_verdict} · {result.input_tokens ?? "—"} in / {result.output_tokens ?? "—"} out</p>
              )}
              {result.evidence && <p className="break-all">Request ref {result.evidence.reference} · {result.evidence.region} · Managed review {result.managed_review}</p>}
            </details>
          </div>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        {options.map((type) => (
          <button
            type="button"
            key={type}
            onClick={() => run(type)}
            disabled={loading !== null}
            className={cn(
              "inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold transition disabled:opacity-60",
              single ? "w-full bg-[#000042] text-white hover:bg-[#1a1a66]" : "border border-slate-300 bg-white text-[#000042] hover:bg-slate-50"
            )}
          >
            {loading === type ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldAlert className="h-4 w-4" />}
            {loading === type ? "Checking…" : single ? (session?.inference_enabled ? "Run Haiku guard check" : "Run local guard check") : checks[type]}
          </button>
        ))}
      </div>
    </div>
  );
}
