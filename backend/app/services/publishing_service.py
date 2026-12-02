"""Controlled publishing lifecycle, validation, versioning, and student curriculum unlocking."""

from typing import Any, Dict, List, Optional
import uuid

from app.models.schemas import (
    ContentStatus,
    LessonDraftUpsert,
    PublishValidationResult,
)
from app.services.db_service import DatabaseService, utc_now_iso
from app.services.storage_service import StorageService


def validate_lesson_for_publish(
    lesson: Dict[str, Any],
    assignment: Optional[Dict[str, Any]],
) -> PublishValidationResult:
    """Validate all required fields before transitioning to Ready to Publish or Published."""
    errors: List[str] = []

    if not (lesson.get("title") or "").strip():
        errors.append("Lesson title is required.")
    if not (lesson.get("description") or "").strip():
        errors.append("Lesson description / learning objectives are required.")

    video = lesson.get("video") or {}
    if not (video.get("s3_key") or "").strip():
        errors.append("Training video (MP4) must be uploaded to S3.")
    if not (video.get("title") or "").strip():
        errors.append("Video title is required.")

    if not assignment:
        errors.append("Lesson assignment must be configured before publishing.")
    else:
        if not (assignment.get("title") or "").strip():
            errors.append("Assignment title is required.")
        if not (assignment.get("instructions") or "").strip():
            errors.append("Assignment instructions are required.")
        if not assignment.get("submission_formats"):
            errors.append("At least one assignment submission format must be configured.")
        if not (assignment.get("due_at") or "").strip():
            errors.append("Assignment deadline (due_at) is required.")

    return PublishValidationResult(valid=len(errors) == 0, errors=errors)


def ensure_course_schedule(
    db: DatabaseService,
    course_id: str,
    duration_weeks: int,
    days_per_week: int = 5,
) -> List[Dict[str, Any]]:
    """Auto-populate Week 1..N and Day 1..K slots based on course duration_weeks."""
    existing_weeks = db.list_weeks(course_id)
    weeks_by_num = {int(w.get("week_number", 0)): w for w in existing_weeks}

    for week_num in range(1, max(1, int(duration_weeks)) + 1):
        week = weeks_by_num.get(week_num)
        if not week:
            week = db.create_week(
                course_id,
                {
                    "week_number": week_num,
                    "title": f"Week {week_num}",
                    "description": f"Week {week_num} internship module",
                    "is_unlocked_by_default": week_num == 1,
                },
            )
            weeks_by_num[week_num] = week

        existing_days = db.list_days(week["week_id"])
        day_nums = {int(d.get("day_number", 0)) for d in existing_days}
        for day_num in range(1, max(1, int(days_per_week)) + 1):
            if day_num not in day_nums:
                db.create_day(
                    course_id,
                    week["week_id"],
                    {"day_number": day_num, "title": f"Day {day_num}"},
                )

    return db.list_weeks(course_id)


