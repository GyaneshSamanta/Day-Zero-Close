"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Check, FileCheck2, LockKeyhole, ShieldCheck } from "lucide-react";
import { LenskartLogo } from "@/components/LenskartLogo";
import { useApp } from "@/components/AppProvider";

const profiles = [
  { id: "controller", label: "Finance Controller", description: "Review exceptions and sign off on demo batches.", Icon: ShieldCheck },
  { id: "operator", label: "AP Operator", description: "Investigate invoices and request evidence.", Icon: FileCheck2 },
] as const;

export default function LoginPage() {
  const { hosted, session, authReady, openDemo, resumeAfterExpiry } = useApp();
  const [profile, setProfile] = useState<"controller" | "operator">("controller");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const router = useRouter();

  useEffect(() => {
    if (authReady && session) router.replace(hosted ? "/reconcile" : resumeAfterExpiry || "/home");
  }, [authReady, session, router, resumeAfterExpiry, hosted]);

  useEffect(() => {
    if (hosted && new URLSearchParams(window.location.search).get("signin") === "denied") {
      setError("Sign-in or review access could not be verified. Check your role and entity assignment.");
    }
  }, [hosted]);

  if (hosted) return (
    <main className="flex min-h-dvh items-center justify-center bg-slate-50 p-6">
      <section className="w-full max-w-md space-y-5 rounded-2xl border border-slate-200 bg-white p-8 shadow-sm">
        <LenskartLogo />
        <h1 className="text-2xl font-semibold text-[#000042]">Invoice review</h1>
        <p className="text-sm leading-6 text-slate-600">Use your assigned Cognito account. Access is limited to your entities. Payments are disabled.</p>
        {resumeAfterExpiry && <p role="status" className="text-amber-800">Session ended. Sign in again to continue.</p>}
        {error && <p role="alert" className="text-sm text-rose-700">{error}</p>}
        <a href="/api/signin/start" className="block rounded-xl bg-[#000042] py-3 text-center text-sm font-semibold text-white">Sign in with Cognito</a>
      </section>
    </main>
  );

  return (
    <main className="min-h-dvh flex flex-col bg-[#f5f7fb] text-[#000042]">
      <div className="flex items-center justify-between px-5 py-5 sm:px-10">
        <LenskartLogo />
        <span className="flex items-center gap-2 text-xs font-medium text-slate-600">
          <span className="size-2 rounded-full bg-[#00868e]" /> Local demo
        </span>
      </div>
      <div className="flex flex-1 items-center justify-center px-4 pb-16">
        <form className="w-full max-w-[460px] rounded-3xl border border-slate-200 bg-white p-6 sm:p-9 shadow-[0_16px_48px_-24px_#00004230]"
          onSubmit={async (event) => {
            event.preventDefault();
            if (busy || !authReady) return;
            setError("");
            setBusy(true);
            try {
              await openDemo(profile);
            } catch {
              setError("The local demo is unavailable. Start the API with ./run.sh --demo and try again.");
              setBusy(false);
            }
          }}>
          <h1 className="text-[28px] font-bold tracking-tight">Day-Zero Close</h1>
          <p className="mt-2 text-sm leading-6 text-slate-600">Reconcile invoices, investigate differences and review payments across 38 entities.</p>
          {resumeAfterExpiry && <p role="alert" className="mt-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-900">
            Your demo session ended. Choose a role to return. Simulated approvals reset and no action will be retried.
          </p>}
          <fieldset className="mt-7 space-y-3" disabled={busy}>
            <legend className="mb-3 text-xs font-semibold text-slate-700">Choose a demo role</legend>
            {profiles.map(({ id, label, description, Icon }) => (
              <label key={id} className={`flex cursor-pointer items-center gap-3 rounded-xl border p-4 transition focus-within:ring-2 focus-within:ring-teal-600 ${profile === id ? "border-teal-600 bg-[#f0fbfa]" : "border-slate-200 hover:bg-slate-50"}`}>
                <input className="sr-only" type="radio" name="role" value={id} checked={profile === id} onChange={() => setProfile(id)} />
                <Icon className="size-5 shrink-0" />
                <span className="flex-1 text-sm font-semibold">{label}
                  <span className="mt-1 block text-xs font-normal leading-5 text-slate-600">{description}</span>
                </span>
                <span className={`grid size-5 shrink-0 place-items-center rounded-full border ${profile === id ? "border-teal-700 bg-teal-700 text-white" : "border-slate-300"}`}>
                  {profile === id && <Check className="size-3.5" />}
                </span>
              </label>
            ))}
          </fieldset>
          {error && <p role="alert" className="mt-4 text-sm text-rose-800">{error}</p>}
          <button disabled={!authReady || busy} className="mt-6 flex w-full items-center justify-center gap-2 rounded-xl bg-[#000042] py-3 text-sm font-semibold text-white hover:bg-[#1a1a66] disabled:opacity-60">
            {busy ? "Opening…" : "Open workspace"} <ArrowRight className="size-4" />
          </button>
          <p className="mt-4 flex items-center justify-center gap-2 text-center text-xs leading-5 text-slate-500">
            <LockKeyhole className="size-3.5 shrink-0" /> Approvals are simulated. No funds move.
          </p>
        </form>
      </div>
    </main>
  );
}
