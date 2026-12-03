"""Role-based login and signed session token verification APIs."""

import base64
import hashlib
import hmac
import json
import re
import time
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, status
from pydantic import BaseModel, Field

from app.config import get_settings
from app.dependencies import get_cognito, get_db
from app.services.cognito_service import CognitoService
from app.services.db_service import DatabaseService, utc_now_iso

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


class CognitoSignUpRequest(BaseModel):
    """User sign-up payload routed to AWS Cognito."""

    name: str = Field(min_length=2)
    email: str = Field(min_length=3)
    mobile_number: str = Field(min_length=8)
    password: str = Field(min_length=8)


def _normalize_mobile_number(raw: str) -> str:
    """Validate and normalize E.164 mobile number required by AWS Cognito."""
    cleaned = re.sub(r"[\s\-()]+", "", (raw or "").strip())
    if not re.match(r"^\+[1-9]\d{7,14}$", cleaned):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Enter a valid mobile number with country code (e.g. +919876543210).",
        )
    return cleaned


class CognitoConfirmRequest(BaseModel):
    """OTP confirmation payload for Cognito email validation."""

    email: str = Field(min_length=3)
    code: str = Field(min_length=4)


class CognitoResendRequest(BaseModel):
    """Email payload to resend Cognito confirmation OTP."""

    email: str = Field(min_length=3)


class PortalAccessRequestNote(BaseModel):
    """Optional note submitted by a user requesting Reviewer approval."""

    note: str = ""


class UserProfileUpdate(BaseModel):
    """Editable user profile fields and portal preferences."""

    name: str = Field(min_length=2, max_length=120)
    email: str = ""
    mobile_number: str = ""
    specialty: str = ""
    portfolio_url: str = ""
    resume_drive_url: str = ""
    bio: str = ""
    settings: Dict[str, Any] = Field(default_factory=dict)


class ChangePasswordRequest(BaseModel):
    """Current and proposed password payload for verified accounts."""

    current_password: str = Field(min_length=1)
    new_password: str = Field(min_length=8)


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
        "mobile_number": user.get("mobile_number", ""),
        "specialty": user.get("specialty", ""),
        "auth_provider": user.get("auth_provider", "prototype"),
        "email_verified": bool(user.get("email_verified", True)),
        "portal_access_status": user.get("portal_access_status", "approved"),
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


@router.post("/cognito/signup", status_code=status.HTTP_201_CREATED)
def cognito_signup(
    payload: CognitoSignUpRequest,
    db: DatabaseService = Depends(get_db),
    cognito: CognitoService = Depends(get_cognito),
):
    """Register a user in AWS Cognito, trigger OTP email validation, and create a pending portal access record."""
    normalized_email = payload.email.strip().lower()
    normalized_mobile = _normalize_mobile_number(payload.mobile_number)
    result = cognito.sign_up(normalized_email, payload.password, payload.name, normalized_mobile)
    now = utc_now_iso()
    existing = db.get_portal_user(normalized_email)
    user_id = (existing or {}).get("user_id") or f"cognito-{result['user_sub']}"
    portal_status = (existing or {}).get("portal_access_status", "pending")
    user_record = {
        **(existing or {}),
        "user_id": user_id,
        "role": "student",
        "name": payload.name.strip(),
        "email": normalized_email,
        "mobile_number": normalized_mobile,
        "specialty": "Internship Learner",
        "auth_provider": "cognito",
        "email_verified": bool(result.get("user_confirmed", False)),
        "portal_access_status": portal_status,
        "created_at": (existing or {}).get("created_at", now),
        "updated_at": now,
    }
    db.put_portal_user(user_record)
    return {
        "status": "verification_required",
        "email": normalized_email,
        "delivery": result.get("delivery", {}),
        "message": "Verification OTP sent to your email. Verify your email, then wait for Reviewer approval.",
    }


