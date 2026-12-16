"""Role-based login and signed session token verification APIs."""

import hmac
from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, File, Header, HTTPException, UploadFile, status
from pydantic import BaseModel, Field

from app.config import get_settings
from app.dependencies import get_cognito, get_db, get_google_auth, get_storage
from app.services.cognito_service import CognitoService
from app.services.db_service import DatabaseService, utc_now_iso
from app.services.google_auth_service import GoogleAuthService
from app.services.permissions import (
    create_access_token,
    decode_access_token,
    normalize_mobile_number as _normalize_mobile_number,
    require_student_scope,
    resolve_user_permissions,
)
from app.services.storage_service import StorageService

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


class GoogleLoginRequest(BaseModel):
    """Google Identity Services ID token payload."""

    id_token: str = Field(min_length=16)


MAX_AVATAR_BYTES = 4 * 1024 * 1024
ALLOWED_AVATAR_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".gif"}
ALLOWED_AVATAR_TYPES = {
    "image/jpeg": ".jpg",
    "image/jpg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/gif": ".gif",
}


def _hydrate_avatar_url(storage: StorageService, avatar_s3_key: str) -> str:
    key = (avatar_s3_key or "").strip()
    if not key:
        return ""
    return storage.get_delivery_url(key) or ""


def _require_claims(authorization: Optional[str]) -> Dict[str, Any]:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing bearer token.",
        )
    token = authorization.split(" ", 1)[1].strip()
    return decode_access_token(token)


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
    """Verify email and password against seeded tutor and student accounts (Approvals requires Cognito)."""
    settings = get_settings()
    normalized_email = email.strip().lower()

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
def login(
    payload: LoginRequest,
    db: DatabaseService = Depends(get_db),
    storage: StorageService = Depends(get_storage),
):
    """Authenticate student, tutor, or reviewer account and issue a signed session token."""
    user = _authenticate_user(db, payload.email, payload.password)
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid email or password.",
        )
    avatar_s3_key = ""
    if user["role"] == "tutor":
        live_tutor = db.get_tutor(user["user_id"]) or {}
        avatar_s3_key = live_tutor.get("avatar_s3_key", "")
    elif user["role"] == "student":
        live_user = db.get_portal_user_by_id(user["user_id"]) or {}
        avatar_s3_key = live_user.get("avatar_s3_key", "")
    session_user = {
        **user,
        "avatar_s3_key": avatar_s3_key,
        "avatar_url": _hydrate_avatar_url(storage, avatar_s3_key),
    }
    token = create_access_token(session_user)
    return {
        "token": token,
        "user": session_user,
    }


