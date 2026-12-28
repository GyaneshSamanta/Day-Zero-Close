"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { CheckCircle2, Layers, UserPlus, X } from "lucide-react";
import { AppShell } from "@/components/AppShell";
import { useApp } from "@/components/AppProvider";
import type { PlatformUser, UserRole } from "@/types";
import { cn } from "@/lib/format";

const rolePolicy: Record<UserRole, {
  level: PlatformUser["level"];
  scope: string;
  release: boolean;
  description: string;
}> = {
  "Platform Admin": { level: "Platform", scope: "All tenants", release: false, description: "Manage tenants, billing and platform audit logs." },
  "IT Admin": { level: "Tenant", scope: "All entities", release: false, description: "Manage identity, directory access and integrations." },
  "Group CFO (Owner)": { level: "Tenant", scope: "All entities", release: true, description: "Approve batches, oversee eliminations and lock periods." },
  "Finance Controller (Manager)": { level: "Entity", scope: "Assigned entities", release: true, description: "Sign off on exceptions and approve verified batches." },
  "AP Operator": { level: "Entity", scope: "Assigned entities", release: false, description: "Review matches, upload invoices and request evidence." },
  "Group Auditor (Viewer)": { level: "Tenant", scope: "Read-only", release: false, description: "Inspect traces, exceptions and quarterly reports." },
  "ERP API User": { level: "Platform", scope: "Service identity", release: false, description: "Sync invoices, purchase orders and receipts." },
};

const roles = Object.keys(rolePolicy) as UserRole[];
const fieldStyle = "mt-1.5 block min-h-10 w-full min-w-0 rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 font-normal text-slate-900 focus:border-teal-600 focus:bg-white";
const directoryColumns = "lg:grid lg:grid-cols-[1.2fr_minmax(13.5rem,1.1fr)_0.95fr_0.75fr_0.45fr] lg:items-center lg:gap-4";

function RoleOptions() {
  return roles.map((role) => <option key={role} value={role}>{role}</option>);
}

function InviteForm({ close }: { close: () => void }) {
  const { users, inviteUser } = useApp();
  const [role, setRole] = useState<UserRole>("AP Operator");
  const [error, setError] = useState("");
  const policy = rolePolicy[role];

  function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const name = String(fields.get("name")).trim();
    const email = String(fields.get("email")).trim().toLowerCase();
    const scope = String(fields.get("scope")).trim();
    if (!name || !email || !scope) {
      setError("Enter a name, email and scope.");
      return;
    }
    if (users.some((user) => user.email.toLowerCase() === email)) {
      setError("That email is already in the sample directory.");
      return;
    }
    inviteUser({
      name, email, role, level: policy.level, entity_scope: scope, sso_enabled: false,
      can_release_payments: policy.release, can_lock_close: policy.release, status: "Invited",
    });
    close();
  }

  return (
    <form onSubmit={invite} onChange={() => setError("")} className="space-y-4 p-5 text-xs font-semibold text-[#000042]">
      <p className="font-normal leading-5 text-slate-600">Invitations stay in this demo. No email is sent.</p>
      <label className="block">
        Full name
        <input required name="name" maxLength={80} placeholder="Siddharth Rao" className={fieldStyle} />
      </label>
      <label className="block">
        Work email
        <input required name="email" type="email" maxLength={254} placeholder="siddharth@example.com" className={fieldStyle} />
      </label>
      <label className="block">
        Role
        <select value={role} onChange={(event) => setRole(event.target.value as UserRole)} className={fieldStyle}>
          <RoleOptions />
        </select>
      </label>
      <label className="block">
        Scope
        <input key={role} required name="scope" maxLength={100} defaultValue={policy.scope} className={fieldStyle} />
      </label>
      {error && <p role="alert" className="text-rose-800">{error}</p>}
      <div className="flex flex-wrap justify-end gap-2 pt-1">
        <button type="button" onClick={close} className="rounded-lg border border-slate-200 px-4 py-2.5 text-slate-700 hover:bg-slate-50">Cancel</button>
        <button type="submit" className="rounded-lg bg-[#000042] px-4 py-2.5 text-white hover:bg-[#1a1a66]">Record demo invite</button>
      </div>
    </form>
  );
}

