"""Controlled publishing lifecycle APIs (validate, ready, publish, unpublish, versions)."""

import uuid
from typing import Any, Dict, List, Optional
from fastapi import APIRouter, Depends, Header, HTTPException, status
from pydantic import BaseModel, Field

from app.dependencies import get_cognito, get_db, get_storage
from app.models.schemas import (
    ContentStatus,
    PublishActionRequest,
    ReviewDecisionRequest,
    SuggestEditRequest,
    TutorPermission,
)
from app.services.cognito_service import CognitoService
from app.services.db_service import DatabaseService, utc_now_iso
from app.services.permissions import (
    DEFAULT_USER_SCOPES,
    TUTOR_PERMISSION_SCOPES,
    USER_PERMISSION_SCOPES,
    get_current_tutor,
    normalize_mobile_number,
    require_approver_access,
    require_course_permission,
    resolve_user_permissions,
)
from app.services.publishing_service import hydrate_lesson_urls, validate_lesson_for_publish
from app.services.storage_service import StorageService

router = APIRouter(tags=["Publishing"])
reviewer_router = APIRouter(
    prefix="/api/reviewer",
    dependencies=[Depends(require_approver_access)],
    tags=["Approvals"],
)


@router.get("/api/tutor/publishing/lessons/{lesson_id}/validate")
def validate_lesson(
    lesson_id: str,
    tutor=Depends(get_current_tutor),
    db: DatabaseService = Depends(get_db),
):
    """Run required-field validation checks for publishing readiness."""
    lesson = db.get_lesson(lesson_id)
    if not lesson:
        raise HTTPException(status_code=404, detail="Lesson not found.")
    require_course_permission(db, tutor["tutor_id"], lesson["course_id"], TutorPermission.VIEW_COURSE)
    assignment = db.get_assignment_by_lesson(lesson_id)
    return validate_lesson_for_publish(lesson, assignment)


@router.post("/api/tutor/publishing/lessons/{lesson_id}/ready")
def mark_ready_to_publish(
    lesson_id: str,
    tutor=Depends(get_current_tutor),
    db: DatabaseService = Depends(get_db),
    storage: StorageService = Depends(get_storage),
):
    """Validate, move lesson to Ready to Publish, and open a publish approval request."""
    lesson = db.get_lesson(lesson_id)
    if not lesson:
        raise HTTPException(status_code=404, detail="Lesson not found.")
    require_course_permission(
        db, tutor["tutor_id"], lesson["course_id"], TutorPermission.PUBLISH_LESSON
    )

    assignment = db.get_assignment_by_lesson(lesson_id)
    validation = validate_lesson_for_publish(lesson, assignment)
    if not validation.valid:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"message": "Lesson failed publishing validation.", "errors": validation.errors},
        )

    now = utc_now_iso()
    version_num = int(lesson.get("current_draft_version") or 1)
    updated = {
        **lesson,
        "status": ContentStatus.READY_TO_PUBLISH.value,
        "publish_approved": False,
        "publish_approval_status": "pending",
        "edit_suggestion": "",
        "publish_requested_by": tutor["tutor_id"],
        "publish_requested_by_name": tutor["name"],
        "publish_requested_at": now,
        "updated_by": tutor["tutor_id"],
        "updated_at": now,
    }
    db.put_lesson(updated)

    version_item = db.get_content_version(lesson_id, version_num)
    if version_item:
        version_item["status"] = ContentStatus.READY_TO_PUBLISH.value
        version_item["assignment_snapshot"] = assignment
        version_item["publish_approval_status"] = "pending"
        version_item["publish_requested_by_name"] = tutor["name"]
        version_item["publish_requested_at"] = now
        db.put_content_version(version_item)

    return {"lesson": hydrate_lesson_urls(updated, assignment, storage)}