def _is_cognito_approver(email: str, groups: List[str]) -> bool:
    """Return True if the Cognito account belongs to the 'approvals' group or APPROVER_EMAILS."""
    settings = get_settings()
    normalized_groups = {grp.strip().lower() for grp in groups if isinstance(grp, str)}
    if "approvals" in normalized_groups:
        return True
    return email.strip().lower() in settings.approver_emails_list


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
    """Verify email OTP code; confirms either a registered tutor or a pending student."""
    normalized_email = payload.email.strip().lower()
    cognito.confirm_sign_up(normalized_email, payload.code)
    now = utc_now_iso()

    existing_tutor = db.get_tutor_by_email(normalized_email) if hasattr(db, "get_tutor_by_email") else None
    if existing_tutor:
        updated_tutor = db.update_tutor(
            existing_tutor["tutor_id"],
            {"email_verified": True, "updated_at": now},
        ) or {**existing_tutor, "email_verified": True}
        return {
            "confirmed": True,
            "role": "tutor",
            "email": normalized_email,
            "portal_access_status": "approved" if updated_tutor.get("active", True) else "blocked",
            "message": "Tutor email verified! You can now sign in with Tutor Login.",
        }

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
        "role": "student",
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
    storage: StorageService = Depends(get_storage),
):
    """Authenticate an email-verified Cognito user and resolve the workspace from verified account records."""
    cognito_user = cognito.sign_in(payload.email, payload.password)
    normalized_email = cognito_user["email"]

    if _is_cognito_approver(normalized_email, cognito_user.get("groups", [])):
        session_user = {
            "user_id": f"cognito-{cognito_user['sub']}",
            "role": "approvals",
            "name": cognito_user["name"],
            "email": normalized_email,
            "mobile_number": cognito_user.get("mobile_number", ""),
            "specialty": "Curriculum & Admissions Approvals",
            "avatar_s3_key": "",
            "avatar_url": "",
            "auth_provider": "cognito",
            "email_verified": True,
            "portal_access_status": "approved",
        }
        token = create_access_token(session_user)
        return {"token": token, "user": session_user}

    tutor = db.get_tutor_by_email(normalized_email)
    if tutor:
        return _cognito_tutor_session(tutor, cognito_user, storage)

    now = utc_now_iso()
    existing = db.get_portal_user(normalized_email)
    portal_status = (existing or {}).get("portal_access_status", "pending")
    if portal_status == "blocked":
        reason = ((existing or {}).get("block_reason") or "").strip()
        suffix = f" Reason: {reason}" if reason else ""
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Your account has been blocked by the administrator.{suffix}",
        )
    user_id = (existing or {}).get("user_id") or f"cognito-{cognito_user['sub']}"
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
        "avatar_s3_key": (existing or {}).get("avatar_s3_key", ""),
        "settings": (existing or {}).get("settings", {}),
        "auth_provider": "cognito",
        "email_verified": True,
        "portal_access_status": portal_status,
        "created_at": (existing or {}).get("created_at", now),
        "updated_at": now,
    }
    db.put_portal_user(user_record)
    avatar_s3_key = user_record.get("avatar_s3_key", "")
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
        "avatar_s3_key": avatar_s3_key,
        "avatar_url": _hydrate_avatar_url(storage, avatar_s3_key),
        "settings": user_record.get("settings", {}),
        "auth_provider": "cognito",
        "email_verified": True,
        "portal_access_status": user_record["portal_access_status"],
        "permissions": resolve_user_permissions(user_record),
        "block_reason": user_record.get("block_reason", ""),
    }
    token = create_access_token(session_user)
    return {"token": token, "user": session_user}


@router.get("/google/config")
def get_google_oauth_config():
    """Return public Google OAuth Client ID so frontend can render Google Sign-In."""
    client_id = get_settings().resolved_google_client_id
    return {"enabled": bool(client_id), "client_id": client_id}