@router.post("/cognito/confirm")
def cognito_confirm_signup(
    payload: CognitoConfirmRequest,
    db: DatabaseService = Depends(get_db),
    cognito: CognitoService = Depends(get_cognito),
):
    """Verify Cognito email OTP code; user remains pending Reviewer portal approval."""
    normalized_email = payload.email.strip().lower()
    cognito.confirm_sign_up(normalized_email, payload.code)
    now = utc_now_iso()
    existing = db.get_portal_user(normalized_email)
    user_record = {
        **(existing or {}),
        "user_id": (existing or {}).get("user_id") or f"cognito-{normalized_email}",
        "role": "student",
        "name": (existing or {}).get("name") or normalized_email.split("@")[0],
        "email": normalized_email,
        "specialty": "Internship Learner",
        "auth_provider": "cognito",
        "email_verified": True,
        "portal_access_status": (existing or {}).get("portal_access_status", "pending"),
        "created_at": (existing or {}).get("created_at", now),
        "updated_at": now,
    }
    db.put_portal_user(user_record)
    return {
        "confirmed": True,
        "email": normalized_email,
        "portal_access_status": user_record["portal_access_status"],
        "message": "Email verified! Your portal access is awaiting Approval Reviewer sign-off.",
    }


@router.post("/cognito/resend-code")
def cognito_resend_code(
    payload: CognitoResendRequest,
    cognito: CognitoService = Depends(get_cognito),
):
    """Resend email OTP confirmation code via AWS Cognito."""
    return cognito.resend_confirmation_code(payload.email)


@router.post("/cognito/login")
def cognito_login(
    payload: LoginRequest,
    db: DatabaseService = Depends(get_db),
    cognito: CognitoService = Depends(get_cognito),
):
    """Authenticate an email-verified AWS Cognito user and check Reviewer portal approval status."""
    cognito_user = cognito.sign_in(payload.email, payload.password)
    normalized_email = cognito_user["email"]
    now = utc_now_iso()
    existing = db.get_portal_user(normalized_email)
    user_id = (existing or {}).get("user_id") or f"cognito-{cognito_user['sub']}"
    portal_status = (existing or {}).get("portal_access_status", "pending")
    user_record = {
        **(existing or {}),
        "user_id": user_id,
        "role": "student",
        "name": (existing or {}).get("name") or cognito_user["name"],
        "email": normalized_email,
        "mobile_number": (existing or {}).get("mobile_number") or cognito_user.get("mobile_number", ""),
        "specialty": (existing or {}).get("specialty") or "Internship Learner",
        "portfolio_url": (existing or {}).get("portfolio_url", ""),
        "resume_drive_url": (existing or {}).get("resume_drive_url", ""),
        "bio": (existing or {}).get("bio", ""),
        "settings": (existing or {}).get("settings", {}),
        "auth_provider": "cognito",
        "email_verified": True,
        "portal_access_status": portal_status,
        "created_at": (existing or {}).get("created_at", now),
        "updated_at": now,
    }
    db.put_portal_user(user_record)
    session_user = {
        "user_id": user_record["user_id"],
        "role": "student",
        "name": user_record["name"],
        "email": user_record["email"],
        "mobile_number": user_record.get("mobile_number", ""),
        "specialty": user_record["specialty"],
        "portfolio_url": user_record.get("portfolio_url", ""),
        "resume_drive_url": user_record.get("resume_drive_url", ""),
        "bio": user_record.get("bio", ""),
        "settings": user_record.get("settings", {}),
        "auth_provider": "cognito",
        "email_verified": True,
        "portal_access_status": user_record["portal_access_status"],
    }
    token = create_access_token(session_user)
    return {"token": token, "user": session_user}


