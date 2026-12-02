"""Tutor identity, overview metrics, and assigned courses API."""

from fastapi import APIRouter, Depends

from app.dependencies import get_db, get_storage
from app.models.schemas import ContentStatus, TutorPermission, TutorProfileUpdate
from app.services.db_service import DatabaseService
from app.services.permissions import get_current_tutor, require_course_permission
from app.services.publishing_service import ensure_course_schedule, hydrate_lesson_urls
from app.services.storage_service import StorageService

router = APIRouter(prefix="/api/tutors", tags=["Tutors"])


@router.get("")
def list_tutors(db: DatabaseService = Depends(get_db)):
    """List configured tutors for the pre-Cognito tutor switcher."""
    tutors = db.list_tutors()
    result = []
    for tutor in tutors:
        assignments = db.list_assignments_for_tutor(tutor["tutor_id"])
        result.append(
            {
                **tutor,
                "assigned_course_ids": [a["course_id"] for a in assignments],
            }
        )
    return {"tutors": result}


@router.put("/me/profile")
def update_tutor_profile(
    payload: TutorProfileUpdate,
    tutor=Depends(get_current_tutor),
    db: DatabaseService = Depends(get_db),
):
    """Update individual tutor profile details and workspace settings."""
    updated = db.update_tutor(
        tutor["tutor_id"],
        {
            "name": payload.name.strip(),
            "email": payload.email.strip(),
            "specialty": payload.specialty.strip(),
            "settings": payload.settings,
        },
    )
    return {"tutor": updated}


@router.get("/me/overview")
def get_tutor_overview(
    tutor=Depends(get_current_tutor),
    db: DatabaseService = Depends(get_db),
):
    """Return tutor overview stats and assigned internship courses."""
    assignments = db.list_assignments_for_tutor(tutor["tutor_id"])
    assigned_courses = []
    draft_count = 0
    ready_count = 0
    published_count = 0
    unpublished_count = 0
    recent_submissions = []

    for assignment in assignments:
        course_id = assignment["course_id"]
        course = db.get_course(course_id)
        if not course:
            continue

        lessons = db.list_lessons_by_course(course_id)
        weeks = db.list_weeks(course_id)
        submissions = db.list_submissions_by_course(course_id)
        recent_submissions.extend(submissions[:5])

        c_draft = sum(1 for l in lessons if l.get("status") == ContentStatus.DRAFT.value)
        c_ready = sum(1 for l in lessons if l.get("status") == ContentStatus.READY_TO_PUBLISH.value)
        c_pub = sum(1 for l in lessons if l.get("status") == ContentStatus.PUBLISHED.value)
        c_unpub = sum(1 for l in lessons if l.get("status") == ContentStatus.UNPUBLISHED.value)

        draft_count += c_draft
        ready_count += c_ready
        published_count += c_pub
        unpublished_count += c_unpub

        assigned_courses.append(
            {
                **course,
                "permissions": assignment.get("permissions", []),
                "week_count": len(weeks),
                "lesson_counts": {
                    "draft": c_draft,
                    "ready_to_publish": c_ready,
                    "published": c_pub,
                    "unpublished": c_unpub,
                    "total": len(lessons),
                },
            }
        )

    recent_submissions.sort(key=lambda s: s.get("submitted_at", ""), reverse=True)

    return {
        "tutor": tutor,
        "stats": {
            "assigned_courses": len(assigned_courses),
            "drafts": draft_count,
            "ready_to_publish": ready_count,
            "published_lessons": published_count,
            "unpublished_lessons": unpublished_count,
            "pending_submissions": sum(1 for s in recent_submissions if s.get("status") == "submitted"),
        },
        "courses": assigned_courses,
        "recent_submissions": recent_submissions[:10],
    }


@router.get("/me/courses/{course_id}/curriculum")
def get_tutor_course_curriculum(
    course_id: str,
    tutor=Depends(get_current_tutor),
    db: DatabaseService = Depends(get_db),
    storage: StorageService = Depends(get_storage),
):
    """Return full curriculum tree (auto-populated from duration_weeks) for an assigned course."""
    require_course_permission(db, tutor["tutor_id"], course_id, TutorPermission.VIEW_COURSE)
    course = db.get_course(course_id)
    duration_weeks = int((course or {}).get("duration_weeks") or 4)
    weeks = ensure_course_schedule(db, course_id, duration_weeks, days_per_week=5)
    lessons = db.list_lessons_by_course(course_id)
    lesson_by_day = {lesson["day_id"]: lesson for lesson in lessons}
    assignments = db.list_assignments_by_course(course_id)
    assignment_by_lesson = {a["lesson_id"]: a for a in assignments}

    tree = []
    for week in weeks:
        days = db.list_days(week["week_id"])
        day_nodes = []
        has_lessons = False
        for day in days:
            lesson = lesson_by_day.get(day["day_id"])
            if lesson:
                has_lessons = True
                lesson = hydrate_lesson_urls(
                    lesson,
                    assignment_by_lesson.get(lesson["lesson_id"]),
                    storage,
                )
            day_nodes.append({**day, "lesson": lesson})
        if int(week.get("week_number", 0)) <= duration_weeks or has_lessons:
            tree.append({**week, "days": day_nodes})

    return {"course": course, "weeks": tree}