@router.post("/api/tutor/publishing/lessons/{lesson_id}/publish")
def publish_lesson_to_student_portal(
    lesson_id: str,
    payload: PublishActionRequest | None = None,
    tutor=Depends(get_current_tutor),
    db: DatabaseService = Depends(get_db),
    storage: StorageService = Depends(get_storage),
):
    """Explicitly publish approved content to the Student Portal and record publisher/timestamp."""
    lesson = db.get_lesson(lesson_id)
    if not lesson:
        raise HTTPException(status_code=404, detail="Lesson not found.")
    require_course_permission(
        db, tutor["tutor_id"], lesson["course_id"], TutorPermission.PUBLISH_LESSON
    )

    assignment = db.get_assignment_by_lesson(lesson_id)
    validation = validate_lesson_for_publish(lesson, assignment)
    if not validation.valid:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={
                "message": "Cannot publish to Student Portal until all required fields are completed.",
                "errors": validation.errors,
            },
        )

    if not lesson.get("publish_approved"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Publish is locked until approved on the Publish Approvals page.",
        )

    now = utc_now_iso()
    version_num = int(lesson.get("current_draft_version") or 1)

    updated_lesson = {
        **lesson,
        "status": ContentStatus.PUBLISHED.value,
        "published_version": version_num,
        "published_by": tutor["tutor_id"],
        "published_by_name": tutor["name"],
        "published_at": now,
        "updated_by": tutor["tutor_id"],
        "updated_at": now,
    }
    db.put_lesson(updated_lesson)

    version_item = db.get_content_version(lesson_id, version_num) or {
        "lesson_id": lesson_id,
        "version_number": version_num,
        "course_id": lesson["course_id"],
        "week_id": lesson["week_id"],
        "day_id": lesson["day_id"],
        "title": lesson["title"],
        "description": lesson.get("description", ""),
        "video": lesson.get("video"),
        "materials": lesson.get("materials", []),
        "assessment": lesson.get("assessment"),
        "created_by": tutor["tutor_id"],
        "created_at": now,
    }
    version_item.update(
        {
            "status": ContentStatus.PUBLISHED.value,
            "assignment_snapshot": assignment,
            "published_by": tutor["tutor_id"],
            "published_by_name": tutor["name"],
            "published_at": now,
            "change_note": (payload.note if payload and payload.note else version_item.get("change_note", "")),
        }
    )
    db.put_content_version(version_item)

    return {"lesson": hydrate_lesson_urls(updated_lesson, assignment, storage)}


@router.post("/api/tutor/publishing/lessons/{lesson_id}/unpublish")
def unpublish_lesson(
    lesson_id: str,
    tutor=Depends(get_current_tutor),
    db: DatabaseService = Depends(get_db),
    storage: StorageService = Depends(get_storage),
):
    """Withdraw lesson from future student access while preserving progress & submissions."""
    lesson = db.get_lesson(lesson_id)
    if not lesson:
        raise HTTPException(status_code=404, detail="Lesson not found.")
    require_course_permission(
        db, tutor["tutor_id"], lesson["course_id"], TutorPermission.PUBLISH_LESSON
    )

    now = utc_now_iso()
    updated = {
        **lesson,
        "status": ContentStatus.UNPUBLISHED.value,
        "publish_approved": False,
        "publish_approval_status": "none",
        "unpublished_by": tutor["tutor_id"],
        "unpublished_at": now,
        "updated_by": tutor["tutor_id"],
        "updated_at": now,
    }
    db.put_lesson(updated)

    pub_ver = lesson.get("published_version")
    if pub_ver is not None:
        version_item = db.get_content_version(lesson_id, int(pub_ver))
        if version_item:
            version_item["status"] = ContentStatus.UNPUBLISHED.value
            version_item["unpublished_by"] = tutor["tutor_id"]
            version_item["unpublished_at"] = now
            db.put_content_version(version_item)

    assignment = db.get_assignment_by_lesson(lesson_id)
    return {"lesson": hydrate_lesson_urls(updated, assignment, storage)}


@router.get("/api/tutor/publishing/lessons/{lesson_id}/versions")
def list_lesson_versions(
    lesson_id: str,
    tutor=Depends(get_current_tutor),
    db: DatabaseService = Depends(get_db),
):
    """List full version audit history (who created/published/unpublished and when)."""
    lesson = db.get_lesson(lesson_id)
    if not lesson:
        raise HTTPException(status_code=404, detail="Lesson not found.")
    require_course_permission(db, tutor["tutor_id"], lesson["course_id"], TutorPermission.VIEW_COURSE)
    return {"versions": db.list_content_versions(lesson_id)}


