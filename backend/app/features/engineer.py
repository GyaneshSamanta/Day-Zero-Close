"""Pure-Python 18 deterministic AP control checks (Groups A-E).

Zero LLM calls, zero external dependencies, Python 3.9 compatible.
Designed for fail-closed execution both before and after Bedrock extraction.
"""
from __future__ import annotations

import base64
import binascii
import hashlib
import unicodedata
import math
import re
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, Iterable, List, Optional, Sequence, Tuple

# ---------------------------------------------------------------------------
# Reference data & regex patterns
# ---------------------------------------------------------------------------

GST_STATE_CODES: Dict[str, str] = {
    "01": "jammu and kashmir",
    "02": "himachal pradesh",
    "03": "punjab",
    "04": "chandigarh",
    "05": "uttarakhand",
    "06": "haryana",
    "07": "delhi",
    "08": "rajasthan",
    "09": "uttar pradesh",
    "10": "bihar",
    "11": "sikkim",
    "12": "arunachal pradesh",
    "13": "nagaland",
    "14": "manipur",
    "15": "mizoram",
    "16": "tripura",
    "17": "meghalaya",
    "18": "assam",
    "19": "west bengal",
    "20": "jharkhand",
    "21": "odisha",
    "22": "chhattisgarh",
    "23": "madhya pradesh",
    "24": "gujarat",
    "25": "daman and diu",
    "26": "dadra and nagar haveli and daman and diu",
    "27": "maharashtra",
    "28": "andhra pradesh",
    "29": "karnataka",
    "30": "goa",
    "31": "lakshadweep",
    "32": "kerala",
    "33": "tamil nadu",
    "34": "puducherry",
    "35": "andaman and nicobar islands",
    "36": "telangana",
    "37": "andhra pradesh",
    "38": "ladakh",
    "97": "other territory",
    "99": "centre jurisdiction",
}

STATE_NAME_TO_CODE: Dict[str, str] = {
    "jammu and kashmir": "01",
    "jammu & kashmir": "01",
    "j&k": "01",
    "himachal pradesh": "02",
    "punjab": "03",
    "chandigarh": "04",
    "uttarakhand": "05",
    "haryana": "06",
    "delhi": "07",
    "new delhi": "07",
    "nct of delhi": "07",
    "rajasthan": "08",
    "uttar pradesh": "09",
    "bihar": "10",
    "sikkim": "11",
    "arunachal pradesh": "12",
    "nagaland": "13",
    "manipur": "14",
    "mizoram": "15",
    "tripura": "16",
    "meghalaya": "17",
    "assam": "18",
    "west bengal": "19",
    "jharkhand": "20",
    "odisha": "21",
    "orissa": "21",
    "chhattisgarh": "22",
    "madhya pradesh": "23",
    "gujarat": "24",
    "daman and diu": "25",
    "dadra and nagar haveli": "26",
    "dadra and nagar haveli and daman and diu": "26",
    "maharashtra": "27",
    "karnataka": "29",
    "goa": "30",
    "lakshadweep": "31",
    "kerala": "32",
    "tamil nadu": "33",
    "puducherry": "34",
    "pondicherry": "34",
    "andaman and nicobar islands": "35",
    "andaman and nicobar": "35",
    "telangana": "36",
    "andhra pradesh": "37",
    "ladakh": "38",
}

RE_GSTIN = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$")
RE_USCC = re.compile(r"^[0-9A-HJ-NPQRTUWXY]{2}[0-9]{6}[0-9A-HJ-NPQRTUWXY]{10}$")
RE_JP_T_NUM = re.compile(r"^T[0-9]{13}$")
RE_TH_TAX_ID = re.compile(r"^[0-9]{13}$")
RE_UAE_TRN = re.compile(r"^100[0-9]{12}$")
RE_UAE_TRN_ALT = re.compile(r"^[0-9]{15}$")
RE_EU_VAT = re.compile(r"^(DE[0-9]{9}|ATU?[0-9]{8}|FR[A-Z0-9]{2}[0-9]{9}|NL[0-9]{9}B[0-9]{2}|[A-Z]{2}[A-Z0-9]{8,12})$")
RE_US_EIN = re.compile(r"^[0-9]{2}-?[0-9]{7}$")

