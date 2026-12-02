"""Role-based login and signed session token verification APIs."""

import base64
import hashlib
import hmac
import json
import time
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, status
from pydantic import BaseModel, Field

from app.config import get_settings
from app.dependencies import get_db
from app.services.db_service import DatabaseService

router = APIRouter(prefix="/api/auth", tags=["Authentication"])

SEEDED_STUDENTS: List[Dict[str, str]] = [
    {
        "student_id": "student-1",
        "name": "Arjun Mehta",
        "email": "arjun.intern@synergiescloud.ai",
    },
    {
        "student_id": "student-2",
        "name": "Riya Kapoor",
        "email": "riya.intern@synergiescloud.ai",
    },
]

FALLBACK_TUTORS: List[Dict[str, Any]] = [
    {
        "tutor_id": "tutor-a",
        "name": "Tutor A — Dr. Aarav Sharma",
        "email": "tutor.a@synergiescloud.ai",
        "specialty": "Generative AI & Agentic AI",
        "active": True,
    },
    {
        "tutor_id": "tutor-b",
        "name": "Tutor B — Priya Nair",
        "email": "tutor.b@synergiescloud.ai",
        "specialty": "Python & Data Science",
        "active": True,
    },
    {
        "tutor_id": "tutor-c",
        "name": "Tutor C — Vikram Rao",
        "email": "tutor.c@synergiescloud.ai",
        "specialty": "AWS Cloud & DevOps",
        "active": True,
    },
    {
        "tutor_id": "tutor-d",
        "name": "Tutor D — Ananya Verma",
        "email": "tutor.d@synergiescloud.ai",
        "specialty": "Machine Learning & Deep Learning",
        "active": True,
    },
]


class LoginRequest(BaseModel):
    """Email and password credentials for role-isolated portal login."""

    email: str = Field(min_length=3)
    password: str = Field(min_length=1)


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(data: str) -> bytes:
    padding = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(f"{data}{padding}")


def create_access_token(user: Dict[str, Any]) -> str:
    """Create a signed HMAC-SHA256 bearer token for the authenticated user."""
    settings = get_settings()
    payload = {
        "user_id": user["user_id"],
        "role": user["role"],
        "name": user["name"],
        "email": user["email"],
        "specialty": user.get("specialty", ""),
        "exp": int(time.time()) + int(settings.auth_token_ttl_seconds),
    }
    encoded_payload = _b64url_encode(json.dumps(payload, separators=(",", ":")).encode("utf-8"))
    signature = hmac.new(
        settings.auth_secret_key.encode("utf-8"),
        encoded_payload.encode("ascii"),
        hashlib.sha256,
    ).digest()
    return f"{encoded_payload}.{_b64url_encode(signature)}"


def decode_access_token(token: str) -> Dict[str, Any]:
    """Verify HMAC signature and expiration, returning user claims."""
    settings = get_settings()
    try:
        encoded_payload, encoded_sig = token.split(".", 1)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid session token format.",
        ) from exc

    expected_sig = hmac.new(
        settings.auth_secret_key.encode("utf-8"),
        encoded_payload.encode("ascii"),
        hashlib.sha256,
    ).digest()
    try:
        provided_sig = _b64url_decode(encoded_sig)
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Malformed session signature.",
        ) from exc

    if not hmac.compare_digest(expected_sig, provided_sig):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or tampered session token.",
        )

    try:
        payload = json.loads(_b64url_decode(encoded_payload).decode("utf-8"))
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Corrupted session payload.",
        ) from exc

    if int(payload.get("exp", 0)) < int(time.time()):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Session expired. Please sign in again.",
        )
    return payload


def _resolve_tutors(db: DatabaseService) -> List[Dict[str, Any]]:
    """Return seeded tutors from DynamoDB, falling back when running offline."""
    try:
        tutors = db.list_tutors()
        if tutors:
            return tutors
    except Exception:
        pass
    return FALLBACK_TUTORS


def _authenticate_user(db: DatabaseService, email: str, password: str) -> Optional[Dict[str, Any]]:
    """Verify email and password against seeded reviewer, tutor, and student accounts."""
    settings = get_settings()
    normalized_email = email.strip().lower()

    if normalized_email == settings.demo_reviewer_email.strip().lower():
        if hmac.compare_digest(password, settings.demo_reviewer_password):
            return {
                "user_id": "reviewer-1",
                "role": "approvals",
                "name": settings.demo_reviewer_name,
                "email": settings.demo_reviewer_email,
                "specialty": "Curriculum & Admissions Approvals",
            }
        return None

    for tutor in _resolve_tutors(db):
        tutor_email = (tutor.get("email") or "").strip().lower()
        if tutor_email == normalized_email:
            if not tutor.get("active", True):
                return None
            if hmac.compare_digest(password, settings.demo_tutor_password):
                return {
                    "user_id": tutor["tutor_id"],
                    "role": "tutor",
                    "name": tutor.get("name", tutor["tutor_id"]),
                    "email": tutor.get("email", normalized_email),
                    "specialty": tutor.get("specialty", ""),
                }
            return None

    for student in SEEDED_STUDENTS:
        if student["email"].strip().lower() == normalized_email:
            if hmac.compare_digest(password, settings.demo_student_password):
                return {
                    "user_id": student["student_id"],
                    "role": "student",
                    "name": student["name"],
                    "email": student["email"],
                    "specialty": "Internship Learner",
                }
            return None

    return None


@router.post("/login")
def login(payload: LoginRequest, db: DatabaseService = Depends(get_db)):
    """Authenticate student, tutor, or reviewer account and issue a signed session token."""
    user = _authenticate_user(db, payload.email, payload.password)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )
    token = create_access_token(user)
    return {
        "token": token,
        "user": user,
    }


@router.get("/me")
def get_authenticated_user(
    authorization: str | None = Header(default=None, alias="Authorization"),
):
    """Return the authenticated user represented by the bearer token."""
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing bearer token.",
        )
    token = authorization.split(" ", 1)[1].strip()
    claims = decode_access_token(token)
    return {
        "user": {
            "user_id": claims["user_id"],
            "role": claims["role"],
            "name": claims["name"],
            "email": claims["email"],
            "specialty": claims.get("specialty", ""),
        }
    }
