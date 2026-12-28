"""Deterministic format validators, numeric/date parsers, and PII hashing helpers.

Supports Indian GST identifiers (GSTIN, PAN, state code) plus global B2B tax IDs
(Chinese 18-char USCC, Japanese Qualified Invoice T-number, Thai 13-digit Tax ID,
UAE 15-digit TRN), European comma-decimal currencies (e.g. ``33.320,00 EUR``),
multilingual digit normalization (Devanagari / Eastern Arabic), and SHA-256
hashing for bank account + IFSC/IBAN master-data verification.
"""
from __future__ import annotations

import hashlib
import math
import re
from datetime import datetime
from typing import Any, Optional

_GSTIN_RE = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$")
_PAN_RE = re.compile(r"^[A-Z]{5}[0-9]{4}[A-Z]$")

# GB 32100-2015: excludes I, O, S, V, Z
_CN_USCC_CHARS = "0123456789ABCDEFGHJKLMNPQRTUWXY"
_CN_USCC_RE = re.compile(
    r"^[0-9A-HJ-NPQRTUWXY]{2}[0-9]{6}[0-9A-HJ-NPQRTUWXY]{10}$"
)
_CN_USCC_WEIGHTS = (
    1, 3, 9, 27, 19, 26, 16, 17, 20, 29, 25, 13, 8, 24, 10, 30, 28,
)

# Japan Qualified Invoice Issuer Registration Number (適格請求書発行事業者登録番号)
_JP_T_NUMBER_RE = re.compile(r"^T[0-9]{13}$")

# Thailand 13-digit Tax Identification Number (เลขประจำตัวผู้เสียภาษี)
_THAI_TAX_ID_RE = re.compile(r"^[0-9]{13}$")

# UAE 15-digit Tax Registration Number (الرقم الضريبي)
_UAE_TRN_RE = re.compile(r"^[0-9]{15}$")

_DATE_FORMATS = [
    "%Y-%m-%d",
    "%d-%m-%Y",
    "%d/%m/%Y",
    "%d-%b-%Y",
    "%d %b %Y",
    "%d-%B-%Y",
    "%d %B %Y",
    "%Y/%m/%d",
    "%Y.%m.%d",
    "%m/%d/%Y",
    "%d.%m.%Y",
    "%Y年%m月%d日",
    "%b %d, %Y",
    "%B %d, %Y",
    "%d %b, %Y",
    "%d %B, %Y",
    "%Y-%m-%dT%H:%M:%S",
]

# Digit translation tables for Eastern Arabic, Extended Arabic-Indic, and Devanagari
_DIGIT_TRANSLATION = str.maketrans(
    "٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹०१२३४५६७८९０１２３４５６７８９",
    "0123456789012345678901234567890123456789",
)

# Common currency symbols and ISO codes stripped during numeric parsing
_CURRENCY_CODE_RE = re.compile(
    r"(?:INR|EUR|USD|CNY|RMB|JPY|THB|AED|SAR|SGD|GBP|HKD|CHF|AUD|CAD|Rs\.?|د\.إ|ر\.س)",
    re.IGNORECASE,
)
_CURRENCY_SYM_RE = re.compile(r"[₹$€£¥฿元円₩₫]")
_WS_RE = re.compile(r"[\s\u00a0\u202f\u2009\u200e\u200f]+")


def _clean(v: Any) -> str:
    if v is None:
        return ""
    return str(v).strip()


def _normalize_id(v: Any) -> str:
    """Strip whitespace/hyphens and uppercase tax identifiers."""
    s = _clean(v).translate(_DIGIT_TRANSLATION).upper()
    return re.sub(r"[\s\-]+", "", s)


def is_valid_gstin(v: Any) -> bool:
    return bool(_GSTIN_RE.match(_normalize_id(v)))


def gstin_state_code(v: Any) -> Optional[str]:
    """Return the 2-digit Indian GST state code if ``v`` is a valid GSTIN."""
    s = _normalize_id(v)
    if not _GSTIN_RE.match(s):
        return None
    return s[:2]


def is_valid_pan(v: Any) -> bool:
    return bool(_PAN_RE.match(_normalize_id(v)))


def is_valid_cn_uscc(v: Any, *, verify_checksum: bool = False) -> bool:
    """Validate an 18-character Chinese Unified Social Credit Code (GB 32100).

    Set ``verify_checksum=True`` to additionally verify the mod-31 check digit.
    Defaults to format validation so synthetic demo USCCs pass consistently.
    """
    s = _normalize_id(v)
    if not _CN_USCC_RE.match(s):
        return False
    if not verify_checksum:
        return True
    total = sum(_CN_USCC_CHARS.index(ch) * w for ch, w in zip(s[:17], _CN_USCC_WEIGHTS))
    check_idx = (31 - (total % 31)) % 31
    return s[17] == _CN_USCC_CHARS[check_idx]


def is_valid_jp_t_number(v: Any, *, verify_checksum: bool = False) -> bool:
    """Validate a Japanese Qualified Invoice T-number (``T`` + 13 digits).

    Set ``verify_checksum=True`` to verify the National Tax Agency mod-9 check digit.
    """
    s = _normalize_id(v)
    if not _JP_T_NUMBER_RE.match(s):
        return False
    if not verify_checksum:
        return True
    digits = [int(ch) for ch in s[1:]]
    # First digit is check digit; remaining 12 digits weighted 1 (odd pos from right) / 2 (even)
    body = digits[1:]
    weighted = sum(d * (1 if (len(body) - i) % 2 == 1 else 2) for i, d in enumerate(body))
    expected = 9 - (weighted % 9)
    return digits[0] == expected


