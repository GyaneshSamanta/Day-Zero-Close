"""Strict ``{value, confidence}`` parser, retry-once orchestrator, and lenient fallback.

Key guarantees:
  - ``_parse_json`` accepts raw JSON, fenced JSON, prose-wrapped JSON, and
    minor trailing-comma blemishes.
  - ``parse_strict_extraction`` enforces exact ``{"value": ..., "confidence": ...}``
    cell objects on every schema field and array row.
  - ``parse_with_retry`` validates strictly, optionally calls a single retry
    callback with violation details, and falls back to ``parse_lenient_extraction``
    wrapping any bare scalars with ``confidence=0.5, needs_review=True``.
"""
from __future__ import annotations

import json
import re
from typing import Any, Callable, Dict, List, Optional, Tuple, Union

from .schema import (
    ARRAY_SECTIONS,
    OCR_CONFIDENCE_CHECK_KEYS,
    SCALAR_FIELDS,
    SchemaField,
)
from .validators import parse_number

_TRAILING_COMMA_RE = re.compile(r",\s*([}\]])")
_TRUE_STRINGS = {"true", "yes", "1", "y", "हाँ", "是", "ใช่", "نعم", "ja"}
_FALSE_STRINGS = {"false", "no", "0", "n", "नहीं", "否", "ไม่ใช่", "لا", "nein"}


def _extract_balanced_json(s: str) -> Optional[str]:
    """Scan ``s`` for the first balanced JSON object ``{...}``."""
    start = s.find("{")
    if start == -1:
        return None
    depth = 0
    in_string = False
    escape = False
    for idx in range(start, len(s)):
        ch = s[idx]
        if in_string:
            if escape:
                escape = False
            elif ch == "\\":
                escape = True
            elif ch == '"':
                in_string = False
            continue
        if ch == '"':
            in_string = True
        elif ch == "{":
            depth += 1
        elif ch == "}":
            depth -= 1
            if depth == 0:
                return s[start : idx + 1]
    end = s.rfind("}")
    if end > start:
        return s[start : end + 1]
    return None


def _loads_tolerant(text: str) -> Any:
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        cleaned = _TRAILING_COMMA_RE.sub(r"\1", text)
        return json.loads(cleaned)


def _parse_json(raw: str) -> Union[Dict[str, Any], List[Any]]:
    """Accept raw JSON, code-fenced JSON, or JSON embedded in prose."""
    if not isinstance(raw, str) or not raw.strip():
        raise ValueError("Empty model response; expected JSON object")

    s = raw.strip()
    if s.startswith("```"):
        s = re.sub(r"^```(?:json|JSON)?\s*", "", s)
        s = re.sub(r"\s*```$", "", s)
    elif "```" in s:
        fence = re.search(r"```(?:json|JSON)?\s*(\{.*?\})\s*```", s, re.DOTALL)
        if fence:
            s = fence.group(1)

    parsed: Any
    try:
        parsed = _loads_tolerant(s)
    except json.JSONDecodeError:
        candidate = _extract_balanced_json(s)
        if candidate is None:
            raise ValueError(f"No JSON object found in response (len={len(raw)})") from None
        try:
            parsed = _loads_tolerant(candidate)
        except json.JSONDecodeError as exc:
            raise ValueError(f"Invalid JSON object in response: {exc}") from None

    # Some models wrap a single object in a 1-element list.
    if isinstance(parsed, list) and len(parsed) == 1 and isinstance(parsed[0], dict):
        parsed = parsed[0]
    if not isinstance(parsed, (dict, list)):
        raise ValueError(f"Parsed JSON is {type(parsed).__name__}, expected object")
    return parsed


def _clamp_confidence(val: Any) -> float:
    if isinstance(val, bool) or val is None:
        return 0.0
    if isinstance(val, (int, float)):
        num = float(val)
    else:
        parsed = parse_number(val)
        num = parsed if parsed is not None else 0.0
    if num < 0.0:
        return 0.0
    if num > 1.0:
        return 1.0
    return round(num, 4)


def _coerce_value(val: Any, kind: str) -> Any:
    if val is None:
        return None
    if kind == "numeric":
        return parse_number(val)
    if kind == "bool":
        if isinstance(val, bool):
            return val
        if isinstance(val, (int, float)):
            return bool(val)
        s = str(val).strip().lower()
        if s in _TRUE_STRINGS:
            return True
        if s in _FALSE_STRINGS:
            return False
        return None
    if isinstance(val, (dict, list)):
        return json.dumps(val, ensure_ascii=False)
    s = str(val).strip()
    return s if s != "" else None


def _is_strict_cell(raw_cell: Any) -> bool:
    if not isinstance(raw_cell, dict):
        return False
    if "value" not in raw_cell or "confidence" not in raw_cell:
        return False
    conf = raw_cell.get("confidence")
    if isinstance(conf, bool) or not isinstance(conf, (int, float)):
        return False
    return 0.0 <= float(conf) <= 1.0


