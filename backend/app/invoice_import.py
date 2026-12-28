"""One invoice parser for browser uploads and separately authorized, versioned S3 reads.

Read in memory only. The sales-pack ZIP is a different contract. Never synthesize
missing invoice values, infer a supplier from the filename or approve a document.
"""
from __future__ import annotations

import base64
import binascii
import csv
import hashlib
import io
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import time
import uuid
from decimal import Decimal, ROUND_HALF_UP
from threading import BoundedSemaphore
from zlib import error as ZlibError
from zipfile import BadZipFile, ZipFile, ZIP_DEFLATED, ZIP_STORED

from fastapi import APIRouter, Depends, HTTPException
from PIL import Image, ImageOps
from pydantic import BaseModel, ConfigDict, Field

from . import bundle
from .demo_session import DemoSession, require_session
from .features.engineer import check_tax_id_format_valid

MAX_BYTES = 3 * 1024 * 1024
MAX_ROWS = 20
FORMATS = {"txt", "json", "csv", "png", "jpeg", "jpg", "pdf"}
CURRENCIES = {"INR", "CNY", "THB", "JPY", "EUR", "USD", "AED", "SGD"}
SYMBOLS = {"₹": "INR", "€": "EUR", "฿": "THB"}
_money = re.compile(r"-?(?:[0-9]+|[0-9]{1,3}(?:,[0-9]{3})+|[0-9]{1,2}(?:,[0-9]{2})+,[0-9]{3})(?:\.[0-9]{1,2})?")
_document_slots = BoundedSemaphore(2)
router = APIRouter(prefix="/api/invoices")


def invalid(message):
    raise HTTPException(422, message)


def tool(cmd, data):
    try:
        proc = subprocess.run(cmd, input=data, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                              timeout=12, check=True, env={k: os.environ[k] for k in ("PATH", "HOME", "TMPDIR")
                                                            if k in os.environ} | {"LC_ALL": "C"})
        if len(proc.stdout) > 12 * 1024 * 1024:
            invalid("Document output is too large.")
        return proc.stdout
    except FileNotFoundError:
        raise HTTPException(503, "Local document reader unavailable. Try CSV, JSON or labelled TXT.") from None
    except (OSError, subprocess.SubprocessError):
        invalid("Could not read this document. Try an unlocked, single-page PDF or labelled TXT.")


def document_text(ext, data):
    if not _document_slots.acquire(blocking=False):
        raise HTTPException(429, "The document reader is busy. Try again shortly.")
    try:
        if ext == "pdf":
            if not data.startswith(b"%PDF-"):
                invalid("File contents do not match PDF.")
            info = tool(["pdfinfo", "-"], data)
            if not re.search(rb"(?m)^Pages:\s+1\s*$", info) or re.search(rb"Encrypted:\s+yes", info):
                invalid("Use one unlocked page per PDF.")
            text = tool(["pdftotext", "-layout", "-", "-"], data).decode("utf-8").strip()
            if text:
                return text, "PDF text"
            data = tool(["pdftoppm", "-singlefile", "-scale-to", "1800", "-png", "-"], data)
        with Image.open(io.BytesIO(data), formats=["JPEG" if ext in ("jpg", "jpeg") else "PNG"]) as image:
            if image.width * image.height > 12000000 or getattr(image, "n_frames", 1) != 1:
                invalid("Use one still image up to 12 megapixels.")
            image = ImageOps.exif_transpose(image).convert("RGB")
            image.thumbnail((2400, 2400))
            buf = io.BytesIO()
            image.save(buf, "PNG")
        if shutil.which("tesseract"):
            command = ["tesseract", "stdin", "stdout", "-l", "eng", "--psm", "6"]
            engine = "Tesseract OCR"
        elif sys.platform == "darwin" and shutil.which("swift"):
            command = ["swift", str(Path(__file__).with_name("invoice_ocr.swift"))]
            engine = "Apple Vision OCR"
        else:
            raise HTTPException(503, "No on-device OCR reader. Try a text PDF, CSV, JSON or TXT.")
        return tool(command, buf.getvalue()).decode("utf-8"), engine
    except (OSError, Image.DecompressionBombError, SyntaxError, ValueError):
        invalid("Unreadable image or PDF. Check format and dimensions.")
    finally:
        _document_slots.release()


