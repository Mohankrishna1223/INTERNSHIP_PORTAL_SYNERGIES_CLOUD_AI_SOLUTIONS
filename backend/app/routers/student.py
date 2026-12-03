"""Student portal endpoints (published curriculum, internship applications, submissions)."""

import uuid
from fastapi import APIRouter, Depends, HTTPException, status

from app.dependencies import get_db, get_storage
from app.models.schemas import InternshipApplicationCreate
from app.services.db_service import DatabaseService, enrich_submissions_with_schedule, utc_now_iso
from app.services.permissions import get_current_student, require_student_scope
from app.services.publishing_service import build_student_curriculum
from app.services.storage_service import StorageService

router = APIRouter(prefix="/api/student", tags=["Student"])


@router.get("/courses/{course_id}/curriculum")
def get_student_course_curriculum(
    course_id: str,
    student=Depends(get_current_student),
    db: DatabaseService = Depends(get_db),
    storage: StorageService = Depends(get_storage),
):
    """Return published-only curriculum for students whose application has been approved."""
    require_student_scope(db, student["student_id"], "access_lessons")
    course = db.get_course(course_id)
    if not course:
        raise HTTPException(status_code=404, detail="Course not found.")

    apps = db.list_applications_by_student(student["student_id"])
    approved_app = next(
        (a for a in apps if a.get("course_id") == course_id and a.get("status") == "approved"),
        None,
    )
    if not approved_app:
        pending_app = next(
            (a for a in apps if a.get("course_id") == course_id and a.get("status") == "pending"),
            None,
        )
        detail = (
            "Course locked: your application is pending approval on the Approvals page."
            if pending_app
            else "Course locked: apply for this internship and get approved before opening lessons."
        )
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=detail)

    curriculum = build_student_curriculum(db, storage, course_id, student["student_id"])
    return {"course": course, **curriculum}


@router.get("/submissions")
def list_my_submissions(
    student=Depends(get_current_student),
    db: DatabaseService = Depends(get_db),
    storage: StorageService = Depends(get_storage),
):
    """List current student's assignment submissions ordered newest first with week/day metadata."""
    require_student_scope(db, student["student_id"])
    submissions = enrich_submissions_with_schedule(db, db.list_submissions_by_student(student["student_id"]))
    for sub in submissions:
        sub["submission_url"] = storage.get_delivery_url(sub.get("submission_s3_key"))
    return {"submissions": submissions}


@router.post("/applications", status_code=status.HTTP_201_CREATED)
def submit_internship_application(
    payload: InternshipApplicationCreate,
    student=Depends(get_current_student),
    db: DatabaseService = Depends(get_db),
):
    """Submit a student internship application (starts as pending approval)."""
    require_student_scope(db, student["student_id"], "apply_internship")
    portal_user = (
        db.get_portal_user_by_id(student["student_id"])
        if hasattr(db, "get_portal_user_by_id")
        else None
    )
    if student["student_id"].startswith("cognito-") or portal_user is not None:
        if not portal_user or portal_user.get("portal_access_status") != "approved":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=(
                    "Portal access locked: an Approval Reviewer must approve your account on the "
                    "Approvals page before you can enroll in internships."
                ),
            )

    course = db.get_course(payload.course_id)
    if not course:
        raise HTTPException(status_code=404, detail="Course not found.")

    existing = next(
        (
            a
            for a in db.list_applications_by_student(student["student_id"])
            if a.get("course_id") == payload.course_id and a.get("status") in ("pending", "approved")
        ),
        None,
    )
    if existing:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=(
                "You are already approved for this course."
                if existing.get("status") == "approved"
                else "Your application for this course is already pending approval."
            ),
        )

    app_item = {
        "application_id": f"app-{uuid.uuid4().hex[:10]}",
        "student_id": student["student_id"],
        "student_name": payload.student_name.strip(),
        "student_email": payload.student_email.strip(),
        "course_id": payload.course_id,
        "motivation": payload.motivation.strip(),
        "portfolio_url": payload.portfolio_url.strip(),
        "resume_drive_url": payload.resume_drive_url.strip(),
        "status": "pending",
        "created_at": utc_now_iso(),
    }
    db.put_application(app_item)
    return {"application": app_item}


@router.get("/applications")
def list_my_applications(
    student=Depends(get_current_student),
    db: DatabaseService = Depends(get_db),
):
    """List current student's internship applications."""
    require_student_scope(db, student["student_id"])
    return {"applications": db.list_applications_by_student(student["student_id"])}
