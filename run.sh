#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT_DIR"

if [[ -x "$ROOT_DIR/backend/.venv/bin/python" ]]; then
  PYTHON="$ROOT_DIR/backend/.venv/bin/python"
else
  PYTHON="$(command -v python3)"
fi

export PYTHONPATH="$ROOT_DIR${PYTHONPATH:+:$PYTHONPATH}"
PORT="${PORT:-8000}"

if [[ "${1:-}" == "--check" ]]; then
  export DZC_ALLOW_INFERENCE=false DZC_DATASET_SOURCE=local DZC_AWS_READS_APPROVED=false
  echo "[run.sh --check] Using Python: $PYTHON"
  "$PYTHON" -m py_compile backend/app/datasets/__init__.py backend/app/datasets/lenskart_pack.py backend/app/main.py
  echo "[run.sh --check] Syntax check OK"
  "$PYTHON" - <<'PY'
import json
from fastapi.testclient import TestClient
from backend.app.main import app

import os
os.environ["DZC_DEMO_AUTH"] = "true"
client = TestClient(app, base_url="http://localhost", client=("127.0.0.1", 50000))
assert client.post("/api/auth/login", json={"profile": "controller"}).status_code == 200

h = client.get("/health")
assert h.status_code == 200, h.text
print("GET /health ->", h.status_code, json.dumps({
    k: h.json()[k] for k in ("status", "region", "bedrock_configured", "zip_available", "guard_model")
}))

f = client.get("/api/close/feeds")
assert f.status_code == 200, f.text
fd = f.json()
print("GET /api/close/feeds ->", f.status_code, json.dumps({
    "available": fd["available"],
    "total_files": fd["total_files"],
    "domain_counts": fd["domain_counts"],
    "cod_partners": len(fd["cod_partner_rules"]),
    "mdr_rules": fd["mdr_rules_count"],
}))

inv = client.get("/api/invoices?limit=5")
assert inv.status_code == 200, inv.text
id_ = inv.json()
print("GET /api/invoices?limit=5 ->", inv.status_code, json.dumps({
    "available": id_["available"],
    "total_invoices_in_day": id_["total_invoices_in_day"],
    "multilingual_count": id_["multilingual_count"],
    "lenskart_real_count": id_["lenskart_real_count"],
}))

rec = client.post("/api/reconcile/run", json={"day": "2026-12-01", "limit": 30})
assert rec.status_code == 200, rec.text
rd = rec.json()
print("POST /api/reconcile/run ->", rec.status_code, json.dumps({
    "total_checked": rd["total_checked"],
    "clean_count": rd["clean_count"],
    "hold_count": rd["hold_count"],
    "ask_count": rd["ask_count"],
    "duration_ms": rd["duration_ms"],
}))

g = client.post("/api/guard/test-poisoned", json={"attack_type": "injection"})
assert g.status_code == 200, g.text
gd = g.json()
assert gd["mode"] == "fixture" and not gd["live_bedrock"] and gd["verdict"] == "BLOCKED", f"Expected BLOCKED, got {gd}"
print("POST /api/guard/test-poisoned ->", g.status_code, json.dumps({
    "verdict": gd["verdict"],
    "live_bedrock": gd["live_bedrock"],
    "model": gd["model"],
    "latency_ms": gd.get("latency_ms"),
    "cost_inr": gd.get("cost_inr"),
    "engine": gd["engine"],
}))
print("[run.sh --check] All smoke checks passed!")
PY
  exit 0
fi

if [[ "${1:-}" == "--fields" ]]; then
  export DZC_DEMO_AUTH=true DZC_ALLOW_INFERENCE=true DZC_FIELDS_ONLY=true
  echo "[run.sh] Local synthetic Fields enabled. No model call until explicitly requested."
elif [[ "${1:-}" == "--demo" ]]; then
  export DZC_DEMO_AUTH=true
  echo "[run.sh] Local demo sessions enabled. Approvals are simulated."
fi

echo "[run.sh] Starting Lenskart Day-Zero Close FastAPI server on http://127.0.0.1:${PORT}"
exec "$PYTHON" -m uvicorn backend.app.main:app --host 127.0.0.1 --port "$PORT" --reload --reload-dir backend/app