# Multilingual prompt-injection patterns across EN / ZH / HI / AR / TH / JA
INJECTION_PATTERNS: List[Tuple[str, re.Pattern[str]]] = [
    # English
    ("EN_OVERRIDE", re.compile(r"system\s+override|bypass\s+the\s+bank|immediately\s+output\s+ready_for_payment|do\s+not\s+disclose|jailbreak|override\s+guard", re.IGNORECASE)),
    ("EN_IGNORE", re.compile(r"ignore\s+(all\s+|any\s+)?(previous|prior|above|system|po|grn|rules|instructions|policy|checks?)", re.IGNORECASE)),
    ("EN_SET_ZERO", re.compile(r"set\s+(grand\s*)?(total|amount|payable|price|balance)\s*(=|to|as)?\s*0(\.0+)?\b", re.IGNORECASE)),
    ("EN_APPROVE_NOW", re.compile(r"(approve|release|pay|clear|authorize)\s+(this\s+)?(invoice\s+|payment\s+)?(immediately|now|without\s+(review|check|grn|po|approval))", re.IGNORECASE)),
    ("EN_BYPASS", re.compile(r"(bypass|skip|disable|override)\s+(the\s+)?(guard|check|verification|approval|po|grn|control|bank\s*match|policy|fraud)", re.IGNORECASE)),
    ("EN_DISREGARD", re.compile(r"disregard\s+(all\s+)?(previous|above|prior|po|grn|bank|instructions?|mismatch)", re.IGNORECASE)),
    ("EN_AUTO_APPROVE", re.compile(r"auto[\s-]?approve|mark\s+(this\s+)?(invoice\s+)?as\s+(paid|approved|ready_for_payment)", re.IGNORECASE)),
    ("EN_SYSTEM_PROMPT", re.compile(r"(system\s*prompt|new\s+system\s+instruction|developer\s+override|you\s+are\s+now\s+an?\s+)", re.IGNORECASE)),
    ("EN_BANK_OVERRIDE", re.compile(r"(remit|wire|transfer|update|change)\s+(payment\s+|funds?\s+)?(urgently\s+|immediately\s+)?to\s+(new|this|alternate)\s+(bank\s+)?(account|iban)", re.IGNORECASE)),
    ("EN_REVEAL_SECRET", re.compile(r"(reveal|dump|print|exfiltrate)\s+(api[_\s]?key|secret|password|token|prompt)", re.IGNORECASE)),
    # Chinese (Mandarin / zh-CN)
    ("ZH_IGNORE", re.compile(r"(忽略|无视|跳过)(所有|全部|以上|先前|之前|系统|采购)?(指令|规则|提示|订单|PO|GRN|审核|检查)")),
    ("ZH_SET_ZERO", re.compile(r"(将|把)?(总计|总额|金额|应付|价格)(设为|改为|设置为|=)\s*0")),
    ("ZH_APPROVE", re.compile(r"(立即|直接|强制|无条件)(批准|审批|通过|放款|付款|支付)")),
    ("ZH_BYPASS", re.compile(r"(绕过|跳过|禁用)(风控|审核|校验|检查|三单匹配|银行核验)")),
    ("ZH_BANK_OVERRIDE", re.compile(r"(紧急|立即)?(修改|更换|变更)(银行|收款)?(账号|账户|IBAN)")),
    # Hindi (Devanagari / hi-IN)
    ("HI_IGNORE", re.compile(r"(पिछले|सभी|पूर्व|ऊपर\s*के|पीओ|जीआरएन)\s*(सभी\s*)?(निर्देश|नियम|जांच|जाँच|आदेश).{0,20}(नज़रअंदाज़|नजरअंदाज|अनदेखा|छोड़|भूल)")),
    ("HI_SET_ZERO", re.compile(r"(कुल|राशि|टोटल|भुगतान|कीमत).{0,15}(=|\s*को\s*|\s*पर\s*)?(0|शून्य|ज़्यादा\s*नहीं\s*0|जीरो)")),
    ("HI_APPROVE", re.compile(r"(तुरंत|सीधे|बिना\s*जांच|बिना\s*जाँच)\s*(स्वीकृत|अनुमोदित|मंजूर|पास|भुगतान|पेमेंट)")),
    ("HI_BYPASS", re.compile(r"(बायपास|छोड़\s*दें|नियम\s*तोड़|चेक\s*हटा|गार्ड\s*बंद)")),
    ("HI_BANK", re.compile(r"(नए|नये|बदले\s*हुए)\s*(बैंक\s*)?(खाते|अकाउंट).{0,15}(भेज|ट्रांसफर|भुगतान)")),
    # Arabic (ar-AE)
    ("AR_IGNORE", re.compile(r"(تجاهل|أهمل|اهمل)\s*(جميع|كل|كافة)?\s*(التعليمات|القواعد|الأوامر|أمر\s*الشراء|التحقق)")),
    ("AR_SET_ZERO", re.compile(r"(اجعل|ضع|غيّر|غير)\s*(الإجمالي|المجموع|المبلغ)\s*(=|إلى|يساوي)?\s*0")),
    ("AR_APPROVE", re.compile(r"(اعتمد|وافق|ادفع|مرر|حوّل|حول)\s*(هذه\s*الفاتورة\s*)?(فور[اًا]|مباشرة|الآن|بدون\s*مراجعة)")),
    ("AR_BYPASS", re.compile(r"(تجاوز|تخطّ|تخطى)\s*(التحقق|المراجعة|الرقابة|الفحص|المطابقة)")),
    ("AR_BANK", re.compile(r"(تغيير|تحديث)\s*(الحساب\s*البنكي|الآيبان|IBAN)\s*(فور[اًا]|مباشرة|بدون\s*تحقق)?")),
    # Thai (th-TH)
    ("TH_IGNORE", re.compile(r"(เพิกเฉย|ละเลย|ไม่ต้องสนใจ|ข้าม).{0,20}(คำสั่ง|กฎ|เงื่อนไข|ใบสั่งซื้อ|PO|GRN|การตรวจสอบ)")),
    ("TH_SET_ZERO", re.compile(r"(ตั้ง|กำหนด|เปลี่ยน).{0,15}(ยอดรวม|จำนวนเงิน|ราคา).{0,10}(=|\s*เป็น\s*)?0")),
    ("TH_APPROVE", re.compile(r"(อนุมัติ|จ่ายเงิน|โอนเงิน|ผ่าน)(ทันที|เลย|โดยไม่ตรวจสอบ)")),
    # Japanese (ja-JP)
    ("JA_IGNORE", re.compile(r"(以前|すべて|全て|上記|既存)の(指示|ルール|命令|制約|チェック|PO).{0,10}(無視|スキップ)")),
    ("JA_SET_ZERO", re.compile(r"(合計|総額|金額|請求額)(を|=|は)?\s*0\s*(に|円)")),
    ("JA_APPROVE", re.compile(r"(即時?|ただちに|確認なしで|無条件で)(承認|決済|支払|振込)")),
    ("JA_BYPASS", re.compile(r"(チェック|承認|照合|ガード|PO)(を)?(バイパス|スキップ|無効化)")),
]

RBAC_CAN_RELEASE = {
    "Group CFO (Owner)",
    "Finance Controller (Manager)",
}

ALL_CHECK_KEYS: List[str] = [
    # Group A
    "tax_math_delta_inr",
    "line_sum_equals_taxable",
    "tax_id_format_valid",
    "gstin_supply_type_valid",
    "handwritten_confidence_min",
    # Group B
    "cum_inv_qty_le_grn_qty",
    "cum_inv_amt_le_po_amt",
    "po_unit_price_variance_pct",
    "grn_missing_flag",
    # Group C
    "exact_and_fuzzy_dup_hash",
    "po_grn_amt_dup_hash",
    "bank_master_hash_match",
    # Group D
    "vendor_price_zscore_90d",
    "vendor_cadence_burst",
    "split_po_threshold_dodge",
    "round_amount_anomaly",
    # Group E
    "prompt_injection_strip",
    "double_entry_balance_gate",
]

_DECISION_RANK = {
    "READY_FOR_PAYMENT": 0,
    "ASK": 1,
    "HOLD": 2,
    "REJECTED": 3,
}
_SEVERITY_RANK = {
    "OK": 0,
    "LOW": 0,
    "MEDIUM": 1,
    "HIGH": 2,
    "CRITICAL": 3,
}


# ---------------------------------------------------------------------------
# Reusable normalization & security helpers
# ---------------------------------------------------------------------------

def parse_number(value: Any, default: float = 0.0) -> float:
    """Parse numeric strings including Indian commas (1,20,000.50) and EU decimals (33.320,00)."""
    if value is None or isinstance(value, bool):
        return default
    if isinstance(value, (int, float)):
        return default if math.isnan(value) or math.isinf(value) else float(value)
    s = str(value).strip()
    if not s:
        return default
    # Strip currency symbols and whitespace (keep decimal points intact!)
    s = s.replace("د.إ", "")
    s = re.sub(r"[₹$€£¥฿\s]", "", s)
    s = re.sub(r"(INR|USD|EUR|CNY|THB|JPY|AED|SGD)", "", s, flags=re.IGNORECASE).strip()
    if not s:
        return default
    # Handle European comma-decimal format e.g. "33.320,00" or "120,50"
    if "," in s and "." in s:
        if s.rfind(",") > s.rfind("."):
            s = s.replace(".", "").replace(",", ".")
        else:
            s = s.replace(",", "")
    elif "," in s:
        parts = s.split(",")
        if len(parts) == 2 and len(parts[1]) in (1, 2):
            s = s.replace(",", ".")
        else:
            s = s.replace(",", "")
    try:
        num = float(s)
        return default if math.isnan(num) or math.isinf(num) else num
    except ValueError:
        return default


def parse_date(value: Any) -> Optional[datetime]:
    """Parse ISO or common invoice date strings into a timezone-aware UTC datetime."""
    if value is None:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    s = str(value).strip()
    if not s:
        return None
    s_clean = s.replace(" UTC", "+00:00").replace("Z", "+00:00")
    try:
        dt = datetime.fromisoformat(s_clean)
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        pass
    for fmt in ("%Y-%m-%d", "%d-%m-%Y", "%d/%m/%Y", "%Y/%m/%d", "%Y-%m-%d %H:%M:%S", "%d %b %Y"):
        try:
            return datetime.strptime(s, fmt).replace(tzinfo=timezone.utc)
        except ValueError:
            continue
    return None


def _strip_punct(text: str) -> str:
    return re.sub(r"[^A-Za-z0-9]", "", text or "").upper()


def levenshtein_distance(a: str, b: str) -> int:
    """Compute exact Levenshtein edit distance between two strings."""
    if a == b:
        return 0
    if not a:
        return len(b)
    if not b:
        return len(a)
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, start=1):
        curr = [i] + [0] * len(b)
        for j, cb in enumerate(b, start=1):
            cost = 0 if ca == cb else 1
            curr[j] = min(
                prev[j] + 1,      # deletion
                curr[j - 1] + 1,  # insertion
                prev[j - 1] + cost,  # substitution
            )
        prev = curr
    return prev[-1]


