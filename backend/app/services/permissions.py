"""Course-level tutor permissions, user scope checks, token helpers, and identity dependencies."""

import base64
import hashlib
import hmac
import json
import re
import time
from typing import Any, Dict, List, Optional
from fastapi import Depends, Header, HTTPException, status

from app.config import get_settings
from app.dependencies import get_db
from app.models.schemas import TutorPermission
from app.services.db_service import DatabaseService


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(data: str) -> bytes:
    padding = "=" * (-len(data) % 4)
    return base64.urlsafe_b64decode(f"{data}{padding}")


def create_access_token(user: Dict[str, Any], ttl_seconds: Optional[int] = None) -> str:
    """Create a signed HMAC-SHA256 bearer token for the authenticated user."""
    settings = get_settings()
    ttl = int(ttl_seconds if ttl_seconds is not None else settings.auth_token_ttl_seconds)
    payload = {
        "user_id": user["user_id"],
        "role": user["role"],
        "name": user["name"],
        "email": user["email"],
        "mobile_number": user.get("mobile_number", ""),
        "specialty": user.get("specialty", ""),
        "avatar_s3_key": user.get("avatar_s3_key", ""),
        "auth_provider": user.get("auth_provider", "prototype"),
        "email_verified": bool(user.get("email_verified", True)),
        "portal_access_status": user.get("portal_access_status", "approved"),
        "exp": int(time.time()) + ttl,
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


def require_approver_api_key_header(
    x_approver_api_key: Optional[str] = Header(default=None, alias="X-Approver-Api-Key"),
) -> str:
    """Strictly verify X-Approver-Api-Key against env-configured APPROVER_API_KEY (server-to-server)."""
    settings = get_settings()
    configured_key = (settings.approver_api_key or "").strip()
    if not configured_key:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Approver API key is not configured on the server.",
        )
    supplied_key = (x_approver_api_key or "").strip()
    if not supplied_key or not hmac.compare_digest(supplied_key, configured_key):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid or missing Approver API key (X-Approver-Api-Key).",
        )
    return "api_key"


def require_approver_access(
    x_approver_api_key: Optional[str] = Header(default=None, alias="X-Approver-Api-Key"),
    authorization: Optional[str] = Header(default=None, alias="Authorization"),
) -> str:
    """Allow access to all Approver services via server X-Approver-Api-Key header or approvals JWT."""
    settings = get_settings()
    configured_key = (settings.approver_api_key or "").strip()
    supplied_key = (x_approver_api_key or "").strip()
    if supplied_key:
        if not configured_key:
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                detail="Approver API key is not configured on the server.",
            )
        if hmac.compare_digest(supplied_key, configured_key):
            return "api_key"
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid Approver API key.",
        )

    if authorization and authorization.lower().startswith("bearer "):
        token = authorization.split(" ", 1)[1].strip()
        claims = decode_access_token(token)
        if claims.get("role") == "approvals":
            return claims.get("name", settings.demo_reviewer_name)
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Approver API key or Approval Reviewer role is required.",
        )

    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Missing Approver API key or session.",
    )


def normalize_mobile_number(raw: str) -> str:
    """Validate and normalize E.164 mobile number with country code."""
    cleaned = re.sub(r"[\s\-()]+", "", (raw or "").strip())
    if not re.match(r"^\+[1-9]\d{7,14}$", cleaned):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Enter a valid mobile number with country code (e.g. +919876543210).",
        )
    return cleaned

USER_PERMISSION_SCOPES: List[Dict[str, str]] = [
    {
        "key": "browse_catalog",
        "label": "Browse Catalog",
        "description": "View internship courses, tracks, and descriptions.",
    },
    {
        "key": "apply_internship",
        "label": "Apply & Enroll",
        "description": "Submit internship applications for courses.",
    },
    {
        "key": "access_lessons",
        "label": "Open Lessons & Quizzes",
        "description": "Watch lesson videos, open materials, and take quizzes.",
    },
    {
        "key": "submit_assignments",
        "label": "Submit Deliverables",
        "description": "Upload files or links for lesson assignments.",
    },
    {
        "key": "edit_profile",
        "label": "Edit Profile & Photo",
        "description": "Change display name, preferences, and profile photo.",
    },
]