@reviewer_router.get("/publishing/requests")
def list_publish_approval_requests(
    db: DatabaseService = Depends(get_db),
    storage: StorageService = Depends(get_storage),
):
    """List all Ready-to-Publish approval requests and recently reviewed lessons."""
    requests_list = []
    for course in db.list_courses():
        course_id = course["course_id"]
        lessons = db.list_lessons_by_course(course_id)
        if not lessons:
            continue
        weeks = {w["week_id"]: w for w in db.list_weeks(course_id)}
        days_by_id = {}
        for w_id in weeks:
            for d in db.list_days(w_id):
                days_by_id[d["day_id"]] = d
        assignments_by_lesson = {
            a["lesson_id"]: a for a in db.list_assignments_by_course(course_id)
        }

        for lesson in lessons:
            approval_status = lesson.get("publish_approval_status", "none")
            is_ready = lesson.get("status") == ContentStatus.READY_TO_PUBLISH.value
            if not is_ready and approval_status not in ("pending", "approved", "changes_requested"):
                continue
            effective_status = (
                "pending"
                if is_ready and approval_status in ("none", "", None)
                else approval_status
            )
            week = weeks.get(lesson.get("week_id"), {})
            day = days_by_id.get(lesson.get("day_id"), {})
            hydrated = hydrate_lesson_urls(
                lesson,
                assignments_by_lesson.get(lesson["lesson_id"]),
                storage,
            )
            hydrated["publish_approval_status"] = effective_status
            requests_list.append(
                {
                    "lesson_id": lesson["lesson_id"],
                    "course_id": course_id,
                    "course_title": course.get("title", course_id),
                    "week_number": week.get("week_number", 0),
                    "week_title": week.get("title", ""),
                    "day_number": day.get("day_number", 0),
                    "day_title": day.get("title", ""),
                    "approval_status": effective_status,
                    "lesson": hydrated,
                }
            )

    order_rank = {"pending": 0, "changes_requested": 1, "approved": 2}
    requests_list.sort(
        key=lambda item: (
            order_rank.get(item["approval_status"], 9),
            -(int(item["lesson"].get("current_draft_version") or 1)),
        )
    )
    pending_count = sum(1 for item in requests_list if item["approval_status"] == "pending")
    return {"requests": requests_list, "pending_count": pending_count}


@reviewer_router.post("/publishing/lessons/{lesson_id}/approve")
def approve_lesson_to_publish(
    lesson_id: str,
    payload: ReviewDecisionRequest | None = None,
    x_reviewer_name: str | None = Header(default="Curriculum Approver", alias="X-Reviewer-Name"),
    db: DatabaseService = Depends(get_db),
    storage: StorageService = Depends(get_storage),
):
    """Approve a Ready-to-Publish lesson, unlocking the tutor's Publish to Student Portal button."""
    lesson = db.get_lesson(lesson_id)
    if not lesson:
        raise HTTPException(status_code=404, detail="Lesson not found.")
    if lesson.get("status") != ContentStatus.READY_TO_PUBLISH.value:
        raise HTTPException(
            status_code=400,
            detail="Only lessons marked Ready to Publish can be approved.",
        )

    reviewer_name = (x_reviewer_name or "Curriculum Approver").strip()
    now = utc_now_iso()
    version_num = int(lesson.get("current_draft_version") or 1)
    updated = {
        **lesson,
        "publish_approved": True,
        "publish_approval_status": "approved",
        "edit_suggestion": "",
        "publish_reviewed_by": reviewer_name,
        "publish_reviewed_at": now,
        "approval_note": payload.note.strip() if payload and payload.note else "",
        "updated_at": now,
    }
    db.put_lesson(updated)

    version_item = db.get_content_version(lesson_id, version_num)
    if version_item:
        version_item["publish_approved"] = True
        version_item["publish_approval_status"] = "approved"
        version_item["publish_reviewed_by"] = reviewer_name
        version_item["publish_reviewed_at"] = now
        db.put_content_version(version_item)

    assignment = db.get_assignment_by_lesson(lesson_id)
    return {"lesson": hydrate_lesson_urls(updated, assignment, storage)}