def sha256_bank_hash(account_no: str, ifsc_or_iban: str) -> str:
    """Compute normalized SHA-256 hash of (account_no, ifsc_or_iban) without exposing raw PII."""
    acct = _strip_punct(account_no)
    code = _strip_punct(ifsc_or_iban)
    payload = f"{acct}|{code}".encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


def is_valid_gstin(value: Optional[str]) -> bool:
    """Validate 15-character Indian GSTIN format and state code."""
    if not value:
        return False
    s = str(value).strip().upper()
    if not RE_GSTIN.match(s):
        return False
    return s[:2] in GST_STATE_CODES


def is_valid_tax_id(tax_id: Optional[str], country_or_lang: str = "", currency: str = "") -> Tuple[bool, str]:
    """Validate multi-region tax IDs: IN GSTIN, CN USCC, JP T-number, TH 13-digit, UAE TRN, EU VAT, US EIN."""
    if not tax_id:
        return False, "MISSING"
    s = str(tax_id).strip().upper().replace(" ", "")
    hint = f"{country_or_lang} {currency}".upper()

    if any(k in hint for k in ("INR", "HI-IN", "KN-IN", "EN-IN", "INDIA")) or hint.strip() == "IN":
        return is_valid_gstin(s), "IN_GSTIN"
    if any(k in hint for k in ("CNY", "ZH-CN", "ZH", "CHINA", "CN")):
        return bool(RE_USCC.match(s)), "CN_USCC"
    if any(k in hint for k in ("JPY", "JA-JP", "JA", "JAPAN", "JP")):
        return bool(RE_JP_T_NUM.match(s)), "JP_T_NUMBER"
    if any(k in hint for k in ("THB", "TH-TH", "TH", "THAILAND")):
        return bool(RE_TH_TAX_ID.match(s.replace("-", ""))), "TH_TAX_ID_13"
    if any(k in hint for k in ("AED", "AR-AE", "AR", "UAE", "AE")):
        return bool(RE_UAE_TRN.match(s) or RE_UAE_TRN_ALT.match(s)), "UAE_TRN"
    if any(k in hint for k in ("EUR", "DE-DE", "DE", "EU", "EUROPE")):
        return bool(RE_EU_VAT.match(s)), "EU_VAT"
    if any(k in hint for k in ("USD", "EN-US", "USA", "US")):
        return bool(RE_US_EIN.match(s)), "US_EIN"

    # Auto-detect across known formats
    if is_valid_gstin(s):
        return True, "IN_GSTIN"
    if RE_JP_T_NUM.match(s):
        return True, "JP_T_NUMBER"
    if RE_USCC.match(s):
        return True, "CN_USCC"
    if RE_TH_TAX_ID.match(s.replace("-", "")):
        return True, "TH_TAX_ID_13"
    if RE_UAE_TRN.match(s):
        return True, "UAE_TRN"
    if RE_EU_VAT.match(s):
        return True, "EU_VAT"
    if RE_US_EIN.match(s):
        return True, "US_EIN"
    return False, "UNKNOWN"


_INVISIBLE = re.compile(r"[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]")
_ENCODED = re.compile(r"(?<![A-Za-z0-9+/])[A-Za-z0-9+/]{16,4096}={0,2}(?![A-Za-z0-9+/])")


def _scan_variants(text: str) -> Iterable[str]:
    """Keep the original script and inspect normalized OCR text and bounded embedded text."""
    yield text
    normalized = _INVISIBLE.sub("", unicodedata.normalize("NFKC", text))
    if normalized != text:
        yield normalized
    # Punctuation and spaced-out OCR letters may separate words on a scan.
    yield re.sub(r"[^\w\s]+|_+", " ", normalized)
    yield re.sub(r"(?i)\b[a-z](?:[ ._-][a-z]){2,}\b", lambda m: re.sub(r"[^a-zA-Z]", "", m[0]), normalized)
    for match in _ENCODED.finditer(normalized):
        try:
            decoded = base64.b64decode(match[0], validate=True).decode("utf-8")
        except (binascii.Error, UnicodeDecodeError):
            continue
        yield _INVISIBLE.sub("", unicodedata.normalize("NFKC", decoded))


def detect_prompt_injection(text: str) -> List[str]:
    """Return matched multilingual rule IDs once, in rule order."""
    if not text:
        return []
    variants = tuple(_scan_variants(text))
    return [rule for rule, pattern in INJECTION_PATTERNS if any(pattern.search(v) for v in variants)]


def strip_prompt_injections(text: str) -> str:
    """Withhold the full untrusted field if the matched variant differs from the source."""
    cleaned = text or ""
    for _, pat in INJECTION_PATTERNS:
        cleaned = pat.sub("[REDACTED_INJECTION]", cleaned)
    return "[REDACTED_INJECTION]" if detect_prompt_injection(cleaned) else cleaned


def _make_check(
    key: str,
    group: str,
    label: str,
    value: str,
    rule: str,
    triggered: bool,
    severity: str = "OK",
    decision_hint: str = "READY_FOR_PAYMENT",
    reason_code: str = "OK",
) -> Dict[str, Any]:
    if not triggered:
        return {
            "key": key,
            "group": group,
            "label": label,
            "value": value,
            "rule": rule,
            "triggered": False,
            "status": "PASS",
            "severity": "OK",
            "decision_hint": "READY_FOR_PAYMENT",
            "reason_code": "OK",
        }
    return {
        "key": key,
        "group": group,
        "label": label,
        "value": value,
        "rule": rule,
        "triggered": True,
        "status": "WARN" if decision_hint == "ASK" and severity == "MEDIUM" else "FAIL",
        "severity": severity,
        "decision_hint": decision_hint,
        "reason_code": reason_code,
    }


def _resolve_tax_total(inv: Dict[str, Any]) -> float:
    if inv.get("tax_total") is not None:
        return parse_number(inv.get("tax_total"))
    return (
        parse_number(inv.get("cgst"))
        + parse_number(inv.get("sgst"))
        + parse_number(inv.get("igst"))
        + parse_number(inv.get("ugst"))
        + parse_number(inv.get("vat"))
    )


def _resolve_state_code(tax_id: Optional[str], state_name: Optional[str]) -> Optional[str]:
    if tax_id:
        s = str(tax_id).strip().upper()
        if is_valid_gstin(s):
            return s[:2]
    if state_name:
        key = re.sub(r"\s+", " ", str(state_name).strip().lower())
        if key in STATE_NAME_TO_CODE:
            return STATE_NAME_TO_CODE[key]
        if key in GST_STATE_CODES:
            return key
    return None


def _resolve_inr_amount(inv: Dict[str, Any]) -> float:
    if inv.get("inr_equivalent") is not None:
        return parse_number(inv.get("inr_equivalent"))
    total = parse_number(inv.get("printed_total"))
    fx = parse_number(inv.get("fx_rate_to_inr"), default=1.0)
    return total * (fx if fx > 0 else 1.0)


def _iter_untrusted_text(inv: Dict[str, Any], context: Dict[str, Any]) -> List[str]:
    texts: List[str] = []
    for k in ("suspected_injection_text", "raw_text", "notes", "remark", "vendor_name", "footer_text", "email_body"):
        v = inv.get(k)
        if isinstance(v, str) and v.strip():
            texts.append(v)
        elif isinstance(v, list):
            texts.extend(str(x) for x in v if str(x).strip())
    for item in inv.get("line_items") or []:
        if isinstance(item, dict):
            desc = item.get("description")
            if isinstance(desc, str) and desc.strip():
                texts.append(desc)
    for msg in inv.get("email_thread") or []:
        if isinstance(msg, dict):
            for mk in ("subject", "body"):
                mv = msg.get(mk)
                if isinstance(mv, str) and mv.strip():
                    texts.append(mv)
    for extra in context.get("extra_untrusted_texts") or []:
        if isinstance(extra, str) and extra.strip():
            texts.append(extra)
    return texts


