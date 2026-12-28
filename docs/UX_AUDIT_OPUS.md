# UX Simplification Audit — Lenskart Day-Zero Close

> **Model:** `us.anthropic.claude-opus-5-5` (AWS Bedrock `us-east-1`, live call — no `temperature` param, mode: `effort=low`)
> **Note:** `us.openai.gpt-6.2-astra` currently returns `AccessDeniedException` (private marketplace pending), so this audit was run live on our strongest available frontier model (`us.anthropic.claude-opus-5-5`).
> **Timestamp (UTC):** 2026-12-19T07:32:06Z
> **Stop Reason:** `end_turn`
> **Latency:** 40.79s (40786 ms)
> **Tokens:** 2527 input / 4059 output (6586 total)
> **Estimated Cost:** $0.3423 (₹29.44 @ ₹86/USD)

---

## 1. Executive Verdict

- **The UI explains itself instead of showing state.** Almost every screen leads with a prose subtitle, a banner, or an essay. Examples: "Zero-Autonomous-Disbursement active…", "How to approve…", "Purpose: …", and the FinAgent IAM diagram. The HITL invariant is restated on **5 of 7 screens**. Say it once, as a status chip, and let the locked button prove it.
- **Header controls conflict.** `Run Reco` (dark primary) appears on every page, so Users and Settings each show **2 primaries**: `Run Reco` + `Invite User` / `Save Settings`. Users also see `Upload Invoice` and the entity `<select>` on pages where neither applies. CTAs are duplicated across the page: the Home release button repeats Batch, and the banner's `Select all verified` repeats the checkbox.
- **Internal jargon leaks to Finance Leads.** Examples: `FastAPI :8000`, `Reused from FinAgent _recon`, `ILLEGIBLE_HANDWRITING`, `Overlay Mode`, `6 lang`. These are engineering artifacts, not user concepts.
- **Cognitive load: 7.5 / 10 now → target 3.5 / 10.**

## 2. Five Hard Design Rules

| # | Rule | Budget |
|---|---|---|
| R1 | **Word budget** | ≤ 50 visible words above the fold per page, excluding table cells and numbers. Subtitles ≤ 6 words or removed. |
| R2 | **Button budget** | ≤ 1 primary per page header and ≤ 1 primary per card. Secondary actions go into a `⋯` overflow. Never show the same action twice on one screen. |
| R3 | **Header budget** | ≤ 3 header controls. Global header = title + entity scope chip only. Page actions are injected via `headerSlot` and must be page-relevant. |
| R4 | **Disclosure budget** | Educational and reference content (diagrams, matrices, formulas, attestations) sits behind 1 click: `ⓘ` tooltip, drawer, or collapsed accordion. Max 1 open accordion. |
| R5 | **Jargon budget** | Zero dev identifiers in UI: no ports, function names, enum keys, or vendor product names in prose. Map enums to human labels such as `Unreadable` or `Needs review`. A tooltip may show the raw key for admins. |

## 3. Screen-by-Screen Cuts

### `AppShell.tsx`
- **P0 Replace:** move `Run Reco` from the global header into the Invoice Reco page `headerSlot` → `Run Reco`. This fixes the 2-primary violation on Users and Settings.
- **P0 Replace:** move `Upload Invoice` into the Invoice Reco `headerSlot` as a secondary button. Keep a `+` quick action in the sidebar so the function is preserved.
- **P0 Replace:** shrink the entity `<select>` to a compact scope chip → `All 38 entities ▾`. Same options, about 40% of the width.
- **P1 Replace:** turn the HITL card into one line with a dot → `● Manual release · N waiting`. Move the engine line to a `ⓘ` tooltip. Collapsed sidebar shows the dot plus a count badge.
- **P1 Collapse:** group nav into **Work** (Home, Invoice Reco, Batch Approve), **Insights** (Vendors, Analytics, Reports), and **Admin** (Users, Settings). Move `Demo` into the user menu.
- **P2 Keep:** collapse toggle and badges. Fix the header at `h-14` with no wrapping.

### `home/page.tsx`
- **P0 Delete:** the subtitle. The scope chip already says 38 entities, and the sidebar dot covers HITL.
- **P0 Replace:** the duplicate teal release button becomes a link → `Review N staged →` routed to Batch. Batch owns the release action.
- **P0 Delete:** the lock subtitle on Payment Activity. Replace it with a 🔒 icon on staged rows (tooltip: `Awaiting human release`).
- **P1 Replace:** KPI 3's solid navy box becomes a white card with a navy left border, matching the other cards. Title → `Blocked & Health`. Footer → `38/38 · ₹0 diff`.
- **P1 Collapse:** trim KPI footers to one link each: `Inspect →` and `Scorecard →`. Drop `/ 100 score` and keep the score number with a `97% 3-way` chip.
- **P1 Delete:** chart prose subtitles. Keep the `QoQ` badge. Keep a single `Analytics →` link.
- **P2 Collapse:** cut the table from 7 to 5 columns. Hide Entity and Ref behind row hover or expand.