@reviewer_router.post("/publishing/lessons/{lesson_id}/suggest-edit")
def suggest_edit_for_lesson(
    lesson_id: str,
    payload: SuggestEditRequest,
    x_reviewer_name: str | None = Header(default="Curriculum Approver", alias="X-Reviewer-Name"),
    db: DatabaseService = Depends(get_db),
    storage: StorageService = Depends(get_storage),
):
    """Return a Ready-to-Publish lesson back to Draft with edit feedback; keeps Publish locked."""
    lesson = db.get_lesson(lesson_id)
    if not lesson:
        raise HTTPException(status_code=404, detail="Lesson not found.")
    if lesson.get("status") != ContentStatus.READY_TO_PUBLISH.value:
        raise HTTPException(
            status_code=400,
            detail="Edit suggestions can only be sent for lessons marked Ready to Publish.",
        )

    reviewer_name = (x_reviewer_name or "Curriculum Approver").strip()
    suggestion_text = payload.suggestion.strip()
    now = utc_now_iso()
    version_num = int(lesson.get("current_draft_version") or 1)

    updated = {
        **lesson,
        "status": ContentStatus.DRAFT.value,
        "publish_approved": False,
        "publish_approval_status": "changes_requested",
        "edit_suggestion": suggestion_text,
        "publish_reviewed_by": reviewer_name,
        "publish_reviewed_at": now,
        "updated_at": now,
    }
    db.put_lesson(updated)

    version_item = db.get_content_version(lesson_id, version_num)
    if version_item:
        version_item["status"] = ContentStatus.DRAFT.value
        version_item["publish_approved"] = False
        version_item["publish_approval_status"] = "changes_requested"
        version_item["edit_suggestion"] = suggestion_text
        version_item["publish_reviewed_by"] = reviewer_name
        version_item["publish_reviewed_at"] = now
        db.put_content_version(version_item)

    assignment = db.get_assignment_by_lesson(lesson_id)
    return {"lesson": hydrate_lesson_urls(updated, assignment, storage)}


@reviewer_router.get("/applications")
def list_student_applications_for_approval(db: DatabaseService = Depends(get_db)):
    """List all student internship applications for review on the Approvals page."""
    courses_by_id = {c["course_id"]: c for c in db.list_courses()}
    apps = db.list_all_applications()
    enriched = []
    for a in apps:
        course = courses_by_id.get(a.get("course_id"), {})
        enriched.append(
            {
                **a,
                "course_title": course.get("title", a.get("course_id", "")),
                "course_category": course.get("category", ""),
            }
        )
    order_rank = {"pending": 0, "rejected": 1, "approved": 2, "enrolled": 3}
    enriched.sort(
        key=lambda item: (order_rank.get(item.get("status"), 9),),
    )
    pending_count = sum(1 for item in enriched if item.get("status") == "pending")
    return {"applications": enriched, "pending_count": pending_count}


@reviewer_router.post("/applications/{application_id}/approve")
def approve_student_application(
    application_id: str,
    payload: ReviewDecisionRequest | None = None,
    x_reviewer_name: str | None = Header(default="Curriculum Approver", alias="X-Reviewer-Name"),
    db: DatabaseService = Depends(get_db),
):
    """Approve a student's internship application, unlocking course access."""
    app_item = db.get_application(application_id)
    if not app_item:
        raise HTTPException(status_code=404, detail="Application not found.")

    now = utc_now_iso()
    reviewer_name = (x_reviewer_name or "Curriculum Approver").strip()
    updated = {
        **app_item,
        "status": "approved",
        "reviewed_by": reviewer_name,
        "reviewed_at": now,
        "review_note": payload.note.strip() if payload and payload.note else "",
    }
    db.put_application(updated)
    return {"application": updated}


@reviewer_router.post("/applications/{application_id}/reject")
def reject_student_application(
    application_id: str,
    payload: ReviewDecisionRequest | None = None,
    x_reviewer_name: str | None = Header(default="Curriculum Approver", alias="X-Reviewer-Name"),
    db: DatabaseService = Depends(get_db),
):
    """Reject a student's internship application; course remains locked."""
    app_item = db.get_application(application_id)
    if not app_item:
        raise HTTPException(status_code=404, detail="Application not found.")

    now = utc_now_iso()
    reviewer_name = (x_reviewer_name or "Curriculum Approver").strip()
    updated = {
        **app_item,
        "status": "rejected",
        "reviewed_by": reviewer_name,
        "reviewed_at": now,
        "review_note": payload.note.strip() if payload and payload.note else "Application declined.",
    }
    db.put_application(updated)
    return {"application": updated}