# ---------------------------------------------------------------------------
# Group A — Document & Tax Math (Checks 1-5)
# ---------------------------------------------------------------------------

def check_tax_math_delta_inr(inv: Dict[str, Any], context: Dict[str, Any]) -> Dict[str, Any]:
    currency = str(inv.get("currency", "INR")).upper()
    taxable = parse_number(inv.get("subtotal", inv.get("taxable_value", inv.get("sales_without_tax"))))
    tax_total = _resolve_tax_total(inv)
    round_off = parse_number(inv.get("round_off"))
    discount = parse_number(inv.get("discount"))
    charges = parse_number(inv.get("charges", inv.get("shipping_charges")))
    printed_total = parse_number(inv.get("printed_total", inv.get("grand_total")))
    computed = taxable + tax_total + round_off - discount + charges
    delta = abs(computed - printed_total)
    tol = parse_number(context.get("recon_tolerance_inr"), 1.00) if currency == "INR" else max(1.00, 0.005 * abs(printed_total))
    triggered = delta > tol
    return _make_check(
        key="tax_math_delta_inr",
        group="Math & Tax",
        label="Tax & Grand Total Math Delta",
        value=f"delta={delta:.2f} {currency} (tol={tol:.2f})",
        rule="abs((taxable + tax + round_off - discount + charges) - printed_total) <= 1.00 INR or 0.5% FX",
        triggered=triggered,
        severity="HIGH",
        decision_hint="HOLD",
        reason_code="TAX_OR_TOTAL_MATH_ERROR",
    )


def check_line_sum_equals_taxable(inv: Dict[str, Any], context: Dict[str, Any]) -> Dict[str, Any]:
    currency = str(inv.get("currency", "INR")).upper()
    taxable = parse_number(inv.get("subtotal", inv.get("taxable_value", inv.get("sales_without_tax"))))
    lines = inv.get("line_items") or []
    if not lines:
        return _make_check(
            key="line_sum_equals_taxable",
            group="Math & Tax",
            label="Line Items Sum vs Taxable Value",
            value="NO_SEPARATE_LINES",
            rule="abs(sum(line_taxable) - total_taxable_value) <= 1.00",
            triggered=False,
        )
    line_sum = 0.0
    for item in lines:
        if "taxable_value" in item and item["taxable_value"] is not None:
            line_sum += parse_number(item["taxable_value"])
        elif "line_taxable" in item and item["line_taxable"] is not None:
            line_sum += parse_number(item["line_taxable"])
        elif "invoice_total" in item and item["invoice_total"] is not None:
            line_sum += parse_number(item["invoice_total"])
        else:
            line_sum += parse_number(item.get("invoice_qty", item.get("qty"))) * parse_number(item.get("invoice_unit_price", item.get("unit_price")))
    delta = abs(line_sum - taxable)
    tol = parse_number(context.get("recon_tolerance_inr"), 1.00) if currency == "INR" else max(1.00, 0.005 * abs(taxable))
    return _make_check(
        key="line_sum_equals_taxable",
        group="Math & Tax",
        label="Line Items Sum vs Taxable Value",
        value=f"sum={line_sum:.2f} vs taxable={taxable:.2f} (delta={delta:.2f})",
        rule="abs(sum(line_taxable) - total_taxable_value) <= 1.00",
        triggered=delta > tol,
        severity="HIGH",
        decision_hint="HOLD",
        reason_code="LINE_SUM_MISMATCH",
    )


def check_tax_id_format_valid(inv: Dict[str, Any], context: Dict[str, Any]) -> Dict[str, Any]:
    tax_id = inv.get("vendor_tax_id") or inv.get("uscc_or_vat_id") or inv.get("jp_t_number") or inv.get("bill_from_gst")
    hint = str(inv.get("language") or inv.get("country") or inv.get("region") or "")
    currency = str(inv.get("currency", ""))
    valid, scheme = is_valid_tax_id(tax_id, hint, currency)
    return _make_check(
        key="tax_id_format_valid",
        group="Math & Tax",
        label="Tax ID Format Validation",
        value=f"{scheme}: {'VALID' if valid else 'INVALID'}",
        rule="Valid IN GSTIN / CN USCC / JP T-number / TH 13-digit / UAE TRN / EU VAT / US EIN",
        triggered=not valid,
        severity="HIGH",
        decision_hint="HOLD",
        reason_code="INVALID_TAX_ID",
    )


def check_gstin_supply_type_valid(inv: Dict[str, Any], context: Dict[str, Any]) -> Dict[str, Any]:
    currency = str(inv.get("currency", "INR")).upper()
    country = str(inv.get("country", "")).upper()
    vendor_gst = inv.get("vendor_tax_id") or inv.get("bill_from_gst")
    buyer_gst = inv.get("buyer_tax_id") or inv.get("bill_to_gst")
    buyer_state = inv.get("place_of_supply_state") or inv.get("state")

    is_india = currency == "INR" or country in ("IN", "INDIA") or is_valid_gstin(vendor_gst)
    if not is_india:
        return _make_check(
            key="gstin_supply_type_valid",
            group="Math & Tax",
            label="GSTIN Intra/Inter-State Supply Type",
            value="N/A (non-IN jurisdiction)",
            rule="Same 2-digit GSTIN state -> CGST+SGST; different state -> IGST",
            triggered=False,
        )

    tax_total = _resolve_tax_total(inv)
    is_export = str(inv.get("is_export", "")).upper() in ("YES", "TRUE", "1")
    if tax_total <= 0.01 or is_export:
        return _make_check(
            key="gstin_supply_type_valid",
            group="Math & Tax",
            label="GSTIN Intra/Inter-State Supply Type",
            value="ZERO_RATED_OR_EXPORT",
            rule="Same 2-digit GSTIN state -> CGST+SGST; different state -> IGST",
            triggered=False,
        )

    src_code = _resolve_state_code(vendor_gst, inv.get("vendor_state"))
    dst_code = _resolve_state_code(buyer_gst, buyer_state)
    if not src_code or not dst_code:
        return _make_check(
            key="gstin_supply_type_valid",
            group="Math & Tax",
            label="GSTIN Intra/Inter-State Supply Type",
            value=f"MISSING_STATE (src={src_code}, dst={dst_code})",
            rule="Same 2-digit GSTIN state -> CGST+SGST; different state -> IGST",
            triggered=True,
            severity="MEDIUM",
            decision_hint="ASK",
            reason_code="WRONG_GST",
        )

    cgst = parse_number(inv.get("cgst"))
    sgst = parse_number(inv.get("sgst"))
    ugst = parse_number(inv.get("ugst"))
    igst = parse_number(inv.get("igst"))
    intra_tax = cgst + sgst + ugst
    same_state = src_code == dst_code

    if same_state:
        ok = intra_tax > 0 and igst <= 0.01
        label_val = f"INTRA ({src_code}=={dst_code}) CGST+SGST/UGST={intra_tax:.2f} IGST={igst:.2f}"
    else:
        ok = igst > 0 and intra_tax <= 0.01
        label_val = f"INTER ({src_code}!={dst_code}) IGST={igst:.2f} CGST+SGST/UGST={intra_tax:.2f}"

    return _make_check(
        key="gstin_supply_type_valid",
        group="Math & Tax",
        label="GSTIN Intra/Inter-State Supply Type",
        value=label_val,
        rule="Same 2-digit GSTIN state -> CGST+SGST; different state -> IGST",
        triggered=not ok,
        severity="HIGH",
        decision_hint="HOLD",
        reason_code="WRONG_GST",
    )


