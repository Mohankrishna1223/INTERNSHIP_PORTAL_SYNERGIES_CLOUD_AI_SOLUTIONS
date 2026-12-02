"""Course catalog and tutor week/day curriculum management APIs."""

from fastapi import APIRouter, Depends, HTTPException, status

from app.dependencies import get_db
from app.models.schemas import (
    ContentStatus,
    CourseScheduleUpdate,
    DayCreate,
    TutorPermission,
    WeekCreate,
)
from app.services.db_service import DatabaseService
from app.services.permissions import get_current_tutor, require_course_permission
from app.services.publishing_service import ensure_course_schedule

router = APIRouter(prefix="/api/courses", tags=["Courses"])


@router.get("")
def list_courses(db: DatabaseService = Depends(get_db)):
    """List public internship courses with published lesson counts only."""
    courses = db.list_courses()
    tutors_by_id = {t["tutor_id"]: t for t in db.list_tutors()}
    result = []

    for course in courses:
        lessons = db.list_lessons_by_course(course["course_id"])
        published_lessons = [
            lesson
            for lesson in lessons
            if lesson.get("published_version") is not None
            and lesson.get("status") != ContentStatus.UNPUBLISHED.value
        ]
        published_count = len(published_lessons)
        latest_published_at = max(
            (lesson.get("published_at") or "" for lesson in published_lessons),
            default="",
        )
        assignments = db.list_tutors_for_course(course["course_id"])
        assigned_tutors = [
            {
                "tutor_id": a["tutor_id"],
                "name": tutors_by_id.get(a["tutor_id"], {}).get("name", a["tutor_id"]),
            }
            for a in assignments
        ]
        result.append(
            {
                **course,
                "published_lesson_count": published_count,
                "is_live": published_count > 0,
                "latest_published_at": latest_published_at,
                "assigned_tutors": assigned_tutors,
            }
        )

    # Priority order: live courses first, newest published first, then upcoming
    live_courses = sorted(
        [c for c in result if c["is_live"]],
        key=lambda c: (c["latest_published_at"], c["published_lesson_count"]),
        reverse=True,
    )
    upcoming_courses = sorted(
        [c for c in result if not c["is_live"]],
        key=lambda c: c.get("title", ""),
    )
    return {"courses": [*live_courses, *upcoming_courses]}


@router.post("/{course_id}/weeks", status_code=status.HTTP_201_CREATED)
def create_course_week(
    course_id: str,
    payload: WeekCreate,
    tutor=Depends(get_current_tutor),
    db: DatabaseService = Depends(get_db),
):
    """Create a week in an assigned course (enforces course-level permission)."""
    require_course_permission(db, tutor["tutor_id"], course_id, TutorPermission.EDIT_LESSON)
    course = db.get_course(course_id)
    if not course:
        raise HTTPException(status_code=404, detail="Course not found.")

    existing = db.list_weeks(course_id)
    if any(w["week_number"] == payload.week_number for w in existing):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Week {payload.week_number} already exists in course '{course_id}'.",
        )

    week = db.create_week(course_id, payload.model_dump())
    return {"week": week}


@router.post("/{course_id}/weeks/{week_id}/days", status_code=status.HTTP_201_CREATED)
def create_course_day(
    course_id: str,
    week_id: str,
    payload: DayCreate,
    tutor=Depends(get_current_tutor),
    db: DatabaseService = Depends(get_db),
):
    """Create a day inside a course week (enforces course-level permission)."""
    require_course_permission(db, tutor["tutor_id"], course_id, TutorPermission.EDIT_LESSON)
    week = db.get_week(course_id, week_id)
    if not week:
        raise HTTPException(status_code=404, detail="Week not found in this course.")

    existing = db.list_days(week_id)
    if any(d["day_number"] == payload.day_number for d in existing):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Day {payload.day_number} already exists in week '{week_id}'.",
        )

    day = db.create_day(course_id, week_id, payload.model_dump())
    return {"day": day}


@router.put("/{course_id}/schedule")
def update_course_schedule(
    course_id: str,
    payload: CourseScheduleUpdate,
    tutor=Depends(get_current_tutor),
    db: DatabaseService = Depends(get_db),
):
    """Set internship week count (duration_weeks) and auto-generate Week 1..N / Day 1..K slots."""
    require_course_permission(db, tutor["tutor_id"], course_id, TutorPermission.EDIT_LESSON)
    updated_course = db.update_course_duration_weeks(course_id, payload.duration_weeks)
    if not updated_course:
        raise HTTPException(status_code=404, detail="Course not found.")
    weeks = ensure_course_schedule(
        db, course_id, payload.duration_weeks, days_per_week=payload.days_per_week
    )
    return {"course": updated_course, "weeks_count": len(weeks)}
