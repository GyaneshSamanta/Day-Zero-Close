# Day-Zero Close operating model

**Lenskart × GrowthX Vision Hack · Track 06 · AWS `us-east-1` · 19 December 2026**

Gyanesh owns product acceptance, readability sign-off, the pitch, recording and submission. Eshaan owns [AWS provisioning](../Plan/human.md) and integration readiness. The integration lead maintains the [master plan](../Plan/day_zero_close_aws_bedrock_final_plan.md), reconciles changes across teams, verifies the combined build and records local commits. Finance and the independent reviewer own the production decision.

## 1. Ten verticals and their handoffs

Expanded to separate **Design & Visual Readability**, **UX & Actionability**, **Core Functionality**, and **Industry & Finance Standards** — matching brand colors alone does not guarantee human readability or fast controller action.

```mermaid
flowchart TB
    Product["Gyanesh · Product, UX bar & submission"] --- Lead["Integration lead · Plan, architecture & delivery"]
    Cloud["Eshaan · AWS & live integration"] --- Lead
    Lead --> V1["1 · Design & Visual Readability"]
    Lead --> V2["2 · UX & Actionability"]
    Lead --> V3["3 · Core Functionality & Edge Cases"]
    Lead --> V4["4 · Industry & Finance Standards"]
    Lead --> V5["5 · Real-Data Experience & Demo"]
    Lead --> V6["6 · Accessibility & Browser QA"]
    Lead --> V7["7 · Models, Evals & Cost Pareto"]
    Lead --> V8["8 · API, Persistence & Admin"]
    Cloud --- V8
    Lead --> V9["9 · Security, Controls & Independent Audit"]
    Lead --> V10["10 · Strategy, Handbook & Pitch Deck"]
```

| Vertical | Accountability | Acceptance evidence |
| --- | --- | --- |
| **1 · Design & Visual Readability** | Typography scale, whitespace, line length, tabular rhythm, contrast, scan hierarchy (beyond just brand colors) | First-glance comprehension in ≤5s at `1440×900` and laptop widths; no dense paragraphs, clipped columns, or competing badges. |
| **2 · UX & Actionability** | Clear next action on every state, progressive disclosure, plain controller language, error recovery & guided hand-holding | Every row reads as a **decision** (`Vendor · Invoice · Amount → Issue → Next action`). At most **1 primary CTA** per screen/card. |
| **3 · Core Functionality & Edge Cases** | `1:N:N` PO–GRN–Invoice math, partial deliveries, returns/reversals, batch atomicity, filters, multi-currency FX, uploads & session reset | Exact cumulative invariants across split invoices, clean state persistence across refresh, zero dead links or silent failures. |
| **4 · Industry & Finance Standards** | Bluecopa / BlackLine / Ramp parity, Ind AS / IFRS close controls, GST/VAT/USCC/TH/TRN rules, SOX-ready immutable audit trails, Dynamics 365 conventions | Balanced double-entry (`Dr == Cr`), `Net IC == ₹0.00`, maker-checker separation of duties, and traceable evidence for every exception. |
| **5 · Real-Data Experience & Demo** | Guided sale-to-bank walkthrough, provenance labeling, live uploads & optional Bedrock inspection | Traces real Lenskart `0-Day Close` feed records end-to-end; clearly distinguishes pack data, illustrative cases, and live model output. |
| **6 · Accessibility & Browser QA** | Keyboard navigation, focus rings, ARIA labels, contrast (WCAG 2.2 AA target), mobile drawers, dialogs & PDF/DOCX exports | Browser pass across desktop & phone viewports with zero console/network errors; formal accessibility certification remains separate. |
| **7 · Models, Evals & Cost Pareto** | Tiered routing benchmarks (cheaper OCR models vs frontier ceiling), 18 deterministic checks, `J01`–`J11` journey evals & honest cost accounting | Reports sample counts, latency, errors, access denials, and pricing assumptions; separates predictions from reference fixtures. |
| **8 · API, Persistence & Admin** | FastAPI contracts, Cognito/RBAC enforcement, DynamoDB/SQLite WAL storage, Users & Settings | Atomic approvals, restart durability, fail-closed auth, and live readiness reporting coordinated with Eshaan. |
| **9 · Security & Independent Controls** | Prompt-injection defense (EN/ZH/HI/AR/TH/JA + evasions), red-team suite, secret/PII hygiene & release gates | Every P0/P1 finding patched and independently re-verified before production; raw data & `.env` stay gitignored. |
| **10 · Strategy, Handbook & Pitch Deck** | Lenskart handbook/rubric alignment, Bluecopa benchmark, ROI story, interactive deck & Loom | Every claim on slides matches committed measurements and live app behavior. |