# ----------------------------------------------------------------------
# Reviewer Portal Access Approvals (Cognito-verified user registrations)
# ----------------------------------------------------------------------
@reviewer_router.get("/users")
def list_portal_users_for_approval(db: DatabaseService = Depends(get_db)):
    """List verified-signup portal users awaiting Reviewer portal access approval."""
    users = [
        u for u in db.list_portal_users()
        if u.get("auth_provider", "cognito") in ("cognito", "google")
    ]
    order_rank = {"pending": 0, "rejected": 1, "approved": 2}
    users.sort(key=lambda u: order_rank.get(u.get("portal_access_status", "pending"), 9))
    pending_count = sum(1 for u in users if u.get("portal_access_status") == "pending")
    return {"users": users, "pending_count": pending_count}


@reviewer_router.post("/users/{user_id}/approve")
def approve_portal_user_access(
    user_id: str,
    payload: ReviewDecisionRequest | None = None,
    x_reviewer_name: str | None = Header(default="Curriculum Approver", alias="X-Reviewer-Name"),
    db: DatabaseService = Depends(get_db),
):
    """Approve a Cognito-verified user's access to enroll in internships on the Student Portal."""
    user_item = db.get_portal_user_by_id(user_id)
    if not user_item:
        raise HTTPException(status_code=404, detail="Registered user not found.")

    reviewer_name = (x_reviewer_name or "Curriculum Approver").strip()
    existing_perms = user_item.get("permissions")
    updated = {
        **user_item,
        "portal_access_status": "approved",
        "permissions": (
            existing_perms
            if isinstance(existing_perms, list) and existing_perms
            else list(DEFAULT_USER_SCOPES)
        ),
        "block_reason": "",
        "reviewed_by": reviewer_name,
        "reviewed_at": utc_now_iso(),
        "review_note": payload.note.strip() if payload and payload.note else "",
    }
    db.put_portal_user(updated)
    return {"user": updated}


@reviewer_router.post("/users/{user_id}/reject")
def reject_portal_user_access(
    user_id: str,
    payload: ReviewDecisionRequest | None = None,
    x_reviewer_name: str | None = Header(default="Curriculum Approver", alias="X-Reviewer-Name"),
    db: DatabaseService = Depends(get_db),
):
    """Decline a registered user's access to the internship portal."""
    user_item = db.get_portal_user_by_id(user_id)
    if not user_item:
        raise HTTPException(status_code=404, detail="Registered user not found.")

    reviewer_name = (x_reviewer_name or "Curriculum Approver").strip()
    updated = {
        **user_item,
        "portal_access_status": "rejected",
        "reviewed_by": reviewer_name,
        "reviewed_at": utc_now_iso(),
        "review_note": payload.note.strip() if payload and payload.note else "Portal access declined.",
    }
    db.put_portal_user(updated)
    return {"user": updated}


# ----------------------------------------------------------------------
# Reviewer Permission Manager (User Scopes, Tutor Scopes & Blocking)
# ----------------------------------------------------------------------
class UserPermissionsUpdateRequest(BaseModel):
    permissions: List[str] = Field(default_factory=list)


class UserBlockRequest(BaseModel):
    reason: str = ""


