"""Integration tests for course-level permissions, publishing lifecycle, versioning, and unlocking."""

from copy import deepcopy
from typing import Any, Dict, List, Optional
import uuid

from fastapi import HTTPException, status
import httpx
import pytest
import pytest_asyncio

from app.config import get_settings
from app.dependencies import get_cognito, get_db, get_google_auth, get_storage
from app.main import app
from app.services.db_service import utc_now_iso

APPROVER_HEADERS: Dict[str, str] = {}


class InMemoryDB:
    """In-memory test double matching DatabaseService methods for isolated unit testing."""

    def __init__(self):
        self.tutors = {
            "tutor-a": {
                "tutor_id": "tutor-a",
                "name": "Tutor A — Dr. Aarav Sharma",
                "email": "tutor.a@synergiescloud.ai",
                "specialty": "Generative AI & Agentic AI",
                "active": True,
            },
            "tutor-b": {
                "tutor_id": "tutor-b",
                "name": "Tutor B — Priya Nair",
                "email": "tutor.b@synergiescloud.ai",
                "specialty": "Python & Data Science",
                "active": True,
            },
        }
        self.courses = {
            "course-genai": {
                "course_id": "course-genai",
                "title": "Generative AI Engineering Internship",
                "slug": "generative-ai",
                "category": "Generative AI",
                "description": "Build LLM apps",
                "duration_weeks": 4,
                "level": "Intermediate",
            },
            "course-python": {
                "course_id": "course-python",
                "title": "Python Backend & Automation Internship",
                "slug": "python",
                "category": "Python",
                "description": "Master Python",
                "duration_weeks": 4,
                "level": "Beginner",
            },
        }
        perms = [
            "view",
            "upload_video",
            "create_assignment",
            "edit_lesson",
            "publish_lesson",
            "view_progress",
        ]
        self.tutor_assignments = [
            {"course_id": "course-genai", "tutor_id": "tutor-a", "permissions": perms},
            {"course_id": "course-python", "tutor_id": "tutor-b", "permissions": perms},
        ]
        self.weeks: Dict[str, List[Dict[str, Any]]] = {}
        self.days: Dict[str, List[Dict[str, Any]]] = {}
        self.lessons: Dict[str, Dict[str, Any]] = {}
        self.versions: Dict[str, Dict[int, Dict[str, Any]]] = {}
        self.assignments: Dict[str, Dict[str, Any]] = {}
        self.progress: Dict[tuple, Dict[str, Any]] = {}
        self.submissions: Dict[str, Dict[str, Any]] = {}
        self.applications: List[Dict[str, Any]] = []

    def list_tutors(self):
        return deepcopy(list(self.tutors.values()))

    def get_tutor(self, tutor_id: str):
        return deepcopy(self.tutors.get(tutor_id))

    def get_tutor_by_email(self, email: str):
        target = (email or "").strip().lower()
        for t in self.tutors.values():
            if (t.get("email") or "").strip().lower() == target:
                return deepcopy(t)
        return None

    def put_tutor(self, tutor_item: Dict[str, Any]):
        self.tutors[tutor_item["tutor_id"]] = deepcopy(tutor_item)
        return deepcopy(tutor_item)

    def update_tutor(self, tutor_id: str, updates: Dict[str, Any]):
        if tutor_id not in self.tutors:
            return None
        self.tutors[tutor_id] = {**self.tutors[tutor_id], **updates, "tutor_id": tutor_id}
        return deepcopy(self.tutors[tutor_id])

    def delete_tutor(self, tutor_id: str):
        self.tutors.pop(tutor_id, None)

    def get_tutor_assignment(self, course_id: str, tutor_id: str):
        for item in self.tutor_assignments:
            if item["course_id"] == course_id and item["tutor_id"] == tutor_id:
                return deepcopy(item)
        return None

    def list_assignments_for_tutor(self, tutor_id: str):
        return deepcopy([a for a in self.tutor_assignments if a["tutor_id"] == tutor_id])

    def list_tutors_for_course(self, course_id: str):
        return deepcopy([a for a in self.tutor_assignments if a["course_id"] == course_id])

    def put_tutor_assignment(self, course_id: str, tutor_id: str, permissions: List[str]):
        for idx, item in enumerate(self.tutor_assignments):
            if item["course_id"] == course_id and item["tutor_id"] == tutor_id:
                self.tutor_assignments[idx] = {
                    "course_id": course_id,
                    "tutor_id": tutor_id,
                    "permissions": list(permissions),
                }
                return deepcopy(self.tutor_assignments[idx])
        rec = {"course_id": course_id, "tutor_id": tutor_id, "permissions": list(permissions)}
        self.tutor_assignments.append(rec)
        return deepcopy(rec)

    def delete_tutor_assignment(self, course_id: str, tutor_id: str):
        self.tutor_assignments = [
            item
            for item in self.tutor_assignments
            if not (item["course_id"] == course_id and item["tutor_id"] == tutor_id)
        ]

    def list_courses(self):
        return deepcopy(list(self.courses.values()))

    def get_course(self, course_id: str):
        return deepcopy(self.courses.get(course_id))

    def update_course_duration_weeks(self, course_id: str, duration_weeks: int):
        course = self.courses.get(course_id)
        if not course:
            return None
        course["duration_weeks"] = int(duration_weeks)
        return deepcopy(course)

    def list_weeks(self, course_id: str):
        return sorted(deepcopy(self.weeks.get(course_id, [])), key=lambda w: w["week_number"])

    def get_week(self, course_id: str, week_id: str):
        for w in self.weeks.get(course_id, []):
            if w["week_id"] == week_id:
                return deepcopy(w)
        return None

    def create_week(self, course_id: str, data: Dict[str, Any]):
        item = {
            "course_id": course_id,
            "week_id": f"week-{uuid.uuid4().hex[:8]}",
            "week_number": data["week_number"],
            "title": data["title"],
            "description": data.get("description", ""),
            "is_unlocked_by_default": bool(data.get("is_unlocked_by_default", False)),
            "created_at": utc_now_iso(),
        }
        self.weeks.setdefault(course_id, []).append(item)
        return deepcopy(item)

    def list_days(self, week_id: str):
        return sorted(deepcopy(self.days.get(week_id, [])), key=lambda d: d["day_number"])

    def get_day(self, week_id: str, day_id: str):
        for d in self.days.get(week_id, []):
            if d["day_id"] == day_id:
                return deepcopy(d)
        return None

    def create_day(self, course_id: str, week_id: str, data: Dict[str, Any]):
        item = {
            "week_id": week_id,
            "day_id": f"day-{uuid.uuid4().hex[:8]}",
            "course_id": course_id,
            "day_number": data["day_number"],
            "title": data["title"],
            "created_at": utc_now_iso(),
        }
        self.days.setdefault(week_id, []).append(item)
        return deepcopy(item)

    def get_lesson(self, lesson_id: str):
        return deepcopy(self.lessons.get(lesson_id))

    def list_lessons_by_course(self, course_id: str):
        return deepcopy([l for l in self.lessons.values() if l["course_id"] == course_id])

    def put_lesson(self, lesson_item: Dict[str, Any]):
        self.lessons[lesson_item["lesson_id"]] = deepcopy(lesson_item)
        return deepcopy(lesson_item)

    def put_content_version(self, version_item: Dict[str, Any]):
        self.versions.setdefault(version_item["lesson_id"], {})[
            int(version_item["version_number"])
        ] = deepcopy(version_item)
        return deepcopy(version_item)

    def get_content_version(self, lesson_id: str, version_number: int):
        return deepcopy(self.versions.get(lesson_id, {}).get(int(version_number)))

    def list_content_versions(self, lesson_id: str):
        items = list(self.versions.get(lesson_id, {}).values())
        return deepcopy(sorted(items, key=lambda v: v["version_number"], reverse=True))

    def get_assignment(self, assignment_id: str):
        return deepcopy(self.assignments.get(assignment_id))

    def get_assignment_by_lesson(self, lesson_id: str):
        for a in self.assignments.values():
            if a["lesson_id"] == lesson_id:
                return deepcopy(a)
        return None

    def list_assignments_by_course(self, course_id: str):
        return deepcopy([a for a in self.assignments.values() if a["course_id"] == course_id])

    def put_assignment(self, item: Dict[str, Any]):
        self.assignments[item["assignment_id"]] = deepcopy(item)
        return deepcopy(item)

    def get_student_progress(self, student_id: str, lesson_id: str):
        return deepcopy(self.progress.get((student_id, lesson_id)))

    def list_student_progress(self, student_id: str):
        return deepcopy([v for (sid, _), v in self.progress.items() if sid == student_id])

    def list_course_progress(self, course_id: str):
        return deepcopy([v for v in self.progress.values() if v["course_id"] == course_id])

    def put_student_progress(self, item: Dict[str, Any]):
        self.progress[(item["student_id"], item["lesson_id"])] = deepcopy(item)
        return deepcopy(item)

    def get_submission(self, submission_id: str):
        return deepcopy(self.submissions.get(submission_id))

    def put_submission(self, item: Dict[str, Any]):
        self.submissions[item["submission_id"]] = deepcopy(item)
        return deepcopy(item)

    def delete_submission(self, submission_id: str):
        self.submissions.pop(submission_id, None)

    def list_submissions_by_course(self, course_id: str):
        return deepcopy([s for s in self.submissions.values() if s["course_id"] == course_id])

    def list_submissions_by_student(self, student_id: str):
        return deepcopy([s for s in self.submissions.values() if s["student_id"] == student_id])

    def get_application(self, application_id: str):
        for a in self.applications:
            if a["application_id"] == application_id:
                return deepcopy(a)
        return None

    def put_application(self, item: Dict[str, Any]):
        for idx, existing in enumerate(self.applications):
            if existing["application_id"] == item["application_id"]:
                self.applications[idx] = deepcopy(item)
                return deepcopy(item)
        self.applications.append(deepcopy(item))
        return deepcopy(item)

    def list_applications_by_student(self, student_id: str):
        return deepcopy([a for a in self.applications if a["student_id"] == student_id])

    def list_all_applications(self):
        return deepcopy(self.applications)

    def get_portal_user(self, email: str):
        return deepcopy(getattr(self, "portal_users", {}).get(email.strip().lower()))

    def get_portal_user_by_id(self, user_id: str):
        for u in getattr(self, "portal_users", {}).values():
            if u.get("user_id") == user_id:
                return deepcopy(u)
        return None

    def put_portal_user(self, user_item: Dict[str, Any]):
        if not hasattr(self, "portal_users"):
            self.portal_users = {}
        email = user_item["email"].strip().lower()
        self.portal_users[email] = deepcopy({**user_item, "email": email})
        return deepcopy(self.portal_users[email])

    def list_portal_users(self):
        return deepcopy(list(getattr(self, "portal_users", {}).values()))

    def delete_portal_user(self, user_id: str, email: str = ""):
        target_email = (email or "").strip().lower()
        if not target_email:
            found = self.get_portal_user_by_id(user_id)
            target_email = ((found or {}).get("email") or "").strip().lower()
        if target_email and hasattr(self, "portal_users"):
            self.portal_users.pop(target_email, None)
        self.applications = [a for a in self.applications if a.get("student_id") != user_id]

    def put_approver_ticket(self, ticket_item: Dict[str, Any]):
        if not hasattr(self, "approver_tickets"):
            self.approver_tickets = {}
        self.approver_tickets[ticket_item["ticket_hash"]] = deepcopy(ticket_item)
        return deepcopy(ticket_item)

    def consume_approver_ticket(self, ticket_hash: str, now_ts: int):
        tickets = getattr(self, "approver_tickets", {})
        rec = tickets.get(ticket_hash)
        if not rec or rec.get("consumed") or int(rec.get("expires_at", 0)) <= int(now_ts):
            return None
        rec["consumed"] = True
        rec["consumed_at"] = int(now_ts)
        return deepcopy(rec)