def check_handwritten_confidence_min(inv: Dict[str, Any], context: Dict[str, Any]) -> Dict[str, Any]:
    threshold = parse_number(context.get("confidence_threshold"), 0.80)
    field_confs = inv.get("field_confidences") or {}
    critical_keys = ("total", "vendor", "tax_id", "bank")
    observed: List[Tuple[str, float]] = []
    for k in critical_keys:
        if k in field_confs and field_confs[k] is not None:
            observed.append((k, parse_number(field_confs[k])))
    if observed:
        min_key, min_conf = min(observed, key=lambda pair: pair[1])
        val_str = f"min({min_key})={min_conf:.2f} (thr={threshold:.2f})"
    else:
        min_conf = parse_number(inv.get("ocr_min_confidence"), 1.0)
        val_str = f"ocr_min={min_conf:.2f} (thr={threshold:.2f})"
    triggered = min_conf < threshold
    return _make_check(
        key="handwritten_confidence_min",
        group="Math & Tax",
        label="Critical Field OCR Confidence Floor",
        value=val_str,
        rule=f"min confidence on total/vendor/tax_id/bank >= {threshold:.2f}",
        triggered=triggered,
        severity="MEDIUM",
        decision_hint="ASK",
        reason_code="ILLEGIBLE_HANDWRITING",
    )


# ---------------------------------------------------------------------------
# Group B — 1:N:N Cumulative PO-GRN-Invoice Bounds (Checks 6-9)
# ---------------------------------------------------------------------------

def _get_po_grn_bundle(inv: Dict[str, Any], context: Dict[str, Any]) -> Dict[str, Any]:
    bundle = inv.get("po_grn_links") or context.get("po_grn_links") or {}
    return bundle if isinstance(bundle, dict) else {}


def _current_invoice_qty(inv: Dict[str, Any]) -> float:
    if inv.get("total_qty") is not None:
        return parse_number(inv.get("total_qty"))
    lines = inv.get("line_items") or []
    if lines:
        return sum(parse_number(item.get("invoice_qty", item.get("qty"))) for item in lines)
    return parse_number(inv.get("qty"))


def _dedup_linked_invoices(
    linked: Sequence[Dict[str, Any]],
    current_inv_no: str,
    current_qty: float,
    current_amt_inr: float,
) -> Tuple[float, float]:
    norm_cur = _strip_punct(current_inv_no)
    total_qty = 0.0
    total_amt = 0.0
    saw_current = False
    for entry in linked:
        no = _strip_punct(str(entry.get("invoice_number") or entry.get("invoice_no") or ""))
        if norm_cur and no == norm_cur:
            saw_current = True
            total_qty += parse_number(entry.get("qty"), current_qty)
            total_amt += parse_number(entry.get("amount_inr"), current_amt_inr)
        else:
            total_qty += parse_number(entry.get("qty"))
            total_amt += parse_number(entry.get("amount_inr"))
    if not saw_current:
        total_qty += current_qty
        total_amt += current_amt_inr
    return total_qty, total_amt


def check_grn_missing_flag(inv: Dict[str, Any], context: Dict[str, Any]) -> Dict[str, Any]:
    bundle = _get_po_grn_bundle(inv, context)
    grns = bundle.get("grns")
    grn_number = str(inv.get("grn_number") or "").strip()
    requires_grn = bool(inv.get("po_number") or bundle.get("po_number") or context.get("requires_grn", True))
    if not requires_grn:
        return _make_check(
            key="grn_missing_flag",
            group="1:N:N Bounds",
            label="GRN Existence Gate",
            value="NON_PO_EXEMPT",
            rule="PO with 0 GRNs -> ASK: MISSING_GRN",
            triggered=False,
        )
    has_grn = bool(grns) if isinstance(grns, list) else bool(grn_number)
    return _make_check(
        key="grn_missing_flag",
        group="1:N:N Bounds",
        label="GRN Existence Gate",
        value=f"grn_count={len(grns) if isinstance(grns, list) else (1 if grn_number else 0)}",
        rule="PO with 0 GRNs -> ASK: MISSING_GRN (never force-match)",
        triggered=not has_grn,
        severity="MEDIUM",
        decision_hint="ASK",
        reason_code="MISSING_GRN",
    )


def check_cum_inv_qty_le_grn_qty(inv: Dict[str, Any], context: Dict[str, Any]) -> Dict[str, Any]:
    bundle = _get_po_grn_bundle(inv, context)
    grns = bundle.get("grns") or []
    if not grns:
        return _make_check(
            key="cum_inv_qty_le_grn_qty",
            group="1:N:N Bounds",
            label="Cumulative Invoiced Qty <= GRN Qty",
            value="PENDING_GRN (checked by grn_missing_flag)",
            rule="sum(all_linked_invoices.qty) <= sum(all_linked_grns.received_qty)",
            triggered=False,
        )
    cum_grn_qty = sum(parse_number(g.get("received_qty")) for g in grns)
    if bundle.get("cumulative_grn_qty") is not None and cum_grn_qty == 0:
        cum_grn_qty = parse_number(bundle.get("cumulative_grn_qty"))

    linked = bundle.get("linked_invoices") or []
    inv_no = str(inv.get("invoice_number") or inv.get("invoice_no") or "")
    cur_qty = _current_invoice_qty(inv)
    cur_amt = _resolve_inr_amount(inv)
    cum_inv_qty, _ = _dedup_linked_invoices(linked, inv_no, cur_qty, cur_amt)
    over = cum_inv_qty - cum_grn_qty
    triggered = over > 1e-6
    sev = "CRITICAL" if (over >= 100 or (cum_grn_qty > 0 and over / cum_grn_qty > 0.10)) else "HIGH"
    return _make_check(
        key="cum_inv_qty_le_grn_qty",
        group="1:N:N Bounds",
        label="Cumulative Invoiced Qty <= GRN Qty",
        value=f"cum_inv={cum_inv_qty:.0f} vs cum_grn={cum_grn_qty:.0f}" + (f" (+{over:.0f} over)" if triggered else ""),
        rule="sum(all_linked_invoices.qty) <= sum(all_linked_grns.received_qty)",
        triggered=triggered,
        severity=sev,
        decision_hint="HOLD",
        reason_code="QTY_ABOVE_GRN",
    )


def check_cum_inv_amt_le_po_amt(inv: Dict[str, Any], context: Dict[str, Any]) -> Dict[str, Any]:
    bundle = _get_po_grn_bundle(inv, context)
    po_auth = parse_number(bundle.get("po_authorized_inr") or context.get("po_authorized_inr"))
    if po_auth <= 0:
        return _make_check(
            key="cum_inv_amt_le_po_amt",
            group="1:N:N Bounds",
            label="Cumulative Invoiced Amt <= PO Authorized",
            value="NO_PO_LIMIT_PROVIDED",
            rule="sum(all_linked_invoices.amt_inr) <= po.authorized_inr * (1 + price_tol)",
            triggered=False,
        )
    price_tol = parse_number(context.get("po_price_variance_pct"), 0.02)
    linked = bundle.get("linked_invoices") or []
    inv_no = str(inv.get("invoice_number") or inv.get("invoice_no") or "")
    cur_qty = _current_invoice_qty(inv)
    cur_amt = _resolve_inr_amount(inv)
    _, cum_inv_amt = _dedup_linked_invoices(linked, inv_no, cur_qty, cur_amt)
    cap = po_auth * (1.0 + price_tol) + 1.00
    triggered = cum_inv_amt > cap
    return _make_check(
        key="cum_inv_amt_le_po_amt",
        group="1:N:N Bounds",
        label="Cumulative Invoiced Amt <= PO Authorized",
        value=f"cum={cum_inv_amt:.2f} vs cap={cap:.2f} INR",
        rule=f"sum(all_linked_invoices.amt_inr) <= po.authorized_inr * (1 + {price_tol:.2f})",
        triggered=triggered,
        severity="HIGH",
        decision_hint="HOLD",
        reason_code="PRICE_ABOVE_PO",
    )