@router.post("/cognito/request-access")
def request_cognito_portal_access(
    payload: PortalAccessRequestNote | None = None,
    authorization: str | None = Header(default=None, alias="Authorization"),
    db: DatabaseService = Depends(get_db),
):
    """Create or update a pending Reviewer portal-access request for an authenticated Cognito user."""
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing bearer token.",
        )
    token = authorization.split(" ", 1)[1].strip()
    claims = decode_access_token(token)
    if claims.get("auth_provider") != "cognito":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only Cognito user accounts require portal access approval.",
        )

    normalized_email = claims["email"].strip().lower()
    now = utc_now_iso()
    existing = db.get_portal_user(normalized_email) or db.get_portal_user_by_id(claims["user_id"])
    current_status = (existing or {}).get("portal_access_status", "pending")
    next_status = "approved" if current_status == "approved" else "pending"
    note_text = payload.note.strip() if payload and payload.note else (existing or {}).get("access_note", "")
    user_record = {
        **(existing or {}),
        "user_id": claims["user_id"],
        "role": "student",
        "name": claims["name"],
        "email": normalized_email,
        "mobile_number": (existing or {}).get("mobile_number") or claims.get("mobile_number", ""),
        "specialty": claims.get("specialty", "Internship Learner"),
        "auth_provider": "cognito",
        "email_verified": bool((existing or {}).get("email_verified", claims.get("email_verified", True))),
        "portal_access_status": next_status,
        "access_note": note_text,
        "access_requested_at": now,
        "created_at": (existing or {}).get("created_at", now),
        "updated_at": now,
    }
    db.put_portal_user(user_record)
    return {
        "user": user_record,
        "message": (
            "Your portal access is already approved!"
            if next_status == "approved"
            else "Approval request sent to the Approvals Reviewer queue."
        ),
    }


@router.get("/me")
def get_authenticated_user(
    authorization: str | None = Header(default=None, alias="Authorization"),
    db: DatabaseService = Depends(get_db),
):
    """Return the authenticated user represented by the bearer token, refreshing live profile and approval status."""
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing bearer token.",
        )
    token = authorization.split(" ", 1)[1].strip()
    claims = decode_access_token(token)
    auth_provider = claims.get("auth_provider", "prototype")
    portal_status = claims.get("portal_access_status", "approved")
    email_verified = bool(claims.get("email_verified", True))
    name = claims["name"]
    email = claims["email"]
    mobile_number = claims.get("mobile_number", "")
    specialty = claims.get("specialty", "")
    portfolio_url = ""
    resume_drive_url = ""
    bio = ""
    user_settings: Dict[str, Any] = {}

    if auth_provider == "cognito":
        live_user = db.get_portal_user_by_id(claims["user_id"]) or db.get_portal_user(email)
        if live_user:
            portal_status = live_user.get("portal_access_status", "pending")
            email_verified = bool(live_user.get("email_verified", True))
            name = live_user.get("name") or name
            mobile_number = live_user.get("mobile_number", mobile_number)
            specialty = live_user.get("specialty", specialty)
            portfolio_url = live_user.get("portfolio_url", "")
            resume_drive_url = live_user.get("resume_drive_url", "")
            bio = live_user.get("bio", "")
            user_settings = live_user.get("settings") or {}
        else:
            portal_status = "pending"
    elif claims.get("role") == "tutor":
        live_tutor = db.get_tutor(claims["user_id"])
        if live_tutor:
            name = live_tutor.get("name") or name
            specialty = live_tutor.get("specialty", specialty)
            user_settings = live_tutor.get("settings") or {}

    return {
        "user": {
            "user_id": claims["user_id"],
            "role": claims["role"],
            "name": name,
            "email": email,
            "mobile_number": mobile_number,
            "specialty": specialty,
            "portfolio_url": portfolio_url,
            "resume_drive_url": resume_drive_url,
            "bio": bio,
            "settings": user_settings,
            "auth_provider": auth_provider,
            "email_verified": email_verified,
            "portal_access_status": portal_status,
        }
    }