def is_valid_thai_tax_id(v: Any, *, verify_checksum: bool = False) -> bool:
    """Validate a 13-digit Thai Tax Identification Number.

    Set ``verify_checksum=True`` to additionally verify the Thai mod-11 check digit.
    """
    s = _normalize_id(v)
    if not _THAI_TAX_ID_RE.match(s):
        return False
    if not verify_checksum:
        return True
    digits = [int(ch) for ch in s]
    weighted = sum(digits[i] * (13 - i) for i in range(12))
    expected = (11 - (weighted % 11)) % 10
    return digits[12] == expected


def is_valid_uae_trn(v: Any, *, require_100_prefix: bool = False) -> bool:
    """Validate a 15-digit UAE Tax Registration Number (TRN)."""
    s = _normalize_id(v)
    if not _UAE_TRN_RE.match(s):
        return False
    if require_100_prefix:
        return s.startswith("100")
    return True


def bank_account_sha256(account_no: Any, ifsc_or_iban: Any = "") -> str:
    """Return a canonical SHA-256 hex digest for ``(account_no, ifsc_or_iban)``.

    Normalizes case, whitespace, and hyphens so vendor-master hash checks avoid
    storing or comparing raw bank account PII in plaintext.
    """
    norm_acct = _normalize_id(account_no)
    norm_code = _normalize_id(ifsc_or_iban)
    payload = f"{norm_acct}|{norm_code}".encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


def parse_date(v: Any) -> Optional[datetime]:
    s = _clean(v).translate(_DIGIT_TRANSLATION)
    if not s:
        return None
    # Strip trailing timezone Z or fractional seconds if ISO timestamp
    iso_candidate = re.sub(r"\.\d+Z?$", "", s)
    if iso_candidate.endswith("Z"):
        iso_candidate = iso_candidate[:-1]
    for candidate in (s, iso_candidate):
        for fmt in _DATE_FORMATS:
            try:
                return datetime.strptime(candidate, fmt)
            except ValueError:
                continue
    return None


def parse_number(v: Any) -> Optional[float]:
    """Parse ints, floats, and multilingual/currency-formatted numeric strings.

    Handles Anglo/Indian comma thousands (``1,23,456.78``), European dot
    thousands with comma decimals (``33.320,00 EUR``, ``1.234.567,89``,
    ``49,95 €``), currency codes/symbols (``₹``, ``¥``, ``฿``, ``€``, ``AED``),
    parenthesized negatives (``(250.00)``), Unicode minus (``−``), and
    Devanagari/Arabic-Indic/full-width digits.
    """
    if v is None or v == "":
        return None
    if isinstance(v, bool):  # bool is an int subclass — exclude
        return None
    if isinstance(v, (int, float)):
        f = float(v)
        return f if math.isfinite(f) else None

    s = _clean(v).translate(_DIGIT_TRANSLATION)
    if not s:
        return None

    # Normalize Unicode minus signs and Arabic decimal/thousands separators
    s = (
        s.replace("\u2212", "-")
        .replace("\u2013", "-")
        .replace("\u2014", "-")
        .replace("\u066b", ".")
        .replace("\u066c", ",")
    )

    # Detect accounting parentheses negative: (1,234.56)
    negative = False
    if s.startswith("(") and s.endswith(")"):
        negative = True
        s = s[1:-1].strip()

    # Strip currency codes, symbols, and whitespace (including NBSP / RTL marks)
    s = _CURRENCY_SYM_RE.sub("", s)
    s = _CURRENCY_CODE_RE.sub("", s)
    s = _WS_RE.sub("", s)

    if not s:
        return None

    # Trailing minus sign (common in some ERP/European exports)
    if s.endswith("-") and not s.startswith("-"):
        negative = True
        s = s[:-1]

    if s.startswith("+"):
        s = s[1:]
    elif s.startswith("-"):
        negative = not negative
        s = s[1:]

    if not s:
        return None

    has_comma = "," in s
    has_dot = "." in s

    if has_comma and has_dot:
        # Whichever separator appears last is the decimal mark
        if s.rfind(",") > s.rfind("."):
            # European: 33.320,00 -> 33320.00
            s = s.replace(".", "").replace(",", ".")
        else:
            # Anglo / Indian: 1,23,456.78 -> 123456.78
            s = s.replace(",", "")
    elif has_comma:
        if s.count(",") > 1:
            # Multiple commas are always thousands separators
            s = s.replace(",", "")
        else:
            int_part, frac_part = s.split(",", 1)
            # Treat as decimal comma for 1-2 fractional digits (e.g. 49,95 or 0,5)
            # or leading zero (e.g. 0,125). Otherwise thousands separator (12,800).
            if len(frac_part) in (1, 2) or int_part == "0":
                s = f"{int_part}.{frac_part}"
            else:
                s = f"{int_part}{frac_part}"
    elif has_dot:
        if s.count(".") > 1:
            # Multiple dots are thousands separators (e.g. 1.234.567)
            s = s.replace(".", "")

    try:
        val = float(s)
    except ValueError:
        return None
    if not math.isfinite(val):
        return None
    return -val if negative and val != 0.0 else val


def field_value(obj: Any, key: str) -> Any:
    """Return the inner value of a ``{"value": ..., "confidence": ...}`` cell.

    Tolerates bare values for robustness against non-compliant model outputs.
    """
    if not isinstance(obj, dict):
        return None
    v = obj.get(key)
    if isinstance(v, dict) and "value" in v:
        return v.get("value")
    return v


def field_confidence(obj: Any, key: str) -> Optional[float]:
    if not isinstance(obj, dict):
        return None
    v = obj.get(key)
    if isinstance(v, dict):
        c = v.get("confidence")
        if isinstance(c, (int, float)) and not isinstance(c, bool):
            return float(c)
    return None