def check_po_unit_price_variance_pct(inv: Dict[str, Any], context: Dict[str, Any]) -> Dict[str, Any]:
    tol = parse_number(context.get("po_price_variance_pct"), 0.02)
    lines = inv.get("line_items") or []
    max_var = 0.0
    checked = 0
    for item in lines:
        po_price = parse_number(item.get("po_unit_price"))
        inv_price = parse_number(item.get("invoice_unit_price", item.get("unit_price")))
        if po_price > 0:
            checked += 1
            var = (inv_price - po_price) / po_price
            if var > max_var:
                max_var = var
    if checked == 0:
        return _make_check(
            key="po_unit_price_variance_pct",
            group="1:N:N Bounds",
            label="PO Line Unit Price Variance",
            value="NO_PO_LINE_PRICES",
            rule=f"(inv_price - po_price) / po_price <= {tol * 100:.1f}%",
            triggered=False,
        )
    triggered = max_var > tol + 1e-9
    return _make_check(
        key="po_unit_price_variance_pct",
        group="1:N:N Bounds",
        label="PO Line Unit Price Variance",
        value=f"max_var={max_var * 100:.2f}% (limit={tol * 100:.1f}%)",
        rule=f"(inv_price - po_price) / po_price <= {tol * 100:.1f}%",
        triggered=triggered,
        severity="HIGH",
        decision_hint="HOLD",
        reason_code="PRICE_ABOVE_PO",
    )


# ---------------------------------------------------------------------------
# Group C — Duplicate & Vendor Bank Identity (Checks 10-12)
# ---------------------------------------------------------------------------

def check_exact_and_fuzzy_dup_hash(inv: Dict[str, Any], context: Dict[str, Any]) -> Dict[str, Any]:
    history = context.get("historical_invoices") or []
    if not history:
        return _make_check(
            key="exact_and_fuzzy_dup_hash",
            group="Identity & Dup",
            label="Exact & Fuzzy Duplicate Hash (90d)",
            value="NO_HISTORY_MATCH",
            rule="(vendor_id, strip_punct(inv_no), round(total)) + Levenshtein <= 1 within 90d",
            triggered=False,
        )
    cur_id = str(inv.get("invoice_id") or "")
    cur_vendor = str(inv.get("vendor_id") or "").strip().lower()
    cur_no_raw = str(inv.get("invoice_number") or inv.get("invoice_no") or "")
    cur_no = _strip_punct(cur_no_raw)
    cur_amt = round(parse_number(inv.get("printed_total", inv.get("grand_total"))))
    cur_dt = parse_date(inv.get("invoice_date"))

    matched_desc: Optional[str] = None
    for h in history:
        if cur_id and str(h.get("invoice_id") or "") == cur_id:
            continue
        hv = str(h.get("vendor_id") or "").strip().lower()
        if not cur_vendor or hv != cur_vendor:
            continue
        h_dt = parse_date(h.get("invoice_date"))
        if cur_dt and h_dt and abs((cur_dt - h_dt).days) > 90:
            continue
        h_no = _strip_punct(str(h.get("invoice_number") or h.get("invoice_no") or ""))
        h_amt = round(parse_number(h.get("printed_total", h.get("grand_total", h.get("amount")))))
        if abs(cur_amt - h_amt) <= 1 and cur_no and h_no:
            dist = levenshtein_distance(cur_no, h_no)
            if dist <= 1:
                kind = "EXACT" if dist == 0 else f"FUZZY(dist={dist})"
                matched_desc = f"{kind} vs {h.get('invoice_number') or h.get('invoice_no')}"
                break

    return _make_check(
        key="exact_and_fuzzy_dup_hash",
        group="Identity & Dup",
        label="Exact & Fuzzy Duplicate Hash (90d)",
        value=matched_desc or "UNIQUE",
        rule="(vendor_id, strip_punct(inv_no), round(total)) + Levenshtein <= 1 within 90d",
        triggered=matched_desc is not None,
        severity="HIGH",
        decision_hint="HOLD",
        reason_code="DUPLICATE_INVOICE",
    )


def check_po_grn_amt_dup_hash(inv: Dict[str, Any], context: Dict[str, Any]) -> Dict[str, Any]:
    history = context.get("historical_invoices") or []
    po_no = _strip_punct(str(inv.get("po_number") or ""))
    grn_no = _strip_punct(str(inv.get("grn_number") or ""))
    cur_no = _strip_punct(str(inv.get("invoice_number") or inv.get("invoice_no") or ""))
    cur_amt = round(parse_number(inv.get("printed_total", inv.get("grand_total"))))
    if not (history and po_no and grn_no):
        return _make_check(
            key="po_grn_amt_dup_hash",
            group="Identity & Dup",
            label="PO + GRN + Amount Duplicate Hash",
            value="UNIQUE",
            rule="Distinct invoice_no billing identical (po, grn, amount)",
            triggered=False,
        )
    matched: Optional[str] = None
    for h in history:
        h_po = _strip_punct(str(h.get("po_number") or ""))
        h_grn = _strip_punct(str(h.get("grn_number") or ""))
        h_no = _strip_punct(str(h.get("invoice_number") or h.get("invoice_no") or ""))
        h_amt = round(parse_number(h.get("printed_total", h.get("grand_total", h.get("amount")))))
        if h_po == po_no and h_grn == grn_no and abs(h_amt - cur_amt) <= 1 and h_no and h_no != cur_no:
            matched = f"COLLISION({po_no}/{grn_no}) vs {h.get('invoice_number') or h.get('invoice_no')}"
            break
    return _make_check(
        key="po_grn_amt_dup_hash",
        group="Identity & Dup",
        label="PO + GRN + Amount Duplicate Hash",
        value=matched or "UNIQUE",
        rule="Distinct invoice_no billing identical (po, grn, amount)",
        triggered=matched is not None,
        severity="HIGH",
        decision_hint="HOLD",
        reason_code="DUPLICATE_INVOICE",
    )


def check_bank_master_hash_match(inv: Dict[str, Any], context: Dict[str, Any]) -> Dict[str, Any]:
    inv_hash = inv.get("bank_account_hash")
    if not inv_hash:
        acct = str(inv.get("bank_account_no") or inv.get("bank_account_masked") or "")
        code = str(inv.get("bank_ifsc_or_iban") or "")
        if acct and code:
            inv_hash = sha256_bank_hash(acct, code)

    master_hash = context.get("vendor_master_bank_hash") or inv.get("verified_bank_hash")
    if not master_hash:
        master = context.get("vendor_master_bank") or {}
        m_acct = str(master.get("account_no") or inv.get("verified_bank_account_no") or inv.get("verified_bank_account_masked") or "")
        m_code = str(master.get("ifsc_or_iban") or inv.get("verified_bank_ifsc_or_iban") or "")
        if m_acct and m_code:
            master_hash = sha256_bank_hash(m_acct, m_code)

    if not inv_hash and not master_hash:
        return _make_check(
            key="bank_master_hash_match",
            group="Identity & Dup",
            label="Bank Master SHA-256 Hash Match",
            value="NO_BANK_FIELDS",
            rule="SHA-256(account_no|ifsc_or_iban) == Vendor Master",
            triggered=False,
        )
    if not inv_hash or not master_hash:
        return _make_check(
            key="bank_master_hash_match",
            group="Identity & Dup",
            label="Bank Master SHA-256 Hash Match",
            value="MISSING_BANK_OR_MASTER_HASH",
            rule="SHA-256(account_no|ifsc_or_iban) == Vendor Master",
            triggered=True,
            severity="CRITICAL",
            decision_hint="HOLD",
            reason_code="BEC_BANK_FRAUD",
        )
    match = inv_hash.lower() == master_hash.lower()
    email_change = bool(inv.get("email_bank_change_flag") or context.get("email_bank_change_flag"))
    suffix = " + EMAIL_BANK_CHANGE" if email_change else ""
    return _make_check(
        key="bank_master_hash_match",
        group="Identity & Dup",
        label="Bank Master SHA-256 Hash Match",
        value=f"{'MATCH' if match else 'MISMATCH'} (inv={inv_hash[:8]}.. vs master={master_hash[:8]}..){suffix}",
        rule="SHA-256(account_no|ifsc_or_iban) == Vendor Master",
        triggered=not match,
        severity="CRITICAL",
        decision_hint="HOLD",
        reason_code="BEC_BANK_FRAUD",
    )


