"""Explicit local or integrity-pinned S3 source. Health and Settings never make AWS calls."""
from __future__ import annotations

import hashlib
import os
import re
from pathlib import Path
import tempfile
from threading import Lock

from botocore.exceptions import BotoCoreError, ClientError

from .. import aws_clients as aws
from .pilot import PILOT_KEY, SOURCE_SHA

PILOT_BYTES = 278661
PILOT_SHA256 = "5836981d0b51d11ec9af7aab14535d4f6663b0739d978c16743b383a97ae835c"
SOURCE_BYTES = 111187387
SOURCE_KEY = "raw/zero-day-close/source-v1/lenskart-0-day-close-2026-07-to-2026-12.zip"
REVIEW_CANDIDATES = {PILOT_SHA256: PILOT_BYTES, SOURCE_SHA: SOURCE_BYTES}
_lock = Lock()
_snapshot = None


class SourceUnavailable(RuntimeError):
    """Only fixed, safe error messages are exposed to the UI."""


def source_mode():
    return os.getenv("DZC_DATASET_SOURCE", "local").strip().lower()


def configured_object():
    bucket = os.getenv("DZC_S3_BUCKET", "").strip()
    key = os.getenv("DZC_DATASET_KEY", "").strip()
    version = os.getenv("DZC_DATASET_VERSION_ID", "").strip()
    checksum = os.getenv("DZC_DATASET_SHA256", "").strip().lower()
    if (not re.fullmatch(r"[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]", bucket)
            or not re.fullmatch(r"raw/[A-Za-z0-9_./ ()-]{1,512}\.zip", key)
            or any(part in ("", ".", "..") for part in key.split("/"))
            or not version or version.lower() in {"null", "draft"} or checksum not in REVIEW_CANDIDATES
            or (key == PILOT_KEY and checksum != PILOT_SHA256) or (key == SOURCE_KEY and checksum != SOURCE_SHA)):
        raise SourceUnavailable("S3 requires the exact ZIP key under raw/, approved checksum, bucket and object version.")
    return bucket, key, version, checksum


def _snapshot_key():
    return (*configured_object(), os.getenv("DZC_APP_ROLE_ARN"), aws.get_aws_region(),
            os.getenv("DZC_AWS_READS_APPROVED"))


def has_snapshot():
    try:
        return bool(_snapshot and _snapshot[0] == _snapshot_key() and _snapshot[2].is_file())
    except SourceUnavailable:
        return False


def download_verified(client, destination, bucket, key, version, checksum):
    expected = REVIEW_CANDIDATES[checksum]
    result = client.get_object(Bucket=bucket, Key=key, VersionId=version)
    stream = result["Body"]
    digest = hashlib.sha256()
    size = 0
    try:
        if result.get("VersionId") != version or result.get("ContentLength") != expected:
            raise SourceUnavailable("Unexpected S3 object version or length.")
        with destination.open("xb") as out:
            while True:
                block = stream.read(1024 * 1024)
                if not block:
                    break
                size += len(block)
                if size > expected:
                    raise SourceUnavailable("Unexpected S3 object length.")
                digest.update(block)
                out.write(block)
    finally:
        stream.close()
    if size != expected or digest.hexdigest() != checksum:
        raise SourceUnavailable("S3 archive checksum mismatch.")


def s3_snapshot():
    """Stream once into a private process-lifetime cache. Never substitute a local ZIP."""
    global _snapshot
    with _lock:
        identity = _snapshot_key()
        if has_snapshot():
            return _snapshot[2]
        try:
            aws.require_app_role()
            directory = tempfile.TemporaryDirectory(prefix="dzc-archive-")
            try:
                path = Path(directory.name) / identity[1].split("/")[-1]
                download_verified(aws.get_boto_client("s3"), path, *identity[:4])
            except Exception:
                directory.cleanup()
                raise
            _snapshot = (identity, directory, path)
            return path
        except SourceUnavailable:
            raise
        except PermissionError:
            raise SourceUnavailable("Approved AWS read access and a matching application role are required.") from None
        except ClientError as exc:
            code = exc.response.get("Error", {}).get("Code")
            if code in {"AccessDenied", "AccessDeniedException"}:
                raise SourceUnavailable("AWS denied the application read. Verify identity and s3:GetObjectVersion.") from None
            if code in {"NoSuchKey", "NoSuchVersion", "NoSuchBucket"}:
                raise SourceUnavailable("Configured S3 archive or version not found.") from None
            raise SourceUnavailable("AWS application read failed.") from None
        except (BotoCoreError, OSError, ValueError, KeyError, TypeError):
            raise SourceUnavailable("S3 archive unavailable. Check approved application access.") from None