ALIASES = {
    "vendor_name": "vendor vendorname supplier suppliername seller sellername billedby",
    "invoice_no": "invoice invoiceno invoicenumber invoiceid invno invnumber billno billnumber",
    "invoice_date": "date invoicedate billdate",
    "currency": "currency currencycode",
    "subtotal": "subtotal taxable taxablevalue taxableamount saleswithouttax netamount amountbeforetax",
    "tax_amount": "tax taxamount taxtotal totaltax gst gstamount vat vatamount",
    "total_amount": "total totalamount grandtotal invoicetotal printedtotal amountdue invoicetotalamount ordertotal pototal authorizedamount",
    "gst_or_tax_id": "gstin vendorgstin gstortaxid vendortaxid taxid suppliergstin billfromgst",
    "po_number": "po pono ponumber purchaseorder purchaseordernumber purchaseorderno",
    "units": "units qty quantity invoicedqty invoiceqty receivedqty receivedquantity qtyreceived orderedqty orderedquantity poqty grnqty",
    "sku": "sku itemcode productcode skucode itemsku",
    "grn_number": "grn grnno grnnumber receiptnumber receiptno goodsreceiptno goodsreceiptnumber",
    "role": "role documenttype documentrole",
    "cgst": "cgst", "sgst": "sgst", "igst": "igst",
}
FIELD = {alias: name for name, aliases in ALIASES.items() for alias in aliases.split()}


def unique_pairs(pairs):
    result = {}
    for k, v in pairs:
        if k in result:
            invalid("Duplicate field in input.")
        result[k] = v
    return result


def parse_rows(ext, text, linked=False):
    if not text.strip() or len(text) > 12000 or "\0" in text:
        invalid("Use 1–12,000 characters of UTF-8 text per document.")
    if ext == "json":
        body = json.loads(text, object_pairs_hook=unique_pairs, parse_float=Decimal)
        if isinstance(body, dict) and set(body) == {"invoices"}:
            body = body["invoices"]
        return body if isinstance(body, list) else [body]
    if ext == "csv":
        rows = [r for r in csv.reader(io.StringIO(text), strict=True) if any(c.strip() for c in r)]
        if len(rows) < 2 or any(len(row) != len(rows[0]) for row in rows[1:]):
            invalid("CSV needs a header and equal-width invoice rows.")
        return [unique_pairs(zip(rows[0], row)) for row in rows[1:]]
    pairs = []
    for line in text.splitlines():
        parts = re.split(r"\s*[:=]\s*|\s{2,}", line.strip(), maxsplit=1)
        if len(parts) == 2:
            pairs.append(parts)
        elif linked and line.strip() and line.strip().casefold() not in (
                "invoice", "tax invoice", "purchase order", "goods receipt", "goods receipt note", "po", "grn"):
            invalid("Unlabelled line. Use one labelled field per line for one SKU.")
    return [unique_pairs(pairs)]


def number(raw, currency):
    value = str(raw).strip()
    if value[:1] in SYMBOLS and SYMBOLS[value[0]] == currency:
        value = value[1:].strip()
    if value[:3].upper() == currency:
        value = value[3:].strip()
    if len(value) > 24 or not _money.fullmatch(value):
        invalid("Use numeric amounts in one currency with a decimal point and at most two decimal places.")
    amount = Decimal(value.replace(",", ""))
    if abs(amount) > 99999999999 or (currency == "JPY" and amount != int(amount)):
        invalid("Amount out of range or fractional JPY.")
    return amount