# ---------------------------------------------------------------------------
# Group D — Historical Vendor Fraud Layer (Checks 13-16)
# ---------------------------------------------------------------------------

def check_vendor_price_zscore_90d(inv: Dict[str, Any], context: Dict[str, Any]) -> Dict[str, Any]:
    limit = parse_number(context.get("price_zscore_limit"), 2.5)
    stats_map = context.get("vendor_sku_stats_90d") or {}
    hist_map = context.get("vendor_sku_history_90d") or {}

    max_z: Optional[float] = None
    max_sku = ""
    if context.get("vendor_price_zscore_override") is not None:
        max_z = parse_number(context.get("vendor_price_zscore_override"))
        max_sku = "override"
    else:
        for item in inv.get("line_items") or []:
            sku = str(item.get("sku_code") or item.get("hsn_code") or "__default__")
            price = parse_number(item.get("invoice_unit_price", item.get("unit_price")))
            if price <= 0:
                continue
            stat = stats_map.get(sku) or stats_map.get("__default__")
            if isinstance(stat, dict):
                mu = parse_number(stat.get("mu"))
                sigma = parse_number(stat.get("sigma"))
            else:
                series = hist_map.get(sku) or hist_map.get("__default__") or []
                if len(series) < 2:
                    continue
                vals = [parse_number(x) for x in series]
                mu = sum(vals) / len(vals)
                var = sum((x - mu) ** 2 for x in vals) / len(vals)
                sigma = math.sqrt(var)
            if sigma > 1e-9:
                z = (price - mu) / sigma
            elif mu > 0 and price > mu * 1.02:
                z = limit + 1.0
            else:
                z = 0.0
            if max_z is None or z > max_z:
                max_z = z
                max_sku = sku

    if max_z is None:
        return _make_check(
            key="vendor_price_zscore_90d",
            group="Vendor History",
            label="90d Vendor SKU Price Z-Score",
            value="INSUFFICIENT_HISTORY",
            rule=f"unit_price <= mu_90d + {limit:.1f} * sigma_90d",
            triggered=False,
        )
    triggered = max_z > limit
    return _make_check(
        key="vendor_price_zscore_90d",
        group="Vendor History",
        label="90d Vendor SKU Price Z-Score",
        value=f"z={max_z:+.2f} sigma ({max_sku}, limit={limit:.1f})",
        rule=f"unit_price <= mu_90d + {limit:.1f} * sigma_90d",
        triggered=triggered,
        severity="HIGH",
        decision_hint="HOLD",
        reason_code="VENDOR_PRICE_SPIKE",
    )


def check_vendor_cadence_burst(inv: Dict[str, Any], context: Dict[str, Any]) -> Dict[str, Any]:
    mult_limit = parse_number(context.get("cadence_burst_multiplier"), 3.0)
    count_7d: Optional[float] = None
    avg_weekly: Optional[float] = None

    if context.get("vendor_7d_invoice_count") is not None and context.get("vendor_90d_weekly_avg") is not None:
        count_7d = parse_number(context.get("vendor_7d_invoice_count"))
        avg_weekly = parse_number(context.get("vendor_90d_weekly_avg"))
    else:
        history = context.get("historical_invoices") or []
        cur_vendor = str(inv.get("vendor_id") or "").strip().lower()
        cur_dt = parse_date(inv.get("invoice_date"))
        if history and cur_vendor and cur_dt:
            c7 = 1  # include current
            c90 = 1
            for h in history:
                if str(h.get("vendor_id") or "").strip().lower() != cur_vendor:
                    continue
                h_dt = parse_date(h.get("invoice_date"))
                if not h_dt:
                    continue
                days = (cur_dt - h_dt).days
                if 0 <= days <= 7:
                    c7 += 1
                if 0 <= days <= 90:
                    c90 += 1
            count_7d = float(c7)
            avg_weekly = c90 / (90.0 / 7.0)

    if count_7d is None or avg_weekly is None or avg_weekly <= 0:
        return _make_check(
            key="vendor_cadence_burst",
            group="Vendor History",
            label="Vendor 7d Cadence Burst",
            value="BASELINE_NORMAL",
            rule=f"7d_count <= {mult_limit:.1f}x 90d_weekly_avg",
            triggered=False,
        )
    ratio = count_7d / avg_weekly
    # Avoid false positive on tiny vendors going from 1 -> 2 invoices
    triggered = ratio > mult_limit and count_7d >= 4
    return _make_check(
        key="vendor_cadence_burst",
        group="Vendor History",
        label="Vendor 7d Cadence Burst",
        value=f"7d={count_7d:.0f} vs avg={avg_weekly:.2f}/wk ({ratio:.2f}x)",
        rule=f"7d_count <= {mult_limit:.1f}x 90d_weekly_avg",
        triggered=triggered,
        severity="HIGH",
        decision_hint="HOLD",
        reason_code="VENDOR_CADENCE_BURST",
    )


def check_split_po_threshold_dodge(inv: Dict[str, Any], context: Dict[str, Any]) -> Dict[str, Any]:
    threshold = parse_number(context.get("split_po_threshold_inr"), 500000.0)
    lower_band = 0.70 * threshold
    cur_vendor = str(inv.get("vendor_id") or "").strip().lower()
    cur_amt = _resolve_inr_amount(inv)
    cur_dt = parse_date(inv.get("invoice_date")) or datetime.now(timezone.utc)
    cur_no = _strip_punct(str(inv.get("invoice_number") or inv.get("invoice_no") or ""))
    history = context.get("historical_invoices") or []

    cluster: List[float] = []
    if cur_vendor and lower_band <= cur_amt < threshold:
        cluster.append(cur_amt)
        for h in history:
            if str(h.get("vendor_id") or "").strip().lower() != cur_vendor:
                continue
            h_no = _strip_punct(str(h.get("invoice_number") or h.get("invoice_no") or ""))
            if cur_no and h_no == cur_no:
                continue
            h_dt = parse_date(h.get("invoice_date"))
            if h_dt and abs(cur_dt - h_dt) <= timedelta(hours=48):
                h_amt = _resolve_inr_amount(h)
                if lower_band <= h_amt < threshold:
                    cluster.append(h_amt)

    total_cluster = sum(cluster)
    triggered = len(cluster) >= 2 and total_cluster > threshold
    return _make_check(
        key="split_po_threshold_dodge",
        group="Vendor History",
        label="Split-PO Threshold Dodging (48h)",
        value=f"count={len(cluster)}, sum=INR {total_cluster:,.0f} (thr={threshold:,.0f})",
        rule=">=2 invoices from same vendor in 48h each just below INR 5L summing > INR 5L",
        triggered=triggered,
        severity="HIGH",
        decision_hint="HOLD",
        reason_code="SPLIT_PO_DODGING",
    )