@router.post("/google")
def google_oauth_login(
    payload: GoogleLoginRequest,
    db: DatabaseService = Depends(get_db),
    google_auth: GoogleAuthService = Depends(get_google_auth),
    storage: StorageService = Depends(get_storage),
):
    """Authenticate a verified Google account and map it to Approver, Tutor, or Student role."""
    google_user = google_auth.verify_id_token(payload.id_token)
    normalized_email = google_user["email"]

    if _is_cognito_approver(normalized_email, []):
        session_user = {
            "user_id": f"google-{google_user['sub']}",
            "role": "approvals",
            "name": google_user["name"],
            "email": normalized_email,
            "mobile_number": "",
            "specialty": "Curriculum & Admissions Approvals",
            "avatar_s3_key": "",
            "avatar_url": google_user.get("picture", ""),
            "auth_provider": "google",
            "email_verified": True,
            "portal_access_status": "approved",
        }
        token = create_access_token(session_user)
        return {"token": token, "user": session_user}

    tutor = db.get_tutor_by_email(normalized_email)
    if tutor:
        if not tutor.get("active", True):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Your Tutor account has been deactivated by the administrator.",
            )
        avatar_s3_key = tutor.get("avatar_s3_key", "")
        session_user = {
            "user_id": tutor["tutor_id"],
            "role": "tutor",
            "name": tutor.get("name") or google_user["name"],
            "email": normalized_email,
            "mobile_number": tutor.get("mobile_number", ""),
            "specialty": tutor.get("specialty", ""),
            "avatar_s3_key": avatar_s3_key,
            "avatar_url": _hydrate_avatar_url(storage, avatar_s3_key) or google_user.get("picture", ""),
            "settings": tutor.get("settings") or {},
            "auth_provider": "google",
            "email_verified": True,
            "portal_access_status": "approved",
        }
        token = create_access_token(session_user)
        return {"token": token, "user": session_user}

    now = utc_now_iso()
    existing = db.get_portal_user(normalized_email)
    portal_status = (existing or {}).get("portal_access_status", "pending")
    if portal_status == "blocked":
        reason = ((existing or {}).get("block_reason") or "").strip()
        suffix = f" Reason: {reason}" if reason else ""
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Your account has been blocked by the administrator.{suffix}",
        )
    user_id = (existing or {}).get("user_id") or f"google-{google_user['sub']}"
    user_record = {
        **(existing or {}),
        "user_id": user_id,
        "role": "student",
        "name": (existing or {}).get("name") or google_user["name"],
        "email": normalized_email,
        "mobile_number": (existing or {}).get("mobile_number", ""),
        "specialty": (existing or {}).get("specialty") or "Internship Learner",
        "portfolio_url": (existing or {}).get("portfolio_url", ""),
        "resume_drive_url": (existing or {}).get("resume_drive_url", ""),
        "bio": (existing or {}).get("bio", ""),
        "avatar_s3_key": (existing or {}).get("avatar_s3_key", ""),
        "settings": (existing or {}).get("settings", {}),
        "auth_provider": "google",
        "email_verified": True,
        "portal_access_status": portal_status,
        "created_at": (existing or {}).get("created_at", now),
        "updated_at": now,
    }
    db.put_portal_user(user_record)
    avatar_s3_key = user_record.get("avatar_s3_key", "")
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
        "avatar_s3_key": avatar_s3_key,
        "avatar_url": _hydrate_avatar_url(storage, avatar_s3_key) or google_user.get("picture", ""),
        "settings": user_record.get("settings", {}),
        "auth_provider": "google",
        "email_verified": True,
        "portal_access_status": user_record["portal_access_status"],
        "permissions": resolve_user_permissions(user_record),
        "block_reason": user_record.get("block_reason", ""),
    }
    token = create_access_token(session_user)
    return {"token": token, "user": session_user}


@router.post("/cognito/tutor-login")
def cognito_tutor_login(
    payload: LoginRequest,
    db: DatabaseService = Depends(get_db),
    cognito: CognitoService = Depends(get_cognito),
    storage: StorageService = Depends(get_storage),
):
    """Authenticate a Cognito-registered Tutor account and enforce active tutor permissions."""
    cognito_user = cognito.sign_in(payload.email, payload.password)
    normalized_email = cognito_user["email"]
    tutor = db.get_tutor_by_email(normalized_email)
    if not tutor:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="No Tutor account found for this email. Ask an Approval Reviewer to register your Tutor account.",
        )
    return _cognito_tutor_session(tutor, cognito_user, storage)


def _cognito_tutor_session(tutor, cognito_user, storage):
    normalized_email = cognito_user["email"]
    if not tutor.get("active", True):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Your Tutor account has been deactivated by the administrator.",
        )

    avatar_s3_key = tutor.get("avatar_s3_key", "")
    session_user = {
        "user_id": tutor["tutor_id"],
        "role": "tutor",
        "name": tutor.get("name") or cognito_user["name"],
        "email": normalized_email,
        "mobile_number": tutor.get("mobile_number") or cognito_user.get("mobile_number", ""),
        "specialty": tutor.get("specialty", ""),
        "avatar_s3_key": avatar_s3_key,
        "avatar_url": _hydrate_avatar_url(storage, avatar_s3_key),
        "settings": tutor.get("settings") or {},
        "auth_provider": "cognito",
        "email_verified": True,
        "portal_access_status": "approved",
    }
    token = create_access_token(session_user)
    return {"token": token, "user": session_user}