class TutorRegisterRequest(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    email: str = Field(min_length=3)
    password: str = Field(min_length=8)
    mobile_number: str = ""
    specialty: str = ""
    course_ids: List[str] = Field(default_factory=list)
    permissions: List[str] = Field(default_factory=lambda: [p.value for p in TutorPermission])


class TutorPermissionsUpdateRequest(BaseModel):
    active: Optional[bool] = None
    course_id: Optional[str] = None
    permissions: Optional[List[str]] = None
    remove_course: bool = False


@reviewer_router.post("/tutors", status_code=status.HTTP_201_CREATED)
def register_new_tutor(
    payload: TutorRegisterRequest,
    x_reviewer_name: str | None = Header(default="Curriculum Approver", alias="X-Reviewer-Name"),
    db: DatabaseService = Depends(get_db),
    cognito: CognitoService = Depends(get_cognito),
):
    """Create a new Tutor account in AWS Cognito and save profile + course scopes in DynamoDB."""
    clean_name = payload.name.strip()
    if len(clean_name) < 2:
        raise HTTPException(status_code=400, detail="Tutor name must be at least 2 characters.")

    normalized_email = payload.email.strip().lower()
    if "@" not in normalized_email:
        raise HTTPException(status_code=400, detail="Enter a valid tutor email address.")

    if db.get_tutor_by_email(normalized_email):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A tutor account with this email already exists.",
        )

    clean_mobile = (
        normalize_mobile_number(payload.mobile_number)
        if payload.mobile_number.strip()
        else ""
    )
    valid_perms = [p.value for p in TutorPermission]
    invalid_perms = [p for p in payload.permissions if p not in valid_perms]
    if invalid_perms:
        raise HTTPException(
            status_code=400,
            detail=f"Unknown tutor permission scopes: {', '.join(invalid_perms)}",
        )
    deduped_perms = [p for p in valid_perms if p in payload.permissions] or [TutorPermission.VIEW_COURSE.value]

    prov = cognito.provision_tutor_user(
        normalized_email,
        payload.password,
        clean_name,
        clean_mobile,
    )

    now = utc_now_iso()
    reviewer_name = (x_reviewer_name or "Curriculum Approver").strip()
    tutor_id = f"tutor-{uuid.uuid4().hex[:8]}"
    tutor_record = {
        "tutor_id": tutor_id,
        "name": clean_name,
        "email": normalized_email,
        "mobile_number": clean_mobile,
        "specialty": payload.specialty.strip() or "Internship Mentor",
        "active": True,
        "auth_provider": "cognito",
        "cognito_sub": prov.get("user_sub", normalized_email),
        "email_verified": bool(prov.get("user_confirmed", False)),
        "created_by": reviewer_name,
        "created_at": now,
        "updated_at": now,
    }
    db.put_tutor(tutor_record)

    courses = {c["course_id"]: c for c in db.list_courses()}
    assigned = []
    for cid in payload.course_ids:
        if cid in courses:
            db.put_tutor_assignment(cid, tutor_id, deduped_perms)
            assigned.append(
                {
                    "course_id": cid,
                    "course_title": courses[cid].get("title", cid),
                    "permissions": deduped_perms,
                }
            )

    confirmed = bool(prov.get("user_confirmed", False))
    msg = (
        f"Tutor {clean_name} created in Cognito and ready to sign in via Tutor Login."
        if confirmed
        else (
            f"Tutor {clean_name} created! An email OTP code was sent to {normalized_email} "
            "to confirm the Cognito account before first sign-in."
        )
    )
    return {
        "tutor": {
            **tutor_record,
            "course_assignments": assigned,
        },
        "email_confirmed": confirmed,
        "provision_mode": prov.get("provision_mode", "otp"),
        "message": msg,
    }


@reviewer_router.get("/permissions")
def get_permission_manager_dashboard(db: DatabaseService = Depends(get_db)):
    """Return user scopes, tutor course scopes, courses, and portal access summary for the Permission Manager."""
    portal_users = [
        u for u in db.list_portal_users()
        if u.get("auth_provider", "cognito") in ("cognito", "google")
    ]
    courses = db.list_courses()
    course_map = {c["course_id"]: c for c in courses}
    all_apps = db.list_all_applications()

    enriched_users = []
    for user in portal_users:
        uid = user.get("user_id", "")
        approved_courses = sum(
            1 for a in all_apps if a.get("student_id") == uid and a.get("status") == "approved"
        )
        enriched_users.append(
            {
                **user,
                "permissions": resolve_user_permissions(user),
                "approved_courses": approved_courses,
            }
        )

    tutors = db.list_tutors()
    enriched_tutors = []
    valid_tutor_perms = [p.value for p in TutorPermission]
    for tutor in tutors:
        assignments = db.list_assignments_for_tutor(tutor["tutor_id"])
        enriched_assignments = []
        for a in assignments:
            c = course_map.get(a["course_id"], {})
            enriched_assignments.append(
                {
                    "course_id": a["course_id"],
                    "course_title": c.get("title", a["course_id"]),
                    "permissions": [p for p in (a.get("permissions") or []) if p in valid_tutor_perms],
                }
            )
        enriched_tutors.append(
            {
                **tutor,
                "active": bool(tutor.get("active", True)),
                "course_assignments": enriched_assignments,
            }
        )

    approved_count = sum(1 for u in enriched_users if u.get("portal_access_status") == "approved")
    blocked_count = sum(1 for u in enriched_users if u.get("portal_access_status") == "blocked")
    pending_count = sum(1 for u in enriched_users if u.get("portal_access_status", "pending") == "pending")
    active_tutors = sum(1 for t in enriched_tutors if t["active"])

    return {
        "summary": {
            "total_users": len(enriched_users),
            "approved_users": approved_count,
            "pending_users": pending_count,
            "blocked_users": blocked_count,
            "total_tutors": len(enriched_tutors),
            "active_tutors": active_tutors,
            "inactive_tutors": len(enriched_tutors) - active_tutors,
        },
        "user_scopes": USER_PERMISSION_SCOPES,
        "tutor_scopes": TUTOR_PERMISSION_SCOPES,
        "users": enriched_users,
        "tutors": enriched_tutors,
        "courses": courses,
    }