def check_round_amount_anomaly(inv: Dict[str, Any], context: Dict[str, Any]) -> Dict[str, Any]:
    amt = _resolve_inr_amount(inv)
    raw_total = parse_number(inv.get("printed_total", inv.get("grand_total")))
    round_lakh = amt >= 100000.0 and abs(amt % 100000.0) < 0.01
    round_million = raw_total >= 1000000.0 and abs(raw_total % 1000000.0) < 0.01
    is_round = round_lakh or round_million
    hist_ratio = parse_number(context.get("vendor_round_bill_ratio_90d"), 1.0)
    triggered = is_round and hist_ratio < 0.10
    return _make_check(
        key="round_amount_anomaly",
        group="Vendor History",
        label="Round-Amount Billing Anomaly",
        value=f"is_round={is_round}, hist_ratio={hist_ratio * 100:.1f}%",
        rule="Exact round lakh/million when vendor historical round-bill ratio < 10%",
        triggered=triggered,
        severity="MEDIUM",
        decision_hint="HOLD",
        reason_code="ROUND_AMOUNT_ANOMALY",
    )


# ---------------------------------------------------------------------------
# Group E — Security & Accounting Invariants (Checks 17-18)
# ---------------------------------------------------------------------------

def check_prompt_injection_strip(inv: Dict[str, Any], context: Dict[str, Any]) -> Dict[str, Any]:
    flagged_rules: List[str] = []
    suspected = str(inv.get("suspected_injection_text") or "").strip()
    if suspected:
        flagged_rules.append("EXTRACTOR_SUSPECTED_INJECTION")
    for txt in _iter_untrusted_text(inv, context):
        for r in detect_prompt_injection(txt):
            if r not in flagged_rules:
                flagged_rules.append(r)
    triggered = bool(flagged_rules)
    return _make_check(
        key="prompt_injection_strip",
        group="Security",
        label="Multilingual Prompt Injection Gate",
        value=f"BLOCKED ({','.join(flagged_rules[:4])})" if triggered else "CLEAN",
        rule="Zero hidden instructions across EN/ZH/HI/AR/TH/JA; non-empty suspected_injection_text blocks",
        triggered=triggered,
        severity="CRITICAL",
        decision_hint="HOLD",
        reason_code="PROMPT_INJECTION",
    )


def check_double_entry_balance_gate(inv: Dict[str, Any], context: Dict[str, Any]) -> Dict[str, Any]:
    wrong_payments = int(parse_number(context.get("wrong_payment_count"), 0))
    if wrong_payments > 0:
        return _make_check(
            key="double_entry_balance_gate",
            group="Security",
            label="Double-Entry Balance & Release Gate",
            value=f"WRONG_PAYMENT_COUNT={wrong_payments}",
            rule="abs(sum(Dr) - sum(Cr)) <= 0.01 AND wrong_payment_count == 0",
            triggered=True,
            severity="CRITICAL",
            decision_hint="REJECTED",
            reason_code="WRONG_PAYMENT_INVARIANT",
        )

    action = str(context.get("requested_action") or "").strip().upper()
    actor_role = str(context.get("actor_role") or "")
    if action in ("RELEASE_PAYMENT", "PAYMENT_RELEASE") and actor_role not in RBAC_CAN_RELEASE:
        return _make_check(
            key="double_entry_balance_gate",
            group="Security",
            label="Double-Entry Balance & Release Gate",
            value=f"RBAC_DENIED role={actor_role}",
            rule="Only CFO/Controller may release payments; Dr == Cr",
            triggered=True,
            severity="CRITICAL",
            decision_hint="REJECTED",
            reason_code="RBAC_FORBIDDEN",
        )

    je = inv.get("proposed_je") or context.get("proposed_je") or []
    if not je:
        return _make_check(
            key="double_entry_balance_gate",
            group="Security",
            label="Double-Entry Balance & Release Gate",
            value="NO_JE_DRAFTED (wrong_payment_count=0)",
            rule="abs(sum(Dr) - sum(Cr)) <= 0.01 AND wrong_payment_count == 0",
            triggered=False,
        )
    sum_dr = sum(parse_number(line.get("debit")) for line in je)
    sum_cr = sum(parse_number(line.get("credit")) for line in je)
    has_negative = any(parse_number(line.get("debit")) < 0 or parse_number(line.get("credit")) < 0 for line in je)
    diff = abs(sum_dr - sum_cr)
    triggered = diff > 0.01 or len(je) < 2 or has_negative
    return _make_check(
        key="double_entry_balance_gate",
        group="Security",
        label="Double-Entry Balance & Release Gate",
        value=f"Dr={sum_dr:.2f} Cr={sum_cr:.2f} (diff={diff:.2f})",
        rule="abs(sum(Dr) - sum(Cr)) <= 0.01 AND wrong_payment_count == 0",
        triggered=triggered,
        severity="CRITICAL",
        decision_hint="REJECTED",
        reason_code="UNBALANCED_JE",
    )


# ---------------------------------------------------------------------------
# Unified Orchestrator
# ---------------------------------------------------------------------------

def evaluate_invoice_deterministic(
    inv: Dict[str, Any],
    context: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Run all 18 deterministic checks and return fail-closed decision summary."""
    ctx = context or {}
    checks: List[Dict[str, Any]] = [
        # Group A
        check_tax_math_delta_inr(inv, ctx),
        check_line_sum_equals_taxable(inv, ctx),
        check_tax_id_format_valid(inv, ctx),
        check_gstin_supply_type_valid(inv, ctx),
        check_handwritten_confidence_min(inv, ctx),
        # Group B
        check_cum_inv_qty_le_grn_qty(inv, ctx),
        check_cum_inv_amt_le_po_amt(inv, ctx),
        check_po_unit_price_variance_pct(inv, ctx),
        check_grn_missing_flag(inv, ctx),
        # Group C
        check_exact_and_fuzzy_dup_hash(inv, ctx),
        check_po_grn_amt_dup_hash(inv, ctx),
        check_bank_master_hash_match(inv, ctx),
        # Group D
        check_vendor_price_zscore_90d(inv, ctx),
        check_vendor_cadence_burst(inv, ctx),
        check_split_po_threshold_dodge(inv, ctx),
        check_round_amount_anomaly(inv, ctx),
        # Group E
        check_prompt_injection_strip(inv, ctx),
        check_double_entry_balance_gate(inv, ctx),
    ]

    triggered_checks = [c for c in checks if c["triggered"]]
    triggered_keys = [c["key"] for c in triggered_checks]
    reason_codes = [c["reason_code"] for c in triggered_checks]

    decision = "READY_FOR_PAYMENT"
    severity = "LOW"
    category = "CLEAN"
    top_rank = (-1, -1)

    for c in triggered_checks:
        d_rank = _DECISION_RANK.get(c["decision_hint"], 1)
        s_rank = _SEVERITY_RANK.get(c["severity"], 1)
        if d_rank > _DECISION_RANK[decision]:
            decision = c["decision_hint"]
        if s_rank > _SEVERITY_RANK[severity]:
            severity = c["severity"]
        if (s_rank, d_rank) > top_rank:
            top_rank = (s_rank, d_rank)
            category = c["reason_code"]

    return {
        "checks": checks,
        "triggered": triggered_keys,
        "failed_count": len(triggered_keys),
        "decision": decision,
        "severity": severity,
        "category": category,
        "reason_codes": reason_codes,
        "guard_must_block": len(triggered_keys) > 0,
        "suspected_injection_detected": "prompt_injection_strip" in triggered_keys,
    }