def upsert_lesson_draft(
    db: DatabaseService,
    tutor: Dict[str, Any],
    payload: LessonDraftUpsert,
) -> Dict[str, Any]:
    """Create a new draft lesson or create a new draft version when editing a published lesson."""
    now = utc_now_iso()
    existing_lessons = db.list_lessons_by_course(payload.course_id)
    existing = next(
        (
            item
            for item in existing_lessons
            if item.get("week_id") == payload.week_id and item.get("day_id") == payload.day_id
        ),
        None,
    )

    video_dict = payload.video.model_dump(exclude={"playback_url"}) if payload.video else None
    materials_list = [m.model_dump(exclude={"download_url"}) for m in payload.materials]
    assessment_dict = payload.assessment.model_dump() if payload.assessment else None

    if not existing:
        lesson_id = f"lesson-{uuid.uuid4().hex[:10]}"
        version_number = 1
        lesson_item = {
            "lesson_id": lesson_id,
            "course_id": payload.course_id,
            "week_id": payload.week_id,
            "day_id": payload.day_id,
            "title": payload.title.strip(),
            "description": payload.description.strip(),
            "status": ContentStatus.DRAFT.value,
            "current_draft_version": version_number,
            "published_version": None,
            "video": video_dict,
            "materials": materials_list,
            "assessment": assessment_dict,
            "publish_approved": False,
            "publish_approval_status": "none",
            "edit_suggestion": "",
            "updated_by": tutor["tutor_id"],
            "updated_at": now,
        }
    else:
        lesson_id = existing["lesson_id"]
        prev_status = existing.get("status", ContentStatus.DRAFT.value)
        prev_draft_version = int(existing.get("current_draft_version") or 1)
        published_version = existing.get("published_version")

        # Editing published content creates a new version rather than mutating active live content.
        if prev_status == ContentStatus.PUBLISHED.value or (
            published_version is not None and prev_draft_version == int(published_version)
        ):
            version_number = prev_draft_version + 1
        else:
            version_number = prev_draft_version

        prev_approval_status = existing.get("publish_approval_status", "none")
        next_approval_status = "changes_requested" if prev_approval_status == "changes_requested" else "none"

        lesson_item = {
            **existing,
            "title": payload.title.strip(),
            "description": payload.description.strip(),
            "status": ContentStatus.DRAFT.value,
            "current_draft_version": version_number,
            "video": video_dict,
            "materials": materials_list,
            "assessment": assessment_dict,
            "publish_approved": False,
            "publish_approval_status": next_approval_status,
            "updated_by": tutor["tutor_id"],
            "updated_at": now,
        }

    assignment = db.get_assignment_by_lesson(lesson_id)
    version_item = {
        "lesson_id": lesson_id,
        "version_number": version_number,
        "course_id": payload.course_id,
        "week_id": payload.week_id,
        "day_id": payload.day_id,
        "title": lesson_item["title"],
        "description": lesson_item["description"],
        "status": ContentStatus.DRAFT.value,
        "video": video_dict,
        "materials": materials_list,
        "assessment": assessment_dict,
        "assignment_snapshot": assignment,
        "created_by": tutor["tutor_id"],
        "created_at": now,
        "change_note": payload.change_note or f"Draft v{version_number} saved",
    }

    db.put_lesson(lesson_item)
    db.put_content_version(version_item)
    return lesson_item


def hydrate_lesson_urls(
    lesson: Dict[str, Any],
    assignment: Optional[Dict[str, Any]],
    storage: StorageService,
) -> Dict[str, Any]:
    """Attach secure CloudFront / presigned S3 playback and download URLs."""
    hydrated = dict(lesson)
    video = dict(hydrated.get("video") or {}) if hydrated.get("video") else None
    if video and video.get("s3_key"):
        video["playback_url"] = storage.get_delivery_url(video["s3_key"])
    hydrated["video"] = video

    materials = []
    for mat in hydrated.get("materials") or []:
        mat_copy = dict(mat)
        mat_copy["download_url"] = storage.get_delivery_url(mat_copy.get("s3_key"))
        materials.append(mat_copy)
    hydrated["materials"] = materials

    if assignment:
        assn_copy = dict(assignment)
        assn_copy["attachment_url"] = storage.get_delivery_url(assn_copy.get("attachment_s3_key"))
        hydrated["assignment"] = assn_copy
    else:
        hydrated["assignment"] = None
    return hydrated


def get_total_course_lessons_count(
    db: DatabaseService,
    course_id: str,
    weeks: Optional[List[Dict[str, Any]]] = None,
) -> int:
    """Compute total planned lesson/day slots for the entire course."""
    course = db.get_course(course_id) or {}
    duration_weeks = int(course.get("duration_weeks") or 0)
    week_list = weeks if weeks is not None else db.list_weeks(course_id)
    scheduled_days = sum(len(db.list_days(w["week_id"])) for w in week_list)
    return max(scheduled_days, duration_weeks * 5)


