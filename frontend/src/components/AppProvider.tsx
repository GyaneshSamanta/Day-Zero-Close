"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { tourSteps, type TourStep } from "@/lib/platformTour";
import type {
  AuthSession, CaseReview,
  GroupEntity,
  IntercompanyPair,
  InvoiceRecord,
  PaymentActivityItem,
  PlatformSettings,
  PlatformUser,
  UserRole,
  VendorScorecard,
} from "@/types";
import {
  GROUP_ENTITIES,
  INITIAL_IC_PAIRS,
  INITIAL_PAYMENT_ACTIVITY,
  INITIAL_SETTINGS,
  INITIAL_USERS,
  VENDOR_SCORECARDS,
  SYNTHETIC_INVOICES,
} from "@/lib/mockData";
import { fetchAllInvoices, isReleaseEligible, withCase, workspaceAction } from "@/lib/api";

interface AppContextValue {
  tourStep?: TourStep;
  hosted: boolean;
  session: AuthSession | null;
  authReady: boolean;
  resumeAfterExpiry: string | null;
  openDemo: (profile: "controller" | "operator") => Promise<void>;
  logout: () => Promise<void>;

  invoices: InvoiceRecord[];
  localGinesysCount: number;
  lenskartRealCount: number;
  backendConnected: boolean;
  loadingInvoices: boolean;
  selectedEntityId: string;
  setSelectedEntityId: (id: string) => void;

  vendors: VendorScorecard[];
  entities: GroupEntity[];
  icPairs: IntercompanyPair[];
  icLocked: boolean;
  paymentActivity: PaymentActivityItem[];
  users: PlatformUser[];
  settings: PlatformSettings;
  exceptionSignedOffAt: string | null;
  toast: { message: string; tone: "ok" | "warn" | "error" } | null;
  showToast: (message: string, tone?: "ok" | "warn" | "error") => void;

  releasePayments: (invoiceIds: string[]) => Promise<{ ok: boolean; count: number; error?: string; approvedAt?: string }>;
  confirmHold: (invoiceId: string) => void;
  applyReview: (invoiceId: string, review: CaseReview) => void;
  sendAskQuery: (invoiceId: string, body: string) => void;
  signOffExceptions: () => void;
  eliminateAndLockIC: () => void;
  runReconciliation: () => Promise<void>;
  addUploadedInvoices: (rows: InvoiceRecord[]) => void;
  inviteUser: (user: Omit<PlatformUser, "id" | "last_active">) => void;
  updateUserRole: (userId: string, role: UserRole) => void;
  updateSettings: (patch: Partial<PlatformSettings>) => void;
}

const AppContext = createContext<AppContextValue | null>(null);


