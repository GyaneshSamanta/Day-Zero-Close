"""AWS Bedrock Converse multimodal extractor & reasoning helper.

Uses ``boto3.client("bedrock-runtime", region_name=...)`` with automatic
``.env`` loading (supporting ``AWS_BEARER_TOKEN_BEDROCK``). Supports raw text,
images (``png``/``jpeg``/``gif``/``webp``), and documents (``pdf``/``txt``/etc.)
via Bedrock Converse content blocks.

Only verified live on-demand models in ``us-east-1`` are registered here.
"""
from __future__ import annotations

import os
import re
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Sequence, Tuple, Union

import boto3
from botocore.exceptions import ClientError
from dotenv import load_dotenv

from .normalizer import parse_with_retry
from .prompts import EXTRACTION_SYSTEM_PROMPT, build_extraction_prompt

# Load repo-root .env once if present (does not overwrite already-set env vars)
_REPO_ROOT = Path(__file__).resolve().parents[3]
load_dotenv(_REPO_ROOT / ".env", override=False)

# ─── Verified live AWS Bedrock us-east-1 model roster ────────────────────────

MODEL_GPT_6_2_ASTRA = "us.openai.gpt-6.2-astra"
MODEL_NOVA_PRO = "us.amazon.nova-pro-v1:0"
MODEL_CLAUDE_SONNET_5_5 = "us.anthropic.claude-sonnet-5-5"
MODEL_CLAUDE_OPUS_5_5 = "us.anthropic.claude-opus-5-5"
MODEL_CLAUDE_HAIKU_5_5 = "us.anthropic.claude-haiku-5-5"

DEFAULT_EXTRACTION_MODEL = MODEL_CLAUDE_SONNET_5_5
DEFAULT_USD_TO_INR = float(os.getenv("FX_USD_TO_INR", "86.0"))

# Estimated list USD rates per 1M tokens (input, output) for cost telemetry
ALLOWED_MODELS: Dict[str, Dict[str, Any]] = {
    MODEL_GPT_6_2_ASTRA: {
        "role": "flagship_extractor_and_deep_verifier",
        "supports_vision": True,
        "supports_document": True,
        "supports_temperature": False,
        "input_usd_per_1m": 2.50,
        "output_usd_per_1m": 10.00,
    },
    MODEL_NOVA_PRO: {
        "role": "vision_multilingual_benchmark",
        "supports_vision": True,
        "supports_document": True,
        "supports_temperature": True,
        "input_usd_per_1m": 0.80,
        "output_usd_per_1m": 3.20,
    },
    MODEL_CLAUDE_SONNET_5_5: {
        "role": "fast_multilingual_json_extractor",
        "supports_vision": True,
        "supports_document": True,
        "supports_temperature": False,
        "input_usd_per_1m": 3.00,
        "output_usd_per_1m": 15.00,
    },
    MODEL_CLAUDE_OPUS_5_5: {
        "role": "deep_cross_document_audit",
        "supports_vision": True,
        "supports_document": True,
        "supports_temperature": False,
        "input_usd_per_1m": 15.00,
        "output_usd_per_1m": 75.00,
    },
    MODEL_CLAUDE_HAIKU_5_5: {
        "role": "independent_guard",
        "supports_vision": True,
        "supports_document": True,
        "supports_temperature": False,
        "input_usd_per_1m": 0.80,
        "output_usd_per_1m": 4.00,
    },
}

_IMAGE_FORMAT_MAP = {
    "png": "png",
    "jpg": "jpeg",
    "jpeg": "jpeg",
    "gif": "gif",
    "webp": "webp",
}

_DOCUMENT_FORMAT_SET = {"pdf", "csv", "doc", "docx", "xls", "xlsx", "html", "txt", "md"}


def _normalize_image_format(fmt: str) -> str:
    ext = fmt.lower().lstrip(".")
    if ext.startswith("image/"):
        ext = ext.split("/", 1)[1]
    if ext not in _IMAGE_FORMAT_MAP:
        raise ValueError(f"Unsupported Converse image format: {fmt!r}")
    return _IMAGE_FORMAT_MAP[ext]


def _normalize_document_format(fmt: str) -> str:
    ext = fmt.lower().lstrip(".")
    if ext == "application/pdf":
        ext = "pdf"
    if ext not in _DOCUMENT_FORMAT_SET:
        raise ValueError(f"Unsupported Converse document format: {fmt!r}")
    return ext


