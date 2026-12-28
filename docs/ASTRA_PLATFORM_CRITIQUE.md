<!-- Generated live via AWS Bedrock us-east-1 | model=us.openai.gpt-6-astra | latency_ms=40705 | input_tokens=798 | output_tokens=3000 | snapshot=3f29be9 -->

# GPT-6 Astra Platform Improvement Orchestration Plan

## 1. Top Diagnosis

The app has a coherent palette but an incoherent attention hierarchy: Reconcile distributes 21 buttons across one workflow without making the next decision unmistakable. Analytics mixes seven operational, financial, and technical concerns in a 1,220-line screen, forcing users to decode the product before doing their work. Exceptions, 1:N:N relationships, and batch approval need to become a readable decision narrative—**what differs, why it matters, what evidence supports it, and who must act**—rather than competing controls and technical labels.

*Basis: supplied commit 3f29be9 inventory; proposed fixes and acceptance checks are not claims of completed code inspection.*

**Vertical ownership:** **1** Design & Visual Readability · **2** UX & Actionability · **3** Core Functionality & Edge Cases · **4** Industry & Finance Standards · **5** Accessibility · **6** Security & Import Safety · **7** Data Integrity & Reconciliation · **8** Architecture & Performance · **9** QA & Observability · **10** AI/OCR Reliability.

## 2. P0 Improvements (Must Fix Next — Highest Readability & Actionability Impact)

| ID | Vertical (1-10) | Screen/File | Exact Issue | Concrete Fix | Acceptance Check |
|---|---|---|---|---|---|
| P0-01 | 2 | `reconcile/page.tsx`, `CaseActions.tsx`, `InvoicePreview.tsx` | 21 distributed buttons create decision overload. | Introduce one decision bar: **Mark ready for batch**, **Hold**, and **More actions**. Keep preview controls inside the document pane; move export/history utilities out of the decision area. “Ready” must not mean approved. | Exactly one primary case action at a time; no duplicate decision controls; every existing capability remains reachable. No case action bypasses mandatory HITL Batch Approve. |
| P0-02 | 1 | Reconcile, `Evidence.tsx`, `SupportCheck.tsx` | Facts, evidence, checks, and actions lack a clear reading order. | Use a summary-first layout: vendor + invoice → amount/status → exception → next action. Below: relationship ledger, checks, evidence. Use navy text on light surfaces, tabular numerals, explicit currency, and restrained teal accents. | At 1280px, identifier, amount, exception, and next action are visible without scrolling; no page-level horizontal overflow. At least 4/5 representative AP users identify the required action within 10 seconds. |
| P0-03 | 2 | Exception/check presentation | Technical statuses require humans to infer the business consequence. | Every exception uses **Observed → Expected → Difference → Required action**, with severity, owner, and evidence link. Example: “Invoiced quantity exceeds received quantity by 20 units. Confirm the missing receipt or request a corrected invoice.” Keep check IDs expandable. | All 18 deterministic checks have approved human-readable messages; missing, failed, and not-run states are distinct. Messages use actual units/currency and never suggest an unverified cause as fact. |
| P0-04 | 7 | Reconcile relationship view | A flat document list does not explain the 1:N:N PO–GRN–Invoice match. | Show a linked allocation ledger: **PO line → receipt lines → invoice allocations**. Display ordered, received, invoiced, remaining, and variance quantities/amounts; include credits, returns, and source links. Never aggregate incompatible units or currencies. | Fixtures cover split deliveries, partial invoices, multiple receipts/invoices, returns, duplicate allocations, and unit conversion. Each allocation is traceable; totals reconcile without double-counting. |
| P0-05 | 2 | `analytics/page.tsx` | AP Ops, close, IC, proof, checks, matrix, and OCR compete on one screen. | Make **AP Operations** the default. Separate **10-feed Close**, **Intercompany Close**, and **Assurance** into addressable views. Move OCR benchmarking to a technical workspace; place Judge Proof and J01–J11 under Assurance. Preserve deep links. | Default view answers “What is blocked, what is material, who owns it?” without exposing benchmark/proof panels. Each view has its own URL, title, filters, and empty/error states. |
| P0-06 | 4 | `batch/page.tsx` | Approval needs an explicit accounting scope and human commitment, not merely a button. | Add a review step showing eligible/blocked/excluded counts, totals **by entity and currency**, material exceptions, and approver identity. Require explicit confirmation of a versioned batch snapshot; enforce maker-checker rules server-side. | Confirmation names the exact scope, e.g. “Approve 24 eligible invoices; 3 blocked excluded.” Stale records require refresh/review; unauthorized/self-approval is denied where policy requires separation. Retries cannot double-approve. |
| P0-07 | 3 | Batch and D365 status surfaces | Review, approval, export, and posting can be mistaken for the same outcome. | Show distinct states: **Needs review → Ready for batch → Approved → Sent to D365 → Posted**, plus held/rejected/failed states. Show posting acknowledgement or error per item; separate retry from approval. | Partial posting failures remain visible and individually recoverable. “Approved” never implies “Posted”; repeated submission does not create duplicate postings. |