@router.get("/google/config")
def get_google_oauth_config():
    """Return public Google OAuth Client ID so frontend can render Google Sign-In."""
    client_id = get_settings().resolved_google_client_id
    return {"enabled": bool(client_id), "client_id": client_id}


@router.post("/google")
def google_oauth_login(
    payload: GoogleLoginRequest,
    db: DatabaseService = Depends(get_db),
    google_auth: GoogleAuthService = Depends(get_google_auth),
    storage: StorageService = Depends(get_storage),
):
    """Authenticate a verified Google account and map it to Approver, Tutor, or Student role."""
    google_user = google_auth.verify_id_token(payload.id_token)
    normalized_email = google_user["email"]

    if _is_cognito_approver(normalized_email, []):
        session_user = {
            "user_id": f"google-{google_user['sub']}",
            "role": "approvals",
            "name": google_user["name"],
            "email": normalized_email,
            "mobile_number": "",
            "specialty": "Curriculum & Admissions Approvals",
            "avatar_s3_key": "",
            "avatar_url": google_user.get("picture", ""),
            "auth_provider": "google",
            "email_verified": True,
            "portal_access_status": "approved",
        }
        token = create_access_token(session_user)
        return {"token": token, "user": session_user}

    tutor = db.get_tutor_by_email(normalized_email)
    if tutor:
        if not tutor.get("active", True):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Your Tutor account has been deactivated by the administrator.",
            )
        avatar_s3_key = tutor.get("avatar_s3_key", "")
        session_user = {
            "user_id": tutor["tutor_id"],
            "role": "tutor",
            "name": tutor.get("name") or google_user["name"],
            "email": normalized_email,
            "mobile_number": tutor.get("mobile_number", ""),
            "specialty": tutor.get("specialty", ""),
            "avatar_s3_key": avatar_s3_key,
            "avatar_url": _hydrate_avatar_url(storage, avatar_s3_key) or google_user.get("picture", ""),
            "settings": tutor.get("settings") or {},
            "auth_provider": "google",
            "email_verified": True,
            "portal_access_status": "approved",
        }
        token = create_access_token(session_user)
        return {"token": token, "user": session_user}

    now = utc_now_iso()
    existing = db.get_portal_user(normalized_email)
    portal_status = (existing or {}).get("portal_access_status", "pending")
    if portal_status == "blocked":
        reason = ((existing or {}).get("block_reason") or "").strip()
        suffix = f" Reason: {reason}" if reason else ""
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Your account has been blocked by the administrator.{suffix}",
        )
    user_id = (existing or {}).get("user_id") or f"google-{google_user['sub']}"
    user_record = {
        **(existing or {}),
        "user_id": user_id,
        "role": "student",
        "name": (existing or {}).get("name") or google_user["name"],
        "email": normalized_email,
        "mobile_number": (existing or {}).get("mobile_number", ""),
        "specialty": (existing or {}).get("specialty") or "Internship Learner",
        "portfolio_url": (existing or {}).get("portfolio_url", ""),
        "resume_drive_url": (existing or {}).get("resume_drive_url", ""),
        "bio": (existing or {}).get("bio", ""),
        "avatar_s3_key": (existing or {}).get("avatar_s3_key", ""),
        "settings": (existing or {}).get("settings", {}),
        "auth_provider": "google",
        "email_verified": True,
        "portal_access_status": portal_status,
        "created_at": (existing or {}).get("created_at", now),
        "updated_at": now,
    }
    db.put_portal_user(user_record)
    avatar_s3_key = user_record.get("avatar_s3_key", "")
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
        "avatar_s3_key": avatar_s3_key,
        "avatar_url": _hydrate_avatar_url(storage, avatar_s3_key) or google_user.get("picture", ""),
        "settings": user_record.get("settings", {}),
        "auth_provider": "google",
        "email_verified": True,
        "portal_access_status": user_record["portal_access_status"],
        "permissions": resolve_user_permissions(user_record),
        "block_reason": user_record.get("block_reason", ""),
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
    if claims.get("auth_provider") not in ("cognito", "google"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only Cognito or Google user accounts require portal access approval.",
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
        "auth_provider": claims.get("auth_provider", "cognito"),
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
    storage: StorageService = Depends(get_storage),
):
    """Return the authenticated user represented by the bearer token, refreshing live profile and approval status."""
    claims = _require_claims(authorization)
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
    avatar_s3_key = claims.get("avatar_s3_key", "")
    user_settings: Dict[str, Any] = {}
    permissions: List[str] = []
    block_reason = ""

    if claims.get("role") == "tutor":
        live_tutor = db.get_tutor(claims["user_id"])
        if live_tutor:
            name = live_tutor.get("name") or name
            specialty = live_tutor.get("specialty", specialty)
            avatar_s3_key = live_tutor.get("avatar_s3_key", avatar_s3_key)
            user_settings = live_tutor.get("settings") or {}
    elif claims.get("role") == "student":
        live_user = db.get_portal_user_by_id(claims["user_id"]) or db.get_portal_user(email)
        if live_user:
            if auth_provider in ("cognito", "google"):
                portal_status = live_user.get("portal_access_status", "pending")
                email_verified = bool(live_user.get("email_verified", True))
            name = live_user.get("name") or name
            mobile_number = live_user.get("mobile_number", mobile_number)
            specialty = live_user.get("specialty", specialty)
            portfolio_url = live_user.get("portfolio_url", "")
            resume_drive_url = live_user.get("resume_drive_url", "")
            bio = live_user.get("bio", "")
            avatar_s3_key = live_user.get("avatar_s3_key", avatar_s3_key)
            user_settings = live_user.get("settings") or {}
            block_reason = live_user.get("block_reason", "")
            permissions = resolve_user_permissions(live_user)
        else:
            if auth_provider in ("cognito", "google"):
                portal_status = "pending"
            permissions = resolve_user_permissions(None) if auth_provider not in ("cognito", "google") else []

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
            "avatar_s3_key": avatar_s3_key,
            "avatar_url": _hydrate_avatar_url(storage, avatar_s3_key),
            "settings": user_settings,
            "permissions": permissions,
            "block_reason": block_reason,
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
    storage: StorageService = Depends(get_storage),
):
    """Update the signed-in user's display name, contact details, and workspace settings."""
    claims = _require_claims(authorization)
    if claims.get("role", "student") == "student":
        require_student_scope(db, claims["user_id"], "edit_profile")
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

    if role == "tutor":
        clean_email = (payload.email or claims["email"]).strip().lower()
        existing_tutor = db.get_tutor(claims["user_id"]) or {}
        avatar_s3_key = existing_tutor.get("avatar_s3_key", claims.get("avatar_s3_key", ""))
        updated_tutor = db.update_tutor(
            claims["user_id"],
            {
                "name": clean_name,
                "email": clean_email,
                "specialty": payload.specialty.strip(),
                "avatar_s3_key": avatar_s3_key,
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
            "avatar_s3_key": avatar_s3_key,
            "avatar_url": _hydrate_avatar_url(storage, avatar_s3_key),
            "settings": updated_tutor.get("settings") or {},
            "auth_provider": auth_provider,
            "email_verified": True,
            "portal_access_status": "approved",
        }
    else:
        existing = db.get_portal_user_by_id(claims["user_id"]) or db.get_portal_user(claims["email"])
        target_email = claims["email"] if auth_provider in ("cognito", "google") else (payload.email or claims["email"]).strip().lower()
        avatar_s3_key = (existing or {}).get("avatar_s3_key", claims.get("avatar_s3_key", ""))
        portal_status = (
            (existing or {}).get("portal_access_status", "pending")
            if auth_provider in ("cognito", "google")
            else "approved"
        )
        updated_record = {
            **(existing or {}),
            "user_id": claims["user_id"],
            "role": role,
            "name": clean_name,
            "email": target_email,
            "mobile_number": clean_mobile,
            "specialty": payload.specialty.strip() or "Internship Learner",
            "portfolio_url": payload.portfolio_url.strip(),
            "resume_drive_url": payload.resume_drive_url.strip(),
            "bio": payload.bio.strip(),
            "avatar_s3_key": avatar_s3_key,
            "settings": payload.settings or {},
            "auth_provider": auth_provider,
            "email_verified": bool((existing or {}).get("email_verified", claims.get("email_verified", True))),
            "portal_access_status": portal_status,
            "created_at": (existing or {}).get("created_at", now),
            "updated_at": now,
        }
        db.put_portal_user(updated_record)
        session_user = {
            "user_id": updated_record["user_id"],
            "role": role,
            "name": updated_record["name"],
            "email": updated_record["email"],
            "mobile_number": updated_record["mobile_number"],
            "specialty": updated_record["specialty"],
            "portfolio_url": updated_record["portfolio_url"],
            "resume_drive_url": updated_record["resume_drive_url"],
            "bio": updated_record["bio"],
            "avatar_s3_key": avatar_s3_key,
            "avatar_url": _hydrate_avatar_url(storage, avatar_s3_key),
            "settings": updated_record["settings"],
            "permissions": resolve_user_permissions(updated_record),
            "block_reason": updated_record.get("block_reason", ""),
            "auth_provider": auth_provider,
            "email_verified": updated_record["email_verified"],
            "portal_access_status": updated_record["portal_access_status"],
        }

    new_token = create_access_token(session_user)
    return {"token": new_token, "user": session_user}


@router.post("/me/avatar")
async def upload_authenticated_user_avatar(
    file: UploadFile = File(...),
    authorization: str | None = Header(default=None, alias="Authorization"),
    db: DatabaseService = Depends(get_db),
    storage: StorageService = Depends(get_storage),
):
    """Upload a profile photo image to private S3 and link it to the signed-in user's profile."""
    claims = _require_claims(authorization)
    if claims.get("role", "student") == "student":
        require_student_scope(db, claims["user_id"], "edit_profile")
    raw_name = (file.filename or "avatar.png").strip()
    ext = "." + raw_name.rsplit(".", 1)[-1].lower() if "." in raw_name else ""
    content_type = (file.content_type or "").split(";", 1)[0].strip().lower()

    if content_type not in ALLOWED_AVATAR_TYPES and ext not in ALLOWED_AVATAR_EXTS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Please upload a PNG, JPG, WEBP, or GIF image.",
        )

    data = await file.read()
    if not data:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Uploaded image file is empty.")
    if len(data) > MAX_AVATAR_BYTES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Profile photo must be 4 MB or smaller.",
        )

    resolved_content_type = (
        content_type if content_type in ALLOWED_AVATAR_TYPES else "image/png"
    )
    try:
        s3_key = storage.upload_bytes(
            course_id="profiles",
            category=f"avatars/{claims['user_id']}",
            file_name=raw_name,
            data=data,
            content_type=resolved_content_type,
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Profile photo upload failed: {exc}") from exc

    return _persist_user_avatar(claims, s3_key, db, storage)


@router.delete("/me/avatar")
def remove_authenticated_user_avatar(
    authorization: str | None = Header(default=None, alias="Authorization"),
    db: DatabaseService = Depends(get_db),
    storage: StorageService = Depends(get_storage),
):
    """Clear the signed-in user's uploaded profile photo."""
    claims = _require_claims(authorization)
    return _persist_user_avatar(claims, "", db, storage)


def _persist_user_avatar(
    claims: Dict[str, Any],
    avatar_s3_key: str,
    db: DatabaseService,
    storage: StorageService,
) -> Dict[str, Any]:
    """Save or clear avatar_s3_key on DynamoDB and return refreshed session token + hydrated user."""
    role = claims.get("role", "student")
    auth_provider = claims.get("auth_provider", "prototype")
    now = utc_now_iso()

    if role == "tutor":
        existing_tutor = db.get_tutor(claims["user_id"]) or {}
        updated_tutor = db.update_tutor(
            claims["user_id"],
            {
                "name": existing_tutor.get("name", claims["name"]),
                "email": existing_tutor.get("email", claims["email"]),
                "specialty": existing_tutor.get("specialty", claims.get("specialty", "")),
                "avatar_s3_key": avatar_s3_key,
                "settings": existing_tutor.get("settings", {}),
            },
        )
        session_user = {
            "user_id": claims["user_id"],
            "role": "tutor",
            "name": updated_tutor.get("name", claims["name"]),
            "email": updated_tutor.get("email", claims["email"]),
            "mobile_number": claims.get("mobile_number", ""),
            "specialty": updated_tutor.get("specialty", ""),
            "avatar_s3_key": avatar_s3_key,
            "avatar_url": _hydrate_avatar_url(storage, avatar_s3_key),
            "settings": updated_tutor.get("settings") or {},
            "auth_provider": auth_provider,
            "email_verified": True,
            "portal_access_status": "approved",
        }
    else:
        existing = db.get_portal_user_by_id(claims["user_id"]) or db.get_portal_user(claims["email"])
        portal_status = (
            (existing or {}).get("portal_access_status", claims.get("portal_access_status", "pending"))
            if auth_provider in ("cognito", "google")
            else "approved"
        )
        updated_record = {
            **(existing or {}),
            "user_id": claims["user_id"],
            "role": role,
            "name": (existing or {}).get("name", claims["name"]),
            "email": (existing or {}).get("email", claims["email"]),
            "mobile_number": (existing or {}).get("mobile_number", claims.get("mobile_number", "")),
            "specialty": (existing or {}).get("specialty", claims.get("specialty", "")),
            "portfolio_url": (existing or {}).get("portfolio_url", ""),
            "resume_drive_url": (existing or {}).get("resume_drive_url", ""),
            "bio": (existing or {}).get("bio", ""),
            "avatar_s3_key": avatar_s3_key,
            "settings": (existing or {}).get("settings", {}),
            "auth_provider": auth_provider,
            "email_verified": bool((existing or {}).get("email_verified", claims.get("email_verified", True))),
            "portal_access_status": portal_status,
            "created_at": (existing or {}).get("created_at", now),
            "updated_at": now,
        }
        db.put_portal_user(updated_record)
        session_user = {
            "user_id": updated_record["user_id"],
            "role": role,
            "name": updated_record["name"],
            "email": updated_record["email"],
            "mobile_number": updated_record.get("mobile_number", ""),
            "specialty": updated_record.get("specialty", ""),
            "portfolio_url": updated_record.get("portfolio_url", ""),
            "resume_drive_url": updated_record.get("resume_drive_url", ""),
            "bio": updated_record.get("bio", ""),
            "avatar_s3_key": avatar_s3_key,
            "avatar_url": _hydrate_avatar_url(storage, avatar_s3_key),
            "settings": updated_record.get("settings") or {},
            "permissions": resolve_user_permissions(updated_record),
            "block_reason": updated_record.get("block_reason", ""),
            "auth_provider": auth_provider,
            "email_verified": updated_record["email_verified"],
            "portal_access_status": updated_record["portal_access_status"],
        }

    new_token = create_access_token(session_user)
    return {"token": new_token, "user": session_user, "avatar_url": session_user["avatar_url"]}


@router.post("/me/change-password")
def change_authenticated_user_password(
    payload: ChangePasswordRequest,
    authorization: str | None = Header(default=None, alias="Authorization"),
    cognito: CognitoService = Depends(get_cognito),
):
    """Change password for a verified portal learner account."""
    claims = _require_claims(authorization)
    if claims.get("auth_provider") != "cognito":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Password updates are only available for registered learner accounts.",
        )
    cognito.change_password(claims["email"], payload.current_password, payload.new_password)
    return {"changed": True, "message": "Password updated successfully."}
