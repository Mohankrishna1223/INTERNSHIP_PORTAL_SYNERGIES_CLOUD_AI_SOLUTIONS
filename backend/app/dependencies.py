"""Shared FastAPI dependency providers."""

from functools import lru_cache
from app.services.cognito_service import CognitoService
from app.services.db_service import DatabaseService
from app.services.google_auth_service import GoogleAuthService
from app.services.storage_service import StorageService


@lru_cache
def get_db() -> DatabaseService:
    """Return shared DynamoDB repository instance."""
    return DatabaseService()


@lru_cache
def get_storage() -> StorageService:
    """Return shared S3/CloudFront storage service instance."""
    return StorageService()


@lru_cache
def get_cognito() -> CognitoService:
    """Return shared AWS Cognito service instance."""
    return CognitoService()


@lru_cache
def get_google_auth() -> GoogleAuthService:
    """Return shared Google OAuth verification service instance."""
    return GoogleAuthService()
