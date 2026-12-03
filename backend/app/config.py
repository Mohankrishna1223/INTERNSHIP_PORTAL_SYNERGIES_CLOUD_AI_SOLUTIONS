"""Application settings loaded from environment variables."""

from functools import lru_cache
from pathlib import Path
from typing import List
from pydantic_settings import BaseSettings, SettingsConfigDict

_BACKEND_DIR = Path(__file__).resolve().parents[1]
_ROOT_DIR = Path(__file__).resolve().parents[2]


class Settings(BaseSettings):
    """Configuration for FastAPI, AWS DynamoDB, S3, and CloudFront."""

    model_config = SettingsConfigDict(
        env_file=(_ROOT_DIR / ".env", _BACKEND_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    app_name: str = "Synergies Internship Learning Portal API"
    app_version: str = "1.0.0"

    aws_region: str = "ap-south-1"
    aws_access_key_id: str | None = None
    aws_secret_access_key: str | None = None
    aws_session_token: str | None = None
    aws_endpoint_url: str | None = None

    dynamodb_table_prefix: str = "synergies_portal_"

    s3_bucket_name: str = "synergies-internship-portal-media"
    s3_presigned_expiry_seconds: int = 3600

    cloudfront_domain: str = ""
    cloudfront_key_pair_id: str = ""
    cloudfront_private_key_path: str = ""
    cloudfront_private_key_pem: str = ""

    cognito_region: str = ""
    cognito_user_pool_id: str = ""
    cognito_client_id: str = ""
    cognito_client_secret: str = ""

    google_client_id: str = ""
    vite_google_client_id: str = ""

    cors_origins: str = "http://localhost:5173,http://127.0.0.1:5173"

    auth_secret_key: str = "synergies-portal-dev-signing-key-change-in-prod"
    auth_token_ttl_seconds: int = 86400
    demo_student_password: str = "student123"
    demo_tutor_password: str = "tutor123"
    demo_reviewer_name: str = "Curriculum Lead Reviewer"
    approver_emails: str = ""

    @property
    def resolved_google_client_id(self) -> str:
        """Return configured Google OAuth Client ID."""
        return (self.google_client_id or self.vite_google_client_id or "").strip()

    @property
    def approver_emails_list(self) -> List[str]:
        """Parse comma-separated Cognito Approval Reviewer email allowlist."""
        return [email.strip().lower() for email in self.approver_emails.split(",") if email.strip()]

    @property
    def cors_origins_list(self) -> List[str]:
        """Parse comma-separated CORS origins into a list."""
        return [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]

    def table_name(self, base: str) -> str:
        """Build prefixed DynamoDB table name."""
        return f"{self.dynamodb_table_prefix}{base}"


@lru_cache
def get_settings() -> Settings:
    """Return cached application settings instance."""
    return Settings()
