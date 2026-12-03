"""Course-level tutor permissions, user scope checks, and identity dependencies."""

import re
from typing import Any, Dict, List, Optional
from fastapi import Depends, Header, HTTPException, status

from app.dependencies import get_db
from app.models.schemas import TutorPermission
from app.services.db_service import DatabaseService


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