function AccessGuide({ showRoles }: { showRoles: boolean }) {
  const { entities } = useApp();
  return (
    <div className="p-5 text-xs">
      <p className="mb-4 leading-5 text-slate-600">The demo offers two sign-in roles. Only the Finance Controller can approve a simulated batch.</p>
      {showRoles ? (
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200">
          {roles.map((role) => {
            const policy = rolePolicy[role];
            return (
              <li key={role} className="space-y-1 p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="font-bold text-[#000042]">{role}</h3>
                  <span className={cn("shrink-0 rounded-full px-2 py-1 text-[10px] font-semibold",
                    policy.release ? "bg-emerald-50 text-emerald-800" : "bg-slate-100 text-slate-600"
                  )}>{policy.release ? "Can release" : "No release"}</span>
                </div>
                <div className="text-[11px] text-slate-500">{policy.level} · {policy.scope}</div>
                <p className="leading-5 text-slate-700">{policy.description}</p>
              </li>
            );
          })}
        </ul>
      ) : (
        <ol className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {[
            ["Platform", "Platform administrators manage tenants and billing."],
            ["Group", "IT manages identities. Finance owns payment approval."],
            ["Entities", entities.length + " sample entities separate the review queues."],
            ["Workspaces", "Operators review evidence. Controllers sign off in Batch Approve."],
          ].map(([title, text], index) => (
            <li key={title} className="space-y-1 rounded-xl border border-slate-200 bg-slate-50 p-4">
              <h3 className="text-sm font-semibold text-[#000042]">
                <span className="mr-2 text-teal-700">0{index + 1}</span>{title}
              </h3>
              <p className="leading-5 text-slate-700">{text}</p>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

type Panel = "Invite User" | "How access works" | "Sample roles";

export default function ManageUsersPage() {
  const { users, updateUserRole } = useApp();
  const [panel, setPanel] = useState<Panel | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (panel) dialog.current?.showModal();
  }, [panel]);
  function close() {
    dialog.current?.close();
  }

  return (
    <AppShell
      title="Users"
      headerSlot={
        <button
          onClick={() => setPanel("Invite User")}
          aria-haspopup="dialog"
          className="inline-flex min-h-9 items-center gap-1.5 rounded-lg bg-[#00BAC6] px-3 text-xs font-bold text-[#000042] transition hover:bg-[#00a6b1]"
        >
          <UserPlus className="size-3.5" /> Invite User
        </button>
      }
    >
      <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 px-4 py-3 sm:px-5">
          <div>
            <h2 className="text-sm font-bold text-[#000042] tabular-nums">Sample directory ({users.length})</h2>
            <p className="mt-1 text-xs leading-5 text-slate-600">Edits reset on refresh and leave your signed-in role unchanged.</p>
          </div>
          <div className="flex flex-wrap gap-2 text-xs font-semibold text-slate-700">
            <button
              onClick={() => setPanel("How access works")} aria-haspopup="dialog"
              className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-slate-200 px-3 hover:bg-slate-50"
            >
              <Layers className="size-3.5 text-teal-700" /> How access works
            </button>
            <button
              onClick={() => setPanel("Sample roles")} aria-haspopup="dialog"
              className="min-h-9 rounded-lg border border-slate-200 px-3 hover:bg-slate-50"
            >
              Roles ({roles.length})
            </button>
          </div>
        </div>

        <div aria-hidden="true" className={cn(directoryColumns, "hidden bg-slate-50 px-5 py-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-500")}>
          <span>User</span><span>Role</span><span>Scope</span><span>Permissions</span><span className="text-right">Status</span>
        </div>
        <ul className="divide-y divide-slate-100 text-xs">
          {users.map((user) => {
            const release = user.can_release_payments && rolePolicy[user.role].release;
            const active = user.status === "Active";
            return (
              <li key={user.id} className={cn(directoryColumns, "grid grid-cols-[1fr_auto] items-center gap-2.5 px-4 py-3.5 hover:bg-slate-50/60 sm:px-5")}>
                <div className="min-w-0 [overflow-wrap:anywhere]">
                  <div className="font-semibold text-[#000042]">{user.name}</div>
                  <div className="mt-1 text-[11px] text-slate-600">{user.email}</div>
                </div>
                <select
                  value={user.role}
                  onChange={(event) => updateUserRole(user.id, event.target.value as UserRole)}
                  aria-label={"Role for " + user.name}
                  className="col-span-2 w-full min-w-0 truncate rounded-lg border border-slate-200 bg-slate-50 px-2 py-2 font-medium text-[#000042] focus:bg-white lg:col-span-1"
                >
                  <RoleOptions />
                </select>
                <div className="min-w-0 text-slate-600 [overflow-wrap:anywhere]">
                  <span className="sr-only">Scope </span>{user.entity_scope}
                </div>
                <div className="flex flex-wrap justify-end gap-1 text-[11px] lg:justify-start">
                  {active && release ? (
                    <>
                      <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2 py-1 font-semibold text-teal-800">
                        <CheckCircle2 className="size-3" /> Release
                      </span>
                      {user.can_lock_close && <span className="rounded-full bg-slate-100 px-2 py-1 text-slate-700">Close</span>}
                    </>
                  ) : (
                    <span className="text-slate-600">{active ? "No release" : "No access"}</span>
                  )}
                </div>
                <span className="col-start-2 row-start-1 text-right font-medium text-slate-700 lg:col-start-auto lg:row-start-auto">{user.status}</span>
              </li>
            );
          })}
        </ul>
      </section>

      <dialog
        ref={dialog}
        aria-labelledby="directory-panel"
        onClose={() => setPanel(null)}
        onClick={(event) => { if (event.target === event.currentTarget) close(); }}
        className={cn("bg-white shadow-2xl backdrop:bg-[#000042]/40",
          panel === "Invite User" ? "m-auto w-full max-w-[min(28rem,92vw)] rounded-2xl" : "m-0 ml-auto h-dvh max-h-none w-full max-w-xl"
        )}
      >
        <div>
          <div className="sticky top-0 flex items-center justify-between border-b border-slate-200 bg-white px-5 py-3">
            <h2 id="directory-panel" className="text-sm font-bold text-[#000042]">{panel}</h2>
            <button onClick={close} aria-label="Close panel" className="rounded-lg p-2 text-slate-600 hover:bg-slate-100">
              <X className="size-4" />
            </button>
          </div>
          {panel === "Invite User" ? <InviteForm close={close} /> : panel && <AccessGuide showRoles={panel === "Sample roles"} />}
        </div>
      </dialog>
    </AppShell>
  );
}
