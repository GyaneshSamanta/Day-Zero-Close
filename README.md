# Lenskart Day-Zero Close

A local walkthrough for reviewing invoices, tracing a sale to a bank credit and approving a simulated batch. The app combines six illustrative payables with a sample from a synthetic sales archive. It sends no payments, journal entries or email.

[Master plan](Plan/day_zero_close_aws_bedrock_final_plan.md) · [Team responsibilities](docs/ORG_STRUCTURE.md) · [Presentation](docs/pitch_deck.html) · [Walkthrough notes](docs/PITCH_DECK.md) · [Eshaan’s AWS checklist](Plan/human.md)

## Run locally

Use Node.js 22, npm and a supported Python 3 release such as 3.11. Start in the repository root. For the full demo, keep the supplied archive at `Invoice-Datasets/lenskart-0-day-close-2026-07-to-2026-12 (1).zip`. Leave it zipped and outside Git.

```bash
python3 -m venv backend/.venv
backend/.venv/bin/python -m pip install -r backend/requirements.txt
npm --prefix frontend ci
./run.sh --demo
```

In a second terminal, start the UI from the same repository.

```bash
cd frontend
npm run dev -- --hostname 127.0.0.1 --port 3000
```

Open [localhost:3000](http://localhost:3000) and select **Finance Controller** or **AP Operator**. [API health](http://localhost:8000/health) shows whether the local pack and model configuration are present. The default `./run.sh` leaves demo login disabled. Keep both services on loopback.

- Choose **Finance Controller** for the six-step Demo tour. Try Split overbill, Missing receipt and Clean match. Select eligible items in Batch, acknowledge the amount and download the simulation JSON.
- Refresh to see the approvals in the current session. Sign out for a fresh session. Choose **AP Operator** to review the queue without approval rights.
- A four-hour in-memory session stores approvals. Restarting FastAPI clears them. Other simulated edits, holds and drafts reset on reload. The local profile picker provides no production identity.

## Data and inference

The UI shows saved evaluation results without requiring a live model call. Optional live reviews and uploads send the selected content to Amazon Bedrock in `us-east-1` and can incur charges. Use only approved samples. Configure server-side AWS access via the existing environment or the ignored root `.env` file. Keep credentials out of frontend variables and Git. Uploaded files cannot enter Batch.

With the supplied pack, the starting queue has 22 staged, 13 on hold and one requiring evidence. The pack contains sales and settlement records. The international supplier cases are illustrative. AWS storage, production identity and Dynamics 365 integration are pending separate verification.

## Verify the build

Run these checks from the repository root. The regression tests use local fixtures.

```bash
backend/.venv/bin/python -m unittest -v backend.tests.test_demo
npm --prefix frontend run typecheck
npm --prefix frontend run build
```

For browser acceptance, keep both local services running with the supplied archive and Chrome installed. The [Playwright checks](qa/browser/workspace.test.cjs) use isolated sessions, test the six-step tour at two widths, and verify controller and operator behavior. They make no live model calls.

```bash
npm --prefix qa/browser ci
npm --prefix qa/browser test
```

The following commands can make billable Bedrock calls. The two evaluation scripts refresh the [journey results](evals/latest_report.json) and [text-model comparison](evals/ocr_pareto_report.json).

```bash
./run.sh --check
backend/.venv/bin/python backend/evals/run_evals.py
backend/.venv/bin/python backend/evals/run_ocr_pareto.py
```

See [the browser checklist and remaining pilot work](Plan/day_zero_close_aws_bedrock_final_plan.md#6-rehearsal-and-browser-acceptance). The [prior control review](docs/SECURITY_AUDIT.md) requires independent follow-up before production use.