class FakeStorage:
    """In-memory S3/CloudFront double for isolated testing."""

    def _resolve_key(self, course_id: str, category: str, file_name: str, replace_s3_key: Optional[str] = None):
        if replace_s3_key:
            expected_prefix = f"courses/{course_id}/{category}/"
            if ".." in replace_s3_key or not replace_s3_key.startswith(expected_prefix) or replace_s3_key == expected_prefix:
                raise ValueError("Invalid replace_s3_key for this course and category.")
            return replace_s3_key
        return f"courses/{course_id}/{category}/{file_name}"

    def create_presigned_upload(
        self,
        course_id: str,
        category: str,
        file_name: str,
        content_type: str,
        replace_s3_key: Optional[str] = None,
    ):
        key = self._resolve_key(course_id, category, file_name, replace_s3_key)
        return {"s3_key": key, "upload_url": f"https://s3.example/{key}", "expires_in": 3600}

    def upload_bytes(
        self,
        course_id: str,
        category: str,
        file_name: str,
        data: bytes,
        content_type: str,
        replace_s3_key: Optional[str] = None,
    ):
        return self._resolve_key(course_id, category, file_name, replace_s3_key)

    def get_delivery_url(self, s3_key: Optional[str]):
        return f"https://cdn.example/{s3_key}" if s3_key else None


class FakeCognito:
    """In-memory AWS Cognito double for testing signup, OTP confirmation, and sign-in."""

    def __init__(self):
        self.users: Dict[str, Dict[str, Any]] = {
            "approvals@synergiescloud.ai": {
                "sub": "sub-approvals",
                "email": "approvals@synergiescloud.ai",
                "name": "Curriculum Lead Reviewer",
                "mobile_number": "+919876543210",
                "password": "Approver@Password123",
                "confirmed": True,
                "code": "123456",
                "groups": ["approvals"],
            }
        }

    def sign_up(self, email: str, password: str, name: str, mobile_number: str = ""):
        norm = email.strip().lower()
        self.users[norm] = {
            "sub": f"sub-{norm.split('@')[0]}",
            "email": norm,
            "name": name.strip(),
            "mobile_number": mobile_number.strip(),
            "password": password,
            "confirmed": False,
            "code": "123456",
        }
        return {"user_sub": self.users[norm]["sub"], "user_confirmed": False, "delivery": {}}

    def provision_tutor_user(self, email: str, password: str, name: str, mobile_number: str = ""):
        norm = email.strip().lower()
        if norm in self.users:
            raise HTTPException(status_code=409, detail="An account with this email already exists.")
        self.users[norm] = {
            "sub": f"sub-{norm.split('@')[0]}",
            "email": norm,
            "name": name.strip(),
            "mobile_number": mobile_number.strip(),
            "password": password,
            "confirmed": True,
            "code": "123456",
        }
        return {
            "user_sub": self.users[norm]["sub"],
            "user_confirmed": True,
            "delivery": {},
            "provision_mode": "admin",
        }

    def confirm_sign_up(self, email: str, code: str):
        norm = email.strip().lower()
        user = self.users.get(norm)
        if not user or user["code"] != code.strip():
            raise HTTPException(status_code=400, detail="Invalid OTP code.")
        user["confirmed"] = True
        return {"email": norm, "confirmed": True}

    def resend_confirmation_code(self, email: str):
        return {"email": email.strip().lower(), "delivery": {}}

    def sign_in(self, email: str, password: str):
        norm = email.strip().lower()
        user = self.users.get(norm)
        if not user or user["password"] != password:
            raise HTTPException(status_code=401, detail="Invalid Cognito email or password.")
        if not user["confirmed"]:
            raise HTTPException(status_code=403, detail="Email not verified yet.")
        return {
            "sub": user["sub"],
            "email": norm,
            "name": user["name"],
            "mobile_number": user.get("mobile_number", ""),
            "groups": list(user.get("groups", [])),
            "email_verified": True,
        }

    def change_password(self, email: str, current_password: str, new_password: str):
        norm = email.strip().lower()
        user = self.users.get(norm)
        if not user or user["password"] != current_password:
            raise HTTPException(status_code=401, detail="Current password is incorrect.")
        user["password"] = new_password
        return {"changed": True}

    def delete_user(self, email: str):
        norm = (email or "").strip().lower()
        return self.users.pop(norm, None) is not None