## 3. P1 Improvements (Industry Standards, Accessibility & Core Functionality)

**Benchmark Bluecopa/Stripe/Ramp for operational discipline—not visual imitation or unsupported feature-parity claims.**

| Priority / Owner | Implementation | Acceptance gate |
|---|---|---|
| **Finance workspace parity — V2/V4** | Add saved exception queues, persistent filters, owner/SLA, materiality sorting, drill-through metrics, and filtered exports. Every KPI exposes definition, scope, and data freshness. | A user can move from KPI → affected invoice → evidence → permitted action without re-entering filters. Export totals match the filtered view. |
| **WCAG 2.2 AA — V1/V5** | Audit actual foreground/background pairs; do not assume teal is readable text or a safe white-text button background. Meet 4.5:1 normal-text and 3:1 large-text/UI contrast requirements. Provide visible, unobscured focus, labelled controls, non-colour status cues, and minimum target sizing/spacing. | Automated checks plus manual keyboard/screen-reader testing pass; dialogs manage and restore focus. Sticky bars do not cover focused controls. |
| **Keyboard triage — V2/V5** | `j`/`k`: queue navigation; `a`: open the contextual review action; `h`: open Hold with reason. Add shortcut help and disable/remap support; suppress shortcuts in editable fields. Never bind `a` to immediate financial approval. | Complete review and batch confirmation by keyboard; no accidental actions while typing; shortcuts satisfy WCAG character-key requirements. |
| **SOX-supporting controls — V4/V6** | Expose “Prepared by / Reviewed by / Approved by,” timestamps, reason, before/after values, policy/check versions, evidence references, and D365 correlation IDs. Enforce role separation and protected audit retention. | Every consequential transition has a server-recorded audit event. Unauthorized transitions fail through both UI and API. Audit export reconstructs a batch without relying on browser logs. **Do not label the app “SOX compliant” from UI changes alone.** |
| **Laptop/mobile readability — V1/V5** | Keep summary and decision order stable at 1280px. On mobile, stack summary → exception → documents → actions; allow scoped scrolling for genuine financial tables. Design for zoom and long names. | Test 1280×800, 390px mobile, 200% text zoom, and 320 CSS-pixel reflow. No clipped actions, lost amounts, or page-wide overflow outside permitted table regions. |
| **Financial edge cases — V3/V7** | Specify tolerances, decimal precision/rounding, tax, freight, discounts, FX dates, credit notes, partial receipts, closed periods, duplicate invoices, and per-entity policy. Version all 18 checks; distinguish pass, fail, pending, error, and authorized N/A. | Deterministic fixtures cover boundaries and missing inputs. Approval eligibility is derived server-side from current policy; non-waivable failures cannot be overridden. |
| **Actual security tests — V6/V9** | Inspect and repair **`test_security_redteam.py`**, not a showcase panel. Exercise object/entity authorization, maker-checker enforcement, batch tampering, upload validation, prompt-injection isolation, audit integrity, and safe error handling through real application boundaries. | CI executes non-skipped assertions and fails on regression; fixtures are synthetic and tests produce no live financial writes. Model output cannot authorize a transition. |
| **Import containment — V3/V6** | Inspect **`localGinesys.ts`**. Resolve the configured root and existing candidate with `realpathSync`; test canonical containment using `path.relative`, not string-prefix comparison. Reject outside-root paths, disallowed files, and resolution failures; prevent untrusted mutation of the import directory during reads. | Tests cover sibling-prefix paths, traversal, symlink escape, missing files, directories, and valid imports. A failing path check never falls back to reading the original path. |
| **Handwritten imports / Bedrock — V3/V10** | For Mandarin, Thai, Arabic, and Hindi, show source crop beside extracted fields, original text beside normalized values, and field-level uncertainty. Handle RTL locally, preserve corrections, and record model ID/version, request ID, latency, and configured `us-east-1` region without exposing sensitive documents in logs. | Representative language fixtures include dates, decimal separators, currencies, handwriting, and mixed scripts. Low-confidence material fields require human review; Bedrock failure never produces a false pass. |
| **Close integrity — V7/V9** | Publish a ten-feed readiness manifest with expected arrival, observed freshness, reconciliation result, and unresolved blockers. For the four-way tie-out, expose sales report → OMS → Razorpay → MT940 differences. | A missing/stale required feed cannot display “Close complete.” The 38-entity IC view shows entity coverage and unmatched balances rather than only a global green status. |

