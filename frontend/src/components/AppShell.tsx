"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  CheckCircle2,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  PlayCircle,
  ShieldAlert,
  X,
} from "lucide-react";
import { useApp } from "./AppProvider";
import { TourGuide } from "./PlatformTour";
import { tourHref, tourSteps } from "@/lib/platformTour";
import { LenskartLogo } from "./LenskartLogo";
import { cn } from "@/lib/format";
import { isReleaseEligible } from "@/lib/api";

const NAV_GROUPS = [
  { label: "Work", items: tourSteps.filter((item) => item.group === "Work") },
  { label: "Insights", items: tourSteps.filter((item) => item.group === "Insights") },
  {
    label: "System",
    items: [
      { href: "/demo", label: "Demo", icon: PlayCircle },
      ...tourSteps.filter((item) => item.group === "System"),
    ],
  },
];

// Navigation, Overview and Batch must describe the same selected work queue.
export function useScopedQueue() {
  const { invoices, selectedEntityId, paymentActivity, loadingInvoices } = useApp();
  return useMemo(() => {
    const scoped = loadingInvoices ? [] : invoices.filter(
      (inv) => inv.source !== "LOCAL_GINESYS" &&
        (selectedEntityId === "ALL" || inv.entity_id === selectedEntityId)
    );
    const byId = new Map(scoped.map((inv) => [inv.invoice_id, inv]));
    const ready = scoped.filter(isReleaseEligible);
    return {
      scoped,
      byId,
      ready,
      holds: scoped.filter((inv) => inv.decision === "HOLD"),
      asks: scoped.filter((inv) => inv.decision === "ASK"),
      // Keep archived releases in group history without suggesting a reviewable invoice.
      activity: paymentActivity.filter((item) =>
        byId.has(item.invoice_id) || (selectedEntityId === "ALL" && item.status === "PAYMENT_RELEASED")
      ),
      loading: loadingInvoices,
    };
  }, [invoices, selectedEntityId, paymentActivity, loadingInvoices]);
}