class FakeGoogleAuth:
    """In-memory Google ID token verifier double for testing Google OAuth role mapping."""

    def __init__(self):
        self.tokens: Dict[str, Dict[str, Any]] = {
            "google-token-student": {
                "sub": "g-student-1",
                "email": "gstudent@gmail.com",
                "name": "Google Learner",
                "picture": "https://cdn.example/g-student.png",
                "email_verified": True,
            },
            "google-token-tutor": {
                "sub": "g-tutor-1",
                "email": "tutor.a@synergiescloud.ai",
                "name": "Tutor A — Dr. Aarav Sharma",
                "picture": "",
                "email_verified": True,
            },
            "google-token-approver": {
                "sub": "g-approver-1",
                "email": "lead.approver@synergiescloud.ai",
                "name": "Lead Google Approver",
                "picture": "",
                "email_verified": True,
            },
        }

    def verify_id_token(self, id_token: str) -> Dict[str, Any]:
        user = self.tokens.get((id_token or "").strip())
        if not user:
            raise HTTPException(status_code=401, detail="Invalid Google ID token.")
        return deepcopy(user)


@pytest_asyncio.fixture()
async def client():
    settings = get_settings()
    prev_approver_emails = settings.approver_emails
    prev_google_client_id = settings.google_client_id
    settings.approver_emails = ""
    settings.google_client_id = "test-google-client-id.apps.googleusercontent.com"
    db = InMemoryDB()
    storage = FakeStorage()
    cognito = FakeCognito()
    google_auth = FakeGoogleAuth()
    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[get_storage] = lambda: storage
    app.dependency_overrides[get_cognito] = lambda: cognito
    app.dependency_overrides[get_google_auth] = lambda: google_auth
    transport = httpx.ASGITransport(app=app)
    try:
        async with httpx.AsyncClient(transport=transport, base_url="http://testserver") as test_client:
            approver_login = await test_client.post(
                "/api/auth/cognito/login",
                json={"email": "approvals@synergiescloud.ai", "password": "Approver@Password123"},
            )
            assert approver_login.status_code == 200
            APPROVER_HEADERS.clear()
            APPROVER_HEADERS["Authorization"] = f"Bearer {approver_login.json()['token']}"
            yield test_client, db
    finally:
        APPROVER_HEADERS.clear()
        settings.approver_emails = prev_approver_emails
        settings.google_client_id = prev_google_client_id
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_multiple_tutor_course_level_permissions(client):
    test_client, _ = client
    # Tutor A is assigned to course-genai
    res = await test_client.post(
        "/api/courses/course-genai/weeks",
        headers={"X-Tutor-Id": "tutor-a"},
        json={"week_number": 1, "title": "Week 1: Foundations", "is_unlocked_by_default": True},
    )
    assert res.status_code == 201

    # Tutor B is NOT assigned to course-genai and must be blocked with 403
    res_forbidden = await test_client.post(
        "/api/courses/course-genai/weeks",
        headers={"X-Tutor-Id": "tutor-b"},
        json={"week_number": 2, "title": "Unauthorized Week"},
    )
    assert res_forbidden.status_code == 403

    res_prog_forbidden = await test_client.get(
        "/api/tutor/progress/course/course-genai",
        headers={"X-Tutor-Id": "tutor-b"},
    )
    assert res_prog_forbidden.status_code == 403


