"""Local evidence and a separately gated, read-only integration rehearsal."""
from __future__ import annotations

from datetime import datetime, timezone
import os
from typing import Literal

from botocore.exceptions import BotoCoreError, ClientError
from fastapi import APIRouter, Depends, HTTPException
from .hosted_auth import Reviewer, reviewer
from pydantic import BaseModel, ConfigDict, Field

from . import aws_clients as aws
from . import inference
from .datasets import source as archive
from .datasets.lenskart_pack import is_zip_available

shadow = APIRouter(prefix="/api/shadow")
ERP_NAMES = {
    "d365": "Dynamics 365", "ginesys": "Ginesys", "netsuite": "NetSuite",
    "local-jp-uae": "Local accounting",
}
TABLES = {
    "invoices": ("invoice_id",),
    "po_grn_links": ("po_number", "doc_id"),
    "audit_log": ("entity_id", "event_ts"),
    "vendors": ("vendor_id",),
}
MAX_EXPORT = 256 * 1024


class Document(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    id: str = Field(min_length=1, max_length=100, pattern=r"^[A-Za-z0-9_.-]+$")
    units: int = Field(gt=0)


class Bill(Document):
    amount_paise: int = Field(gt=0)


class Export(BaseModel):
    """Normalized single-order, single-SKU INR export. No payment fields."""
    model_config = ConfigDict(extra="forbid", strict=True)
    source: Literal["d365", "ginesys", "netsuite", "local-jp-uae"]
    currency: Literal["INR"]
    order: Bill
    receipts: list[Document] = Field(max_length=500)
    invoices: list[Bill] = Field(min_length=1, max_length=500)


def reconcile_export(raw: bytes, expected: str) -> dict:
    if len(raw) > MAX_EXPORT:
        raise ValueError("Oversized export")
    export = Export.model_validate_json(raw)
    if export.source != expected:
        raise ValueError("Unexpected source")
    for docs in [export.receipts, export.invoices]:
        if len({doc.id for doc in docs}) != len(docs):
            raise ValueError("Duplicate document")
    received = sum(item.units for item in export.receipts)
    billed = sum(item.units for item in export.invoices)
    total = sum(item.amount_paise for item in export.invoices)
    outside_order = max(billed, received) > export.order.units or total > export.order.amount_paise
    outcome = ("hold" if outside_order else "missing_receipt" if not received
               else "hold" if billed > received else "within_bounds")
    return {"source": expected, "received": received, "billed": billed,
            "amount_paise": total, "outcome": outcome, "approval_eligible": False}


def check_s3(client, bucket: str) -> dict:
    # Ignore console-created folder markers. A list permission says nothing about GetObject.
    counts = {}
    for prefix in ("raw/invoices/", "raw/po-grn/", "raw/zero-day-close/"):
        result = client.list_objects_v2(Bucket=bucket, Prefix=prefix, MaxKeys=20)
        if result.get("Prefix") != prefix or "KeyCount" not in result:
            raise ValueError("Incomplete listing")
        counts[prefix] = sum(1 for obj in result.get("Contents", []) if obj["Size"] > 0)
    return {"check": "list_only", "sampled_nonempty_objects": counts}


def read_export(client, bucket: str, source: str) -> dict:
    if source not in ERP_NAMES:
        raise ValueError("Unknown source")
    result = client.get_object(Bucket=bucket, Key=f"raw/po-grn/{source}.json")
    stream = result["Body"]
    try:
        if result.get("ContentLength", MAX_EXPORT + 1) > MAX_EXPORT:
            raise ValueError("Oversized export")
        raw = stream.read(MAX_EXPORT + 1)
    finally:
        stream.close()
    if len(raw) != result["ContentLength"]:
        raise ValueError("Incomplete export")
    return {"check": "s3_export_only", **reconcile_export(raw, source)}


def check_tables(client, prefix: str) -> dict:
    def keys(row):
        return {k["KeyType"]: k["AttributeName"] for k in row["KeySchema"]}

    for suffix, fields in TABLES.items():
        table = client.describe_table(TableName=prefix + suffix)["Table"]
        schema = dict(zip(("HASH", "RANGE"), fields))
        types = {item["AttributeName"]: item["AttributeType"] for item in table["AttributeDefinitions"]}
        if (table["TableStatus"] != "ACTIVE" or keys(table) != schema
                or any(types.get(field) != "S" for field in fields)):
            raise ValueError("Unexpected table schema")
        if suffix == "invoices" and not any(
            index["IndexName"] == "decision-index" and index["IndexStatus"] == "ACTIVE"
            and keys(index) == {"HASH": "decision", "RANGE": "updated_at"}
            and all(types.get(field) == "S" for field in ("decision", "updated_at"))
            for index in table.get("GlobalSecondaryIndexes", [])
        ):
            raise ValueError("Missing decision index")
        # Query only a synthetic sentinel key, projecting one key attribute, discarding any result.
        client.get_item(TableName=prefix + suffix, Key={k: {"S": "DZC-SYNTHETIC-CHECK"} for k in fields},
                        ProjectionExpression="#pk", ExpressionAttributeNames={"#pk": fields[0]})
    return {"check": "schema_and_synthetic_key_read", "tables": len(TABLES)}


def _require_reviewer(user: Reviewer = Depends(reviewer)) -> None:
    if os.getenv("DZC_SHADOW_READS") != "true" or os.getenv("DZC_AWS_READS_APPROVED") != "true":
        raise HTTPException(403, "Cloud checks are disabled for this runtime.")
    if user.role not in {"Auditor", "FinanceController", "GroupCFO"}:
        raise HTTPException(403, "A review group is required.")
    user.require_entity(os.getenv("DZC_SHADOW_ENTITY_ID", ""))


@shadow.get("/dataset", dependencies=[Depends(_require_reviewer)])
def check_dataset():
    """Validate the pinned sales archive and report aggregate evidence only."""
    from .datasets import get_sales_report_invoices, get_feed_summary
    if archive.source_mode() != "s3":
        raise HTTPException(503, "Select a reviewed S3 archive first.")
    try:
        pack = get_sales_report_invoices(day="2026-12-01", limit=30)
        summary = get_feed_summary()
        if not pack["available"] or not summary["available"]:
            raise HTTPException(422, "Staged sales archive has no supported partition.")
        return {"source": "s3", "check": "version_and_checksum", "read_only": True,
                "files": summary["total_files"], "invoices": pack["total_invoices_in_day"],
                "rows": pack["total_rows_in_day"], "sha256": archive.configured_object()[3]}
    except archive.SourceUnavailable as exc:
        raise HTTPException(503, str(exc)) from None


@shadow.get("/{source}", dependencies=[Depends(_require_reviewer)])
def check_source(source: Literal["s3", "dynamodb", "d365", "ginesys", "netsuite", "local-jp-uae"]):
    config = aws.get_aws_readiness()
    is_table = source == "dynamodb"
    # A Bedrock-only key never qualifies. This mode does not request alternate credentials.
    if not config["region_locked_us_east_1"] or not config["iam_credentials_present"]:
        raise HTTPException(503, "Application access in us-east-1 is unavailable.")
    bucket = os.getenv("DZC_S3_BUCKET", "").strip()
    if not is_table and not bucket:
        raise HTTPException(503, "Application bucket is not configured.")
    try:
        aws.require_app_role()
        if is_table:
            result = check_tables(aws.get_boto_client("dynamodb"), os.getenv("DZC_DYNAMO_PREFIX", "dzc_"))
        else:
            s3 = aws.get_boto_client("s3")
            result = check_s3(s3, bucket) if source == "s3" else read_export(s3, bucket, source)
    except ClientError as exc:
        code = exc.response.get("Error", {}).get("Code")
        if code in {"AccessDenied", "AccessDeniedException"}:
            raise HTTPException(403, "Application read denied.") from None
        if code == "NoSuchKey":
            raise HTTPException(404, "No staged export.") from None
        raise HTTPException(502, "Source read failed.") from None
    except PermissionError:
        raise HTTPException(403, "Approved application identity required.") from None
    except (BotoCoreError, OSError):
        raise HTTPException(503, "Source unavailable.") from None
    except (ValueError, KeyError, TypeError):
        raise HTTPException(422, "Source data or schema failed validation.") from None
    return {**result, "read_only": True, "observed_at": datetime.now(timezone.utc).isoformat()}


def integration_status() -> dict:
    """Local GET never probes remote resources. Include only current process evidence."""
    cfg = aws.get_aws_readiness()
    observed = inference.observations()
    configured = cfg["services"]
    services = []

    def add(key, name, state, detail):
        services.append({"key": key, "name": name, "state": state, "detail": detail})

    has_pack = is_zip_available()
    remote = archive.source_mode() == "s3"
    add("zip", "Synthetic sales pack", ("S3 snapshot" if remote else "Local ZIP") if has_pack else "Unavailable",
        "Version-pinned archive." if remote else "Local data only.")
    add("bedrock", "Bedrock Converse", "Response observed" if observed else
        "Unverified" if configured["bedrock"]["configured"] else "Not configured",
        "Successful SDK responses since the last API restart." if observed else
        "No validated model response in this process.")
    add("guardrail", "Managed Guardrail", "Unverified" if configured["guardrail"]["configured"] else
        "Incomplete" if inference.managed_requested() else "Off",
        "Version 1 reported in the console. Separate from the Haiku check.")
    add("s3", "Amazon S3", "Archive read verified" if remote and has_pack else
        "Unverified" if configured["s3"]["configured"] else "Not connected",
        "Checksum and version verified." if remote and has_pack else "Provisioned in console. No application read verified.")
    add("dynamodb", "DynamoDB", "Unverified" if configured["dynamodb"]["configured"] else "Not connected",
        "Four tables reported. Demo approvals use a local SQLite audit log.")
    add("cognito", "Cognito", "Unverified" if configured["cognito"]["configured"] else "Not connected",
        "Demo profiles only. Review groups and sign-in remain unverified.")
    for key, name in ERP_NAMES.items():
        add(key, name, "Not connected", "Normalized export supported. No direct ERP connection.")
    return {"mode": "demo", "simulation": True, "region": cfg["region"], "services": services,
            "observations": observed, "iam_config_present": cfg["iam_credentials_present"],
            "bucket_config_present": cfg["bucket_configured"], "remote_writes": False}