DEFAULT_USER_SCOPES: List[str] = [item["key"] for item in USER_PERMISSION_SCOPES]

TUTOR_PERMISSION_SCOPES: List[Dict[str, str]] = [
    {
        "key": TutorPermission.VIEW_COURSE.value,
        "label": "View Course",
        "description": "Read assigned course curriculum and weeks.",
    },
    {
        "key": TutorPermission.UPLOAD_VIDEO.value,
        "label": "Upload Videos",
        "description": "Upload or replace lesson video streams.",
    },
    {
        "key": TutorPermission.EDIT_LESSON.value,
        "label": "Edit Lessons & Notes",
        "description": "Update lesson text, learning materials, and quiz questions.",
    },
    {
        "key": TutorPermission.CREATE_ASSIGNMENT.value,
        "label": "Create Assignments",
        "description": "Define assignment prompts, formats, and grading weights.",
    },
    {
        "key": TutorPermission.PUBLISH_LESSON.value,
        "label": "Submit to Publish",
        "description": "Request publish approval and publish approved lessons.",
    },
    {
        "key": TutorPermission.VIEW_PROGRESS.value,
        "label": "View Progress & Grade",
        "description": "Review student submissions and progress metrics.",
    },
]


def resolve_user_permissions(portal_user: Optional[Dict[str, Any]]) -> List[str]:
    """Return explicit permissions saved on a portal user or sensible defaults."""
    if not portal_user:
        return list(DEFAULT_USER_SCOPES)
    status_val = portal_user.get("portal_access_status", "pending")
    if status_val == "blocked":
        return []
    saved = portal_user.get("permissions")
    if isinstance(saved, list):
        return [p for p in saved if p in DEFAULT_USER_SCOPES]
    if status_val == "approved" or portal_user.get("auth_provider") != "cognito":
        return list(DEFAULT_USER_SCOPES)
    return []


def require_student_scope(
    db: DatabaseService,
    student_id: str,
    scope: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    """Enforce that a student account is not blocked and holds the requested permission scope."""
    if not student_id or not hasattr(db, "get_portal_user_by_id"):
        return None
    portal_user = db.get_portal_user_by_id(student_id)
    if not portal_user:
        return None
    if portal_user.get("portal_access_status") == "blocked":
        reason = (portal_user.get("block_reason") or "").strip()
        suffix = f" Reason: {reason}" if reason else ""
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Account blocked by administrator.{suffix}",
        )
    if scope and isinstance(portal_user.get("permissions"), list):
        if scope not in portal_user["permissions"]:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Permission denied: '{scope}' scope is disabled for this user.",
            )
    return portal_user


def get_current_tutor(
    x_tutor_id: str | None = Header(default=None, alias="X-Tutor-Id"),
    db: DatabaseService = Depends(get_db),
) -> Dict[str, Any]:
    """Resolve active tutor from X-Tutor-Id header (replaced by Cognito JWT later)."""
    if not x_tutor_id:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Missing X-Tutor-Id header.",
        )
    tutor = db.get_tutor(x_tutor_id)
    if not tutor or not tutor.get("active", True):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=f"Unknown or inactive tutor '{x_tutor_id}'.",
        )
    return tutor


def get_current_student(
    x_student_id: str | None = Header(default="student-1", alias="X-Student-Id"),
    x_student_name: str | None = Header(default="Arjun Mehta", alias="X-Student-Name"),
) -> Dict[str, str]:
    """Resolve active student identity (replaced by Cognito JWT later)."""
    student_id = (x_student_id or "student-1").strip()
    student_name = (x_student_name or "Arjun Mehta").strip()
    return {"student_id": student_id, "student_name": student_name}


def require_course_permission(
    db: DatabaseService,
    tutor_id: str,
    course_id: str,
    permission: TutorPermission,
) -> Dict[str, Any]:
    """Enforce that the tutor is assigned to the course with the required permission."""
    assignment = db.get_tutor_assignment(course_id, tutor_id)
    if not assignment:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Access denied: tutor '{tutor_id}' is not assigned to course '{course_id}'.",
        )
    allowed = assignment.get("permissions", [])
    if permission.value not in allowed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=f"Access denied: tutor '{tutor_id}' lacks '{permission.value}' permission on '{course_id}'.",
        )
    return assignment