@pytest.mark.asyncio
async def test_publishing_lifecycle_versioning_and_unlocking(client):
    test_client, db = client
    headers_a = {"X-Tutor-Id": "tutor-a"}
    student_headers = {"X-Student-Id": "intern-1", "X-Student-Name": "Riya Kapoor"}

    # Create Week 1 & Day 1, and Week 2 & Day 1
    w1 = (
        await test_client.post(
            "/api/courses/course-genai/weeks",
            headers=headers_a,
            json={"week_number": 1, "title": "Week 1", "is_unlocked_by_default": True},
        )
    ).json()["week"]
    w2 = (
        await test_client.post(
            "/api/courses/course-genai/weeks",
            headers=headers_a,
            json={"week_number": 2, "title": "Week 2", "is_unlocked_by_default": False},
        )
    ).json()["week"]

    w1d1 = (
        await test_client.post(
            f"/api/courses/course-genai/weeks/{w1['week_id']}/days",
            headers=headers_a,
            json={"day_number": 1, "title": "Day 1: Intro to GenAI"},
        )
    ).json()["day"]
    w2d1 = (
        await test_client.post(
            f"/api/courses/course-genai/weeks/{w2['week_id']}/days",
            headers=headers_a,
            json={"day_number": 1, "title": "Day 1: RAG Pipelines"},
        )
    ).json()["day"]

    # Create draft lesson for W1D1 WITHOUT assignment first
    draft_res = await test_client.post(
        "/api/tutor/content/lessons/draft",
        headers=headers_a,
        json={
            "course_id": "course-genai",
            "week_id": w1["week_id"],
            "day_id": w1d1["day_id"],
            "title": "Introduction to Generative AI",
            "description": "Understand transformers and tokens.",
            "video": {
                "s3_key": "courses/course-genai/videos/intro.mp4",
                "title": "GenAI Overview",
                "description": "Core lecture",
                "duration_seconds": 600,
                "file_name": "intro.mp4",
            },
            "assessment": {
                "title": "GenAI Basics Quiz",
                "passing_score": 50,
                "questions": [
                    {
                        "question_id": "q1",
                        "prompt": "What does LLM stand for?",
                        "options": ["Large Language Model", "Local Loop Module"],
                        "correct_index": 0,
                    }
                ],
            },
        },
    )
    assert draft_res.status_code == 200
    lesson1 = draft_res.json()["lesson"]
    assert lesson1["status"] == "draft"

    # Course is LOCKED (403) before applying and before Approval Page grants access
    locked_before_apply = await test_client.get(
        "/api/student/courses/course-genai/curriculum", headers=student_headers
    )
    assert locked_before_apply.status_code == 403

    apply_res = await test_client.post(
        "/api/student/applications",
        headers=student_headers,
        json={
            "student_name": "Riya Kapoor",
            "student_email": "riya@synergiescloud.ai",
            "course_id": "course-genai",
            "motivation": "Learning GenAI production workflows.",
            "resume_drive_url": "https://drive.google.com/file/d/riya/view",
        },
    )
    assert apply_res.status_code == 201
    app_id = apply_res.json()["application"]["application_id"]
    assert apply_res.json()["application"]["status"] == "pending"

    locked_while_pending = await test_client.get(
        "/api/student/courses/course-genai/curriculum", headers=student_headers
    )
    assert locked_while_pending.status_code == 403

    app_queue = (await test_client.get("/api/reviewer/applications", headers=APPROVER_HEADERS)).json()
    assert app_queue["pending_count"] == 1
    app_approve = await test_client.post(
        f"/api/reviewer/applications/{app_id}/approve",
        headers=APPROVER_HEADERS,
        json={},
    )
    assert app_approve.status_code == 200
    assert app_approve.json()["application"]["status"] == "approved"

    # Draft MUST NOT appear in student API
    student_curr = (
        await test_client.get(
            "/api/student/courses/course-genai/curriculum", headers=student_headers
        )
    ).json()
    assert student_curr["published_lesson_count"] == 0
    assert student_curr["weeks"][0]["days"] == []

    # Publish validation must fail before assignment is configured
    fail_pub = await test_client.post(
        f"/api/tutor/publishing/lessons/{lesson1['lesson_id']}/publish",
        headers=headers_a,
    )
    assert fail_pub.status_code == 422

    # Add assignment
    assign_res = await test_client.put(
        f"/api/tutor/assignments/lesson/{lesson1['lesson_id']}",
        headers=headers_a,
        json={
            "title": "Prompt Engineering Lab",
            "instructions": "Submit your prompt evaluation report.",
            "submission_formats": ["PDF", "GitHub URL"],
            "due_at": "2026-12-15T18:00:00Z",
        },
    )
    assert assign_res.status_code == 200
    assignment1 = assign_res.json()["assignment"]

    # Mark ready -> Publish locked until approved; Suggest an Edit returns to Draft; Approve unlocks Publish
    ready_res = await test_client.post(
        f"/api/tutor/publishing/lessons/{lesson1['lesson_id']}/ready",
        headers=headers_a,
    )
    assert ready_res.status_code == 200
    assert ready_res.json()["lesson"]["status"] == "ready_to_publish"
    assert ready_res.json()["lesson"]["publish_approved"] is False

    # Publish must remain locked (403) before reviewer grants approval
    locked_pub = await test_client.post(
        f"/api/tutor/publishing/lessons/{lesson1['lesson_id']}/publish",
        headers=headers_a,
    )
    assert locked_pub.status_code == 403

    # Reviewer sees pending request on approval page
    req_list = (await test_client.get("/api/reviewer/publishing/requests", headers=APPROVER_HEADERS)).json()
    assert req_list["pending_count"] == 1
    assert req_list["requests"][0]["lesson_id"] == lesson1["lesson_id"]

    # Reviewer suggests an edit -> returns lesson to Draft and keeps Publish locked
    suggest_res = await test_client.post(
        f"/api/reviewer/publishing/lessons/{lesson1['lesson_id']}/suggest-edit",
        headers=APPROVER_HEADERS,
        json={"suggestion": "Add 2 more prompt examples."},
    )
    assert suggest_res.status_code == 200
    assert suggest_res.json()["lesson"]["status"] == "draft"
    assert suggest_res.json()["lesson"]["edit_suggestion"] == "Add 2 more prompt examples."
    assert suggest_res.json()["lesson"]["publish_approved"] is False

    locked_after_suggest = await test_client.post(
        f"/api/tutor/publishing/lessons/{lesson1['lesson_id']}/publish",
        headers=headers_a,
    )
    assert locked_after_suggest.status_code == 403

    # Tutor re-marks Ready to Publish -> Reviewer approves -> Publish succeeds
    await test_client.post(
        f"/api/tutor/publishing/lessons/{lesson1['lesson_id']}/ready",
        headers=headers_a,
    )
    approve_res = await test_client.post(
        f"/api/reviewer/publishing/lessons/{lesson1['lesson_id']}/approve",
        headers=APPROVER_HEADERS,
        json={"note": "Looks great!"},
    )
    assert approve_res.status_code == 200
    assert approve_res.json()["lesson"]["publish_approved"] is True

    pub_res = await test_client.post(
        f"/api/tutor/publishing/lessons/{lesson1['lesson_id']}/publish",
        headers=headers_a,
    )
    assert pub_res.status_code == 200
    pub_lesson = pub_res.json()["lesson"]
    assert pub_lesson["status"] == "published"
    assert pub_lesson["published_version"] == 1
    assert pub_lesson["published_by"] == "tutor-a"
    assert pub_lesson["published_at"] is not None

    # Create & publish Week 2 Day 1 -> must NOT unlock Week 2 automatically!
    l2 = (
        await test_client.post(
            "/api/tutor/content/lessons/draft",
            headers=headers_a,
            json={
                "course_id": "course-genai",
                "week_id": w2["week_id"],
                "day_id": w2d1["day_id"],
                "title": "RAG Architecture",
                "description": "Vector databases and retrieval.",
                "video": {
                    "s3_key": "courses/course-genai/videos/rag.mp4",
                    "title": "RAG Deep Dive",
                    "duration_seconds": 720,
                    "file_name": "rag.mp4",
                },
            },
        )
    ).json()["lesson"]
    await test_client.put(
        f"/api/tutor/assignments/lesson/{l2['lesson_id']}",
        headers=headers_a,
        json={
            "title": "Build a Mini RAG",
            "instructions": "Push code to GitHub.",
            "submission_formats": ["GitHub URL"],
            "due_at": "2026-12-22T18:00:00Z",
        },
    )
    await test_client.post(
        f"/api/tutor/publishing/lessons/{l2['lesson_id']}/ready", headers=headers_a
    )
    await test_client.post(
        f"/api/reviewer/publishing/lessons/{l2['lesson_id']}/approve",
        headers=APPROVER_HEADERS,
        json={},
    )
    pub2 = await test_client.post(
        f"/api/tutor/publishing/lessons/{l2['lesson_id']}/publish", headers=headers_a
    )
    assert pub2.status_code == 200

    student_curr = (
        await test_client.get(
            "/api/student/courses/course-genai/curriculum", headers=student_headers
        )
    ).json()
    assert student_curr["published_lesson_count"] == 2
    assert student_curr["weeks"][0]["unlocked"] is True
    assert student_curr["weeks"][1]["unlocked"] is False
    assert student_curr["weeks"][1]["days"][0]["unlocked"] is False

    # Editing published lesson 1 creates v2 draft while students still see v1!
    edit_res = await test_client.post(
        "/api/tutor/content/lessons/draft",
        headers=headers_a,
        json={
            "course_id": "course-genai",
            "week_id": w1["week_id"],
            "day_id": w1d1["day_id"],
            "title": "Introduction to Generative AI (Updated v2)",
            "description": "Updated objectives.",
            "video": {
                "s3_key": "courses/course-genai/videos/intro.mp4",
                "title": "GenAI Overview v2",
                "duration_seconds": 610,
                "file_name": "intro.mp4",
            },
        },
    )
    assert edit_res.status_code == 200
    assert edit_res.json()["lesson"]["current_draft_version"] == 2
    assert edit_res.json()["lesson"]["published_version"] == 1
    assert edit_res.json()["lesson"]["status"] == "draft"

    student_curr_during_edit = (
        await test_client.get(
            "/api/student/courses/course-genai/curriculum", headers=student_headers
        )
    ).json()
    assert (
        student_curr_during_edit["weeks"][0]["days"][0]["lesson"]["title"]
        == "Introduction to Generative AI"
    )

    # Take quiz (single attempt enforced) + Complete W1D1 as student (video + assignment submission) -> unlocks Week 2!
    wrong_quiz_res = await test_client.post(
        f"/api/student/progress/lessons/{lesson1['lesson_id']}/assessment",
        headers=student_headers,
        json={"answers": [1]},
    )
    assert wrong_quiz_res.status_code == 200
    wrong_body = wrong_quiz_res.json()
    assert wrong_body["passed"] is False
    assert wrong_body["results"][0]["is_correct"] is False
    assert wrong_body["results"][0]["selected_index"] == 1
    assert wrong_body["results"][0]["correct_index"] == 0
    assert wrong_body["results"][0]["correct_option"] == "Large Language Model"

    # Second attempt by the same student is blocked (single attempt only)
    retry_quiz_res = await test_client.post(
        f"/api/student/progress/lessons/{lesson1['lesson_id']}/assessment",
        headers=student_headers,
        json={"answers": [0]},
    )
    assert retry_quiz_res.status_code == 409

    # A different student can submit once and pass
    quiz_res = await test_client.post(
        f"/api/student/progress/lessons/{lesson1['lesson_id']}/assessment",
        headers={"X-Student-Id": "intern-2", "X-Student-Name": "Arjun Nair"},
        json={"answers": [0]},
    )
    assert quiz_res.status_code == 200
    quiz_body = quiz_res.json()
    assert quiz_body["passed"] is True
    assert quiz_body["results"][0]["is_correct"] is True
    assert quiz_body["results"][0]["correct_index"] == 0
    assert quiz_body["results"][0]["correct_option"] == "Large Language Model"

    await test_client.post(
        f"/api/student/progress/lessons/{lesson1['lesson_id']}/video",
        headers=student_headers,
        json={"watched_seconds": 600, "completed": True},
    )
    await test_client.post(
        "/api/student/assignments/submit",
        headers=student_headers,
        json={
            "assignment_id": assignment1["assignment_id"],
            "submission_format": "GitHub URL",
            "github_url": "https://github.com/intern/genai-lab",
        },
    )

    student_curr_after_complete = (
        await test_client.get(
            "/api/student/courses/course-genai/curriculum", headers=student_headers
        )
    ).json()
    assert student_curr_after_complete["weeks"][0]["days"][0]["completed"] is True
    assert student_curr_after_complete["weeks"][1]["unlocked"] is True
    assert student_curr_after_complete["weeks"][1]["days"][0]["unlocked"] is True
    assert student_curr_after_complete["total_lesson_count"] == 20
    assert student_curr_after_complete["completion_percent"] == 5

    # Unpublish W1D1 -> hidden from future student curriculum, but progress & submissions preserved!
    unpub_res = await test_client.post(
        f"/api/tutor/publishing/lessons/{lesson1['lesson_id']}/unpublish",
        headers=headers_a,
    )
    assert unpub_res.status_code == 200
    assert unpub_res.json()["lesson"]["status"] == "unpublished"
    assert db.get_student_progress("intern-1", lesson1["lesson_id"])["lesson_completed"] is True
    assert len(db.list_submissions_by_student("intern-1")) == 1