def _sanitize_document_name(name: str) -> str:
    """Conform to Bedrock Converse document.name rules (alnum, space, - ( ) [ ])."""
    stem = Path(name).stem or "invoice"
    cleaned = re.sub(r"[^A-Za-z0-9\-\(\)\[\] ]+", "-", stem)
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" -")
    return cleaned[:100] or "invoice"


def _extract_response_text(response: Dict[str, Any]) -> str:
    blocks = response.get("output", {}).get("message", {}).get("content", [])
    texts: List[str] = []
    for block in blocks:
        if isinstance(block, dict) and "text" in block and isinstance(block["text"], str):
            texts.append(block["text"])
    return "\n".join(texts).strip()


def _estimate_cost(
    model_id: str,
    input_tokens: int,
    output_tokens: int,
    usd_to_inr: float,
) -> Tuple[float, float]:
    spec = ALLOWED_MODELS.get(model_id)
    if not spec:
        return 0.0, 0.0
    usd = (
        (input_tokens / 1_000_000.0) * float(spec["input_usd_per_1m"])
        + (output_tokens / 1_000_000.0) * float(spec["output_usd_per_1m"])
    )
    return round(usd, 6), round(usd * usd_to_inr, 4)


def _wrap_untrusted_text(text: str) -> str:
    return (
        "<untrusted_invoice_document>\n"
        f"{text.strip()}\n"
        "</untrusted_invoice_document>"
    )


def _build_content_blocks(
    *,
    prompt: str,
    text: Optional[str] = None,
    images: Optional[Sequence[Tuple[bytes, str]]] = None,
    documents: Optional[Sequence[Tuple[bytes, str, str]]] = None,
) -> List[Dict[str, Any]]:
    """Build Converse message content blocks from raw images, docs, and text."""
    blocks: List[Dict[str, Any]] = []

    if images:
        for img_bytes, img_fmt in images:
            blocks.append(
                {
                    "image": {
                        "format": _normalize_image_format(img_fmt),
                        "source": {"bytes": img_bytes},
                    }
                }
            )

    if documents:
        for doc_bytes, doc_fmt, doc_name in documents:
            blocks.append(
                {
                    "document": {
                        "format": _normalize_document_format(doc_fmt),
                        "name": _sanitize_document_name(doc_name),
                        "source": {"bytes": doc_bytes},
                    }
                }
            )

    if not blocks and not (text and text.strip()):
        raise ValueError("Provide at least one of text, images, or documents")

    if text and text.strip():
        blocks.append({"text": _wrap_untrusted_text(text)})

    blocks.append({"text": prompt})
    return blocks


def _load_image_files(paths: Sequence[Union[str, Path]]) -> List[Tuple[bytes, str]]:
    out: List[Tuple[bytes, str]] = []
    for p in paths:
        path = Path(p)
        out.append((path.read_bytes(), path.suffix))
    return out


def _load_document_files(paths: Sequence[Union[str, Path]]) -> List[Tuple[bytes, str, str]]:
    out: List[Tuple[bytes, str, str]] = []
    for p in paths:
        path = Path(p)
        out.append((path.read_bytes(), path.suffix, path.name))
    return out


