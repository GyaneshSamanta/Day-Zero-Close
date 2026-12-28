"""Read a bounded set of version-pinned PO and receipt objects. No bucket writes."""
import os

from botocore.exceptions import BotoCoreError, ClientError

from .. import aws_clients as aws
from ..documents import MAX_BYTES


class FeedError(Exception):
    pass


def fetch(entity, po, known):
    bucket = os.getenv("DZC_S3_BUCKET", "")
    if os.getenv("DZC_DOCUMENT_S3") != "true" or not bucket:
        raise FeedError("S3 document lookup disabled or unconfigured.")
    try:
        aws.require_app_role()
        client = aws.get_boto_client("s3")
        current = {}
        count = 0
        for role in ("po", "grn"):
            prefix = f"raw/{role}/{entity}/{po}/"
            pages = client.get_paginator("list_object_versions").paginate(Bucket=bucket, Prefix=prefix)
            for page in pages:
                count += len(page.get("Versions", [])) + len(page.get("DeleteMarkers", []))
                if count > 250 or any(v["IsLatest"] for v in page.get("DeleteMarkers", [])):
                    raise FeedError("Deleted evidence or version limit exceeded. Review the PO source.")
                for entry in page.get("Versions", []):
                    if not entry["IsLatest"]:
                        continue
                    key, version = entry["Key"], entry["VersionId"]
                    name = key[len(prefix):]
                    if (not key.startswith(prefix) or not name or "/" in name or not version
                            or version == "null" or key in current or not 0 < entry["Size"] <= MAX_BYTES):
                        raise FeedError("Ambiguous, unversioned, nested or oversized S3 object.")
                    current[key] = (role, version, entry["Size"])
        if len(current) > 50:
            raise FeedError("More than 50 current PO and receipt objects require review.")
        if any(b != bucket or key not in current for b, key, _ in known):
            raise FeedError("Previously indexed evidence is missing or the bucket changed.")
        result = []
        for key, (role, version, size) in sorted(current.items()):
            if (bucket, key, version) in known:
                continue
            obj = client.get_object(Bucket=bucket, Key=key, VersionId=version)
            stream = obj["Body"]
            try:
                raw = stream.read(MAX_BYTES + 1)
            finally:
                stream.close()
            if len(raw) != size or obj["ContentLength"] != size or obj.get("VersionId") != version:
                raise FeedError("S3 returned a different version or size.")
            result.append((role, key.rsplit(".", 1)[-1].lower(), raw, bucket, key, version))
        return result
    except PermissionError:
        raise FeedError("Approved application role and AWS read opt-in required.") from None
    except ClientError as error:
        action = getattr(error, "operation_name", "request")
        if error.response.get("Error", {}).get("Code") in ("AccessDenied", "AccessDeniedException", "403"):
            raise FeedError(f"AWS denied {action}. Check the approved task role.") from None
        raise FeedError(f"AWS {action} failed. No fresh snapshot.") from None
    except (BotoCoreError, OSError, ValueError, KeyError, TypeError):
        raise FeedError("Could not verify S3 evidence.") from None