@pytest.mark.asyncio
async def test_auto_schedule_weeks_days_and_no_video_duration_required(client):
    test_client, _ = client
    headers_a = {"X-Tutor-Id": "tutor-a"}

    # Adjusting course duration_weeks auto-populates Week 1..6 with Day 1..5 each
    sched_res = await test_client.put(
        "/api/courses/course-genai/schedule",
        headers=headers_a,
        json={"duration_weeks": 6, "days_per_week": 5},
    )
    assert sched_res.status_code == 200
    assert sched_res.json()["course"]["duration_weeks"] == 6

    curr = (
        await test_client.get(
            "/api/tutors/me/courses/course-genai/curriculum",
            headers=headers_a,
        )
    ).json()
    assert len(curr["weeks"]) == 6
    assert all(len(w["days"]) == 5 for w in curr["weeks"])

    # Publishing succeeds without supplying video duration_seconds
    w1 = curr["weeks"][0]
    d1 = w1["days"][0]
    lesson = (
        await test_client.post(
            "/api/tutor/content/lessons/draft",
            headers=headers_a,
            json={
                "course_id": "course-genai",
                "week_id": w1["week_id"],
                "day_id": d1["day_id"],
                "title": "Day 1 No Duration Needed",
                "description": "Learn without entering video duration.",
                "video": {
                    "s3_key": "courses/course-genai/videos/clip.mp4",
                    "title": "Lesson Clip",
                    "file_name": "clip.mp4",
                },
            },
        )
    ).json()["lesson"]

    await test_client.put(
        f"/api/tutor/assignments/lesson/{lesson['lesson_id']}",
        headers=headers_a,
        json={
            "title": "Day 1 Task",
            "instructions": "Submit link.",
            "submission_formats": ["GitHub URL"],
            "due_at": "2026-12-20T18:00:00Z",
        },
    )
    await test_client.post(
        f"/api/tutor/publishing/lessons/{lesson['lesson_id']}/ready",
        headers=headers_a,
    )
    await test_client.post(
        f"/api/reviewer/publishing/lessons/{lesson['lesson_id']}/approve",
        headers=APPROVER_HEADERS,
        json={},
    )
    pub_res = await test_client.post(
        f"/api/tutor/publishing/lessons/{lesson['lesson_id']}/publish",
        headers=headers_a,
    )
    assert pub_res.status_code == 200
    assert pub_res.json()["lesson"]["status"] == "published"

    # Tutor can update their own profile & workspace settings
    prof_res = await test_client.put(
        "/api/tutors/me/profile",
        headers=headers_a,
        json={
            "name": "Tutor A — Dr. Aarav Sharma (Lead)",
            "email": "aarav@synergycloud.ai",
            "specialty": "Generative AI",
            "settings": {"theme": "light", "default_passing_score": 80},
        },
    )
    assert prof_res.status_code == 200
    assert prof_res.json()["tutor"]["settings"]["default_passing_score"] == 80

    # Student application saves Resume Drive Link
    app_res = await test_client.post(
        "/api/student/applications",
        headers={"X-Student-Id": "intern-resume", "X-Student-Name": "Kiran Rao"},
        json={
            "student_name": "Kiran Rao",
            "student_email": "kiran@synergiescloud.ai",
            "course_id": "course-genai",
            "motivation": "Excited to build cloud AI agents.",
            "portfolio_url": "https://github.com/kiran",
            "resume_drive_url": "https://drive.google.com/file/d/resume123/view",
        },
    )
    assert app_res.status_code == 201
    assert app_res.json()["application"]["status"] == "pending"
    assert app_res.json()["application"]["resume_drive_url"] == "https://drive.google.com/file/d/resume123/view"


@pytest.mark.asyncio
async def test_role_based_login_and_me(client):
    """Verify student, tutor, and reviewer login credentials and bearer token validation."""
    http, _db = client

    # Student login
    student_res = await http.post(
        "/api/auth/login",
        json={"email": "arjun.intern@synergiescloud.ai", "password": "student123"},
    )
    assert student_res.status_code == 200
    student_body = student_res.json()
    assert student_body["user"]["role"] == "student"
    assert student_body["user"]["user_id"] == "student-1"

    # Tutor login
    tutor_res = await http.post(
        "/api/auth/login",
        json={"email": "tutor.a@synergiescloud.ai", "password": "tutor123"},
    )
    assert tutor_res.status_code == 200
    tutor_body = tutor_res.json()
    assert tutor_body["user"]["role"] == "tutor"
    assert tutor_body["user"]["user_id"] == "tutor-a"

    # Temp demo reviewer credentials are rejected on /api/auth/login; reviewer must use Cognito
    temp_reviewer_res = await http.post(
        "/api/auth/login",
        json={"email": "approvals@synergiescloud.ai", "password": "approver123"},
    )
    assert temp_reviewer_res.status_code == 401

    # Reviewer login via Cognito unified sign-in (approvals portal)
    reviewer_res = await http.post(
        "/api/auth/cognito/login",
        json={"email": "approvals@synergiescloud.ai", "password": "Approver@Password123"},
    )
    assert reviewer_res.status_code == 200
    reviewer_body = reviewer_res.json()
    assert reviewer_body["user"]["role"] == "approvals"
    assert reviewer_body["user"]["auth_provider"] == "cognito"
    assert reviewer_body["user"]["user_id"] == "cognito-sub-approvals"

    # /api/auth/me with valid bearer token
    me_res = await http.get(
        "/api/auth/me",
        headers={"Authorization": f"Bearer {reviewer_body['token']}"},
    )
    assert me_res.status_code == 200
    assert me_res.json()["user"]["role"] == "approvals"

    # Invalid password rejected
    bad_pw = await http.post(
        "/api/auth/login",
        json={"email": "tutor.a@synergiescloud.ai", "password": "wrong-password"},
    )
    assert bad_pw.status_code == 401

    # Invalid token rejected
    bad_me = await http.get(
        "/api/auth/me",
        headers={"Authorization": "Bearer invalid.token"},
    )
    assert bad_me.status_code == 401

    # Student submission presigned upload works for large deliverables on Vercel
    sub_presign = await http.post(
        "/api/student/assignments/uploads/presign",
        headers={"X-Student-Id": "student-1", "X-Student-Name": "Arjun Mehta"},
        json={
            "course_id": "course-genai",
            "category": "submissions",
            "file_name": "large_project.zip",
            "content_type": "application/zip",
        },
    )
    assert sub_presign.status_code == 200
    assert "upload_url" in sub_presign.json()
    assert "submissions/student-1" in sub_presign.json()["s3_key"]


@pytest.mark.asyncio
async def test_user_submission_history_and_week_day_metadata(client):
    """Submissions keep per-user history newest first and attach week/day numbers and titles."""
    http, db = client
    headers_a = {"X-Tutor-Id": "tutor-a"}
    student_headers = {"X-Student-Id": "student-dup", "X-Student-Name": "Dup Tester"}

    w1 = (
        await http.post(
            "/api/courses/course-genai/weeks",
            headers=headers_a,
            json={"week_number": 1, "title": "Week 1", "is_unlocked_by_default": True},
        )
    ).json()["week"]
    d1 = (
        await http.post(
            f"/api/courses/course-genai/weeks/{w1['week_id']}/days",
            headers=headers_a,
            json={"day_number": 1, "title": "Day 1"},
        )
    ).json()["day"]
    lesson = (
        await http.post(
            "/api/tutor/content/lessons/draft",
            headers=headers_a,
            json={
                "course_id": "course-genai",
                "week_id": w1["week_id"],
                "day_id": d1["day_id"],
                "title": "Prompt Intro",
                "description": "Test week/day metadata",
                "video": {"s3_key": "courses/course-genai/videos/v.mp4", "title": "v"},
            },
        )
    ).json()["lesson"]
    assignment = (
        await http.put(
            f"/api/tutor/assignments/lesson/{lesson['lesson_id']}",
            headers=headers_a,
            json={
                "title": "Lab Task 1",
                "instructions": "Submit PR link",
                "submission_formats": ["GitHub URL"],
                "due_at": "2026-12-25T18:00:00Z",
            },
        )
    ).json()["assignment"]

    await http.post(f"/api/tutor/publishing/lessons/{lesson['lesson_id']}/ready", headers=headers_a)
    await http.post(f"/api/reviewer/publishing/lessons/{lesson['lesson_id']}/approve", headers=APPROVER_HEADERS, json={})
    await http.post(f"/api/tutor/publishing/lessons/{lesson['lesson_id']}/publish", headers=headers_a)

    # First submission carries week/day numbers and titles
    first = await http.post(
        "/api/student/assignments/submit",
        headers=student_headers,
        json={
            "assignment_id": assignment["assignment_id"],
            "submission_format": "GitHub URL",
            "github_url": "https://github.com/org/first",
        },
    )
    assert first.status_code == 200
    first_sub = first.json()["submission"]
    assert first_sub["week_number"] == 1
    assert first_sub["day_number"] == 1
    assert first_sub["assignment_title"] == "Lab Task 1"

    # Second submission creates a new submission record while preserving older one underneath
    second = await http.post(
        "/api/student/assignments/submit",
        headers=student_headers,
        json={
            "assignment_id": assignment["assignment_id"],
            "submission_format": "GitHub URL",
            "github_url": "https://github.com/org/second",
        },
    )
    assert second.status_code == 200
    assert second.json()["submission"]["submission_id"] != first_sub["submission_id"]

    # Seed a legacy row missing week_number/day_number to verify read-side backfill
    db.put_submission(
        {
            "submission_id": "sub-legacy-oldest",
            "assignment_id": assignment["assignment_id"],
            "lesson_id": lesson["lesson_id"],
            "course_id": "course-genai",
            "student_id": "student-dup",
            "student_name": "Dup Tester",
            "submission_format": "GitHub URL",
            "github_url": "https://github.com/org/old",
            "status": "submitted",
            "submitted_at": "2025-01-01T00:00:00Z",
        }
    )

    progress_res = await http.get("/api/tutor/progress/course/course-genai", headers=headers_a)
    assert progress_res.status_code == 200
    subs = progress_res.json()["submissions"]
    assert len(subs) == 3
    assert subs[0]["github_url"] == "https://github.com/org/second"
    assert subs[-1]["week_number"] == 1
    assert subs[-1]["day_number"] == 1
    assert subs[-1]["assignment_title"] == "Lab Task 1"

    student_subs = await http.get("/api/student/submissions", headers=student_headers)
    assert student_subs.status_code == 200
    assert len(student_subs.json()["submissions"]) == 3
    assert student_subs.json()["submissions"][0]["week_number"] == 1


