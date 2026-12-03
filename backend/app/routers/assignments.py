"""Assignment configuration (tutor) and submission/review (student & tutor) APIs."""

import uuid
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile

from app.dependencies import get_db, get_storage
from app.models.schemas import (
    AssignmentUpsert,
    ContentStatus,
    PresignUploadRequest,
    StudentSubmissionCreate,
    SubmissionReviewRequest,
    TutorPermission,
)
from app.services.db_service import DatabaseService, enrich_submissions_with_schedule, utc_now_iso
from app.services.permissions import (
    get_current_student,
    get_current_tutor,
    require_course_permission,
    require_student_scope,
)
from app.services.storage_service import StorageService

router = APIRouter(tags=["Assignments"])


def _check_lesson_completion(progress_item: dict, has_assignment: bool) -> bool:
    video_done = bool(progress_item.get("video_completed", False))
    assignment_done = bool(progress_item.get("assignment_submitted", False)) if has_assignment else True
    return video_done and assignment_done


@router.put("/api/tutor/assignments/lesson/{lesson_id}")
def upsert_lesson_assignment(
    lesson_id: str,
    payload: AssignmentUpsert,
    tutor=Depends(get_current_tutor),
    db: DatabaseService = Depends(get_db),
    storage: StorageService = Depends(get_storage),
):
    """Create or update an assignment for a lesson (enforces course-level permission)."""
    lesson = db.get_lesson(lesson_id)
    if not lesson:
        raise HTTPException(status_code=404, detail="Lesson not found.")
    require_course_permission(
        db, tutor["tutor_id"], lesson["course_id"], TutorPermission.CREATE_ASSIGNMENT
    )

    now = utc_now_iso()
    existing = db.get_assignment_by_lesson(lesson_id)
    assignment_id = existing["assignment_id"] if existing else f"assign-{uuid.uuid4().hex[:10]}"

    assignment_item = {
        "assignment_id": assignment_id,
        "lesson_id": lesson_id,
        "course_id": lesson["course_id"],
        "week_id": lesson["week_id"],
        "day_id": lesson["day_id"],
        "title": payload.title.strip(),
        "instructions": payload.instructions.strip(),
        "attachment_s3_key": payload.attachment_s3_key.strip(),
        "attachment_file_name": payload.attachment_file_name.strip(),
        "submission_formats": payload.submission_formats,
        "due_at": payload.due_at.strip(),
        "max_score": payload.max_score,
        "created_by": existing["created_by"] if existing else tutor["tutor_id"],
        "updated_at": now,
    }
    db.put_assignment(assignment_item)

    # Editing an already-published lesson's assignment creates a new draft version.
    current_draft_ver = int(lesson.get("current_draft_version") or 1)
    if lesson.get("status") == ContentStatus.PUBLISHED.value:
        new_ver = current_draft_ver + 1
        updated_lesson = {
            **lesson,
            "status": ContentStatus.DRAFT.value,
            "current_draft_version": new_ver,
            "updated_by": tutor["tutor_id"],
            "updated_at": now,
        }
        db.put_lesson(updated_lesson)
        db.put_content_version(
            {
                "lesson_id": lesson_id,
                "version_number": new_ver,
                "course_id": lesson["course_id"],
                "week_id": lesson["week_id"],
                "day_id": lesson["day_id"],
                "title": lesson["title"],
                "description": lesson.get("description", ""),
                "status": ContentStatus.DRAFT.value,
                "video": lesson.get("video"),
                "materials": lesson.get("materials", []),
                "assessment": lesson.get("assessment"),
                "assignment_snapshot": assignment_item,
                "created_by": tutor["tutor_id"],
                "created_at": now,
                "change_note": f"Assignment updated -> Draft v{new_ver}",
            }
        )
    else:
        version_item = db.get_content_version(lesson_id, current_draft_ver)
        if version_item:
            version_item["assignment_snapshot"] = assignment_item
            db.put_content_version(version_item)

    result = dict(assignment_item)
    result["attachment_url"] = storage.get_delivery_url(result.get("attachment_s3_key"))
    return {"assignment": result}


@router.get("/api/tutor/assignments/course/{course_id}/submissions")
def list_course_submissions(
    course_id: str,
    tutor=Depends(get_current_tutor),
    db: DatabaseService = Depends(get_db),
    storage: StorageService = Depends(get_storage),
):
    """List all student assignment submissions for an assigned course."""
    require_course_permission(db, tutor["tutor_id"], course_id, TutorPermission.VIEW_PROGRESS)
    submissions = enrich_submissions_with_schedule(db, db.list_submissions_by_course(course_id))
    for sub in submissions:
        sub["submission_url"] = storage.get_delivery_url(sub.get("submission_s3_key"))
    return {"submissions": submissions}


@router.post("/api/tutor/assignments/submissions/{submission_id}/review")
def review_student_submission(
    submission_id: str,
    payload: SubmissionReviewRequest,
    tutor=Depends(get_current_tutor),
    db: DatabaseService = Depends(get_db),
):
    """Grade and leave feedback on a student assignment submission."""
    submission = db.get_submission(submission_id)
    if not submission:
        raise HTTPException(status_code=404, detail="Submission not found.")
    require_course_permission(
        db, tutor["tutor_id"], submission["course_id"], TutorPermission.CREATE_ASSIGNMENT
    )

    updated = {
        **submission,
        "status": "reviewed",
        "score": payload.score,
        "feedback": payload.feedback.strip(),
        "reviewed_by": tutor["tutor_id"],
        "reviewed_at": utc_now_iso(),
    }
    db.put_submission(updated)
    return {"submission": updated}


