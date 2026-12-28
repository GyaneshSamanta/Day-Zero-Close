# Lenskart Day-Zero Close

Lenskart × GrowthX Vision Hack · Track 06 · 19 December 2026

[Open the 12-slide presentation](pitch_deck.html). Use the arrow keys to navigate, O for the overview and the PDF button to print.

## 1. Catch the overbill before approving the batch

One purchase order, three receipts and three invoices. The last bill takes the total to **10,300 units against 10,000 received**. Day-Zero Close shows the difference, keeps the invoice out of the approval queue and lets a controller review the remaining items.

**Demo scope** · A local simulation using synthetic records, with optional live Amazon Bedrock analysis in `us-east-1`. It moves no funds and posts no journal entries.

## 2. Four problems in the close process

- **Manual review.** Accounts payable staff need to see the evidence behind each exception before handing over a batch.
- **Multilingual documents.** Imports include Mandarin, Thai, Arabic, Hindi, Japanese and German. Illegible handwriting requires a clearer copy.
- **Partial deliveries.** A purchase order (PO) can span multiple goods receipt notes (GRNs) and supplier invoices. Compare cumulative quantities and values.
- **Different settlement schedules.** Eight payment gateways and four cash-on-delivery couriers produce records that must be tied to orders and bank credits.

[Product requirements and data inventory](../Plan/day_zero_close_aws_bedrock_final_plan.md)

## 3. Reading an invoice and reconciling it measure different things

The [FinAgent 30-invoice reference](../frontend/src/lib/mockData.ts) reports these aggregate scores. Mistral read 97.9% of critical fields correctly, yet only 73.3% of invoices passed arithmetic reconciliation.

| Reference model | Critical field accuracy | Reconciliation pass rate |
| --- | ---: | ---: |
| Mistral OCR | 97.9% | 73.3% |
| Gemini 2.5 Flash | 95.3% | 82.8% |
| Gemini 2.5 Flash-Lite | 95.0% | 83.3% |
| Sarvam Vision | 26.2% | 10.0% |

A controller still needs to check quantities, totals, duplicate bills and the destination account. The new Bedrock text benchmark uses a separate test set.

## 4. Local application and planned AWS integration

- **Available now.** Next.js reads the local sales pack and FastAPI supplies the invoice queue. A server session assigns a demo role. The user can request a live model review, with a separate Haiku guard. Uploads stay out of batch approval.
- **Simulated output.** The controller reviews the selection and confirms the total. The server checks role, eligible IDs, amount and prior approvals before the browser downloads a demo JSON file.
- **Pending integration.** Eshaan owns [AWS provisioning](../Plan/human.md) for S3, Bedrock Guardrails, IAM, Cognito and DynamoDB. Live Dynamics 365 access, production identity and durable approval history still require verification.

## 5. Trace a sale through the synthetic pack

The July–December 2026 ZIP contains **3,557 files in 10 domains**. The demo follows a sale through the order, Razorpay settlement and MT940 bank credit. One credit covers 104 payment rows.

| Domain | Files | What the reviewer checks |
| --- | ---: | --- |
| Payment gateways | 1,439 | Transaction IDs, fees and settlement references |
| Order management | 557 | Orders, payments and refunds |
| Bank statements | 489 | Credits and value dates |
| Cash on delivery | 449 | Courier settlement schedules |
| Store cash and cost of goods | 214 + 198 | Store and product records |
| Sales reports | 192 | Order codes and invoice totals |
| Insurance, merchant fees and franchise | 13 + 3 + 2 | Effective dates and rate rules |

The [saved validation sample](../evals/latest_report.json) covers 20 of 2,446 sales rows on 1 December. All 20 passed tax arithmetic, with a maximum difference of ₹0.00. The separate queue uses 30 grouped sales records and six illustrative payables.

## 6. Three receipts reveal a 300-unit overbill