@pytest.mark.asyncio
async def test_replace_video_overwrites_same_s3_key(client):
    """Replacing an existing video reuses the exact same S3 key instead of creating a new object."""
    http, _db = client
    headers_a = {"X-Tutor-Id": "tutor-a"}

    first_res = await http.post(
        "/api/tutor/content/uploads/presign",
        headers=headers_a,
        json={
            "course_id": "course-genai",
            "category": "videos",
            "file_name": "intro_v1.mp4",
            "content_type": "video/mp4",
        },
    )
    assert first_res.status_code == 200
    first_key = first_res.json()["s3_key"]
    assert first_res.json()["delivery_url"]

    # Presigned replacement keeps exact same S3 key
    replace_presign = await http.post(
        "/api/tutor/content/uploads/presign",
        headers=headers_a,
        json={
            "course_id": "course-genai",
            "category": "videos",
            "file_name": "intro_v2.mp4",
            "content_type": "video/mp4",
            "replace_s3_key": first_key,
        },
    )
    assert replace_presign.status_code == 200
    assert replace_presign.json()["s3_key"] == first_key

    # Direct replacement keeps exact same S3 key
    replace_direct = await http.post(
        "/api/tutor/content/uploads/direct",
        headers=headers_a,
        data={"course_id": "course-genai", "category": "videos", "replace_s3_key": first_key},
        files={"file": ("intro_v2.mp4", b"video-bytes", "video/mp4")},
    )
    assert replace_direct.status_code == 200
    assert replace_direct.json()["s3_key"] == first_key

    # Cross-course or path-traversal replace_s3_key rejected with 400
    bad_replace = await http.post(
        "/api/tutor/content/uploads/presign",
        headers=headers_a,
        json={
            "course_id": "course-genai",
            "category": "videos",
            "file_name": "hack.mp4",
            "content_type": "video/mp4",
            "replace_s3_key": "courses/course-python/videos/other.mp4",
        },
    )
    assert bad_replace.status_code == 400