@reviewer_router.put("/users/{user_id}/permissions")
def update_portal_user_permissions(
    user_id: str,
    payload: UserPermissionsUpdateRequest,
    x_reviewer_name: str | None = Header(default="Curriculum Approver", alias="X-Reviewer-Name"),
    db: DatabaseService = Depends(get_db),
):
    """Update allowed learner scopes for a registered user."""
    user_item = db.get_portal_user_by_id(user_id)
    if not user_item:
        raise HTTPException(status_code=404, detail="Registered user not found.")

    invalid = [p for p in payload.permissions if p not in DEFAULT_USER_SCOPES]
    if invalid:
        raise HTTPException(
            status_code=400,
            detail=f"Unknown user permission scopes: {', '.join(invalid)}",
        )
    deduped = [p for p in DEFAULT_USER_SCOPES if p in payload.permissions]
    reviewer_name = (x_reviewer_name or "Curriculum Approver").strip()
    updated = {
        **user_item,
        "permissions": deduped,
        "permissions_updated_by": reviewer_name,
        "permissions_updated_at": utc_now_iso(),
    }
    db.put_portal_user(updated)
    return {"user": {**updated, "permissions": resolve_user_permissions(updated)}}


@reviewer_router.post("/users/{user_id}/block")
def block_portal_user(
    user_id: str,
    payload: UserBlockRequest | None = None,
    x_reviewer_name: str | None = Header(default="Curriculum Approver", alias="X-Reviewer-Name"),
    db: DatabaseService = Depends(get_db),
):
    """Immediately block a portal user from accessing courses, submissions, or signing in."""
    user_item = db.get_portal_user_by_id(user_id)
    if not user_item:
        raise HTTPException(status_code=404, detail="Registered user not found.")

    reviewer_name = (x_reviewer_name or "Curriculum Approver").strip()
    now = utc_now_iso()
    prior_status = user_item.get("portal_access_status", "pending")
    reason = (payload.reason.strip() if payload and payload.reason else "") or "Blocked by Permission Manager."
    updated = {
        **user_item,
        "pre_block_status": user_item.get("pre_block_status") or (prior_status if prior_status != "blocked" else "approved"),
        "portal_access_status": "blocked",
        "block_reason": reason,
        "blocked_by": reviewer_name,
        "blocked_at": now,
        "reviewed_by": reviewer_name,
        "reviewed_at": now,
    }
    db.put_portal_user(updated)
    return {"user": {**updated, "permissions": []}}


@reviewer_router.post("/users/{user_id}/unblock")
def unblock_portal_user(
    user_id: str,
    payload: ReviewDecisionRequest | None = None,
    x_reviewer_name: str | None = Header(default="Curriculum Approver", alias="X-Reviewer-Name"),
    db: DatabaseService = Depends(get_db),
):
    """Restore a blocked user's portal access and previous scopes."""
    user_item = db.get_portal_user_by_id(user_id)
    if not user_item:
        raise HTTPException(status_code=404, detail="Registered user not found.")

    reviewer_name = (x_reviewer_name or "Curriculum Approver").strip()
    now = utc_now_iso()
    restored_status = user_item.get("pre_block_status") or "approved"
    if restored_status == "blocked":
        restored_status = "approved"
    existing_perms = user_item.get("permissions")
    updated = {
        **user_item,
        "portal_access_status": restored_status,
        "permissions": (
            existing_perms
            if isinstance(existing_perms, list) and existing_perms
            else (list(DEFAULT_USER_SCOPES) if restored_status == "approved" else [])
        ),
        "block_reason": "",
        "unblocked_by": reviewer_name,
        "unblocked_at": now,
        "reviewed_by": reviewer_name,
        "reviewed_at": now,
        "review_note": payload.note.strip() if payload and payload.note else "Access restored.",
    }
    db.put_portal_user(updated)
    return {"user": {**updated, "permissions": resolve_user_permissions(updated)}}


