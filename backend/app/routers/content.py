"""Tutor content creation, S3 uploads, and lesson preview APIs."""

from typing import Optional
from botocore.exceptions import BotoCoreError, ClientError
from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile

from app.dependencies import get_db, get_storage
from app.models.schemas import (
    LessonDraftUpsert,
    PresignUploadRequest,
    TutorPermission,
)
from app.services.db_service import DatabaseService
from app.services.permissions import get_current_tutor, require_course_permission
from app.services.publishing_service import hydrate_lesson_urls, upsert_lesson_draft
from app.services.storage_service import StorageService

router = APIRouter(prefix="/api/tutor/content", tags=["Content"])

ALLOWED_CATEGORIES = {"videos", "materials", "assignments", "submissions"}


@router.post("/uploads/presign")
def create_presigned_upload(
    payload: PresignUploadRequest,
    tutor=Depends(get_current_tutor),
    db: DatabaseService = Depends(get_db),
    storage: StorageService = Depends(get_storage),
):
    """Generate a private S3 presigned PUT URL for video, material, or assignment files."""
    if payload.category not in ALLOWED_CATEGORIES:
        raise HTTPException(status_code=400, detail=f"Invalid upload category '{payload.category}'.")

    perm = (
        TutorPermission.UPLOAD_VIDEO
        if payload.category == "videos"
        else TutorPermission.EDIT_LESSON
    )
    require_course_permission(db, tutor["tutor_id"], payload.course_id, perm)
    try:
        presigned = storage.create_presigned_upload(
            course_id=payload.course_id,
            category=payload.category,
            file_name=payload.file_name,
            content_type=payload.content_type,
            replace_s3_key=payload.replace_s3_key,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    presigned["delivery_url"] = storage.get_delivery_url(presigned.get("s3_key"))
    return presigned


@router.post("/uploads/direct")
async def upload_file_direct(
    course_id: str = Form(...),
    category: str = Form(...),
    replace_s3_key: Optional[str] = Form(default=None),
    file: UploadFile = File(...),
    tutor=Depends(get_current_tutor),
    db: DatabaseService = Depends(get_db),
    storage: StorageService = Depends(get_storage),
):
    """Upload a video, learning material, or assignment file through FastAPI into private S3."""
    if category not in ALLOWED_CATEGORIES:
        raise HTTPException(status_code=400, detail=f"Invalid upload category '{category}'.")

    perm = TutorPermission.UPLOAD_VIDEO if category == "videos" else TutorPermission.EDIT_LESSON
    require_course_permission(db, tutor["tutor_id"], course_id, perm)

    try:
        if hasattr(storage, "upload_fileobj"):
            s3_key = storage.upload_fileobj(
                course_id=course_id,
                category=category,
                file_name=file.filename or "upload.bin",
                file_obj=file.file,
                content_type=file.content_type or "application/octet-stream",
                replace_s3_key=replace_s3_key,
            )
        else:
            data = await file.read()
            s3_key = storage.upload_bytes(
                course_id=course_id,
                category=category,
                file_name=file.filename or "upload.bin",
                data=data,
                content_type=file.content_type or "application/octet-stream",
                replace_s3_key=replace_s3_key,
            )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except (BotoCoreError, ClientError) as exc:
        raise HTTPException(status_code=502, detail=f"S3 upload failed: {exc}") from exc

    return {
        "s3_key": s3_key,
        "file_name": file.filename or "upload.bin",
        "content_type": file.content_type or "application/octet-stream",
        "delivery_url": storage.get_delivery_url(s3_key),
    }


@router.post("/lessons/draft")
def save_lesson_draft(
    payload: LessonDraftUpsert,
    tutor=Depends(get_current_tutor),
    db: DatabaseService = Depends(get_db),
    storage: StorageService = Depends(get_storage),
):
    """Create or update a lesson draft (creates a new version when editing published content)."""
    require_course_permission(db, tutor["tutor_id"], payload.course_id, TutorPermission.EDIT_LESSON)
    if payload.video and payload.video.s3_key:
        require_course_permission(
            db, tutor["tutor_id"], payload.course_id, TutorPermission.UPLOAD_VIDEO
        )

    week = db.get_week(payload.course_id, payload.week_id)
    if not week:
        raise HTTPException(status_code=404, detail="Week not found in specified course.")
    day = db.get_day(payload.week_id, payload.day_id)
    if not day:
        raise HTTPException(status_code=404, detail="Day not found in specified week.")

    lesson = upsert_lesson_draft(db, tutor, payload)
    assignment = db.get_assignment_by_lesson(lesson["lesson_id"])
    return {"lesson": hydrate_lesson_urls(lesson, assignment, storage)}


@router.get("/lessons/{lesson_id}")
def get_tutor_lesson(
    lesson_id: str,
    tutor=Depends(get_current_tutor),
    db: DatabaseService = Depends(get_db),
    storage: StorageService = Depends(get_storage),
):
    """Get full lesson details (draft + published version info) for an assigned tutor."""
    lesson = db.get_lesson(lesson_id)
    if not lesson:
        raise HTTPException(status_code=404, detail="Lesson not found.")
    require_course_permission(db, tutor["tutor_id"], lesson["course_id"], TutorPermission.VIEW_COURSE)
    assignment = db.get_assignment_by_lesson(lesson_id)
    return {"lesson": hydrate_lesson_urls(lesson, assignment, storage)}


@router.get("/lessons/{lesson_id}/preview")
def preview_lesson_as_student(
    lesson_id: str,
    tutor=Depends(get_current_tutor),
    db: DatabaseService = Depends(get_db),
    storage: StorageService = Depends(get_storage),
):
    """Render student-facing preview of the current draft version for review before publishing."""
    lesson = db.get_lesson(lesson_id)
    if not lesson:
        raise HTTPException(status_code=404, detail="Lesson not found.")
    require_course_permission(db, tutor["tutor_id"], lesson["course_id"], TutorPermission.VIEW_COURSE)
    assignment = db.get_assignment_by_lesson(lesson_id)
    hydrated = hydrate_lesson_urls(lesson, assignment, storage)
    return {
        "preview_mode": True,
        "lesson": hydrated,
    }
