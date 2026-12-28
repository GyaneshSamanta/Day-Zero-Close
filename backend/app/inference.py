"""Per-invocation evidence. A model guard and a managed guardrail are distinct."""
from datetime import datetime, timezone
import hashlib
import os
from threading import Lock
from typing import Any

from .aws_clients import apply_bedrock_guardrail, DEFAULT_AWS_REGION


class InferenceUnavailable(Exception):
    pass


_lock = Lock()
_observations: dict = {}


def receipt(client: Any, response: dict, model: str) -> dict:
    meta = response.get("ResponseMetadata", {})
    identity = meta.get("RequestId")
    usage = response.get("usage", {})
    if (client.meta.region_name != DEFAULT_AWS_REGION
            or client.meta.endpoint_url != f"https://bedrock-runtime.{DEFAULT_AWS_REGION}.amazonaws.com"
            or meta.get("HTTPStatusCode") != 200 or not isinstance(identity, str) or not identity
            or response.get("stopReason") != "end_turn"
            or not all(type(usage.get(k)) is int and usage[k] > 0 for k in ("inputTokens", "outputTokens"))):
        raise InferenceUnavailable("Incomplete Converse response metadata")
    evidence = {
        "operation": "Converse", "model": model, "region": DEFAULT_AWS_REGION,
        "reference": hashlib.sha256(identity.encode()).hexdigest()[:16],
        "observed_at": datetime.now(timezone.utc).isoformat(),
    }
    return evidence


def record_result(evidence: dict) -> None:
    with _lock:
        _observations[evidence["model"]] = evidence.copy()


def observations() -> list:
    with _lock:
        return sorted(_observations.values(), key=lambda entry: entry["observed_at"], reverse=True)


def enabled(*, fields=False) -> bool:
    # Keep the reviewed S3 data path independent from external model invocation.
    return (os.getenv("DZC_ALLOW_INFERENCE") == "true"
            and (fields or os.getenv("DZC_FIELDS_ONLY") != "true")
            and os.getenv("DZC_DATASET_SOURCE", "local").strip().lower() == "local")


def managed_requested() -> bool:
    return bool(os.getenv("BEDROCK_GUARDRAIL_ID") or os.getenv("BEDROCK_GUARDRAIL_VERSION")
                or os.getenv("DZC_REQUIRE_GUARDRAIL", "").lower() == "true")


def check_input(text: str, has_attachment: bool) -> None:
    if not managed_requested():
        return
    # ApplyGuardrail below covers text only. Never imply coverage of a PDF or image.
    if has_attachment:
        raise InferenceUnavailable("Managed attachment review is unavailable.")
    result = apply_bedrock_guardrail(text, "INPUT")
    if not result.get("ok") or result.get("action") != "NONE":
        raise InferenceUnavailable("Managed input review stopped this request.")


def display_text(text: str) -> str:
    if not managed_requested():
        return text
    result = apply_bedrock_guardrail(text, "OUTPUT")
    if not result.get("ok") or result.get("action") not in ("NONE", "GUARDRAIL_INTERVENED"):
        raise InferenceUnavailable("Managed output review unavailable.")
    # Do not display original text on an intervention, including partial output masking.
    if result.get("blocked"):
        return "Content withheld by managed review."
    return result["sanitized_text"]