def _normalize_cell_lenient(
    raw_cell: Any,
    spec: SchemaField,
) -> Tuple[Dict[str, Any], bool, Optional[str]]:
    """Normalize any cell (strict dict, partial dict, or bare scalar).

    Returns ``(cell, was_wrapped_scalar, violation_reason)``.
    """
    if _is_strict_cell(raw_cell):
        val = _coerce_value(raw_cell["value"], spec.kind)
        conf = _clamp_confidence(raw_cell["confidence"])
        return {"value": val, "confidence": conf}, False, None

    if isinstance(raw_cell, dict):
        if "value" in raw_cell:
            val = _coerce_value(raw_cell.get("value"), spec.kind)
            if val is None:
                return {"value": None, "confidence": 0.0}, False, "missing_or_invalid_confidence"
            conf = _clamp_confidence(raw_cell.get("confidence")) if "confidence" in raw_cell else 0.5
            cell: Dict[str, Any] = {"value": val, "confidence": conf}
            if "confidence" not in raw_cell or isinstance(raw_cell.get("confidence"), bool):
                cell["confidence"] = 0.5
                cell["needs_review"] = True
                return cell, True, "missing_or_invalid_confidence"
            return cell, False, "invalid_confidence_range"
        # Arbitrary dict without "value" key — wrap as needs_review
        val = _coerce_value(raw_cell, spec.kind)
        return (
            {"value": val, "confidence": 0.5, "needs_review": True},
            True,
            "dict_missing_value_key",
        )

    # Bare scalar (including None)
    val = _coerce_value(raw_cell, spec.kind)
    if val is None:
        return {"value": None, "confidence": 0.0}, False, "bare_null_scalar"
    return (
        {"value": val, "confidence": 0.5, "needs_review": True},
        True,
        "bare_scalar_wrapped",
    )


def _compute_min_critical_confidence(normalized: Dict[str, Any]) -> Optional[float]:
    confs: List[float] = []
    for key in OCR_CONFIDENCE_CHECK_KEYS:
        cell = normalized.get(key)
        if isinstance(cell, dict) and cell.get("value") is not None:
            conf = cell.get("confidence")
            if isinstance(conf, (int, float)) and not isinstance(conf, bool):
                confs.append(float(conf))
    if not confs:
        return None
    return round(min(confs), 4)


def _finalize_ocr_min_confidence(normalized: Dict[str, Any]) -> None:
    """Populate or tighten ``ocr_min_confidence`` deterministically."""
    computed = _compute_min_critical_confidence(normalized)
    existing = normalized.get("ocr_min_confidence")
    existing_val = (
        parse_number(existing.get("value"))
        if isinstance(existing, dict) and existing.get("value") is not None
        else None
    )
    if computed is None:
        if not isinstance(existing, dict):
            normalized["ocr_min_confidence"] = {"value": None, "confidence": 0.0}
        return
    if existing_val is None or computed < existing_val:
        normalized["ocr_min_confidence"] = {"value": computed, "confidence": 1.0}


def _normalize_dict(
    parsed: Dict[str, Any],
    *,
    strict_check: bool,
) -> Tuple[Dict[str, Any], List[str], int]:
    """Normalize a parsed JSON dict against ``schema.py``.

    Returns ``(normalized, violations, wrapped_scalar_count)``.
    """
    normalized: Dict[str, Any] = {}
    violations: List[str] = []
    wrapped_count = 0

    for spec in SCALAR_FIELDS:
        if spec.key not in parsed:
            normalized[spec.key] = {"value": None, "confidence": 0.0}
            if strict_check:
                violations.append(f"missing_key:{spec.key}")
            continue
        cell, wrapped, reason = _normalize_cell_lenient(parsed[spec.key], spec)
        normalized[spec.key] = cell
        if wrapped:
            wrapped_count += 1
        if reason:
            violations.append(f"{reason}:{spec.key}")

    for section, row_specs in ARRAY_SECTIONS.items():
        if section not in parsed:
            normalized[section] = []
            if strict_check:
                violations.append(f"missing_section:{section}")
            continue
        raw_rows = parsed[section]
        if raw_rows is None:
            normalized[section] = []
            violations.append(f"null_section:{section}")
            continue
        if not isinstance(raw_rows, list):
            normalized[section] = []
            violations.append(f"non_list_section:{section}")
            continue
        rows_out: List[Dict[str, Any]] = []
        for idx, raw_row in enumerate(raw_rows):
            if not isinstance(raw_row, dict):
                violations.append(f"non_dict_row:{section}[{idx}]")
                continue
            row_out: Dict[str, Any] = {}
            for rspec in row_specs:
                if rspec.key not in raw_row:
                    row_out[rspec.key] = {"value": None, "confidence": 0.0}
                    if strict_check:
                        violations.append(f"missing_row_key:{section}[{idx}].{rspec.key}")
                    continue
                cell, wrapped, reason = _normalize_cell_lenient(raw_row[rspec.key], rspec)
                row_out[rspec.key] = cell
                if wrapped:
                    wrapped_count += 1
                if reason:
                    violations.append(f"{reason}:{section}[{idx}].{rspec.key}")
            rows_out.append(row_out)
        normalized[section] = rows_out

    _finalize_ocr_min_confidence(normalized)
    return normalized, violations, wrapped_count


