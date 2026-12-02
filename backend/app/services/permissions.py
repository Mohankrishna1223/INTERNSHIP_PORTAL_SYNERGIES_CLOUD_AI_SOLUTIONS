"""Course-level tutor permissions and identity dependencies (pre-Cognito)."""

from typing import Dict, Any
from fastapi import Depends, Header, HTTPException, status

from app.dependencies import get_db
from app.models.schemas import TutorPermission
from app.services.db_service import DatabaseService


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