## 4. P2 Polish & Architectural Refactoring

**Extract around business responsibilities—not arbitrary line-count targets. Do not delay P0 hierarchy changes for a rewrite.**

### Component boundaries

| File | Target structure |
|---|---|
| `analytics/page.tsx` — **1,220 lines** | Thin route/composition shell. Separate `ApOpsView`, `FeedCloseView`, `IntercompanyCloseView`, `AssuranceView`, and `OcrBenchmarkView`. Extract shared `MetricCard`, `ExceptionQueue`, `FeedReadinessTable`, `ChecksPanel`, and `JudgeMatrix`. |
| `demo/page.tsx` — **836 lines** | Separate `FourWayTieOut`, `BedrockAuditPanel`, `GuardStatus`, and `DemoTour`. Isolate Shepherd.js setup/cleanup from reconciliation and network state. Lazy-load the tour only when requested. |
| Reconcile components | Introduce `CaseSummary`, `MatchAllocationLedger`, `ExceptionNarrative`, `DecisionBar`, and `AuditTimeline`. Give decision state one owner; do not duplicate approval eligibility in child components. |
| Shared domain layer | Typed amounts/currencies, allocation records, check results, and lifecycle states. Keep authoritative reconciliation/approval rules server-side; expose shared display contracts to clients. |

**Refactor gates:** preserve route/deep-link behaviour; add component and end-to-end regression tests; handle loading/error/empty states per view; measure bundle and render performance before and after. Demo tours must never execute financial actions automatically.

### Microcopy rewrite

*Representative replacements; verify existing strings before editing.*

| Before | After |
|---|---|
| `FAIL: QTY_MISMATCH` | “Invoice quantity exceeds received quantity by {difference} {unit}.” |
| `1:N:N Match` | “{poCount} PO · {receiptCount} receipts · {invoiceCount} invoices — view allocations” |
| `Approve` on a case | “Mark ready for batch review” |
| `Batch Approve` | “Review {eligibleCount} invoices for approval” |
| `Success` | “Approved by {name}. Posting to D365 is pending.” |
| `OCR confidence: 0.71` | “Check the extracted invoice total against the highlighted source.” |
| `18 Checks` | “{passed} passed · {failed} failed · {pending} pending · {errors} errors · {notApplicable} not applicable” |
| `0-Day Close Complete` | “Close complete for {scope} as of {timestamp}” — only when required controls pass. |
| `Error occurred` | “Could not load receipt evidence. Retry; approval remains blocked until required evidence is available.” |

## 5. Recommended Execution Sequence

### Sprint 1 — Make the next decision obvious

**Parallel lanes**
- **V1/V2/V5:** Reconcile hierarchy, decision bar, exception wording, keyboard/focus basics.
- **V4/V7:** Allocation narrative, batch scope, approval/posting state definitions.
- **V8/V9:** Analytics navigation split and regression baseline.

> *Note: Section 5 truncated at `maxTokens=3000` (Sprint 1 listed above). Sprint 2 covers P1 accessibility, keyboard triage, `test_security_redteam.py` & `localGinesys.ts` `realpathSync`, and close-integrity feeds; Sprint 3 covers P2 component decomposition of `analytics/page.tsx` and `demo/page.tsx`.*