def normalize(row, role="invoice", linked=False):
    if not isinstance(row, dict):
        invalid("Expected a flat JSON invoice, an array or an invoices array.")
    fields = {}
    for label, value in row.items():
        key = FIELD.get(re.sub("[^a-z0-9]", "", label.lower()))
        if not key:
            if linked:
                invalid("Unknown field or multiple items. Use the single-SKU bundle template.")
            continue
        if key in fields:
            invalid("Ambiguous invoice. Use each field once.")
        if value is None or value == "":
            continue
        if isinstance(value, (dict, list, bool)) or len(str(value)) > 160 or re.search(r"[\x00-\x1f]", str(value)):
            invalid("Use short, single-line values for invoice fields.")
        fields[key] = str(value).strip()
    if linked and fields.get("sku") and not re.fullmatch(r"[A-Za-z0-9._-]{1,64}", fields["sku"]):
        invalid("Provide one SKU code. Multiple SKUs and lists are unsupported.")
    if linked and any(k in fields for k in ("cgst", "sgst", "igst")) and "tax_amount" not in fields:
        if "igst" not in fields and not ("cgst" in fields and "sgst" in fields):
            invalid("Include both CGST and SGST or the total tax.")
    if "role" in fields and fields["role"].lower() != role:
        invalid("Declared document role disagrees with the selected role.")
    if (role != "invoice" and fields.get("invoice_no")) or (role == "po" and fields.get("grn_number")):
        invalid("Conflicting document identifiers. Supply a separate PO and GRN.")
    required = ["vendor_name"]
    if role == "invoice":
        required.extend(["invoice_no", "currency", "subtotal", "total_amount"])
        if "tax_amount" not in fields and not {"cgst", "sgst", "igst"}.intersection(fields):
            required.append("tax_amount")
    elif role == "po":
        required.extend(["currency", "total_amount"])
    else:
        required.append("grn_number")
    if linked:
        required.extend(["po_number", "sku", "units"])
    missing = [k for k in required if not fields.get(k)]
    if missing:
        invalid("Missing or unreadable fields: " + ", ".join(missing) + ". Use one label per line or the CSV template.")
    if "units" in fields and not re.fullmatch(r"[1-9][0-9]{0,8}", fields["units"]):
        invalid("Quantity must be a positive whole number.")
    if role != "invoice":
        fields["units"] = int(fields["units"])
        if role == "po":
            fields["currency"] = fields["currency"].upper()
            if fields["currency"] not in CURRENCIES:
                invalid("Unsupported PO currency.")
            fields["total_amount"] = number(fields["total_amount"], fields["currency"])
            if fields["total_amount"] <= 0:
                invalid("Provide a positive gross PO limit.")
        return fields
    currency = fields["currency"].upper()
    if currency not in CURRENCIES:
        invalid("Currency must be INR, CNY, THB, JPY, EUR, USD, AED or SGD.")
    subtotal, total = (number(fields[key], currency) for key in ("subtotal", "total_amount"))
    parts = [number(fields[k], currency) for k in ("cgst", "sgst", "igst") if k in fields]
    tax = number(fields["tax_amount"], currency) if "tax_amount" in fields else sum(parts)
    if parts and sum(parts) != tax:
        invalid("Tax components disagree with the tax total.")
    gst = fields.get("gst_or_tax_id", "").upper()
    tax_failed = currency == "INR" and tax > 0 and check_tax_id_format_valid(
        {"currency": "INR", "vendor_tax_id": gst}, {})["triggered"]
    issues = []
    if subtotal + tax != total:
        issues.append("Subtotal plus tax differs from total")
    if min(subtotal, tax) < 0 or total <= 0:
        issues.append("Non-positive invoice or credit requires review")
    if tax_failed:
        issues.append("Missing or invalid vendor GSTIN")
    return {
        "vendor_name": fields["vendor_name"], "invoice_no": fields["invoice_no"],
        "currency": currency, "subtotal": float(subtotal), "tax_amount": float(tax),
        "total_amount": float(total), "computed_total": float(subtotal + tax),
        "invoice_date": fields.get("invoice_date"), "gst_or_tax_id": gst,
        "po_number": fields.get("po_number", ""), "sku": fields.get("sku", ""), "units": int(fields.get("units", "0")),
        "tax_id_check_failed": tax_failed, "issues": issues, "mismatch": subtotal + tax != total,
    }