def parse_strict_extraction(raw: str) -> Tuple[Dict[str, Any], List[str]]:
    """Parse ``raw`` JSON and report any strict ``{value, confidence}`` violations."""
    parsed = _parse_json(raw)
    if not isinstance(parsed, dict):
        raise ValueError("Expected top-level JSON object for extraction")
    normalized, violations, _ = _normalize_dict(parsed, strict_check=True)
    return normalized, violations


def parse_lenient_extraction(raw: str) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    """Parse ``raw`` JSON leniently, wrapping bare scalars with ``confidence=0.5, needs_review=True``."""
    parsed = _parse_json(raw)
    if not isinstance(parsed, dict):
        raise ValueError("Expected top-level JSON object for extraction")
    normalized, violations, wrapped_count = _normalize_dict(parsed, strict_check=False)
    meta = {
        "parse_mode": "lenient_fallback",
        "retried": False,
        "needs_review": wrapped_count > 0 or bool(violations),
        "wrapped_scalar_count": wrapped_count,
        "violations": violations[:25],
    }
    return normalized, meta


def _build_retry_instruction(violations: List[str], parse_error: Optional[str] = None) -> str:
    if parse_error:
        return (
            f"Your previous output could not be parsed as valid JSON ({parse_error}). "
            "Return ONLY a single valid JSON object matching the exact schema where EVERY "
            'leaf field is {"value": <scalar or null>, "confidence": <0.0 to 1.0>}. '
            "Do not include markdown fences or explanatory prose."
        )
    sample = ", ".join(violations[:12])
    return (
        "Your previous JSON did not strictly match the required {value, confidence} schema. "
        f"Violations detected: {sample}. "
        "Re-emit ONLY a single valid JSON object where EVERY scalar field and array row cell "
        'is an object {"value": <scalar or null>, "confidence": <0.0 to 1.0>} and NO schema '
        "key is omitted. Do not include markdown fences or prose."
    )


def parse_with_retry(
    raw: str,
    retry_fn: Optional[Callable[[str], str]] = None,
) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    """Strict ``{value, confidence}`` parser with single retry and lenient fallback.

    1. Attempt strict JSON + schema validation on ``raw``.
    2. If JSON parsing fails or any strict violation exists, invoke ``retry_fn``
       at most once (when provided) with corrective feedback.
    3. If the retry passes strict validation, return ``parse_mode="strict_after_retry"``.
    4. Otherwise fall back to lenient wrapping of bare scalars with
       ``confidence=0.5, needs_review=True``.
    """
    first_error: Optional[str] = None
    first_violations: List[str] = []
    first_normalized: Optional[Dict[str, Any]] = None
    first_wrapped = 0

    try:
        parsed = _parse_json(raw)
        if not isinstance(parsed, dict):
            first_error = "top-level JSON is not an object"
        else:
            first_normalized, first_violations, first_wrapped = _normalize_dict(
                parsed, strict_check=True
            )
            if not first_violations:
                return first_normalized, {
                    "parse_mode": "strict",
                    "retried": False,
                    "needs_review": False,
                    "wrapped_scalar_count": 0,
                    "violations": [],
                }
    except Exception as exc:
        first_error = str(exc)

    retried = False
    best_normalized = first_normalized
    best_violations = first_violations
    best_wrapped = first_wrapped
    last_error = first_error

    if retry_fn is not None:
        retried = True
        retry_prompt = _build_retry_instruction(first_violations, first_error)
        retry_raw = retry_fn(retry_prompt)
        try:
            retry_parsed = _parse_json(retry_raw)
            if not isinstance(retry_parsed, dict):
                last_error = "retry top-level JSON is not an object"
            else:
                r_norm, r_violations, r_wrapped = _normalize_dict(
                    retry_parsed, strict_check=True
                )
                if not r_violations:
                    return r_norm, {
                        "parse_mode": "strict_after_retry",
                        "retried": True,
                        "needs_review": False,
                        "wrapped_scalar_count": 0,
                        "violations": [],
                    }
                best_normalized = r_norm
                best_violations = r_violations
                best_wrapped = r_wrapped
                last_error = None
        except Exception as exc:
            last_error = str(exc)

    if best_normalized is None:
        raise ValueError(
            f"Unable to parse model extraction JSON after retry={retried}: {last_error}"
        )

    return best_normalized, {
        "parse_mode": "lenient_fallback",
        "retried": retried,
        "needs_review": True,
        "wrapped_scalar_count": best_wrapped,
        "violations": best_violations[:25],
    }
