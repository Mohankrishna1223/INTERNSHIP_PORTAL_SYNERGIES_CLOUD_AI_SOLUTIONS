"""Student progress tracking and tutor progress analytics APIs."""

from fastapi import APIRouter, Depends, HTTPException

from app.dependencies import get_db, get_storage
from app.models.schemas import (
    AssessmentAttemptOut,
    AssessmentAttemptRequest,
    AssessmentQuestionResult,
    ContentStatus,
    TutorPermission,
    VideoProgressUpdate,
)
from app.services.db_service import DatabaseService, enrich_submissions_with_schedule, utc_now_iso
from app.services.permissions import (
    get_current_student,
    get_current_tutor,
    require_course_permission,
    require_student_scope,
)
from app.services.publishing_service import get_total_course_lessons_count
from app.services.storage_service import StorageService

router = APIRouter(tags=["Progress"])


@router.get("/api/tutor/progress/course/{course_id}")
def get_tutor_course_progress(
    course_id: str,
    tutor=Depends(get_current_tutor),
    db: DatabaseService = Depends(get_db),
    storage: StorageService = Depends(get_storage),
):
    """View student progress and submission records for an assigned course."""
    require_course_permission(db, tutor["tutor_id"], course_id, TutorPermission.VIEW_PROGRESS)
    progress_records = db.list_course_progress(course_id)
    submissions = enrich_submissions_with_schedule(db, db.list_submissions_by_course(course_id))
    for sub in submissions:
        sub["submission_url"] = storage.get_delivery_url(sub.get("submission_s3_key"))
    lessons = db.list_lessons_by_course(course_id)
    published_lessons = [
        l
        for l in lessons
        if l.get("published_version") is not None and l.get("status") != ContentStatus.UNPUBLISHED.value
    ]
    total_course_lessons = get_total_course_lessons_count(db, course_id)

    students_map = {}
    for rec in progress_records:
        sid = rec["student_id"]
        entry = students_map.setdefault(
            sid,
            {
                "student_id": sid,
                "completed_lessons": 0,
                "total_published_lessons": len(published_lessons),
                "total_course_lessons": total_course_lessons,
                "assignments_submitted": 0,
                "lessons": [],
            },
        )
        if rec.get("lesson_completed"):
            entry["completed_lessons"] += 1
        if rec.get("assignment_submitted"):
            entry["assignments_submitted"] += 1
        entry["lessons"].append(rec)

    for entry in students_map.values():
        total = entry["total_course_lessons"] or entry["total_published_lessons"]
        entry["completion_percent"] = (
            round((entry["completed_lessons"] / total) * 100) if total > 0 else 0
        )

    return {
        "course_id": course_id,
        "total_course_lessons": total_course_lessons,
        "published_lesson_count": len(published_lessons),
        "students": list(students_map.values()),
        "submissions": submissions,
    }


@router.post("/api/student/progress/lessons/{lesson_id}/video")
def update_video_progress(
    lesson_id: str,
    payload: VideoProgressUpdate,
    student=Depends(get_current_student),
    db: DatabaseService = Depends(get_db),
):
    """Record student video watch time and lesson completion."""
    require_student_scope(db, student["student_id"], "access_lessons")
    lesson = db.get_lesson(lesson_id)
    if (
        not lesson
        or lesson.get("published_version") is None
        or lesson.get("status") == ContentStatus.UNPUBLISHED.value
    ):
        raise HTTPException(status_code=404, detail="Published lesson not found.")

    pub_ver = int(lesson["published_version"])
    snapshot = db.get_content_version(lesson_id, pub_ver) or {}
    has_assignment = bool(snapshot.get("assignment_snapshot") or db.get_assignment_by_lesson(lesson_id))

    now = utc_now_iso()
    prog = db.get_student_progress(student["student_id"], lesson_id) or {
        "student_id": student["student_id"],
        "lesson_id": lesson_id,
        "course_id": lesson["course_id"],
        "week_id": lesson["week_id"],
        "day_id": lesson["day_id"],
        "video_watched_seconds": 0,
        "video_completed": False,
        "assignment_submitted": False,
    }
    prog["video_watched_seconds"] = max(int(prog.get("video_watched_seconds") or 0), payload.watched_seconds)
    if payload.completed:
        prog["video_completed"] = True

    completed = bool(prog.get("video_completed")) and (
        bool(prog.get("assignment_submitted")) if has_assignment else True
    )
    prog["lesson_completed"] = completed
    if completed and not prog.get("completed_at"):
        prog["completed_at"] = now
    prog["updated_at"] = now

    db.put_student_progress(prog)
    return {"progress": prog}


@router.post("/api/student/progress/lessons/{lesson_id}/assessment", response_model=AssessmentAttemptOut)
def submit_lesson_assessment(
    lesson_id: str,
    payload: AssessmentAttemptRequest,
    student=Depends(get_current_student),
    db: DatabaseService = Depends(get_db),
):
    """Grade student quiz answers against the published lesson version."""
    require_student_scope(db, student["student_id"], "access_lessons")
    lesson = db.get_lesson(lesson_id)
    if (
        not lesson
        or lesson.get("published_version") is None
        or lesson.get("status") == ContentStatus.UNPUBLISHED.value
    ):
        raise HTTPException(status_code=404, detail="Published lesson not found.")

    snapshot = db.get_content_version(lesson_id, int(lesson["published_version"])) or {}
    assessment = snapshot.get("assessment") or {}
    questions = assessment.get("questions") or []
    if not questions:
        raise HTTPException(status_code=400, detail="This lesson does not have an assessment.")

    existing_prog = db.get_student_progress(student["student_id"], lesson_id)
    if existing_prog and existing_prog.get("assessment_result") is not None:
        raise HTTPException(
            status_code=409,
            detail="Quiz already submitted. Only one attempt is allowed.",
        )

    correct = 0
    results = []
    for idx, question in enumerate(questions):
        selected_idx = payload.answers[idx] if idx < len(payload.answers) else -1
        correct_idx = int(question.get("correct_index", 0))
        options = question.get("options") or []
        correct_opt = options[correct_idx] if 0 <= correct_idx < len(options) else ""
        is_correct = selected_idx == correct_idx
        if is_correct:
            correct += 1
        results.append(
            AssessmentQuestionResult(
                question_id=str(question.get("question_id") or f"q-{idx}"),
                selected_index=selected_idx,
                correct_index=correct_idx,
                correct_option=correct_opt,
                is_correct=is_correct,
            )
        )

    score = round((correct / len(questions)) * 100)
    passing_score = int(assessment.get("passing_score", 70))
    passed = score >= passing_score

    attempt_out = AssessmentAttemptOut(
        lesson_id=lesson_id,
        score=score,
        passed=passed,
        correct_count=correct,
        total_questions=len(questions),
        results=results,
    )

    now = utc_now_iso()
    prog = existing_prog or {
        "student_id": student["student_id"],
        "lesson_id": lesson_id,
        "course_id": lesson["course_id"],
        "week_id": lesson["week_id"],
        "day_id": lesson["day_id"],
        "video_watched_seconds": 0,
        "video_completed": False,
        "assignment_submitted": False,
    }
    prog["assessment_score"] = score
    prog["assessment_passed"] = passed
    prog["assessment_result"] = attempt_out.model_dump()
    prog["updated_at"] = now
    db.put_student_progress(prog)

    return attempt_out