@reviewer_router.put("/tutors/{tutor_id}/permissions")
def update_tutor_permissions(
    tutor_id: str,
    payload: TutorPermissionsUpdateRequest,
    db: DatabaseService = Depends(get_db),
):
    """Activate/block a tutor and update course-level tutor permission scopes."""
    tutor = db.get_tutor(tutor_id)
    if not tutor:
        raise HTTPException(status_code=404, detail="Tutor not found.")

    if payload.active is not None:
        tutor = db.update_tutor(tutor_id, {"active": bool(payload.active)}) or tutor

    if payload.course_id:
        course = db.get_course(payload.course_id)
        if not course:
            raise HTTPException(status_code=404, detail="Course not found.")
        if payload.remove_course:
            db.delete_tutor_assignment(payload.course_id, tutor_id)
        else:
            valid_perms = [p.value for p in TutorPermission]
            requested = payload.permissions if payload.permissions is not None else [TutorPermission.VIEW_COURSE.value]
            invalid = [p for p in requested if p not in valid_perms]
            if invalid:
                raise HTTPException(
                    status_code=400,
                    detail=f"Unknown tutor permission scopes: {', '.join(invalid)}",
                )
            deduped = [p for p in valid_perms if p in requested]
            db.put_tutor_assignment(payload.course_id, tutor_id, deduped)

    courses = {c["course_id"]: c for c in db.list_courses()}
    assignments = db.list_assignments_for_tutor(tutor_id)
    return {
        "tutor": {
            **tutor,
            "active": bool(tutor.get("active", True)),
            "course_assignments": [
                {
                    "course_id": a["course_id"],
                    "course_title": courses.get(a["course_id"], {}).get("title", a["course_id"]),
                    "permissions": a.get("permissions", []),
                }
                for a in assignments
            ],
        }
    }


@reviewer_router.delete("/users/{user_id}")
def remove_portal_user(
    user_id: str,
    db: DatabaseService = Depends(get_db),
    cognito: CognitoService = Depends(get_cognito),
):
    """Permanently remove a registered student/learner from the portal (and Cognito when IAM-enabled)."""
    user_item = db.get_portal_user_by_id(user_id)
    if not user_item:
        raise HTTPException(status_code=404, detail="Registered user not found.")

    email = (user_item.get("email") or "").strip().lower()
    name = user_item.get("name") or email or user_id
    db.delete_portal_user(user_id, email)
    cognito.delete_user(email)
    return {
        "deleted": True,
        "user_id": user_id,
        "email": email,
        "message": f"Removed student {name} from the portal.",
    }


@reviewer_router.delete("/tutors/{tutor_id}")
def remove_tutor(
    tutor_id: str,
    db: DatabaseService = Depends(get_db),
    cognito: CognitoService = Depends(get_cognito),
):
    """Permanently remove a tutor, clear all course assignments, and clean up Cognito if enabled."""
    tutor = db.get_tutor(tutor_id)
    if not tutor:
        raise HTTPException(status_code=404, detail="Tutor not found.")

    email = (tutor.get("email") or "").strip().lower()
    name = tutor.get("name") or email or tutor_id
    for assignment in db.list_assignments_for_tutor(tutor_id):
        db.delete_tutor_assignment(assignment["course_id"], tutor_id)
    db.delete_tutor(tutor_id)
    cognito.delete_user(email)
    return {
        "deleted": True,
        "tutor_id": tutor_id,
        "email": email,
        "message": f"Removed tutor {name} and cleared their course assignments.",
    }


router.include_router(reviewer_router)
