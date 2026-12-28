"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowRight, Check, Lock, Play, X } from "lucide-react";
import { tourHref, tourSteps, type TourStep } from "@/lib/platformTour";
import { cn } from "@/lib/format";
import { useApp } from "./AppProvider";

export function TourLauncher() {
  const { session } = useApp();
  const router = useRouter();
  return (
    <section aria-labelledby="tour-heading" className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-5 bg-[#000042] p-5 text-white sm:p-7">
        <div className="max-w-xl space-y-2">
          <p className="text-[11px] font-bold uppercase tracking-widest text-[#93DBD5]">Platform tour · {tourSteps.length} tabs</p>
          <h2 id="tour-heading" className="text-2xl font-bold tracking-tight sm:text-3xl">How AP and Finance review invoices</h2>
          <p className="text-sm leading-6 text-slate-200">
            Follow a split invoice from the queue to a hold. See who reviews it, what can enter a batch and how vendor scores guide follow-up.
          </p>
        </div>
        <div className="space-y-2">
          <button type="button" onClick={() => router.push(tourHref(tourSteps[0]))}
            className="inline-flex items-center gap-2 rounded-xl bg-[#00BAC6] px-5 py-3 text-sm font-bold text-[#000042] transition hover:bg-[#72C7C0]">
            <Play size={15} fill="currentColor" /> Start guided tour
          </button>
          <p className="text-xs text-slate-200">Your role · {session?.role === "AP Operator" ? "AP Operator" : "Finance Controller"}</p>
        </div>
      </div>
      <nav aria-label="Start at a tab" className="grid grid-cols-2 gap-px bg-slate-200 lg:grid-cols-4">
        {tourSteps.map((step, i) => (
          <Link key={step.href} href={tourHref(step)} className="group flex flex-col gap-1 bg-white p-4 transition hover:bg-[#E6F9FA] sm:px-5">
            <div className="mb-2 flex items-center justify-between text-[#00737B]">
              <step.icon size={18} />
              <span className="text-xs font-semibold tabular-nums">0{i + 1}</span>
            </div>
            <span className="text-sm font-semibold text-[#000042]">{step.label}</span>
            <span className="text-xs leading-5 text-slate-600">{step.title}</span>
          </Link>
        ))}
      </nav>
      <div className="flex items-start gap-2 border-t border-teal-100 bg-teal-50 px-5 py-3 text-xs leading-5 text-teal-950">
        <Lock size={15} className="mt-0.5 shrink-0" />
        <p><strong>Read-only · Synthetic data · Payments blocked.</strong> The tour leaves your queue untouched. Live model calls and connected services are outside the tour.</p>
      </div>
    </section>
  );
}

export function TourGuide({ step }: { step: TourStep }) {
  const { session } = useApp();
  const router = useRouter();
  const heading = useRef<HTMLHeadingElement>(null);
  const index = tourSteps.indexOf(step);
  const back = tourSteps[index - 1];
  const next = tourSteps[index + 1];
  const operator = session?.role === "AP Operator";

  useEffect(() => {
    window.scrollTo(0, 0);
    heading.current?.focus({ preventScroll: true });
    function exit(event: KeyboardEvent) {
      if (event.key === "Escape" && !document.querySelector("dialog[open]")) router.replace("/demo");
    }
    document.addEventListener("keydown", exit);
    return () => document.removeEventListener("keydown", exit);
  }, [step, router]);

  return (
    <section id="tour-guide" aria-label="Platform tour" className="mx-3 mt-3 overflow-hidden rounded-2xl bg-[#000042] text-white sm:mx-5 sm:mt-5 lg:mx-6">
      <div className="flex h-1 gap-1" aria-hidden="true">
        {tourSteps.map((item, i) => <span key={item.href} className={cn("flex-1", i <= index ? "bg-[#00BAC6]" : "bg-white/20")} />)}
      </div>
      <div className="space-y-3 px-4 py-4 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px] font-semibold">
          <span className="flex items-center gap-2 text-[#93DBD5]"><step.icon size={16} />Step {index + 1} of {tourSteps.length} · {step.label}</span>
          <Link replace href="/demo" className="inline-flex items-center gap-1 py-1 text-white hover:underline"><X size={14} /> Exit tour</Link>
        </div>
        <div className="space-y-1">
          <h2 ref={heading} tabIndex={-1} className="text-lg font-bold tracking-tight focus:outline-none">{step.title}</h2>
          <p className="text-[13px] leading-5 text-slate-100">{step.why}</p>
        </div>
        <div className="grid gap-2 text-xs leading-5 text-slate-100 sm:grid-cols-2 sm:gap-6">
          <p><strong className="text-[#93DBD5]">AP Operator{operator && " (you)"} </strong> · {step.ap}</p>
          <p><strong className="text-[#93DBD5]">Finance Controller{!operator && " (you)"} </strong> · {step.finance}</p>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/20 pt-3">
          <span className="flex items-center gap-1.5 text-[11px] text-slate-200"><Lock size={13} /> Synthetic · Read-only · Payments blocked</span>
          <div className="ml-auto flex items-center gap-2 text-xs font-semibold">
            {back && <Link replace href={tourHref(back)} className="inline-flex items-center gap-1 rounded-lg px-3 py-2.5 hover:bg-white/10"><ArrowLeft size={14} /> Back</Link>}
            <Link replace href={next ? tourHref(next) : "/demo"} className="inline-flex items-center gap-2 rounded-lg bg-[#00BAC6] px-4 py-2.5 font-bold text-[#000042] hover:bg-[#72C7C0]">
              {next ? <>Next · {next.label} <ArrowRight size={15} /></> : <>Finish tour <Check size={15} /></>}
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}