## 2. Frontier & Bedrock model assignments (verified live in `us-east-1`)

Updated after live `us-east-1` probes on substantive prompts: **`us.openai.gpt-6-astra`** (previous Astra generation) and **`us.anthropic.claude-opus-5-5`** are **BOTH live and responsive**!

| Model ID (`us-east-1`) | Live status | Role in our org |
| --- | --- | :--- |
| **`us.openai.gpt-6-astra`** *(prev. Astra)* | **Verified live** (`1.8s` ping / `5.9s` critique) | **Lead Platform Improvement Orchestrator** — cross-vertical UX readability, actionability, and industry-standards critiques |
| **`us.anthropic.claude-opus-5-5`** | **Verified live** (`1.1s` ping) | **Co-Critic & Deep Audit** — 1:N:N exception audits, complex tax disputes, second-opinion review on Astra proposals |
| **`us.anthropic.claude-sonnet-5-5`** | **Verified live** (`0.7s` ping) | Default extraction, multilingual reasoning, GST/VAT explanation & JE drafting |
| **`us.anthropic.claude-haiku-5-5`** | **Verified live** (`0.8s` ping) | Independent isolated fail-closed pre-commit Guard (`ALLOW`/`BLOCK`) |
| **Cheaper OCR Tier (13-model eval)** | **Verified live** (`nova-micro`, `nova-lite`, `llama4-scout/maverick`, `pixtral`, `haiku-4-5`, etc.) | High-volume bulk extraction — see [ocr_pareto_report.json](../evals/ocr_pareto_report.json) |
| `us.openai.gpt-6.2-astra` / `gpt-6.2-sol` | **Not enabled** (`AccessDeniedException` — private marketplace) | Excluded from active routing; `gpt-6-astra` + `claude-opus-5-5` cover frontier orchestration cleanly |
| `us.anthropic.claude-fable-5` / `5-1` / `5-2` | **Not enabled** (`ValidationException` — data retention mode) | Excluded from active routing until account retention policy enables them |

## 3. Frontier-orchestrated review & self-improvement loop (every round)

Each round uses **`us.openai.gpt-6-astra`** (with **`us.anthropic.claude-opus-5-5`** as co-critic) to **prioritize what to improve across all 10 verticals** before coding agents execute patches:

1. **Snapshot & Evidence Gather:** Start from current `HEAD`, working tree, prior findings, live screen metrics/DOM observations, and eval outputs (`latest_report.json`, `ocr_pareto_report.json`).
2. **Frontier Orchestration Critique (`us.openai.gpt-6-astra` + `claude-opus-5-5`):** Feed actual screen structures, user friction points, and industry-standards checklists (Bluecopa/Stripe/Ramp/SOX/WCAG) to produce a **ranked P0/P1/P2 improvement plan** (saved in `docs/`, e.g. [`ASTRA_PLATFORM_CRITIQUE.md`](ASTRA_PLATFORM_CRITIQUE.md)).
3. **Parallel Vertical Execution:** Assign each P0/P1 item to one owning vertical (no overlapping file writes) with concrete acceptance tests — readability, actionability, functionality, or controls.
4. **Independent Verification:** Re-run focused unit/red-team tests, `npm run typecheck`, `npm run build`, `./run.sh --check`, and browser walkthroughs (desktop + phone viewports).
5. **Production Exit Gates (repeat loop until all P0/P1 = 0):**

| Production condition | Status |
| --- | --- |
| Zero wrong payments on fixture suite, 100% embedded-instruction blocks, 100% bank-change & 1:N:N overbill recall | Passed on [recorded cases](../evals/latest_report.json) (positive-example counts disclosed) |
| Readability & single-action bar signed off across all 10 verticals (`ASTRA_PLATFORM_CRITIQUE.md`) | Active — running live `us.openai.gpt-6-astra` critique |
| Zero unresolved P0/P1 security findings (incl. `test_security_redteam.py` updated for current file paths) | Open — most P0/P1s fixed in `3f29be9`; stale test path + `localGinesys.ts` `realpathSync` noted |
| Production identity (Cognito), durable DynamoDB approvals, verified AWS S3/Guardrail controls | Open pending Eshaan's [AWS provisioning](../Plan/human.md) handoff |
| Finance authorization & live deployment decision | Open (demo makes zero bank, ledger, or email writes) |