def documents(ext, data):
    if ext in FORMATS:
        yield "", ext, data
        return
    if ext != "zip" or not data.startswith(b"PK\x03\x04"):
        invalid("Choose a CSV, JSON, TXT, PDF, PNG, JPEG or ZIP of invoices.")
    # Never extract to disk. Folder names carry no business meaning.
    with ZipFile(io.BytesIO(data)) as archive:
        entries = archive.infolist()
        if len(entries) > 64:
            invalid("ZIP contains too many entries.")
        total = count = 0
        names = set()
        for member in entries:
            name = member.filename
            if (name.startswith("/") or "\\" in name or ":" in name or ".." in name.split("/")
                    or stat.S_ISLNK(member.external_attr >> 16) or member.flag_bits & 1
                    or member.compress_type not in (ZIP_STORED, ZIP_DEFLATED) or name.casefold() in names):
                invalid("ZIP has unsafe, duplicate, encrypted or unsupported entries.")
            names.add(name.casefold())
            if member.is_dir() or name.startswith("__MACOSX/") or name.split("/")[-1] == ".DS_Store":
                continue
            fmt = name.rsplit(".", 1)[-1].lower()
            if fmt not in FORMATS:
                invalid("Unsupported ZIP entry. Include only invoices, with no nested ZIPs or spreadsheets.")
            count += 1
            total += member.file_size
            if not 0 < member.file_size <= MAX_BYTES or total > 4 * MAX_BYTES or count > MAX_ROWS:
                invalid("ZIP limit is 20 files, 3 MiB per file and 12 MiB expanded.")
            with archive.open(member) as stream:
                raw = stream.read(MAX_BYTES + 1)
            if len(raw) != member.file_size:
                invalid("Incomplete ZIP entry.")
            yield name.split("/")[-1].rsplit(".", 1)[0].lower(), fmt, raw


def invoice_key(row):
    return (bundle.canonical(row["vendor_name"]), bundle.canonical(row["invoice_no"]))


def analyze_documents(docs, ext, origin, checksum):
    started = time.monotonic()
    invoices, seen, references, sources = [], set(), {}, {}
    roles = [name for name, _, _ in docs]
    linked = ext == "folder" or any(role in ("po", "grn") for role in roles)
    if linked and sorted(roles) != ["grn", "invoice", "po"]:
        invalid("A bundle requires exactly one invoice, one PO and one GRN. Use invoice.*, po.* and grn.*.")
    if sum(fmt in ("pdf", "png", "jpg", "jpeg") for _, fmt, _ in docs) > 3:
        invalid("Submit at most three PDFs or images at a time.")
    for index, (name, fmt, raw) in enumerate(docs, 1):
        role = name if linked else "invoice"
        label = role.upper() if linked else f"Document {index}"
        try:
            if fmt not in FORMATS or not 0 < len(raw) <= MAX_BYTES:
                invalid("Use a supported invoice file up to 3 MiB.")
            if fmt in ("csv", "json", "txt"):
                text, engine = raw.decode("utf-8-sig"), fmt.upper() + " parser"
            else:
                text, engine = document_text(fmt, raw)
            rows = parse_rows(fmt, text, linked)
            if linked and len(rows) != 1:
                invalid("Each role requires a single record for one SKU.")
            if not rows or len(invoices) + len(rows) > MAX_ROWS:
                invalid("Use 1–20 invoices per submission.")
            digest = hashlib.sha256(raw).hexdigest()
            sources[role] = {"engine": engine, "sha256": digest}
            for row_number, row in enumerate(rows, 1):
                try:
                    result = normalize(row, role, linked)
                except HTTPException as exc:
                    invalid(f"Row {row_number}. {exc.detail}")
                if role != "invoice":
                    references[role] = result
                    continue
                identity = invoice_key(result)
                if identity in seen:
                    invalid("Duplicate vendor and invoice number within this submission.")
                seen.add(identity)
                result.update({"engine": engine, "document": index, "decision": "HOLD" if result["issues"] else "ASK",
                               "approval_eligible": False, "sha256": digest})
                invoices.append(result)
        except HTTPException as exc:
            raise HTTPException(exc.status_code, f"{label}. {exc.detail}") from None
        except (ValueError, csv.Error, RecursionError, OverflowError):
            invalid(f"{label}. Unreadable document. Check UTF-8, CSV or JSON syntax.")
    if not invoices:
        invalid("No invoices found.")
    if linked:
        bundle.match(invoices[0], references["po"], references["grn"], sources)
    return {"origin": origin, "format": ext, "sha256": checksum, "mode": "local_rules",
            "live_bedrock": False, "remote_writes": False,
            "latency_ms": round((time.monotonic() - started) * 1000), "invoices": invoices}


def analyze_bytes(data: bytes, ext: str, origin: str):
    if not 0 < len(data) <= MAX_BYTES:
        invalid("Choose a non-empty file up to 3 MiB.")
    try:
        docs = list(documents(ext, data))
    except (ValueError, BadZipFile, ZlibError, RuntimeError, RecursionError, OSError, OverflowError):
        invalid("Unreadable ZIP. Check format and integrity.")
    return analyze_documents(docs, ext, origin, hashlib.sha256(data).hexdigest())


