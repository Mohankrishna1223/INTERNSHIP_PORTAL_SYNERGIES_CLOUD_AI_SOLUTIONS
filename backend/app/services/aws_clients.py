"""AWS SDK (boto3) client factories for DynamoDB and S3."""

from functools import lru_cache
import boto3
from botocore.config import Config
from app.config import get_settings


def _boto_kwargs(ignore_dynamodb_endpoint: bool = False) -> dict:
    settings = get_settings()
    kwargs: dict = {"region_name": settings.aws_region}
    if settings.aws_access_key_id and settings.aws_secret_access_key:
        kwargs["aws_access_key_id"] = settings.aws_access_key_id
        kwargs["aws_secret_access_key"] = settings.aws_secret_access_key
    if settings.aws_session_token:
        kwargs["aws_session_token"] = settings.aws_session_token
    if settings.aws_endpoint_url:
        endpoint = settings.aws_endpoint_url.strip()
        if not (ignore_dynamodb_endpoint and "dynamodb." in endpoint):
            kwargs["endpoint_url"] = endpoint
    return kwargs


@lru_cache
def get_dynamodb_resource():
    """Return shared boto3 DynamoDB resource."""
    return boto3.resource("dynamodb", **_boto_kwargs())


@lru_cache
def get_dynamodb_client():
    """Return shared boto3 DynamoDB low-level client."""
    return boto3.client("dynamodb", **_boto_kwargs())


@lru_cache
def get_s3_client():
    """Return shared boto3 S3 client with regional SigV4 endpoint for presigned URLs."""
    settings = get_settings()
    kwargs = _boto_kwargs(ignore_dynamodb_endpoint=True)
    if "endpoint_url" not in kwargs:
        kwargs["endpoint_url"] = f"https://s3.{settings.aws_region}.amazonaws.com"
    kwargs["config"] = Config(
        signature_version="s3v4",
        s3={"addressing_style": "virtual"},
    )
    return boto3.client("s3", **kwargs)
