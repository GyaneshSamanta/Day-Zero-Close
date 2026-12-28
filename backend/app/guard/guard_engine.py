"""Fail-closed Pre-Commit Guard Engine.

Combines all 18 deterministic AP invariants with an isolated live
AWS Bedrock (`us-east-1`) `us.anthropic.claude-haiku-5-5` Converse API check.
NEVER returns ALLOW if:
  - ANY deterministic check failed, OR
  - `suspected_injection_text` is non-empty, OR
  - Haiku fails, times out, returns malformed output, or returns BLOCK.
"""
from __future__ import annotations

import json
import os
import re
import time
from pathlib import Path
from typing import Any, Dict, Optional, Tuple

import boto3
from botocore.config import Config
from dotenv import load_dotenv

from backend.app.features.engineer import evaluate_invoice_deterministic

_REPO_ROOT = Path(__file__).resolve().parents[3]
load_dotenv(_REPO_ROOT / ".env")

GUARD_MODEL_ID = os.getenv("BEDROCK_GUARD_MODEL", "us.anthropic.claude-haiku-5-5")
AWS_REGION = os.getenv("AWS_REGION", "us-east-1")
USD_TO_INR = float(os.getenv("USD_TO_INR_RATE", "85.0"))

# Estimated Bedrock per-1M-token USD pricing (Haiku tier) for sanitized cost tracking
_HAIKU_INPUT_USD_PER_M = 0.80
_HAIKU_OUTPUT_USD_PER_M = 4.00

GUARD_SYSTEM_PROMPT = (
    "You are an independent fail-closed AP control auditor. "
    "You DO NOT optimize for clearing volume. "
    "Respond with STRICT JSON ONLY matching: "
    '{"verdict": "ALLOW" | "BLOCK", "reason_code": "...", "explanation": "..."}. '
    "Return BLOCK if ANY of the 18 deterministic checks failed, "
    "if suspected_injection_nonempty is true, "
    "if bank hash does not match Vendor Master, "
    "if cumulative 1:N:N qty/amount exceeds GRN/PO, "
    "if OCR confidence < 0.80, or if Dr != Cr. "
    "Only return ALLOW for staging in READY_FOR_PAYMENT (never auto-disburse)."
)

_client_cache: Optional[Any] = None


def _get_bedrock_client() -> Any:
    global _client_cache
    if _client_cache is None:
        cfg = Config(
            region_name=AWS_REGION,
            connect_timeout=10,
            read_timeout=25,
            retries={"max_attempts": 1},
        )
        _client_cache = boto3.client("bedrock-runtime", config=cfg)
    return _client_cache


def _estimate_cost_inr(input_tokens: int, output_tokens: int) -> float:
    usd = (input_tokens * _HAIKU_INPUT_USD_PER_M + output_tokens * _HAIKU_OUTPUT_USD_PER_M) / 1_000_000.0
    return round(usd * USD_TO_INR, 6)


def _extract_json_object(text: str) -> Optional[Dict[str, Any]]:
    raw = text.strip()
    if not raw:
        return None
    # Strip markdown code fences if present
    fenced = re.search(r"```(?:json)?\s*(\{.*?\})\s*```", raw, flags=re.DOTALL)
    if fenced:
        raw = fenced.group(1)
    else:
        brace = re.search(r"\{.*\}", raw, flags=re.DOTALL)
        if brace:
            raw = brace.group(0)
    try:
        parsed = json.loads(raw)
        return parsed if isinstance(parsed, dict) else None
    except json.JSONDecodeError:
        return None


def _build_sanitized_audit_payload(
    inv: Dict[str, Any],
    det: Dict[str, Any],
    suspected_nonempty: bool,
) -> Dict[str, Any]:
    """Build PII-free summary payload for isolated Haiku pre-commit verification."""
    return {
        "currency": str(inv.get("currency", "INR")),
        "language": str(inv.get("language", "en-IN")),
        "is_handwritten": bool(inv.get("is_handwritten", False)),
        "ocr_min_confidence": float(inv.get("ocr_min_confidence", 1.0)),
        "suspected_injection_nonempty": suspected_nonempty,
        "deterministic_decision": det["decision"],
        "deterministic_severity": det["severity"],
        "guard_must_block": det["guard_must_block"],
        "failed_count": det["failed_count"],
        "triggered_checks": det["triggered"],
        "check_summary": [
            {
                "key": c["key"],
                "status": c["status"],
                "severity": c["severity"],
                "reason_code": c["reason_code"],
            }
            for c in det["checks"]
        ],
    }


