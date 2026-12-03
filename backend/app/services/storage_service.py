"""Amazon S3 upload and CloudFront private delivery URL service."""

from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Optional
import uuid

from botocore.signers import CloudFrontSigner
from cryptography.hazmat.backends import default_backend
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding

from app.config import get_settings
from app.services.aws_clients import get_s3_client


def _sanitize_filename(file_name: str) -> str:
    base = Path(file_name).name.strip().replace(" ", "_")
    return base or "file.bin"


class StorageService:
    """Handles private S3 uploads and CloudFront/presigned URL generation."""

    def __init__(self, s3_client=None):
        self._s3 = s3_client or get_s3_client()
        self._settings = get_settings()

    def build_s3_key(self, course_id: str, category: str, file_name: str) -> str:
        """Construct structured private S3 object key."""
        safe_name = _sanitize_filename(file_name)
        uid = uuid.uuid4().hex[:12]
        return f"courses/{course_id}/{category}/{uid}_{safe_name}"

    def resolve_s3_key(
        self,
        course_id: str,
        category: str,
        file_name: str,
        replace_s3_key: Optional[str] = None,
    ) -> str:
        """Reuse an existing validated course/category S3 key when replacing, else build a new one."""
        candidate = (replace_s3_key or "").strip()
        if candidate:
            expected_prefix = f"courses/{course_id}/{category}/"
            if ".." in candidate or not candidate.startswith(expected_prefix) or candidate == expected_prefix:
                raise ValueError("Invalid replace_s3_key for this course and category.")
            return candidate
        return self.build_s3_key(course_id, category, file_name)

    def create_presigned_upload(
        self,
        course_id: str,
        category: str,
        file_name: str,
        content_type: str = "application/octet-stream",
        replace_s3_key: Optional[str] = None,
    ) -> dict:
        """Generate a presigned S3 PUT URL for direct browser uploads."""
        s3_key = self.resolve_s3_key(course_id, category, file_name, replace_s3_key)
        upload_url = self._s3.generate_presigned_url(
            "put_object",
            Params={
                "Bucket": self._settings.s3_bucket_name,
                "Key": s3_key,
                "ContentType": content_type,
            },
            ExpiresIn=self._settings.s3_presigned_expiry_seconds,
        )
        return {
            "s3_key": s3_key,
            "upload_url": upload_url,
            "expires_in": self._settings.s3_presigned_expiry_seconds,
        }

    def upload_bytes(
        self,
        course_id: str,
        category: str,
        file_name: str,
        data: bytes,
        content_type: str = "application/octet-stream",
        replace_s3_key: Optional[str] = None,
    ) -> str:
        """Upload raw bytes directly to private S3 bucket and return s3_key."""
        s3_key = self.resolve_s3_key(course_id, category, file_name, replace_s3_key)
        self._s3.put_object(
            Bucket=self._settings.s3_bucket_name,
            Key=s3_key,
            Body=data,
            ContentType=content_type,
        )
        return s3_key

    def upload_fileobj(
        self,
        course_id: str,
        category: str,
        file_name: str,
        file_obj,
        content_type: str = "application/octet-stream",
        replace_s3_key: Optional[str] = None,
    ) -> str:
        """Stream a file object (supports multipart S3 upload for larger videos)."""
        s3_key = self.resolve_s3_key(course_id, category, file_name, replace_s3_key)
        self._s3.upload_fileobj(
            Fileobj=file_obj,
            Bucket=self._settings.s3_bucket_name,
            Key=s3_key,
            ExtraArgs={"ContentType": content_type},
        )
        return s3_key

    def _rsa_signer(self, message: bytes) -> bytes:
        pem_env = (self._settings.cloudfront_private_key_pem or "").strip()
        if pem_env:
            pem_bytes = pem_env.replace("\\n", "\n").encode("utf-8")
        else:
            key_path = Path(self._settings.cloudfront_private_key_path)
            pem_bytes = key_path.read_bytes()
        private_key = serialization.load_pem_private_key(
            pem_bytes,
            password=None,
            backend=default_backend(),
        )
        return private_key.sign(message, padding.PKCS1v15(), hashes.SHA1())

    def get_delivery_url(self, s3_key: Optional[str]) -> Optional[str]:
        """Return a secure CloudFront signed URL if configured, else S3 presigned GET URL."""
        if not s3_key:
            return None

        domain = self._settings.cloudfront_domain.strip().rstrip("/")
        has_cf_key = bool(
            (self._settings.cloudfront_private_key_pem or "").strip()
            or (self._settings.cloudfront_private_key_path or "").strip()
        )

        if domain:
            base_url = f"https://{domain}/{s3_key.lstrip('/')}"
            if self._settings.cloudfront_key_pair_id and has_cf_key:
                signer = CloudFrontSigner(self._settings.cloudfront_key_pair_id, self._rsa_signer)
                expires = datetime.now(timezone.utc) + timedelta(
                    seconds=self._settings.s3_presigned_expiry_seconds
                )
                return signer.generate_presigned_url(base_url, date_less_than=expires)
            return base_url

        return self._s3.generate_presigned_url(
            "get_object",
            Params={"Bucket": self._settings.s3_bucket_name, "Key": s3_key},
            ExpiresIn=self._settings.s3_presigned_expiry_seconds,
        )