@pytest.mark.asyncio
async def test_cognito_signup_otp_verification_and_reviewer_portal_approval(client):
    """Cognito signup requires OTP confirmation and Reviewer portal approval before internship enrollment."""
    http, _db = client

    # Invalid mobile without country code is rejected
    bad_mobile = await http.post(
        "/api/auth/cognito/signup",
        json={
            "name": "Neha Patel",
            "email": "neha.patel@synergiescloud.ai",
            "mobile_number": "9876543210",
            "password": "Password@123",
        },
    )
    assert bad_mobile.status_code == 400

    # 1. Signup via Cognito with E.164 mobile number
    signup_res = await http.post(
        "/api/auth/cognito/signup",
        json={
            "name": "Neha Patel",
            "email": "neha.patel@synergiescloud.ai",
            "mobile_number": "+91 98765 43210",
            "password": "Password@123",
        },
    )
    assert signup_res.status_code == 201

    # Login before OTP confirmation is blocked
    unverified_login = await http.post(
        "/api/auth/cognito/login",
        json={"email": "neha.patel@synergiescloud.ai", "password": "Password@123"},
    )
    assert unverified_login.status_code == 403

    # 2. Confirm email OTP
    confirm_res = await http.post(
        "/api/auth/cognito/confirm",
        json={"email": "neha.patel@synergiescloud.ai", "code": "123456"},
    )
    assert confirm_res.status_code == 200
    assert confirm_res.json()["portal_access_status"] == "pending"

    # 3. Sign in after email confirmation -> allowed to authenticate, but portal access stays pending
    login_res = await http.post(
        "/api/auth/cognito/login",
        json={"email": "neha.patel@synergiescloud.ai", "password": "Password@123"},
    )
    assert login_res.status_code == 200
    login_body = login_res.json()
    user = login_body["user"]
    assert user["auth_provider"] == "cognito"
    assert user["email_verified"] is True
    assert user["mobile_number"] == "+919876543210"
    assert user["portal_access_status"] == "pending"

    # 4. Enrollment/application is blocked until Reviewer approves portal access
    blocked_enroll = await http.post(
        "/api/student/applications",
        headers={"X-Student-Id": user["user_id"], "X-Student-Name": user["name"]},
        json={
            "student_name": user["name"],
            "student_email": user["email"],
            "course_id": "course-genai",
            "motivation": "Want to learn GenAI",
            "portfolio_url": "https://github.com/neha",
            "resume_drive_url": "https://drive.google.com/file/d/neha/view",
        },
    )
    assert blocked_enroll.status_code == 403

    # 4b. Pending user submits an explicit approval request note from waiting screen
    req_res = await http.post(
        "/api/auth/cognito/request-access",
        headers={"Authorization": f"Bearer {login_body['token']}"},
        json={"note": "Verified email and ready for internship access"},
    )
    assert req_res.status_code == 200
    assert req_res.json()["user"]["portal_access_status"] == "pending"
    assert req_res.json()["user"]["access_note"] == "Verified email and ready for internship access"

    # 5. Reviewer lists user access requests & approves access
    users_res = await http.get("/api/reviewer/users", headers=APPROVER_HEADERS)
    assert users_res.status_code == 200
    assert users_res.json()["pending_count"] == 1
    assert users_res.json()["users"][0]["access_note"] == "Verified email and ready for internship access"

    approve_res = await http.post(
        f"/api/reviewer/users/{user['user_id']}/approve",
        headers={**APPROVER_HEADERS, "X-Reviewer-Name": "Curriculum Lead Reviewer"},
        json={},
    )
    assert approve_res.status_code == 200
    assert approve_res.json()["user"]["portal_access_status"] == "approved"

    # /api/auth/me reflects updated approved status dynamically
    me_res = await http.get(
        "/api/auth/me",
        headers={"Authorization": f"Bearer {login_body['token']}"},
    )
    assert me_res.status_code == 200
    assert me_res.json()["user"]["portal_access_status"] == "approved"
    assert me_res.json()["user"]["mobile_number"] == "+919876543210"

    # 6. Now user is allowed to apply/enroll in internships
    allowed_enroll = await http.post(
        "/api/student/applications",
        headers={"X-Student-Id": user["user_id"], "X-Student-Name": user["name"]},
        json={
            "student_name": user["name"],
            "student_email": user["email"],
            "course_id": "course-genai",
            "motivation": "Want to learn GenAI",
            "portfolio_url": "https://github.com/neha",
            "resume_drive_url": "https://drive.google.com/file/d/neha/view",
        },
    )
    assert allowed_enroll.status_code == 201
    assert allowed_enroll.json()["application"]["status"] == "pending"

    # 7. User updates display name, mobile, resume link, and settings, plus password
    prof_res = await http.put(
        "/api/auth/me/profile",
        headers={"Authorization": f"Bearer {login_body['token']}"},
        json={
            "name": "Neha Sharma Updated",
            "mobile_number": "+919876543211",
            "specialty": "Applied GenAI",
            "portfolio_url": "https://github.com/neha-sharma",
            "resume_drive_url": "https://drive.google.com/file/d/neha-updated/view",
            "bio": "Building LLM agents",
            "settings": {
                "deadlineReminders": False,
                "weeklyProgressDigest": True,
                "defaultPlaybackRate": "1.25",
            },
        },
    )
    assert prof_res.status_code == 200
    assert prof_res.json()["user"]["name"] == "Neha Sharma Updated"
    assert prof_res.json()["user"]["mobile_number"] == "+919876543211"
    updated_token = prof_res.json()["token"]

    me_updated = await http.get(
        "/api/auth/me",
        headers={"Authorization": f"Bearer {updated_token}"},
    )
    assert me_updated.status_code == 200
    assert me_updated.json()["user"]["name"] == "Neha Sharma Updated"
    assert me_updated.json()["user"]["resume_drive_url"] == "https://drive.google.com/file/d/neha-updated/view"
    assert me_updated.json()["user"]["settings"]["defaultPlaybackRate"] == "1.25"

    pwd_res = await http.post(
        "/api/auth/me/change-password",
        headers={"Authorization": f"Bearer {updated_token}"},
        json={
            "current_password": "Password@123",
            "new_password": "Password@456",
        },
    )
    assert pwd_res.status_code == 200
    assert pwd_res.json()["changed"] is True

    relogin_res = await http.post(
        "/api/auth/cognito/login",
        json={"email": "neha.patel@synergiescloud.ai", "password": "Password@456"},
    )
    assert relogin_res.status_code == 200
    assert relogin_res.json()["user"]["name"] == "Neha Sharma Updated"

    # 8. Upload, verify, and remove profile photo
    bad_avatar = await http.post(
        "/api/auth/me/avatar",
        headers={"Authorization": f"Bearer {updated_token}"},
        files={"file": ("notes.txt", b"not-an-image", "text/plain")},
    )
    assert bad_avatar.status_code == 400

    avatar_res = await http.post(
        "/api/auth/me/avatar",
        headers={"Authorization": f"Bearer {updated_token}"},
        files={"file": ("neha.png", b"\x89PNG\r\n\x1a\nfakeimg", "image/png")},
    )
    assert avatar_res.status_code == 200
    assert avatar_res.json()["avatar_url"].startswith("https://cdn.example/courses/profiles/avatars/")
    avatar_token = avatar_res.json()["token"]

    me_with_avatar = await http.get(
        "/api/auth/me",
        headers={"Authorization": f"Bearer {avatar_token}"},
    )
    assert me_with_avatar.status_code == 200
    assert me_with_avatar.json()["user"]["avatar_url"] == avatar_res.json()["avatar_url"]

    del_avatar = await http.delete(
        "/api/auth/me/avatar",
        headers={"Authorization": f"Bearer {avatar_token}"},
    )
    assert del_avatar.status_code == 200
    assert del_avatar.json()["avatar_url"] == ""

    # 9. Permission Manager dashboard: inspect scopes, restrict user scope, block/unblock user, update tutor scope
    perm_dash = await http.get("/api/reviewer/permissions", headers=APPROVER_HEADERS)
    assert perm_dash.status_code == 200
    dash_body = perm_dash.json()
    assert len(dash_body["users"]) == 1
    assert len(dash_body["tutors"]) >= 2
    assert len(dash_body["user_scopes"]) >= 4
    assert len(dash_body["tutor_scopes"]) >= 5

    # Disable submit_assignments scope for Neha
    upd_user_perms = await http.put(
        f"/api/reviewer/users/{user['user_id']}/permissions",
        headers={**APPROVER_HEADERS, "X-Reviewer-Name": "Curriculum Lead Reviewer"},
        json={"permissions": ["browse_catalog", "apply_internship", "access_lessons"]},
    )
    assert upd_user_perms.status_code == 200
    assert "submit_assignments" not in upd_user_perms.json()["user"]["permissions"]

    # Attempt to apply again or access profile while edit_profile disabled -> 403
    denied_profile = await http.put(
        "/api/auth/me/profile",
        headers={"Authorization": f"Bearer {updated_token}"},
        json={"name": "Blocked Edit"},
    )
    assert denied_profile.status_code == 403

    # Block user -> blocks login and student endpoints immediately
    block_res = await http.post(
        f"/api/reviewer/users/{user['user_id']}/block",
        headers={**APPROVER_HEADERS, "X-Reviewer-Name": "Curriculum Lead Reviewer"},
        json={"reason": "Suspicious activity"},
    )
    assert block_res.status_code == 200
    assert block_res.json()["user"]["portal_access_status"] == "blocked"

    blocked_login = await http.post(
        "/api/auth/cognito/login",
        json={"email": "neha.patel@synergiescloud.ai", "password": "Password@456"},
    )
    assert blocked_login.status_code == 403

    blocked_me = await http.get(
        "/api/auth/me",
        headers={"Authorization": f"Bearer {updated_token}"},
    )
    assert blocked_me.status_code == 200
    assert blocked_me.json()["user"]["portal_access_status"] == "blocked"
    assert "Suspicious activity" in blocked_me.json()["user"]["block_reason"]

    # Unblock user -> restores portal access cleanly
    unblock_res = await http.post(
        f"/api/reviewer/users/{user['user_id']}/unblock",
        headers={**APPROVER_HEADERS, "X-Reviewer-Name": "Curriculum Lead Reviewer"},
        json={},
    )
    assert unblock_res.status_code == 200
    assert unblock_res.json()["user"]["portal_access_status"] == "approved"

    # Update tutor course permissions & deactivate tutor
    tutor_perm_res = await http.put(
        "/api/reviewer/tutors/tutor-b/permissions",
        headers=APPROVER_HEADERS,
        json={
            "active": True,
            "course_id": "course-genai",
            "permissions": ["view", "edit_lesson"],
        },
    )
    assert tutor_perm_res.status_code == 200
    assigned_ids = [c["course_id"] for c in tutor_perm_res.json()["tutor"]["course_assignments"]]
    assert "course-genai" in assigned_ids

    # 10. Reviewer registers a new Tutor configured in Cognito & Tutor signs in via Tutor Login
    reg_tutor = await http.post(
        "/api/reviewer/tutors",
        headers={**APPROVER_HEADERS, "X-Reviewer-Name": "Curriculum Lead Reviewer"},
        json={
            "name": "Dr. Kavya Rao",
            "email": "kavya.tutor@synergiescloud.ai",
            "password": "TutorPassword@1",
            "specialty": "Cloud Security",
            "course_ids": ["course-genai"],
            "permissions": ["view", "edit_lesson", "create_assignment"],
        },
    )
    assert reg_tutor.status_code == 201
    new_tutor = reg_tutor.json()["tutor"]
    assert new_tutor["email"] == "kavya.tutor@synergiescloud.ai"
    assert reg_tutor.json()["email_confirmed"] is True

    # Student account cannot sign in using tutor-login
    student_as_tutor = await http.post(
        "/api/auth/cognito/tutor-login",
        json={"email": "neha.patel@synergiescloud.ai", "password": "Password@456"},
    )
    assert student_as_tutor.status_code == 403

    # Registered Tutor signs in using Tutor Login -> gets tutor role and accesses dashboard
    tutor_login = await http.post(
        "/api/auth/cognito/tutor-login",
        json={"email": "kavya.tutor@synergiescloud.ai", "password": "TutorPassword@1"},
    )
    assert tutor_login.status_code == 200
    tutor_body = tutor_login.json()
    assert tutor_body["user"]["role"] == "tutor"
    assert tutor_body["user"]["user_id"] == new_tutor["tutor_id"]

    shared_login = await http.post(
        "/api/auth/cognito/login",
        json={"email": "kavya.tutor@synergiescloud.ai", "password": "TutorPassword@1"},
    )
    assert shared_login.status_code == 200
    assert shared_login.json()["user"]["role"] == "tutor"
    assert shared_login.json()["user"]["user_id"] == new_tutor["tutor_id"]

    # Blocking that tutor blocks future Tutor Login attempts
    block_tutor = await http.put(
        f"/api/reviewer/tutors/{new_tutor['tutor_id']}/permissions",
        headers=APPROVER_HEADERS,
        json={"active": False},
    )
    assert block_tutor.status_code == 200
    blocked_tutor_login = await http.post(
        "/api/auth/cognito/tutor-login",
        json={"email": "kavya.tutor@synergiescloud.ai", "password": "TutorPassword@1"},
    )
    assert blocked_tutor_login.status_code == 403
    blocked_shared = await http.post(
        "/api/auth/cognito/login",
        json={"email": "kavya.tutor@synergiescloud.ai", "password": "TutorPassword@1"},
    )
    assert blocked_shared.status_code == 403


