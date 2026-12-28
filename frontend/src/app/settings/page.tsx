"use client";

import { sessionFetch, workspaceAction } from "@/lib/api";

import { useEffect, useState } from "react";
import { ChevronDown, Lock, Save } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useApp } from "@/components/AppProvider";
import { cn } from "@/lib/format";

const tabs = ["Controls", "AI Models", "Integrations"] as const;

interface ModelResult {
  model_id: string;
  display: string;
  ok: string;
  mean_latency_s: number;
  cost_per_inv_inr: number;
  injection_accuracy_pct: number;
  json_valid_pct: number;
  risk_flag_accuracy_pct: number;
  cases?: { error?: string | null }[];
}

interface ModelReport {
  generated_at: string;
  aws_region: string;
  bedrock_live_benchmark: ModelResult[];
}

function ModelResults() {
  const [report, setReport] = useState<ModelReport | null>();
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setReport(undefined);
    sessionFetch("/api/evals/report", { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const { report } = await response.json();
        if (!Array.isArray(report?.bedrock_live_benchmark) || !report.bedrock_live_benchmark.length) throw new Error();
        if (!controller.signal.aborted) setReport(report);
      })
      .catch(() => {
        if (!controller.signal.aborted) setReport(null);
      });
    return () => controller.abort();
  }, [attempt]);

  if (report === undefined) return <p role="status" className="text-xs text-slate-600">Loading saved results…</p>;
  if (!report) return (
    <div role="status" className="rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-700">
      The saved Bedrock report is unavailable.
      <button className="ml-3 font-semibold text-teal-800 underline" onClick={() => setAttempt((n) => n + 1)}>Retry</button>
    </div>
  );

  return (
    <section className="rounded-2xl border border-slate-200 bg-white text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-4 py-3.5">
        <h2 className="text-sm font-semibold text-[#000042]">Saved Bedrock evaluation</h2>
        <div className="text-slate-600">
          {report.aws_region} · <time dateTime={report.generated_at}>{new Date(report.generated_at).toLocaleString("en-IN", {
            day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata",
          })} IST</time>
        </div>
      </div>
      <div className="divide-y divide-slate-100">
        {report.bedrock_live_benchmark.map((model) => {
          const noResponse = model.ok.startsWith("0/");
          const pending = noResponse && model.cases?.some((row) => row.error?.toLowerCase().includes("marketplace"));
          return (
            <details key={model.model_id} name="model-details" className="group px-4">
              <summary className="flex cursor-pointer list-none items-center gap-2 py-3.5">
                <span className="flex flex-1 flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[#000042]">{model.display.replace(" (Bedrock)", "")}</span>
                  <span className="flex flex-wrap items-center gap-2 tabular-nums">
                    {noResponse ? (
                      <span className="text-amber-800">{pending ? "Marketplace access pending" : "No valid result"}</span>
                    ) : (
                      <span className="text-slate-600">
                        {model.mean_latency_s.toFixed(2)}s avg · ≈ ₹{model.cost_per_inv_inr.toFixed(2)} / invoice
                      </span>
                    )}
                    <span className={cn("rounded-full px-2 py-1 text-[11px] font-semibold",
                      model.json_valid_pct === 100 ? "bg-emerald-50 text-emerald-800" : "bg-amber-50 text-amber-900"
                    )}>
                      {model.ok} valid responses
                    </span>
                  </span>
                </span>
                <ChevronDown className="size-4 shrink-0 text-slate-500 group-open:rotate-180" />
              </summary>
              <div className="space-y-1.5 pb-4 text-slate-600">
                <code className="break-all text-[11px]">{model.model_id}</code>
                {noResponse ? (
                  <p>Accuracy and cost estimates require a successful response.</p>
                ) : (
                  <p>Risk flag accuracy {model.risk_flag_accuracy_pct}% · Injection flag accuracy {model.injection_accuracy_pct}%</p>
                )}
              </div>
            </details>
          );
        })}
      </div>
      <p className="border-t border-slate-100 px-4 py-3 text-[11px] leading-5 text-slate-600">
        Counts show valid responses to text samples. Expand a model to see how accurately it flagged risks.
      </p>
    </section>
  );
}