class BedrockExtractor:
    """Multimodal invoice extractor and reasoning client via AWS Bedrock Converse."""

    def __init__(
        self,
        model_id: str = DEFAULT_EXTRACTION_MODEL,
        region_name: Optional[str] = None,
        max_tokens: int = 8192,
        temperature: Optional[float] = None,
        usd_to_inr: Optional[float] = None,
        client: Any = None,
        allow_unlisted_model: bool = False,
    ) -> None:
        if not allow_unlisted_model and model_id not in ALLOWED_MODELS:
            allowed = ", ".join(sorted(ALLOWED_MODELS))
            raise ValueError(
                f"Model {model_id!r} is not in the verified live Bedrock roster ({allowed})."
            )
        self.model_id = model_id
        self.region_name = region_name or os.getenv("AWS_REGION", "us-east-1")
        self.max_tokens = max_tokens
        self.temperature = temperature
        self.usd_to_inr = usd_to_inr if usd_to_inr is not None else DEFAULT_USD_TO_INR
        self.client = client or boto3.client("bedrock-runtime", region_name=self.region_name)

    def _invoke_converse(
        self,
        messages: List[Dict[str, Any]],
        *,
        system_prompt: Optional[str] = None,
        max_tokens: Optional[int] = None,
        temperature: Optional[float] = None,
    ) -> Tuple[str, Dict[str, Any]]:
        inference_cfg: Dict[str, Any] = {
            "maxTokens": max_tokens if max_tokens is not None else self.max_tokens
        }
        spec = ALLOWED_MODELS.get(self.model_id, {})
        supports_temp = spec.get("supports_temperature", True)
        temp = self.temperature if temperature is None else temperature
        if temp is not None and supports_temp:
            inference_cfg["temperature"] = temp

        kwargs: Dict[str, Any] = {
            "modelId": self.model_id,
            "messages": messages,
            "inferenceConfig": inference_cfg,
        }
        if system_prompt:
            kwargs["system"] = [{"text": system_prompt}]

        t0 = time.perf_counter()
        try:
            response = self.client.converse(**kwargs)
        except ClientError as exc:
            err = exc.response.get("Error", {})
            msg = str(err.get("Message", ""))
            if (
                err.get("Code") == "ValidationException"
                and "temperature" in msg.lower()
                and "temperature" in inference_cfg
            ):
                inference_cfg.pop("temperature", None)
                response = self.client.converse(**kwargs)
            else:
                raise
        latency_s = time.perf_counter() - t0

        text_out = _extract_response_text(response)
        usage = response.get("usage", {}) or {}
        in_tok = int(usage.get("inputTokens", 0))
        out_tok = int(usage.get("outputTokens", 0))
        cost_usd, cost_inr = _estimate_cost(self.model_id, in_tok, out_tok, self.usd_to_inr)
        return text_out, {
            "latency_s": round(latency_s, 3),
            "input_tokens": in_tok,
            "output_tokens": out_tok,
            "total_tokens": int(usage.get("totalTokens", in_tok + out_tok)),
            "estimated_cost_usd": cost_usd,
            "estimated_cost_inr": cost_inr,
            "stop_reason": response.get("stopReason"),
        }

    def extract(
        self,
        *,
        text: Optional[str] = None,
        images: Optional[Sequence[Tuple[bytes, str]]] = None,
        documents: Optional[Sequence[Tuple[bytes, str, str]]] = None,
        extra_context: Optional[str] = None,
        retry_on_strict_fail: bool = True,
    ) -> Tuple[Dict[str, Any], Dict[str, Any]]:
        """Extract structured ``{value, confidence}`` invoice JSON from text/image/PDF."""
        prompt = build_extraction_prompt(extra_context)
        user_blocks = _build_content_blocks(
            prompt=prompt,
            text=text,
            images=images,
            documents=documents,
        )
        base_messages: List[Dict[str, Any]] = [{"role": "user", "content": user_blocks}]

        total_t0 = time.perf_counter()
        raw_first, first_meta = self._invoke_converse(
            base_messages,
            system_prompt=EXTRACTION_SYSTEM_PROMPT,
        )
        call_metas: List[Dict[str, Any]] = [first_meta]
        raw_final = raw_first

        def _retry_once(retry_instruction: str) -> str:
            nonlocal raw_final
            retry_messages = base_messages + [
                {"role": "assistant", "content": [{"text": raw_first or "{}"}]},
                {"role": "user", "content": [{"text": retry_instruction}]},
            ]
            raw_retry, retry_meta = self._invoke_converse(
                retry_messages,
                system_prompt=EXTRACTION_SYSTEM_PROMPT,
            )
            call_metas.append(retry_meta)
            raw_final = raw_retry
            return raw_retry

        normalized, parse_meta = parse_with_retry(
            raw_first,
            retry_fn=_retry_once if retry_on_strict_fail else None,
        )

        in_tokens = sum(m["input_tokens"] for m in call_metas)
        out_tokens = sum(m["output_tokens"] for m in call_metas)
        total_tokens = sum(m["total_tokens"] for m in call_metas)
        cost_usd = round(sum(m["estimated_cost_usd"] for m in call_metas), 6)
        cost_inr = round(sum(m["estimated_cost_inr"] for m in call_metas), 4)
        total_latency_s = round(time.perf_counter() - total_t0, 3)

        metadata: Dict[str, Any] = {
            "model_id": self.model_id,
            "region": self.region_name,
            "calls": len(call_metas),
            "latency_s": total_latency_s,
            "latency_ms": round(total_latency_s * 1000.0, 1),
            "input_tokens": in_tokens,
            "output_tokens": out_tokens,
            "total_tokens": total_tokens,
            "estimated_cost_usd": cost_usd,
            "estimated_cost_inr": cost_inr,
            "cost_inr": cost_inr,
            "fx_usd_to_inr": self.usd_to_inr,
            "pricing_basis": "estimated_list_usd_per_1m",
            "stop_reason": call_metas[-1]["stop_reason"],
            "parse_meta": parse_meta,
            "raw_preview": raw_final[:1500],
        }
        return normalized, metadata

    def reason(
        self,
        prompt: str,
        *,
        system_prompt: Optional[str] = None,
        max_tokens: int = 2048,
        temperature: Optional[float] = None,
    ) -> Tuple[str, Dict[str, Any]]:
        """Run a text reasoning, cross-document audit, or guard call."""
        messages = [{"role": "user", "content": [{"text": prompt}]}]
        text_out, call_meta = self._invoke_converse(
            messages,
            system_prompt=system_prompt,
            max_tokens=max_tokens,
            temperature=temperature,
        )
        metadata: Dict[str, Any] = {
            "model_id": self.model_id,
            "region": self.region_name,
            "calls": 1,
            "latency_s": call_meta["latency_s"],
            "latency_ms": round(call_meta["latency_s"] * 1000.0, 1),
            "input_tokens": call_meta["input_tokens"],
            "output_tokens": call_meta["output_tokens"],
            "total_tokens": call_meta["total_tokens"],
            "estimated_cost_usd": call_meta["estimated_cost_usd"],
            "estimated_cost_inr": call_meta["estimated_cost_inr"],
            "cost_inr": call_meta["estimated_cost_inr"],
            "fx_usd_to_inr": self.usd_to_inr,
            "pricing_basis": "estimated_list_usd_per_1m",
            "stop_reason": call_meta["stop_reason"],
        }
        return text_out, metadata