export function AppShell({
  title,
  subtitle,
  headerSlot,
  children,
}: {
  title: string;
  subtitle?: string;
  headerSlot?: React.ReactNode;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { tourStep, hosted, session, authReady, logout, entities, selectedEntityId, setSelectedEntityId, toast } = useApp();
  const { ready, holds, asks } = useScopedQueue();
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const drawer = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (authReady && !session) router.replace("/");
    else if (authReady && hosted && pathname !== "/reconcile") router.replace("/reconcile");
  }, [authReady, session, router, hosted, pathname]);

  useEffect(() => {
    // Close an open modal when switching to desktop so the page does not stay inert.
    const desktop = window.matchMedia("(min-width: 64rem)");
    const onChange = () => {
      if (desktop.matches) drawer.current?.close();
    };
    desktop.addEventListener("change", onChange);
    return () => desktop.removeEventListener("change", onChange);
  }, []);

  if (!authReady || !session || (hosted && pathname !== "/reconcile")) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-[#F5F7FB]">
        <LenskartLogo size="lg" showSubtitle />
      </div>
    );
  }

  const showScope = NAV_GROUPS[0].items.some((item) => pathname === item.href);
  const pending = holds.length + asks.length;
  const counts: Record<string, number> = { "/reconcile": pending, "/batch": ready.length };
  const selectedEntity = entities.find((e) => e.entity_id === selectedEntityId);
  const scopeLabel = selectedEntity?.entity_name ?? "All entities";

  const groups = hosted ? [{ label: "Review", items: NAV_GROUPS[0].items.filter((item) => item.href === "/reconcile") }] : NAV_GROUPS;
  const navigation = (expanded: boolean) => (
    <>
      <nav aria-label="Main navigation" className="min-h-0 flex-1 space-y-4 overflow-y-auto px-2.5 py-4">
        {groups.map((group) => (
          <div key={group.label} className="space-y-1">
            {expanded && (
              <div className="px-3 pb-1 text-[10px] font-semibold uppercase tracking-wider text-white/60">
                {group.label}
              </div>
            )}
            {group.items.map(({ href, label, icon: Icon }) => {
              const active = pathname === href || pathname.startsWith(`${href}/`);
              const destination = tourStep && tourSteps.find((step) => step.href === href);
              const count = counts[href];
              const countLabel = count > 0
                ? `${label} · ${count} ${href === "/batch" ? "awaiting sign-off" : "exceptions"} · ${scopeLabel}`
                : label;
              return (
                <Link
                  key={href}
                  href={destination ? tourHref(destination) : href}
                  replace={!!tourStep}
                  title={countLabel}
                  aria-label={countLabel}
                  aria-current={active ? "page" : undefined}
                  onClick={() => drawer.current?.close()}
                  className={cn(
                    "relative flex min-h-11 items-center gap-3 rounded-xl px-3 py-2 text-[13px] font-medium transition lg:min-h-10",
                    active ? "bg-[#00BAC6] font-bold text-[#000042]" : "text-white/85 hover:bg-white/10 hover:text-white",
                    !expanded && "justify-center px-2"
                  )}
                >
                  <Icon className="h-[17px] w-[17px] shrink-0" />
                  {expanded && <span>{label}</span>}
                  {count > 0 && (
                    <span className={cn(
                      "ml-auto rounded-full px-1.5 py-0.5 text-[10px] font-bold tabular-nums",
                      active ? "bg-[#000042] text-white" : href === "/batch" ? "bg-[#72C7C0] text-[#000042]" : "bg-rose-100 text-rose-900",
                      !expanded && "absolute -right-0.5 -top-0.5 px-1 text-[9px]"
                    )}>
                      {count}
                    </span>
                  )}
                </Link>
              );
            })}
          </div>
        ))}
      </nav>
      <div className="border-t border-white/10 p-3">
        <div className={cn("flex items-center gap-1", expanded ? "justify-between" : "justify-center")}>
          {expanded && (
            <div className="min-w-0">
              <div className="truncate text-xs font-semibold text-white">{session.name}</div>
              <div className="truncate text-[11px] text-[#93DBD5]" title={session.role}>{session.role}</div>
            </div>
          )}
          <button
            onClick={async () => {
              drawer.current?.close();
              await logout();
            }}
            title="Sign out"
            aria-label="Sign out"
            className="rounded-lg p-2 text-white/80 hover:bg-white/10 hover:text-white"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </div>
    </>
  );

  return (
    <div className="flex min-h-screen bg-[#F5F7FB] text-slate-900">
      <a className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-white focus:p-3" href={tourStep ? "#tour-guide" : "#main-content"}>
        Skip to content
      </a>
      <aside className={cn(
        "sticky top-0 hidden h-dvh shrink-0 flex-col bg-[#000042] text-white transition-[width] duration-200 lg:flex no-print",
        sidebarOpen ? "w-56" : "w-[68px]"
      )}>
        <div className={cn("flex h-14 shrink-0 items-center border-b border-white/10 px-4", sidebarOpen ? "justify-between" : "justify-center")}>
          {sidebarOpen && (
            <Link href={tourStep ? tourHref(tourSteps[0]) : "/home"} aria-label="Lenskart Day-Zero Close home">
              <LenskartLogo variant="light" size="sm" showSubtitle />
            </Link>
          )}
          <button
            onClick={() => setSidebarOpen((v) => !v)}
            className="rounded-lg p-2 text-white/75 transition hover:bg-white/10 hover:text-white"
            aria-label={sidebarOpen ? "Collapse menu" : "Expand menu"}
            aria-expanded={sidebarOpen}
          >
            {sidebarOpen ? <PanelLeftClose className="h-4 w-4" /> : <PanelLeftOpen className="h-4 w-4" />}
          </button>
        </div>
        {navigation(sidebarOpen)}
      </aside>

      <dialog
        ref={drawer}
        id="mobile-menu"
        aria-label="Navigation menu"
        className="fixed inset-y-0 left-0 m-0 h-dvh max-h-none w-72 max-w-[90vw] bg-[#000042] text-white shadow-2xl backdrop:bg-[#00002e]/45 no-print"
        onClick={(event) => {
          if (event.target === event.currentTarget) drawer.current?.close();
        }}
      >
        <div className="flex h-full flex-col">
          <div className="flex h-14 shrink-0 items-center justify-between border-b border-white/10 px-4">
            <LenskartLogo variant="light" size="sm" showSubtitle />
            <button
              onClick={() => drawer.current?.close()}
              className="rounded-lg p-2 text-white/90 hover:bg-white/10"
              aria-label="Close menu"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          {navigation(true)}
        </div>
      </dialog>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex min-h-14 flex-wrap items-center justify-between gap-2 border-b border-slate-200 bg-white/95 px-3 py-2 backdrop-blur-sm sm:px-5 lg:px-6 no-print">
          <div className="flex min-w-0 items-center gap-2 sm:gap-3">
            <button
              onClick={() => drawer.current?.showModal()}
              className="rounded-lg border border-slate-200 p-2 text-[#000042] lg:hidden"
              aria-label="Open menu"
              aria-controls="mobile-menu"
              aria-haspopup="dialog"
            >
              <Menu className="h-5 w-5" />
            </button>
            <div className="min-w-0">
              <h1 className="text-[15px] font-bold tracking-tight text-[#000042] lg:text-[17px]">{title}</h1>
              {subtitle && <p className="hidden truncate text-[11px] text-slate-500 xl:block">{subtitle}</p>}
            </div>
            <span
              title="Payments disabled"
              className="shrink-0 rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-medium text-slate-600"
            >
              {hosted ? "Review only" : "Local simulation"}
            </span>
          </div>

          {(showScope || headerSlot) && (
            <div inert={!!tourStep} className="ml-auto flex max-w-full flex-wrap items-center justify-end gap-2">
              {showScope && (
                <select
                  value={selectedEntityId}
                  onChange={(event) => setSelectedEntityId(event.target.value)}
                  title={scopeLabel}
                  className="h-9 max-w-36 truncate rounded-lg border border-slate-200 bg-slate-50 px-2 text-xs font-medium text-[#000042] focus:border-[#00BAC6]"
                  aria-label="Select subsidiary entity"
                >
                  <option value="ALL">All {entities.length} entities</option>
                  {entities.map((e) => (
                    <option key={e.entity_id} value={e.entity_id}>
                      {e.entity_id} · {e.entity_name}
                    </option>
                  ))}
                </select>
              )}
              {headerSlot}
            </div>
          )}
        </header>

        {tourStep && <TourGuide step={tourStep} />}
        <main id="main-content" inert={!!tourStep} tabIndex={-1} className="min-w-0 flex-1 p-3 sm:p-5 lg:p-6 animate-panel">
          {children}
        </main>
      </div>

      {toast && (
        <div
          role={toast.tone === "error" ? "alert" : "status"}
          className={cn(
            "pointer-events-none fixed bottom-5 right-3 z-50 flex max-w-[calc(100%-1.5rem)] items-center gap-2 rounded-xl border px-4 py-3 text-xs font-semibold shadow-xl sm:right-5 sm:max-w-md animate-panel no-print",
            toast.tone === "ok" && "border-emerald-200 bg-emerald-50 text-emerald-800",
            toast.tone === "warn" && "border-amber-200 bg-amber-50 text-amber-900",
            toast.tone === "error" && "border-rose-200 bg-rose-50 text-rose-800"
          )}
        >
          {toast.tone === "ok" ? (
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
          ) : (
            <ShieldAlert className="h-4 w-4 shrink-0" />
          )}
          {toast.message}
        </div>
      )}
    </div>
  );
}