const fieldStyle = "mt-2 min-h-10 w-full min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm font-semibold text-[#000042] tabular-nums focus:border-teal-600 focus:bg-white";

export default function SettingsPage() {
  const { settings, updateSettings } = useApp();
  const [tab, setTab] = useState<(typeof tabs)[number]>("Controls");
  const [conf, setConf] = useState(settings.confidence_threshold);
  const [reconTol, setReconTol] = useState(String(settings.recon_tolerance_inr));
  const [poTol, setPoTol] = useState(String(settings.po_price_variance_pct));
  const [guardrails, setGuardrails] = useState(settings.guardrails_enabled);
  const [fallback, setFallback] = useState(settings.bedrock_fallback_provider);

  const valid = reconTol !== "" && Number(reconTol) >= 0 && Number(reconTol) <= 50 &&
    poTol !== "" && Number(poTol) >= 0 && Number(poTol) <= 10;
  const dirty = !valid || conf !== settings.confidence_threshold ||
    Number(reconTol) !== settings.recon_tolerance_inr ||
    Number(poTol) !== settings.po_price_variance_pct ||
    guardrails !== settings.guardrails_enabled ||
    fallback !== settings.bedrock_fallback_provider;

  function save() {
    if (!valid || !dirty) return;
    updateSettings({
      confidence_threshold: conf,
      recon_tolerance_inr: Number(reconTol),
      po_price_variance_pct: Number(poTol),
      guardrails_enabled: guardrails,
      bedrock_fallback_provider: fallback,
    });
  }

  return (
    <AppShell
      title="Settings"
      headerSlot={dirty && (
        <button
          onClick={save}
          disabled={!valid}
          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#00BAC6] px-3 text-xs font-bold text-[#000042] hover:bg-[#00a6b1] disabled:bg-slate-100 disabled:text-slate-500"
        >
          <Save className="size-3.5" /> Save draft
        </button>
      )}
    >
      <div className="max-w-4xl space-y-5">
        <div className="flex items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white p-4">
          <p className="flex items-center gap-2 text-sm font-semibold text-[#000042]">
            <Lock className="size-4 shrink-0 text-teal-700" /> Manual payment release
          </p>
          <span className="shrink-0 rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-[11px] font-semibold text-emerald-800">
            Always on
          </span>
        </div>
        <div role="group" aria-label="Settings sections" className="inline-flex max-w-full rounded-xl border border-slate-200 bg-white p-1 text-xs font-semibold">
          {tabs.map((label) => (
            <button
              key={label}
              onClick={() => setTab(label)}
              aria-pressed={tab === label}
              className={cn("min-h-9 rounded-lg px-3 transition sm:px-4",
                tab === label ? "bg-[#000042] text-white" : "text-slate-600 hover:bg-slate-50"
              )}
            >
              {label}
            </button>
          ))}
        </div>
        {!valid && (
          <p role="alert" className="text-xs text-rose-800">
            In Controls, use ₹0–50 for match tolerance and 0–10% for price variance.
          </p>
        )}

        {tab === "Controls" && (
          <section className="space-y-3">
            <h2 className="text-sm font-semibold text-[#000042]">Draft matching rules</h2>
            <div className="grid grid-cols-1 gap-3 text-xs font-semibold text-[#000042] md:grid-cols-3">
              <label className="rounded-2xl border border-slate-200 bg-white p-4">
                <span className="flex items-center justify-between gap-2">
                  Minimum confidence
                  <span className="text-sm text-teal-800 tabular-nums">{Math.round(conf * 100)}%</span>
                </span>
                <input
                  type="range" min={0.6} max={0.95} step={0.01} value={conf}
                  aria-valuetext={Math.round(conf * 100) + "%"}
                  onChange={(e) => setConf(e.target.valueAsNumber)}
                  className="mt-2 h-10 w-full accent-teal-700"
                />
              </label>
              <label className="rounded-2xl border border-slate-200 bg-white p-4">
                Match tolerance (₹)
                <input
                  type="number" min={0} max={50} step="any" required value={reconTol}
                  onChange={(e) => setReconTol(e.target.value)} className={fieldStyle}
                />
              </label>
              <label className="rounded-2xl border border-slate-200 bg-white p-4">
                Hold if price variance exceeds (%)
                <input
                  type="number" min={0} max={10} step="any" required value={poTol}
                  onChange={(e) => setPoTol(e.target.value)} className={fieldStyle}
                />
              </label>
            </div>
          </section>
        )}

        {tab === "AI Models" && (
          <div className="space-y-4">
            <ModelResults />
            <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 text-xs text-[#000042]">
              <h2 className="text-sm font-semibold">Draft model preferences</h2>
              <div className="flex flex-wrap items-center justify-between gap-4">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={guardrails} onChange={(e) => setGuardrails(e.target.checked)} className="size-4 accent-teal-700" />
                  Request managed Bedrock Guardrails
                </label>
                <label className="font-medium">
                  Proposed fallback
                  <select value={fallback} onChange={(e) => setFallback(e.target.value as typeof fallback)} className={fieldStyle}>
                    <option value="gemini-2.5-flash">Gemini 2.5 Flash</option>
                    <option value="mistral-ocr">Mistral OCR</option>
                    <option value="none">Bedrock only</option>
                  </select>
                </label>
              </div>
            </section>
          </div>
        )}

        {tab !== "Integrations" ? (
          <p className="text-xs leading-5 text-slate-600">Drafts last until you refresh or sign out. The API keeps its existing rules.</p>
        ) : (
          <Integrations />
        )}
      </div>
    </AppShell>
  );
}

type IntegrationReport = {
  services: { key: string; name: string; state: string; detail: string }[];
  observations: { model: string; reference: string; observed_at: string }[];
  iam_config_present: boolean;
};

function Integrations() {
  const { lenskartRealCount, session } = useApp();
  const [data, setData] = useState<IntegrationReport | null>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let current = true;
    setData(undefined);
    workspaceAction<IntegrationReport>("integrations")
      .then((value) => { if (current) setData(value); })
      .catch(() => { if (current) setData(null); });
    return () => { current = false; };
  }, [attempt]);
  return (
    <section className="rounded-2xl border border-slate-200 bg-white text-xs">
      <div className="flex items-center justify-between gap-3 border-b border-slate-100 p-4">
        <div>
          <h2 className="text-sm font-semibold text-[#000042]">Application connections</h2>
          <p className="mt-1 text-slate-600">Local demo · {lenskartRealCount} sales invoices · Live inference {session?.inference_enabled ? "enabled" : "off"}</p>
        </div>
        <button onClick={() => setAttempt((n) => n + 1)} className="font-semibold text-teal-800">Refresh</button>
      </div>
      {!data ? <p role="status" className="p-4">{data === undefined ? "Checking local API…" : "Connection status unavailable."}</p> :
        <div className="divide-y divide-slate-100">
          {!data.iam_config_present && <p className="bg-amber-50 p-4 text-amber-900">No application IAM configuration detected. Refresh checks this API only.</p>}
          {data.services.map((row) => (
            <details key={row.key} className="px-4">
              <summary className="cursor-pointer py-3 font-semibold text-[#000042]">
                <span className="float-right font-medium text-slate-600">{row.state}</span>{row.name}
              </summary>
              <p className="pb-3 text-slate-600">{row.detail}</p>
              {row.key === "bedrock" && data.observations.map((obs) =>
                <p key={obs.reference} className="break-all pb-3 text-slate-600">{obs.model} · {obs.observed_at} · {obs.reference}</p>)}
            </details>
          ))}
        </div>}
    </section>
  );
}