### `batch/page.tsx`
- **P0 Delete:** the emerald "How to approve" banner. Put an empty-state hint in the table header instead → `Select rows to release`.
- **P0 Delete:** the `Select all verified` link. The header checkbox does this; its tooltip reads `Select verified`.
- **P0 Replace:** Card 4's dark wrapper becomes the header primary → `Release N · ₹X`. It stays disabled until rows are selected and keeps the 2-step confirm plus RTGS/SWIFT download.
- **P1 Replace:** `Guard: ALLOW` on every row becomes an exceptions-only column. It is blank when allowed and shows a red chip for `HOLD` or `ASK`.
- **P1 Delete:** the subtitle. Replace it with a header chip → `🔒 Human sign-off`.
- **P1 Collapse:** cards 1–3 lose their explanatory footers and keep number + label.
- **P2 Collapse:** the audit trail becomes an accordion → `Recent releases (N)`.

### `vendors/page.tsx`
- **P0 Replace:** move the primary `Change Vendor` select to the top-left of the header, ahead of `Compare with` → `Vendor ▾` · `vs ▾`.
- **P0 Delete:** the bottom `Purpose:` footer and the subtitle.
- **P1 Collapse:** the composite formula moves into a `ⓘ` next to the score → `How scored`.
- **P1 Replace:** the `issue_summary` prose becomes 1–3 issue chips (e.g., `Late GRN`, `Price drift`). Full text goes in a tooltip.
- **P1 Collapse:** the side card's 6 mini-cards become 3 visible (Score, 3-Way %, Issues). The rest go behind `More`. `Primary Entity` becomes a meta line.
- **P2 Replace:** the header warning count becomes a filter chip → `⚠ N flagged`. Clicking it filters the table.

### `reports/page.tsx`
- **P0 Replace:** merge the PDF/DOCX toggle, `Generate PDF`, and `Print` into a split button → `Export ▾` (PDF · DOCX · Print). This leaves 1 primary.
- **P0 Delete:** the subtitle and the `REPORT PREVIEW` pill. The A4 frame already reads as a preview.
- **P1 Collapse:** keep 2 inline filters (`Vendor ▾`, `Period ▾`). Move the other 2 into a `Filters (2)` popover.
- **P1 Replace:** the 4 multicolor KPI boxes become a 4-cell neutral strip with `tabular-nums`. Color appears only on variances.
- **P2 Keep:** the `Control Attestation` text stays in the export for compliance. In the preview, collapse it → `Attestation ▸`.

### `users/page.tsx`
- **P0 Collapse:** move the 4-layer IAM diagram into a drawer → `How access works`. The directory moves above the fold.
- **P0 Collapse:** move the RBAC matrix into a tab or drawer → `Roles (7)`.
- **P0 Keep:** `Invite User` as the only header primary, now that `Run Reco` has left the global header.
- **P1 Delete:** the subtitle. Replace it with chips → `SSO enforced` and `Duties separated`.
- **P1 Collapse:** cut the directory from 7 to 5 columns. Put row actions in `⋯`.
- **P2 Keep:** the `admin/admin` auth flow, untouched.

### `settings/page.tsx`
- **P0 Replace:** the giant HITL banner becomes a locked row at the top: `Manual payment release` + a disabled `🔒 Always on` toggle. Add a tooltip with the invariant.
- **P0 Replace:** threshold jargon becomes plain labels → `Match tolerance`, `Auto-hold above`, `Unreadable docs`. Raw keys go in admin tooltips.
- **P0 Keep:** `VERIFIED LIVE` and `MARKETPLACE PENDING` badges, verbatim, on all 5 models.
- **P1 Collapse:** model notes become 1 line each plus `Details ▸`. Region becomes a single meta chip → `us-east-1`.
- **P1 Replace:** the fallback `<select>` options drop baseline jargon → `Fallback model ▾`.
- **P1 Replace:** the ERP section title becomes `ERP connections`. Each connector is a status row with a dot.
- **P2 Collapse:** organize the page into tabs → `Controls · AI Models · Integrations`. `Save Settings` stays sticky, appears only on change, and is the single primary.

## 4. Before → After Targets

| Screen | Words (above fold) | Header controls | Primary buttons |
|---|---|---|---|
| AppShell | ~25 → **8** | 4 → **1** (scope chip) | 1 global → **0 global** |
| Home | ~91 → **40** | 4 → **1** | 2 (Run Reco + teal) → **0** (links only) |
| Batch | ~82 → **30** | 4 → **2** (chip + Release) | 2–3 → **1** `Release N · ₹X` |
| Vendors | ~106 → **40** | 4 → **3** (Vendor, vs, scope) | 1 → **0** |
| Reports | ~97 → **35** | 4 + 8 toolbar → **4** | 2–3 → **1** `Export ▾` |
| Users | ~99 → **30** | 5 → **2** | 2 → **1** `Invite User` |
| Settings | ~113 → **45** | 5 → **2** | 2 → **1** `Save Settings` (on change) |
| Invoice Reco | n/a | 4 → **3** (scope, Upload, Run Reco) | 1 → **1** `Run Reco` |

**Net change:** about 52% fewer words, the HITL message appears once instead of 5 times, 0 duplicate CTAs, and no header has 2 primaries. All functions are relocated, none removed. Palette, `tabular-nums`, honest model badges, and `admin/admin` auth stay intact.