export function AppProvider({ children, hosted }: { children: React.ReactNode; hosted: boolean }) {
  const [session, setSession] = useState<AuthSession | null>(null);
  const pathname = usePathname();
  const search = useSearchParams();
  const tourStep = !hosted && session?.auth_method === "DEMO" && search.get("tour") === "platform"
    ? tourSteps.find((step) => step.href === pathname)
    : undefined;
  const [resumeAfterExpiry, setResumeAfterExpiry] = useState<string | null>(null);
  const [authReady, setAuthReady] = useState(false);

  const [invoices, setInvoices] = useState<InvoiceRecord[]>([]);
  const [localGinesysCount, setLocalGinesysCount] = useState(0);
  const [lenskartRealCount, setLenskartRealCount] = useState(0);
  const [backendConnected, setBackendConnected] = useState(false);
  // A direct tour link needs a session, but no personal queue or local scans.
  // Keep an already loaded workspace intact across the entire walk.
  const loadWorkspace = !tourStep || backendConnected;
  const [loadingInvoices, setLoadingInvoices] = useState(true);
  const [selectedEntityId, setSelectedEntityId] = useState("ALL");

  const [entities, setEntities] = useState<GroupEntity[]>(GROUP_ENTITIES);
  const [icPairs, setIcPairs] = useState<IntercompanyPair[]>(INITIAL_IC_PAIRS);
  const [icLocked, setIcLocked] = useState(false);
  const [paymentActivity, setPaymentActivity] =
    useState<PaymentActivityItem[]>(INITIAL_PAYMENT_ACTIVITY);
  const [users, setUsers] = useState<PlatformUser[]>(INITIAL_USERS);
  const [settings, setSettings] = useState<PlatformSettings>(INITIAL_SETTINGS);
  const [exceptionSignedOffAt, setExceptionSignedOffAt] = useState<string | null>(null);
  const uploadUrls = useRef<string[]>([]);
  const [toast, setToast] = useState<{ message: string; tone: "ok" | "warn" | "error" } | null>(
    null
  );

  const showToast = useCallback(
    (message: string, tone: "ok" | "warn" | "error" = "ok") => {
      setToast({ message, tone });
      setTimeout(() => {
        setToast((cur) => (cur?.message === message ? null : cur));
      }, 4200);
    },
    []
  );

  useEffect(() => {
    let active = true;
    const expired = () => {
      // Re-open only an internal review page, never retry the action that failed.
      const path = window.location.pathname;
      if (path !== "/" && /^\/[a-z]+$/.test(path)) setResumeAfterExpiry(path + window.location.search);
      setSession(null);
    };
    window.addEventListener("dzc:expired", expired);
    workspaceAction<AuthSession | { anonymous: true }>("session")
      .then((user) => { if (active && !("anonymous" in user) && user.auth_method === (hosted ? "SSO" : "DEMO")) setSession(user); })
      .catch(() => { if (active) setSession(null); })
      .finally(() => { if (active) setAuthReady(true); });
    return () => {
      active = false;
      window.removeEventListener("dzc:expired", expired);
    };
  }, [hosted]);

  useEffect(() => {
    if (!session) {
      uploadUrls.current.forEach((url) => URL.revokeObjectURL(url));
      uploadUrls.current = [];
      setInvoices([]);
      setSelectedEntityId("ALL");
      setPaymentActivity(INITIAL_PAYMENT_ACTIVITY);
      setBackendConnected(false);
      setLenskartRealCount(0);
      setLocalGinesysCount(0);
      setEntities(GROUP_ENTITIES);
      setIcPairs(INITIAL_IC_PAIRS);
      setIcLocked(false);
      setUsers(INITIAL_USERS);
      setSettings(INITIAL_SETTINGS);
      setExceptionSignedOffAt(null);
      setToast(null);
      return;
    }
    if (!loadWorkspace) return;
    let active = true;
    setLoadingInvoices(true);
    fetchAllInvoices(hosted)
      .then((data) => {
        if (!active) return;
        setInvoices(data.invoices);
        setLocalGinesysCount(data.localGinesysCount);
        setLenskartRealCount(data.lenskartRealCount);
        setBackendConnected(data.backendConnected);
        const approved = data.invoices.filter((inv) => inv.decision === "PAYMENT_RELEASED");
        const open = new Set(data.invoices.filter((inv) => inv.decision !== "PAYMENT_RELEASED").map((inv) => inv.invoice_id));
        setPaymentActivity([
          ...approved.map((inv) => ({
            id: `demo-${inv.invoice_id}`, invoice_id: inv.invoice_id, invoice_number: inv.invoice_number,
            vendor_name: inv.vendor_name, entity_name: inv.entity_name, amount_inr: inv.inr_equivalent,
            status: "PAYMENT_RELEASED" as const, approver: inv.released_by, timestamp: inv.released_at || "",
            channel: inv.currency === "INR" ? ("RTGS" as const) : ("SWIFT" as const),
          })),
          ...INITIAL_PAYMENT_ACTIVITY.filter((item) => item.status === "PAYMENT_RELEASED" || open.has(item.invoice_id)),
        ]);
      })
      .catch(() => { if (active) showToast("Could not load the queue. Check the API and refresh.", "error"); })
      .finally(() => { if (active) setLoadingInvoices(false); });
    return () => { active = false; };
  }, [session, showToast, hosted, loadWorkspace]);

  const openDemo = useCallback(async (profile: "controller" | "operator") => {
    if (hosted) throw new Error("Use Cognito sign-in.");
    const user = await workspaceAction<AuthSession>("login", { profile });
    setLoadingInvoices(true);
    setSession(user);
  }, [hosted]);

  const logout = useCallback(async () => {
    try {
      const result = await workspaceAction<{ logout?: string }>("logout", {});
      if (hosted && result.logout) window.location.assign(result.logout);
      setResumeAfterExpiry(null);
      setSession(null);
    } catch {
      showToast("Unable to end the session. Check the API and try again.", "error");
    }
  }, [showToast, hosted]);

  const releasePayments = useCallback(
    async (invoiceIds: string[]) => {
      if (!session?.can_release_payments) {
        showToast("RBAC Blocked: Your role cannot release payments.", "error");
        return { ok: false, count: 0, error: "Insufficient role permissions" };
      }
      const eligible = invoices.filter(
        (i) =>
          invoiceIds.includes(i.invoice_id) &&
          isReleaseEligible(i)
      );
      if (eligible.length === 0 || eligible.length !== invoiceIds.length) {
        showToast("No Guard-ALLOW invoices selected for release.", "warn");
        return { ok: false, count: 0, error: "None eligible" };
      }
      const idSet = new Set(eligible.map((i) => i.invoice_id));
      let approval: { approved_at: string; count: number; simulation: boolean };
      try {
        approval = await workspaceAction("approve", {
          invoice_ids: invoiceIds,
          acknowledged: true,
          total_paise: eligible.reduce((sum, i) => sum + Math.round(i.inr_equivalent * 100), 0),
        });
        if (!approval.simulation || approval.count !== eligible.length) throw new Error("Approval could not be confirmed.");
      } catch (error) {
        const reason = error instanceof Error ? error.message : "Approval unavailable.";
        showToast(reason, "error");
        return { ok: false, count: 0, error: reason };
      }
      const stamp = new Date(approval.approved_at).toLocaleString("en-IN");
      const approverLabel = `${session.name} (${session.role.split(" (")[0]})`;

      setInvoices((prev) =>
        prev.map((inv) =>
          idSet.has(inv.invoice_id)
            ? {
                ...inv,
                decision: "PAYMENT_RELEASED",
                released_at: stamp,
                released_by: approverLabel,
              }
            : inv
        )
      );

      setPaymentActivity((prev) => [
        ...eligible.map((inv) => ({
          id: `PA-${Date.now()}-${inv.invoice_id}`,
          invoice_id: inv.invoice_id,
          invoice_number: inv.invoice_number,
          vendor_name: inv.vendor_name,
          entity_name: inv.entity_name,
          amount_inr: inv.inr_equivalent,
          status: "PAYMENT_RELEASED" as const,
          approver: approverLabel,
          timestamp: stamp,
          channel: inv.currency === "INR" ? ("RTGS" as const) : ("SWIFT" as const),
        })),
        ...prev.filter((p) => !idSet.has(p.invoice_id) || p.status === "PAYMENT_RELEASED"),
      ]);

      showToast(
        `Approved ${eligible.length} demo item${eligible.length > 1 ? "s" : ""}. No money moved.`,
        "ok"
      );
      return { ok: true, count: eligible.length, approvedAt: approval.approved_at };
    },
    [invoices, session, showToast]
  );

  const confirmHold = useCallback(
    (invoiceId: string) => {
      setInvoices((prev) =>
        prev.map((i) => (i.invoice_id === invoiceId ? { ...i, hold_confirmed: true } : i))
      );
      showToast(`Hold confirmed for ${invoiceId}.`, "warn");
    },
    [showToast]
  );

  const sendAskQuery = useCallback(
    (invoiceId: string, body: string) => {
      setInvoices((prev) =>
        prev.map((i) =>
          i.invoice_id === invoiceId
            ? {
                ...i,
                drafted_email: body,
                email_thread: [
                  ...i.email_thread,
                  {
                    id: `em-${Date.now()}`,
                    from: session?.email || "ap@lenskart.com",
                    to: "vendor-support@partner.example",
                    date: new Date().toLocaleString("en-IN"),
                    subject: `Clarification Required — ${i.invoice_number}`,
                    body,
                  },
                ],
              }
            : i
        )
      );
      showToast(`Query recorded in the demo. ${invoiceId} stays locked.`, "ok");
    },
    [session, showToast]
  );

  const signOffExceptions = useCallback(() => {
    const stamp = new Date().toLocaleString("en-IN");
    setExceptionSignedOffAt(stamp);
    setInvoices((prev) =>
      prev.map((i) =>
        i.decision === "HOLD" || i.decision === "ASK" ? { ...i, signed_off: true } : i
      )
    );
    showToast(`Exception Register signed off by ${session?.name || "Finance Lead"}.`, "ok");
  }, [session, showToast]);

  const eliminateAndLockIC = useCallback(() => {
    if (!session?.can_lock_close) {
      showToast("RBAC Blocked: Only Group CFO / Controller can lock close.", "error");
      return;
    }
    setIcPairs((prev) =>
      prev.map((p) => ({ ...p, diff_inr: 0, status: "ELIMINATED" }))
    );
    setEntities((prev) => prev.map((e) => ({ ...e, status: "LOCKED", tb_diff_inr: 0 })));
    setIcLocked(true);
    showToast("IC eliminations posted! Net IC = ₹0.00 · Day-1 Period LOCKED.", "ok");
  }, [session, showToast]);

  const runReconciliation = useCallback(async () => {
    showToast("Checking the 1 Dec sales sample…");
    try {
      const result = await workspaceAction<{
        total_checked: number; clean_count: number; hold_count: number; ask_count: number;
      }>("reconcile", {});
      showToast(`1 Dec sales sample · ${result.total_checked} checked · ${result.clean_count} clean · ${result.hold_count} held · ${result.ask_count} missing evidence`);
    } catch {
      showToast("Reconciliation unavailable. Check the local API and sales pack.", "error");
    }
  }, [showToast]);

  const addUploadedInvoices = useCallback(
    (rows: InvoiceRecord[]) => {
      uploadUrls.current.push(...rows.flatMap((row) => row.image_urls));
      setInvoices((prev) => [...rows, ...prev]);
      const held = rows.filter((row) => row.decision === "HOLD").length;
      showToast(`Added for review · ${rows.length} checked · ${held} held`, held ? "warn" : "ok");
    },
    [showToast]
  );

  const inviteUser = useCallback(
    (u: Omit<PlatformUser, "id" | "last_active">) => {
      setUsers((prev) => [
        { ...u, id: `USR-${prev.length + 10}`, last_active: "Invited just now" },
        ...prev,
      ]);
      showToast(`Demo invitation recorded for ${u.email}.`, "ok");
    },
    [showToast]
  );

  const updateUserRole = useCallback(
    (userId: string, role: UserRole) => {
      const canPay = role === "Group CFO (Owner)" || role === "Finance Controller (Manager)";
      setUsers((prev) =>
        prev.map((u) =>
          u.id === userId
            ? {
                ...u,
                role,
                can_release_payments: canPay,
                can_lock_close: canPay,
              }
            : u
        )
      );
      showToast(`Updated role permissions to ${role}.`, "ok");
    },
    [showToast]
  );

  const updateSettings = useCallback(
    (patch: Partial<PlatformSettings>) => {
      setSettings((prev) => ({ ...prev, ...patch, hitl_gate_locked: true }));
      showToast("Settings saved (HITL Payment Gate remains locked ON).", "ok");
    },
    [showToast]
  );

  // Merge vendor scorecards dynamically if local Ginesys invoices have pending items
  const vendors = useMemo(() => {
    const base = [...VENDOR_SCORECARDS];
    const ginInvs = invoices.filter((i) => i.source === "LOCAL_GINESYS");
    if (ginInvs.length > 0) {
      const ginMap = new Map<string, InvoiceRecord[]>();
      ginInvs.forEach((i) => {
        const list = ginMap.get(i.vendor_name) || [];
        list.push(i);
        ginMap.set(i.vendor_name, list);
      });
      // Add top 3 local Ginesys test vendors into the dropdown for real testing
      Array.from(ginMap.entries())
        .slice(0, 3)
        .forEach(([vname, list], idx) => {
          const holds = list.filter((i) => i.decision === "HOLD" || i.decision === "ASK").length;
          const baseScore = holds > 0 ? 74.5 - idx * 4 : 91.2 - idx * 1.5;
          base.push({
            vendor_id: list[0].vendor_id,
            vendor_name: `${vname} [Ginesys Test]`,
            category: "Apparel / Test Scan",
            region: "India",
            primary_entity: "Ginesys Local Fixture",
            performance_score: Math.round(baseScore * 10) / 10,
            tier: baseScore >= 90 ? "Preferred" : baseScore >= 75 ? "Watchlist" : "Flagged",
            invoices_pending: list.filter((i) => i.decision !== "PAYMENT_RELEASED").length,
            invoices_reconciled: 12 + idx * 5,
            total_spend_inr: list.reduce((a, i) => a + i.inr_equivalent, 0) * 6,
            three_way_match_pct: holds > 0 ? 78.4 : 94.8,
            tax_compliance_pct: holds > 0 ? 88.2 : 97.5,
            price_variance_count: holds,
            duplicate_fraud_count: 0,
            avg_ocr_confidence: list[0].ocr_min_confidence ?? 0,
            dispute_resolution_days: holds > 0 ? 3.8 : 1.1,
            issue_summary:
              holds > 0
                ? "Local Ginesys test invoice flagged with simulated variance/hold for QA."
                : "Clean local Ginesys test scan — zero discrepancies.",
            quarterly_series: [
              { quarter: "Q1", score: baseScore - 3, group_avg: 84.2, match_rate: 84, tax_accuracy: 92, invoices_reconciled: 3, issues_flagged: holds },
              { quarter: "Q2", score: baseScore - 1.5, group_avg: 85.8, match_rate: 87, tax_accuracy: 94, invoices_reconciled: 4, issues_flagged: 0 },
              { quarter: "Q3", score: baseScore - 0.5, group_avg: 87.1, match_rate: 89, tax_accuracy: 95, invoices_reconciled: 3, issues_flagged: holds },
              { quarter: "Q4", score: baseScore, group_avg: 88.6, match_rate: holds > 0 ? 78.4 : 94.8, tax_accuracy: 97, invoices_reconciled: 4, issues_flagged: holds },
            ],
          });
        });
    }
    return base;
  }, [invoices]);

  const value: AppContextValue = {
    hosted,
    session,
    authReady,
    resumeAfterExpiry,
    openDemo,
    logout,
    invoices,
    localGinesysCount,
    lenskartRealCount,
    backendConnected,
    loadingInvoices,
    selectedEntityId,
    setSelectedEntityId,
    vendors,
    entities: hosted ? entities.filter((e) => session?.entity_ids?.includes(e.entity_id)) : entities,
    icPairs,
    icLocked,
    paymentActivity,
    users,
    settings,
    exceptionSignedOffAt,
    toast,
    showToast,
    releasePayments,
    confirmHold,
    applyReview: (id, review) => setInvoices((rows) => rows.map((row) => row.invoice_id === id ? withCase(row, review) : row)),
    sendAskQuery,
    signOffExceptions,
    eliminateAndLockIC,
    runReconciliation,
    addUploadedInvoices,
    inviteUser,
    updateUserRole,
    updateSettings,
  };

  // Project the built-in examples only. Never replace the signed-in role or write
  // samples, simulated decisions or scope changes into the user's working state.
  const view = tourStep ? {
    ...value, tourStep, invoices: SYNTHETIC_INVOICES, vendors: VENDOR_SCORECARDS,
    selectedEntityId: "ALL", entities: GROUP_ENTITIES, loadingInvoices: false,
    localGinesysCount: 0, lenskartRealCount: 0, backendConnected: false,
    paymentActivity: INITIAL_PAYMENT_ACTIVITY, icPairs: INITIAL_IC_PAIRS, icLocked: false,
    users: INITIAL_USERS, settings: INITIAL_SETTINGS, exceptionSignedOffAt: null, toast: null,
  } : value;
  return <AppContext.Provider value={view}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used inside AppProvider");
  return ctx;
}