class Member(BaseModel):
    model_config = ConfigDict(extra="forbid")
    role: str = Field(pattern=r"^(invoice|po|grn)$")
    format: str = Field(min_length=3, max_length=4)
    data: str = Field(min_length=4, max_length=4 * 1024 * 1024)


class FileInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    format: str = Field(min_length=3, max_length=6)
    data: str = Field(default="", max_length=4 * 1024 * 1024)
    files: list[Member] = Field(default_factory=list, max_length=3)


ENTITY_PATTERN = r"^LK-(IN-(0[1-9]|1[0-9]|2[0-2])|(SG|EU)-0[1-4]|(AE|JP)-0[1-3]|US-0[12])$"


class Confirm(BaseModel):
    model_config = ConfigDict(extra="forbid")
    preview_id: str = Field(pattern=r"^[0-9a-f]{32}$")
    entity_id: str = Field(pattern=ENTITY_PATTERN)
    rates: dict[str, Decimal] = Field(default_factory=dict, max_length=7)


@router.post("/preview")
def preview(payload: FileInput, session: DemoSession = Depends(require_session)):
    try:
        if payload.format == "folder":
            if payload.data or sum(len(f.data) for f in payload.files) > 4 * 1024 * 1024 + 8:
                invalid("Submit up to 3 MiB across all three files.")
            docs = [(f.role, f.format, base64.b64decode(f.data, validate=True)) for f in payload.files]
            if sum(len(raw) for _, _, raw in docs) > MAX_BYTES:
                invalid("Submit up to 3 MiB across all three files.")
            digest = hashlib.sha256()
            for role, fmt, raw in sorted(docs):
                digest.update((role + "." + fmt + ":").encode() + hashlib.sha256(raw).digest())
            return save_preview(analyze_documents(docs, "folder", "browser", digest.hexdigest()), session)
        if payload.files:
            invalid("Use a folder for multiple documents.")
        data = base64.b64decode(payload.data, validate=True)
    except (ValueError, binascii.Error):
        invalid("Unreadable upload.")
    return save_preview(analyze_bytes(data, payload.format.lower(), "browser"), session)


def save_preview(result, session):
    with session.lock:
        existing = {invoice_key(row) for row in session.uploads}
        if any(invoice_key(row) in existing for row in result["invoices"]):
            raise HTTPException(409, "That vendor and invoice number already exist in this session.")
        for row in result["invoices"]:
            if "bundle" in row and any(
                "bundle" in old and (bundle.canonical(old["bundle"]["po_number"]) == bundle.canonical(row["bundle"]["po_number"])
                or bundle.canonical(old["bundle"]["grn_number"]) == bundle.canonical(row["bundle"]["grn_number"]))
                for old in session.uploads
            ):
                raise HTTPException(409, "PO or GRN already used. Cumulative matching requires independent review.")
        if len(session.uploads) + len(result["invoices"]) > 50:
            raise HTTPException(409, "This session holds up to 50 invoices.")
        result["preview_id"] = uuid.uuid4().hex
        session.preview = (time.monotonic() + 600, result)
    return result


@router.post("/import")
def confirm(payload: Confirm, session: DemoSession = Depends(require_session)):
    with session.lock:
        if (not session.preview or session.preview[0] < time.monotonic()
                or session.preview[1]["preview_id"] != payload.preview_id):
            raise HTTPException(409, "Preview expired or replaced. Process the file again.")
        result = session.preview[1]
        rows = []
        for item in result["invoices"]:
            rate = Decimal(1) if item["currency"] == "INR" else payload.rates.get(item["currency"])
            if rate is None or not rate.is_finite() or not Decimal("0.000001") <= rate <= 100000:
                invalid("Supply a positive INR exchange rate for each foreign currency.")
            converted = (Decimal(str(item["total_amount"])) * rate).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
            if abs(converted) > 9999999999999:
                invalid("Converted amount is out of range.")
            rows.append({**item, "invoice_id": "UPL-" + uuid.uuid4().hex, "entity_id": payload.entity_id,
                         "rate": float(rate), "inr_equivalent": float(converted), "latency_ms": result["latency_ms"],
                         "origin": result["origin"]})
        session.uploads = rows + session.uploads
        session.preview = None
    return {"uploads": rows, "persistence": "demo_session_memory", "simulation": True}