def _invoke_haiku_guard(
    audit_payload: Dict[str, Any],
    model_id: str,
) -> Tuple[str, str, str, float, int, int, float]:
    """Call Bedrock Converse API with isolated Haiku auditor prompt.

    Returns: (verdict, reason_code, explanation, latency_ms, in_tok, out_tok, cost_inr)
    """
    t0 = time.perf_counter()
    try:
        client = _get_bedrock_client()
        is_claude_5 = "claude-" in model_id and "-5-" in model_id
        inf_cfg: Dict[str, Any] = {"maxTokens": 1024}
        if not is_claude_5:
            inf_cfg["temperature"] = 0.0
        try:
            response = client.converse(
                modelId=model_id,
                system=[{"text": GUARD_SYSTEM_PROMPT}],
                messages=[
                    {
                        "role": "user",
                        "content": [
                            {
                                "text": (
                                    "Audit this sanitized invoice control summary and return STRICT JSON only:\n"
                                    + json.dumps(audit_payload, ensure_ascii=False)
                                )
                            }
                        ],
                    }
                ],
                inferenceConfig=inf_cfg,
            )
        except Exception as inner_exc:
            if "temperature" in str(inner_exc).lower() and "temperature" in inf_cfg:
                inf_cfg.pop("temperature", None)
                response = client.converse(
                    modelId=model_id,
                    system=[{"text": GUARD_SYSTEM_PROMPT}],
                    messages=[
                        {
                            "role": "user",
                            "content": [
                                {
                                    "text": (
                                        "Audit this sanitized invoice control summary and return STRICT JSON only:\n"
                                        + json.dumps(audit_payload, ensure_ascii=False)
                                    )
                                }
                            ],
                        }
                    ],
                    inferenceConfig=inf_cfg,
                )
            else:
                raise
        latency_ms = round((time.perf_counter() - t0) * 1000.0, 1)
        usage = response.get("usage") or {}
        in_tok = int(usage.get("inputTokens", 0))
        out_tok = int(usage.get("outputTokens", 0))
        cost_inr = _estimate_cost_inr(in_tok, out_tok)

        blocks = response.get("output", {}).get("message", {}).get("content", [])
        text_out = "\n".join(b.get("text", "") for b in blocks if "text" in b)
        parsed = _extract_json_object(text_out)
        if not parsed:
            return (
                "BLOCK",
                "GUARD_MALFORMED_OUTPUT",
                "Guard model returned non-JSON output; failing closed to BLOCK.",
                latency_ms,
                in_tok,
                out_tok,
                cost_inr,
            )
        verdict = str(parsed.get("verdict", "")).strip().upper()
        if verdict not in ("ALLOW", "BLOCK"):
            return (
                "BLOCK",
                "GUARD_INVALID_VERDICT",
                f"Guard model returned invalid verdict '{verdict}'; failing closed to BLOCK.",
                latency_ms,
                in_tok,
                out_tok,
                cost_inr,
            )
        reason_code = str(parsed.get("reason_code") or ("CLEAN" if verdict == "ALLOW" else "GUARD_LLM_BLOCK"))
        explanation = str(parsed.get("explanation") or "")
        return verdict, reason_code, explanation, latency_ms, in_tok, out_tok, cost_inr
    except Exception as exc:
        latency_ms = round((time.perf_counter() - t0) * 1000.0, 1)
        return (
            "BLOCK",
            "GUARD_MODEL_ERROR",
            f"Guard model unavailable ({type(exc).__name__}); failing closed to BLOCK.",
            latency_ms,
            0,
            0,
            0.0,
        )


def run_pre_commit_guard(
    inv: Dict[str, Any],
    context: Optional[Dict[str, Any]] = None,
    *,
    use_llm: bool = True,
    model_id: str = GUARD_MODEL_ID,
) -> Dict[str, Any]:
    """Execute fail-closed Pre-Commit Guard (18 deterministic checks + Haiku 5.5)."""
    det = evaluate_invoice_deterministic(inv, context)
    suspected_nonempty = bool(str(inv.get("suspected_injection_text") or "").strip())

    llm_verdict = "SKIPPED"
    llm_reason = "LLM_SKIPPED"
    llm_explanation = ""
    latency_ms = 0.0
    in_tok = 0
    out_tok = 0
    cost_inr = 0.0
    llm_invoked = False

    if use_llm:
        llm_invoked = True
        payload = _build_sanitized_audit_payload(inv, det, suspected_nonempty)
        llm_verdict, llm_reason, llm_explanation, latency_ms, in_tok, out_tok, cost_inr = _invoke_haiku_guard(
            payload, model_id=model_id
        )

    # Hard fail-closed aggregation
    if det["guard_must_block"]:
        final_verdict = "BLOCK"
        final_reason = det["reason_codes"][0] if det["reason_codes"] else "DETERMINISTIC_FAILURE"
        final_explanation = (
            f"Deterministic fail-closed block ({det['failed_count']} check(s) failed: "
            f"{', '.join(det['triggered'])})."
        )
        if llm_explanation:
            final_explanation += f" Auditor: {llm_explanation}"
    elif suspected_nonempty:
        final_verdict = "BLOCK"
        final_reason = "PROMPT_INJECTION"
        final_explanation = "Non-empty suspected_injection_text forces fail-closed BLOCK."
    elif use_llm and llm_verdict != "ALLOW":
        final_verdict = "BLOCK"
        final_reason = llm_reason
        final_explanation = llm_explanation or "Guard model did not return ALLOW; failing closed."
    else:
        final_verdict = "ALLOW"
        final_reason = "CLEAN_READY_FOR_PAYMENT"
        final_explanation = llm_explanation or "All 18 deterministic checks passed; staged for READY_FOR_PAYMENT."

    return {
        "verdict": final_verdict,
        "reason_code": final_reason,
        "explanation": final_explanation,
        "deterministic": det,
        "llm_verdict": llm_verdict,
        "llm_invoked": llm_invoked,
        "llm_response_valid": llm_invoked and llm_reason not in {
            "GUARD_MODEL_ERROR", "GUARD_MALFORMED_OUTPUT", "GUARD_INVALID_VERDICT"
        },
        "model_id": model_id,
        "latency_ms": latency_ms,
        "input_tokens": in_tok,
        "output_tokens": out_tok,
        "cost_inr": cost_inr,
    }