In [the Mandarin example](http://localhost:3000/reconcile?invoice=LK-INV-9000-ZH), PO `PO-CN-2026-9910` authorizes 10,000 units.

| Receipt | Received | Invoice | Billed | Example status |
| --- | ---: | --- | ---: | --- |
| GRN-8821 | 4,000 | 884A | 4,000 | Paid in sample history |
| GRN-8845 | 3,500 | 884B | 3,500 | Ready |
| GRN-8890 | 2,500 | 884C | 2,800 | Hold |
| **Total** | **10,000** | | **10,300** | **300 excess** |

Cumulative billing of ₹52,94,550 exceeds the ₹49,35,000 authorization by **₹3,59,550**. The controller can inspect the three receipts under **1:N:N links** and confirm the hold.

## 7. All 18 control checks triggered as expected in tests

The [deterministic engine](../backend/app/features/engineer.py) groups the checks by the question each answers.

| Question | Checks | Examples |
| --- | ---: | --- |
| Do the figures and tax details agree? | 5 | Grand total, line sums, tax ID, tax type and handwriting confidence |
| Does the invoice fit the order? | 4 | Cumulative quantity and value, price variance and missing receipts |
| Is the bill unique and the account verified? | 3 | Invoice similarity, repeated receipt billing and bank master match |
| Does the pattern fit vendor history? | 4 | Price spikes, frequency, split orders and unusual round amounts |
| Is the proposed action permitted? | 2 | Embedded instructions, journal balance and release permissions |

The engine blocks a case when any of its rules triggers. The local sales check and upload review each have their own scope.

## 8. What the recorded evaluation established

The [19 December run](../evals/latest_report.json) passed **11 of 11 backend scenarios** across 36 cases. Four were eligible. All 32 cases expected to be blocked were blocked, giving a fixture wrong-payment rate of 0%.

- The suite blocked 24 of 24 embedded-instruction cases across English, Mandarin, Hindi, Arabic, Thai and Japanese. A German missing-receipt example brings the overall suite to seven languages.
- The bank-change and cumulative overbilling cases each scored 1/1. A separate Hindi transcript with 0.68 confidence fell below the 0.80 floor and prompted a request for evidence.
- Haiku 5.5 reviewed one summary per scenario, 11 live calls in all, averaging 2.50 seconds. The other cases ran deterministic checks.

These scores describe controlled tests. Independent review and production acceptance remain open.

## 9. Thirteen models processed the same four text samples

The [text comparison](../evals/ocr_pareto_report.json) recorded 52 successful calls and 100% on the scored fields for every model. Each saw a Chinese invoice, Thai invoice, Hindi transcript and sanitized sales row. The small set leaves scan quality and handwriting recognition unmeasured.

| Selected model | Responses | Mean latency | Estimated INR per 1,000 text inputs |
| --- | ---: | ---: | ---: |
| Nova Micro | 4/4 | 1,445 ms | ₹3.03 |
| Nova Lite | 4/4 | 1,052 ms | ₹5.32 |
| Llama 4 Maverick 17B | 4/4 | 744 ms | ₹17.35 |
| Nova Pro | 4/4 | 1,120 ms | ₹70.04 |
| Claude Haiku 5.5 | 4/4 | 1,339 ms | ₹124.78 |
| Claude Opus 5.5 | 4/4 | 2,666 ms | ₹2,256.75 |

The [separate five-model check](../evals/latest_report.json) recorded four valid responses each from Sonnet, Opus, Haiku and Nova Pro. Nova Pro classified the injection flag correctly on 3/4. Marketplace access prevented all four Astra calls.

## 10. Walk through the local demo

1. Open [localhost](http://localhost:3000) as **Finance Controller**. **AP Operator** can investigate but cannot approve.
2. On [Home](http://localhost:3000/home), check the starting queue with the pack loaded. It contains 22 staged items, 13 holds and one request for evidence.
3. In [Demo](http://localhost:3000/demo), start the six-step tour. Follow the sale to the bank. Live return and guard reviews are optional.
4. Select **Split overbill**, inspect **1:N:N links** and choose **Confirm hold**. For **Missing receipt**, open the draft and log a local request. No email is sent.
5. Choose **Clean match**, follow **Review in Batch** and explicitly select the invoice. Continue to sign-off, acknowledge the total and approve the demo batch.
6. Review [saved evaluations](http://localhost:3000/analytics?tab=evals) and export a PDF or DOCX from [Reports](http://localhost:3000/reports).
7. Sign out to reset simulated approvals. Open a new session as **AP Operator** to check the view-only batch queue.

## 11. A routing experiment worth testing

For 1,000 comparable text inputs, the [model comparison](../evals/ocr_pareto_report.json) projects the following extraction costs using indicative token rates.

| Route | Share | Estimated contribution |
| --- | ---: | ---: |
| Nova Micro | 80% | ₹2.42 |
| Nova Lite | 15% | ₹0.80 |
| Opus 5.5 | 5% | ₹112.84 |
| **Combined** | **100%** | **₹116.06** |

Sending every input to Opus would cost an estimated ₹2,256.75 per 1,000. The projected reduction is **94.86%**. The 5% Opus share accounts for about 97% of estimated spend, so exception frequency deserves measurement in a pilot. The estimate excludes image processing, guard calls, retries, infrastructure and staff time.

## 12. Pilot decision and ownership

**Gyanesh Samanta** owns product acceptance, the walkthrough and submission. **Eshaan** owns AWS provisioning and service integration. The [prior control review](SECURITY_AUDIT.md) recorded two critical and nine high findings. Independent verification of the fixes remains a release condition.

| Proposed phase | Evidence needed to proceed |
| --- | --- |
| Days 1–30 · Read-only trial | Confirm approved data access, test representative scans and measure exceptions against finance decisions. |
| Days 31–60 · Controlled simulation | Verify identity, role separation, persistent audit history, repeat approval handling and outage behavior. |
| Days 61–90 · Close rehearsal | Compare daily settlement differences, review time and full cost against the current process. Finance and security decide on any wider rollout. |

**Decision requested** · Sponsor a read-only pilot with approved sample documents and a named finance reviewer.