def test_cognito_admin_client_stays_signed_after_public_client_init():
    """Calling _get_client() (UNSIGNED) must never overwrite _get_admin_client() SigV4 signing."""
    from botocore import UNSIGNED
    from app.services.cognito_service import CognitoService

    service = CognitoService()
    public_client = service._get_client()
    admin_client = service._get_admin_client()
    assert public_client is not admin_client
    assert public_client._client_config.signature_version == UNSIGNED
    assert admin_client._client_config.signature_version != UNSIGNED


@pytest.mark.asyncio
async def test_cognito_approver_login_and_role_isolation(client):
    """Verify Approval Reviewer access requires Cognito 'approvals' group or APPROVER_EMAILS."""
    http, db = client

    for path in (
        "/api/reviewer/users",
        "/api/reviewer/permissions",
        "/api/reviewer/applications",
        "/api/reviewer/publishing/requests",
    ):
        res = await http.get(path)
        assert res.status_code == 401

    # Removed HR SSO ticket endpoint & static API key header no longer bypass Cognito auth
    removed_ticket = await http.post("/api/auth/approver-ticket", headers={"X-Approver-Api-Key": "any-key"})
    assert removed_ticket.status_code == 404
    api_key_attempt = await http.get("/api/reviewer/permissions", headers={"X-Approver-Api-Key": "any-key"})
    assert api_key_attempt.status_code == 401

    # Verified Cognito approver (via 'approvals' group) did not pollute student portal_users
    assert db.get_portal_user("approvals@synergiescloud.ai") is None

    # Regular student Cognito sign-in cannot access reviewer endpoints
    await http.post(
        "/api/auth/cognito/signup",
        json={
            "name": "Regular Learner",
            "email": "regular.learner@synergiescloud.ai",
            "mobile_number": "+919876543211",
            "password": "StrongPassword!1",
        },
    )
    await http.post(
        "/api/auth/cognito/confirm",
        json={"email": "regular.learner@synergiescloud.ai", "code": "123456"},
    )
    student_login = await http.post(
        "/api/auth/cognito/login",
        json={"email": "regular.learner@synergiescloud.ai", "password": "StrongPassword!1"},
    )
    assert student_login.status_code == 200
    assert student_login.json()["user"]["role"] == "student"

    forbidden_res = await http.get(
        "/api/reviewer/permissions",
        headers={"Authorization": f"Bearer {student_login.json()['token']}"},
    )
    assert forbidden_res.status_code == 403

    # Adding an email to APPROVER_EMAILS grants approvals role on Cognito sign-in even without group
    await http.post(
        "/api/auth/cognito/signup",
        json={
            "name": "Lead Approver",
            "email": "lead.approver@synergiescloud.ai",
            "mobile_number": "+919876543212",
            "password": "StrongPassword!1",
        },
    )
    await http.post(
        "/api/auth/cognito/confirm",
        json={"email": "lead.approver@synergiescloud.ai", "code": "123456"},
    )
    settings = get_settings()
    settings.approver_emails = "lead.approver@synergiescloud.ai"
    allowlisted_login = await http.post(
        "/api/auth/cognito/login",
        json={"email": "lead.approver@synergiescloud.ai", "password": "StrongPassword!1"},
    )
    assert allowlisted_login.status_code == 200
    assert allowlisted_login.json()["user"]["role"] == "approvals"
    assert allowlisted_login.json()["user"]["auth_provider"] == "cognito"

    allowed_perms = await http.get(
        "/api/reviewer/permissions",
        headers={"Authorization": f"Bearer {allowlisted_login.json()['token']}"},
    )
    assert allowed_perms.status_code == 200


@pytest.mark.asyncio
async def test_google_oauth_all_roles_and_reviewer_remove_student_tutor(client):
    """Verify Google OAuth role resolution and Reviewer removal of both students and tutors."""
    from app.services.google_auth_service import GoogleAuthService

    http, db = client
    settings = get_settings()

    # Google config endpoint exposes public client ID
    cfg_res = await http.get("/api/auth/google/config")
    assert cfg_res.status_code == 200
    assert cfg_res.json()["enabled"] is True
    assert cfg_res.json()["client_id"] == "test-google-client-id.apps.googleusercontent.com"

    # Real GoogleAuthService fails closed (503) if GOOGLE_CLIENT_ID is unconfigured
    prev_gid = settings.google_client_id
    settings.google_client_id = ""
    with pytest.raises(HTTPException) as exc_info:
        GoogleAuthService().verify_id_token("a.b.c")
    assert exc_info.value.status_code == 503
    settings.google_client_id = prev_gid

    # 1. Google Sign-In for a new learner creates a pending portal_user visible to Reviewer
    g_student_res = await http.post("/api/auth/google", json={"id_token": "google-token-student"})
    assert g_student_res.status_code == 200
    g_student_body = g_student_res.json()
    assert g_student_body["user"]["role"] == "student"
    assert g_student_body["user"]["auth_provider"] == "google"
    assert g_student_body["user"]["portal_access_status"] == "pending"
    g_student_id = g_student_body["user"]["user_id"]

    users_list = (await http.get("/api/reviewer/users", headers=APPROVER_HEADERS)).json()["users"]
    assert any(u["user_id"] == g_student_id for u in users_list)

    # Approve Google learner and verify /api/auth/me reflects approved status
    approve_g = await http.post(f"/api/reviewer/users/{g_student_id}/approve", headers=APPROVER_HEADERS)
    assert approve_g.status_code == 200
    me_g = await http.get("/api/auth/me", headers={"Authorization": f"Bearer {g_student_body['token']}"})
    assert me_g.status_code == 200
    assert me_g.json()["user"]["portal_access_status"] == "approved"

    # 2. Google Sign-In matching an active Tutor maps directly to tutor role
    g_tutor_res = await http.post("/api/auth/google", json={"id_token": "google-token-tutor"})
    assert g_tutor_res.status_code == 200
    assert g_tutor_res.json()["user"]["role"] == "tutor"
    assert g_tutor_res.json()["user"]["user_id"] == "tutor-a"

    # 3. Google Sign-In matching APPROVER_EMAILS maps directly to approvals role
    settings.approver_emails = "lead.approver@synergiescloud.ai"
    g_approver_res = await http.post("/api/auth/google", json={"id_token": "google-token-approver"})
    assert g_approver_res.status_code == 200
    assert g_approver_res.json()["user"]["role"] == "approvals"
    assert g_approver_res.json()["user"]["auth_provider"] == "google"
    g_approver_headers = {"Authorization": f"Bearer {g_approver_res.json()['token']}"}

    # 4. Approver removes the student permanently
    del_student = await http.delete(f"/api/reviewer/users/{g_student_id}", headers=g_approver_headers)
    assert del_student.status_code == 200
    assert del_student.json()["deleted"] is True
    assert db.get_portal_user_by_id(g_student_id) is None
    repeat_del_student = await http.delete(f"/api/reviewer/users/{g_student_id}", headers=g_approver_headers)
    assert repeat_del_student.status_code == 404

    # 5. Approver removes a tutor permanently and clears all course assignments
    assert len(db.list_assignments_for_tutor("tutor-a")) > 0
    del_tutor = await http.delete("/api/reviewer/tutors/tutor-a", headers=g_approver_headers)
    assert del_tutor.status_code == 200
    assert del_tutor.json()["deleted"] is True
    assert db.get_tutor("tutor-a") is None
    assert db.list_assignments_for_tutor("tutor-a") == []
    repeat_del_tutor = await http.delete("/api/reviewer/tutors/tutor-a", headers=g_approver_headers)
    assert repeat_del_tutor.status_code == 404