@router.post("/api/student/assignments/uploads/presign")
def create_student_submission_presigned_upload(
    payload: PresignUploadRequest,
    student=Depends(get_current_student),
    db: DatabaseService = Depends(get_db),
    storage: StorageService = Depends(get_storage),
):
    """Generate a private S3 presigned PUT URL for larger student deliverable uploads."""
    require_student_scope(db, student["student_id"], "submit_assignments")
    return storage.create_presigned_upload(
        course_id=payload.course_id,
        category=f"submissions/{student['student_id']}",
        file_name=payload.file_name,
        content_type=payload.content_type,
    )


@router.post("/api/student/assignments/upload-submission")
async def upload_student_submission_file(
    course_id: str = Form(...),
    file: UploadFile = File(...),
    student=Depends(get_current_student),
    db: DatabaseService = Depends(get_db),
    storage: StorageService = Depends(get_storage),
):
    """Upload student assignment deliverable (PDF/DOCX/ZIP) to private S3."""
    require_student_scope(db, student["student_id"], "submit_assignments")
    data = await file.read()
    s3_key = storage.upload_bytes(
        course_id=course_id,
        category=f"submissions/{student['student_id']}",
        file_name=file.filename or "submission.bin",
        data=data,
        content_type=file.content_type or "application/octet-stream",
    )
    return {
        "s3_key": s3_key,
        "file_name": file.filename or "submission.bin",
        "size_bytes": len(data),
    }


@router.post("/api/student/assignments/submit")
def submit_student_assignment(
    payload: StudentSubmissionCreate,
    student=Depends(get_current_student),
    db: DatabaseService = Depends(get_db),
    storage: StorageService = Depends(get_storage),
):
    """Submit an assignment deliverable for a published lesson."""
    require_student_scope(db, student["student_id"], "submit_assignments")
    assignment = db.get_assignment(payload.assignment_id)
    if not assignment:
        raise HTTPException(status_code=404, detail="Assignment not found.")

    lesson = db.get_lesson(assignment["lesson_id"])
    if (
        not lesson
        or lesson.get("published_version") is None
        or lesson.get("status") == ContentStatus.UNPUBLISHED.value
    ):
        raise HTTPException(status_code=403, detail="Lesson is not currently published.")

    allowed_formats = assignment.get("submission_formats", [])
    if allowed_formats and payload.submission_format not in allowed_formats:
        raise HTTPException(
            status_code=400,
            detail=f"Submission format '{payload.submission_format}' is not allowed. Allowed: {allowed_formats}",
        )

    if payload.submission_format.lower() == "github url":
        if not payload.github_url.strip():
            raise HTTPException(status_code=400, detail="GitHub URL is required.")
    elif not payload.submission_s3_key.strip() and not payload.github_url.strip():
        raise HTTPException(
            status_code=400, detail="Either an uploaded file or a URL deliverable is required."
        )

    now = utc_now_iso()
    week = db.get_week(lesson["course_id"], lesson["week_id"]) if hasattr(db, "get_week") else None
    day = db.get_day(lesson["week_id"], lesson["day_id"]) if hasattr(db, "get_day") else None
    submission_id = f"sub-{uuid.uuid4().hex[:10]}"

    submission = {
        "submission_id": submission_id,
        "assignment_id": assignment["assignment_id"],
        "assignment_title": assignment.get("title", ""),
        "lesson_id": lesson["lesson_id"],
        "lesson_title": lesson.get("title", ""),
        "course_id": lesson["course_id"],
        "week_id": lesson["week_id"],
        "day_id": lesson["day_id"],
        "week_number": int(week["week_number"]) if week and week.get("week_number") is not None else None,
        "day_number": int(day["day_number"]) if day and day.get("day_number") is not None else None,
        "student_id": student["student_id"],
        "student_name": student["student_name"],
        "submission_format": payload.submission_format,
        "submission_s3_key": payload.submission_s3_key.strip(),
        "submission_file_name": payload.submission_file_name.strip(),
        "github_url": payload.github_url.strip(),
        "notes": payload.notes.strip(),
        "status": "submitted",
        "score": None,
        "feedback": "",
        "submitted_at": now,
    }
    db.put_submission(submission)

    existing_prog = db.get_student_progress(student["student_id"], lesson["lesson_id"]) or {
        "student_id": student["student_id"],
        "lesson_id": lesson["lesson_id"],
        "course_id": lesson["course_id"],
        "week_id": lesson["week_id"],
        "day_id": lesson["day_id"],
        "video_watched_seconds": 0,
        "video_completed": False,
    }
    existing_prog["assignment_submitted"] = True
    existing_prog["updated_at"] = now
    completed = _check_lesson_completion(existing_prog, has_assignment=True)
    existing_prog["lesson_completed"] = completed
    if completed and not existing_prog.get("completed_at"):
        existing_prog["completed_at"] = now
    db.put_student_progress(existing_prog)

    out = dict(submission)
    out["submission_url"] = storage.get_delivery_url(out.get("submission_s3_key"))
    return {"submission": out, "progress": existing_prog}