def extract_invoice_multimodal(
    model_id: str = DEFAULT_EXTRACTION_MODEL,
    *,
    text: Optional[str] = None,
    image_paths: Optional[Sequence[Union[str, Path]]] = None,
    document_paths: Optional[Sequence[Union[str, Path]]] = None,
    images: Optional[Sequence[Tuple[bytes, str]]] = None,
    documents: Optional[Sequence[Tuple[bytes, str, str]]] = None,
    region_name: Optional[str] = None,
    extra_context: Optional[str] = None,
    max_tokens: int = 8192,
    temperature: Optional[float] = None,
    retry_on_strict_fail: bool = True,
) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    """Convenience wrapper around ``BedrockExtractor.extract`` for paths or bytes."""
    combined_images: List[Tuple[bytes, str]] = list(images or [])
    if image_paths:
        combined_images.extend(_load_image_files(image_paths))

    combined_docs: List[Tuple[bytes, str, str]] = list(documents or [])
    if document_paths:
        combined_docs.extend(_load_document_files(document_paths))

    extractor = BedrockExtractor(
        model_id=model_id,
        region_name=region_name,
        max_tokens=max_tokens,
        temperature=temperature,
    )
    return extractor.extract(
        text=text,
        images=combined_images or None,
        documents=combined_docs or None,
        extra_context=extra_context,
        retry_on_strict_fail=retry_on_strict_fail,
    )


def run_reasoning(
    prompt: str,
    *,
    model_id: str = DEFAULT_EXTRACTION_MODEL,
    system_prompt: Optional[str] = None,
    region_name: Optional[str] = None,
    max_tokens: int = 2048,
    temperature: Optional[float] = None,
) -> Tuple[str, Dict[str, Any]]:
    """Convenience wrapper around ``BedrockExtractor.reason``."""
    extractor = BedrockExtractor(
        model_id=model_id,
        region_name=region_name,
        max_tokens=max_tokens,
        temperature=temperature,
    )
    return extractor.reason(
        prompt,
        system_prompt=system_prompt,
        max_tokens=max_tokens,
        temperature=temperature,
    )
