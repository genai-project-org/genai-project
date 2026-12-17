"""File storage: Cloudflare R2 (or AWS S3) through the S3 API."""
import os
import uuid
import logging
from typing import Optional
import boto3
from botocore.client import Config
from botocore.exceptions import ClientError

logger = logging.getLogger(__name__)

# Cloudflare R2 (preferred). The endpoint is built from the account id.
R2_ACCOUNT_ID = os.environ.get("R2_ACCOUNT_ID", "")
R2_ACCESS_KEY_ID = os.environ.get("R2_ACCESS_KEY_ID", "")
R2_SECRET_ACCESS_KEY = os.environ.get("R2_SECRET_ACCESS_KEY", "")
R2_BUCKET = os.environ.get("R2_BUCKET", "")

# AWS S3 (fallback, used only when the R2 settings above are not all set).
AWS_ACCESS_KEY_ID = os.environ.get("AWS_ACCESS_KEY_ID", "")
AWS_SECRET_ACCESS_KEY = os.environ.get("AWS_SECRET_ACCESS_KEY", "")
AWS_REGION = os.environ.get("AWS_REGION", "us-east-1")
S3_BUCKET = os.environ.get("S3_BUCKET", "iema-ai-uploads")

_s3 = None


def _use_r2() -> bool:
    return bool(R2_ACCOUNT_ID and R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY and R2_BUCKET)


def bucket() -> str:
    return R2_BUCKET if _use_r2() else S3_BUCKET


def _client():
    global _s3
    if _s3 is None:
        if _use_r2():
            _s3 = boto3.client(
                "s3",
                aws_access_key_id=R2_ACCESS_KEY_ID,
                aws_secret_access_key=R2_SECRET_ACCESS_KEY,
                endpoint_url=f"https://{R2_ACCOUNT_ID}.r2.cloudflarestorage.com",
                region_name="auto",
                # R2 wants path-style URLs (host/bucket/key) and v4 signatures.
                config=Config(s3={"addressing_style": "path"}, signature_version="s3v4"),
            )
        else:
            _s3 = boto3.client(
                "s3",
                aws_access_key_id=AWS_ACCESS_KEY_ID,
                aws_secret_access_key=AWS_SECRET_ACCESS_KEY,
                region_name=AWS_REGION,
            )
    return _s3


def is_configured() -> bool:
    if _use_r2():
        return True
    return bool(AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY and S3_BUCKET)


async def upload_bytes(data: bytes, filename: str, content_type: str = "application/octet-stream", folder: str = "chat") -> str:
    """Upload bytes to the bucket and return the key (private)."""
    import asyncio
    ext = filename.rsplit(".", 1)[-1].lower() if "." in filename else ""
    key = f"{folder}/{uuid.uuid4().hex}{'.' + ext if ext else ''}"

    def _put():
        _client().put_object(
            Bucket=bucket(),
            Key=key,
            Body=data,
            ContentType=content_type,
        )
    await asyncio.to_thread(_put)
    return key


async def upload_bytes_at_key(key: str, data: bytes, content_type: str = "application/octet-stream") -> str:
    """Upload/overwrite bytes at an exact S3 key. Returns the key."""
    import asyncio

    def _put():
        _client().put_object(
            Bucket=bucket(),
            Key=key,
            Body=data,
            ContentType=content_type,
        )
    await asyncio.to_thread(_put)
    return key


def get_signed_url(key: str, expires_in: int = 3600) -> str:
    """Generate a pre-signed URL for downloading a private S3 object."""
    return _client().generate_presigned_url(
        "get_object",
        Params={"Bucket": bucket(), "Key": key},
        ExpiresIn=expires_in,
    )