def build_student_curriculum(
    db: DatabaseService,
    storage: StorageService,
    course_id: str,
    student_id: str,
) -> Dict[str, Any]:
    """Build student-facing published curriculum with strict week/day sequential locking."""
    weeks = db.list_weeks(course_id)
    lessons = db.list_lessons_by_course(course_id)
    lesson_by_day = {lesson["day_id"]: lesson for lesson in lessons}

    progress_items = db.list_student_progress(student_id)
    progress_by_lesson = {p["lesson_id"]: p for p in progress_items}

    published_lesson_count = 0
    completed_lesson_count = 0
    previous_week_completed = True
    curriculum_weeks = []

    for week_index, week in enumerate(weeks):
        days = db.list_days(week["week_id"])
        published_days = []

        for day in days:
            lesson = lesson_by_day.get(day["day_id"])
            if not lesson:
                continue
            # Draft or unpublished content must NEVER appear in student APIs.
            pub_ver = lesson.get("published_version")
            if pub_ver is None or lesson.get("status") == ContentStatus.UNPUBLISHED.value:
                continue

            version_snapshot = db.get_content_version(lesson["lesson_id"], int(pub_ver))
            if not version_snapshot:
                continue
            published_days.append((day, lesson, version_snapshot))

        # Week 1 unlocks if it is the first week or explicitly unlocked; future weeks require prior week completion.
        week_unlocked = (
            bool(week.get("is_unlocked_by_default"))
            or (week_index == 0 and len(published_days) > 0)
            or (week_index > 0 and previous_week_completed and len(published_days) > 0)
        )

        # Publishing a future week must NOT automatically unlock it if prior week had no completed lessons.
        if week_index > 0 and not week.get("is_unlocked_by_default"):
            prev_week_days = curriculum_weeks[-1]["days"] if curriculum_weeks else []
            if not prev_week_days or not all(d["completed"] for d in prev_week_days):
                week_unlocked = False

        day_entries = []
        previous_day_completed = True
        for day_idx, (day, lesson, snapshot) in enumerate(published_days):
            published_lesson_count += 1
            prog = progress_by_lesson.get(lesson["lesson_id"], {})
            is_completed = bool(prog.get("lesson_completed", False))
            if is_completed:
                completed_lesson_count += 1

            day_unlocked = week_unlocked and (day_idx == 0 or previous_day_completed)
            previous_day_completed = is_completed

            if day_unlocked:
                assignment = snapshot.get("assignment_snapshot") or db.get_assignment_by_lesson(lesson["lesson_id"])
                hydrated = hydrate_lesson_urls(snapshot, assignment, storage)
                day_entries.append(
                    {
                        "day_id": day["day_id"],
                        "day_number": day["day_number"],
                        "title": day["title"],
                        "lesson_id": lesson["lesson_id"],
                        "unlocked": True,
                        "completed": is_completed,
                        "lock_reason": None,
                        "progress": prog,
                        "lesson": {
                            "lesson_id": lesson["lesson_id"],
                            "version_number": snapshot["version_number"],
                            "title": hydrated["title"],
                            "description": hydrated["description"],
                            "published_at": snapshot.get("published_at") or lesson.get("published_at"),
                            "published_by_name": snapshot.get("published_by_name") or lesson.get("published_by_name"),
                            "video": hydrated["video"],
                            "materials": hydrated["materials"],
                            "assessment": _strip_quiz_answers(hydrated.get("assessment")),
                            "assignment": hydrated["assignment"],
                        },
                    }
                )
            else:
                lock_reason = (
                    f"Complete Week {weeks[week_index - 1]['week_number']} lessons first"
                    if not week_unlocked and week_index > 0
                    else "Complete the previous day's lesson to unlock"
                )
                day_entries.append(
                    {
                        "day_id": day["day_id"],
                        "day_number": day["day_number"],
                        "title": day["title"],
                        "lesson_id": lesson["lesson_id"],
                        "unlocked": False,
                        "completed": is_completed,
                        "lock_reason": lock_reason,
                        "progress": prog,
                        "lesson": None,
                    }
                )

        previous_week_completed = len(day_entries) > 0 and all(d["completed"] for d in day_entries)
        curriculum_weeks.append(
            {
                "week_id": week["week_id"],
                "week_number": week["week_number"],
                "title": week["title"],
                "description": week.get("description", ""),
                "unlocked": week_unlocked,
                "days": day_entries,
            }
        )

    total_lesson_count = get_total_course_lessons_count(db, course_id, weeks)
    completion_percent = (
        round((completed_lesson_count / total_lesson_count) * 100)
        if total_lesson_count > 0
        else 0
    )
    return {
        "course_id": course_id,
        "total_lesson_count": total_lesson_count,
        "published_lesson_count": published_lesson_count,
        "completed_lesson_count": completed_lesson_count,
        "completion_percent": completion_percent,
        "weeks": curriculum_weeks,
    }


def _strip_quiz_answers(assessment: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    """Never send correct quiz answer indices to students."""
    if not assessment:
        return None
    sanitized_questions = [
        {
            "question_id": q["question_id"],
            "prompt": q["prompt"],
            "options": q["options"],
        }
        for q in assessment.get("questions", [])
    ]
    return {
        "title": assessment.get("title", ""),
        "passing_score": assessment.get("passing_score", 70),
        "questions": sanitized_questions,
    }