@router.put("/me/profile")
def update_authenticated_user_profile(
    payload: UserProfileUpdate,
    authorization: str | None = Header(default=None, alias="Authorization"),
    db: DatabaseService = Depends(get_db),
):
    """Update the signed-in user's display name, contact details, and workspace settings."""
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing bearer token.",
        )
    token = authorization.split(" ", 1)[1].strip()
    claims = decode_access_token(token)
    clean_name = payload.name.strip()
    if len(clean_name) < 2:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Display name must be at least 2 characters.",
        )

    clean_mobile = (
        _normalize_mobile_number(payload.mobile_number)
        if payload.mobile_number.strip()
        else ""
    )
    auth_provider = claims.get("auth_provider", "prototype")
    role = claims.get("role", "student")
    now = utc_now_iso()

    if auth_provider == "cognito":
        existing = db.get_portal_user_by_id(claims["user_id"]) or db.get_portal_user(claims["email"])
        updated_record = {
            **(existing or {}),
            "user_id": claims["user_id"],
            "role": "student",
            "name": clean_name,
            "email": claims["email"],
            "mobile_number": clean_mobile,
            "specialty": payload.specialty.strip() or "Internship Learner",
            "portfolio_url": payload.portfolio_url.strip(),
            "resume_drive_url": payload.resume_drive_url.strip(),
            "bio": payload.bio.strip(),
            "settings": payload.settings or {},
            "auth_provider": "cognito",
            "email_verified": bool((existing or {}).get("email_verified", claims.get("email_verified", True))),
            "portal_access_status": (existing or {}).get("portal_access_status", "pending"),
            "created_at": (existing or {}).get("created_at", now),
            "updated_at": now,
        }
        db.put_portal_user(updated_record)
        session_user = {
            "user_id": updated_record["user_id"],
            "role": "student",
            "name": updated_record["name"],
            "email": updated_record["email"],
            "mobile_number": updated_record["mobile_number"],
            "specialty": updated_record["specialty"],
            "portfolio_url": updated_record["portfolio_url"],
            "resume_drive_url": updated_record["resume_drive_url"],
            "bio": updated_record["bio"],
            "settings": updated_record["settings"],
            "auth_provider": "cognito",
            "email_verified": updated_record["email_verified"],
            "portal_access_status": updated_record["portal_access_status"],
        }
    elif role == "tutor":
        clean_email = (payload.email or claims["email"]).strip().lower()
        updated_tutor = db.update_tutor(
            claims["user_id"],
            {
                "name": clean_name,
                "email": clean_email,
                "specialty": payload.specialty.strip(),
                "settings": payload.settings or {},
            },
        )
        session_user = {
            "user_id": claims["user_id"],
            "role": "tutor",
            "name": updated_tutor.get("name", clean_name),
            "email": updated_tutor.get("email", clean_email),
            "mobile_number": clean_mobile,
            "specialty": updated_tutor.get("specialty", payload.specialty.strip()),
            "settings": updated_tutor.get("settings") or {},
            "auth_provider": auth_provider,
            "email_verified": True,
            "portal_access_status": "approved",
        }
    else:
        clean_email = (payload.email or claims["email"]).strip().lower()
        session_user = {
            "user_id": claims["user_id"],
            "role": role,
            "name": clean_name,
            "email": clean_email,
            "mobile_number": clean_mobile,
            "specialty": payload.specialty.strip(),
            "portfolio_url": payload.portfolio_url.strip(),
            "resume_drive_url": payload.resume_drive_url.strip(),
            "bio": payload.bio.strip(),
            "settings": payload.settings or {},
            "auth_provider": auth_provider,
            "email_verified": True,
            "portal_access_status": "approved",
        }

    new_token = create_access_token(session_user)
    return {"token": new_token, "user": session_user}


@router.post("/me/change-password")
def change_authenticated_user_password(
    payload: ChangePasswordRequest,
    authorization: str | None = Header(default=None, alias="Authorization"),
    cognito: CognitoService = Depends(get_cognito),
):
    """Change password for a verified portal learner account."""
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing bearer token.",
        )
    token = authorization.split(" ", 1)[1].strip()
    claims = decode_access_token(token)
    if claims.get("auth_provider") != "cognito":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Password updates are only available for registered learner accounts.",
        )
    cognito.change_password(claims["email"], payload.current_password, payload.new_password)
    return {"changed": True, "message": "Password updated successfully."}
