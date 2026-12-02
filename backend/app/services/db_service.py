"""DynamoDB data access layer for all internship portal entities."""

from datetime import datetime, timezone
from decimal import Decimal
from typing import Any, Dict, List, Optional
import uuid

from boto3.dynamodb.conditions import Key

from app.config import get_settings
from app.services.aws_clients import get_dynamodb_resource


def utc_now_iso() -> str:
    """Return current UTC timestamp in ISO-8601 format."""
    return datetime.now(timezone.utc).isoformat()


def _to_dynamo(value: Any) -> Any:
    """Recursively convert floats to Decimal for DynamoDB serialization."""
    if isinstance(value, float):
        return Decimal(str(value))
    if isinstance(value, dict):
        return {k: _to_dynamo(v) for k, v in value.items() if v is not None}
    if isinstance(value, list):
        return [_to_dynamo(v) for v in value]
    return value


def _from_dynamo(value: Any) -> Any:
    """Recursively convert DynamoDB Decimals back to int/float."""
    if isinstance(value, Decimal):
        return int(value) if value % 1 == 0 else float(value)
    if isinstance(value, dict):
        return {k: _from_dynamo(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_from_dynamo(v) for v in value]
    return value


def dedupe_submissions(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Return latest submission per (student_id, assignment_id) sorted newest first."""
    ordered = sorted(items, key=lambda s: s.get("submitted_at", ""), reverse=True)
    seen = set()
    unique: List[Dict[str, Any]] = []
    for item in ordered:
        key = (
            item.get("student_id", ""),
            item.get("assignment_id") or item.get("lesson_id") or item.get("submission_id"),
        )
        if key in seen:
            continue
        seen.add(key)
        unique.append(item)
    return unique


class DatabaseService:
    """Repository wrapping AWS DynamoDB tables for the internship learning portal."""

    def __init__(self, dynamodb_resource=None):
        self._ddb = dynamodb_resource or get_dynamodb_resource()
        self._settings = get_settings()

    def _table(self, base: str):
        return self._ddb.Table(self._settings.table_name(base))

    # ------------------------------------------------------------------
    # Tutors & Course-Tutor Assignments
    # ------------------------------------------------------------------
    def list_tutors(self) -> List[Dict[str, Any]]:
        resp = self._table("tutors").scan()
        items = [_from_dynamo(item) for item in resp.get("Items", [])]
        return sorted(items, key=lambda t: t.get("name", ""))

    def get_tutor(self, tutor_id: str) -> Optional[Dict[str, Any]]:
        resp = self._table("tutors").get_item(Key={"tutor_id": tutor_id})
        item = resp.get("Item")
        return _from_dynamo(item) if item else None

    def update_tutor(self, tutor_id: str, updates: Dict[str, Any]) -> Optional[Dict[str, Any]]:
        existing = self.get_tutor(tutor_id)
        if not existing:
            return None
        updated = {**existing, **updates, "tutor_id": tutor_id}
        self._table("tutors").put_item(Item=_to_dynamo(updated))
        return updated

    def get_tutor_assignment(self, course_id: str, tutor_id: str) -> Optional[Dict[str, Any]]:
        resp = self._table("course_tutor_assignments").get_item(
            Key={"course_id": course_id, "tutor_id": tutor_id}
        )
        item = resp.get("Item")
        return _from_dynamo(item) if item else None

    def list_assignments_for_tutor(self, tutor_id: str) -> List[Dict[str, Any]]:
        resp = self._table("course_tutor_assignments").query(
            IndexName="tutor-index",
            KeyConditionExpression=Key("tutor_id").eq(tutor_id),
        )
        return [_from_dynamo(item) for item in resp.get("Items", [])]

    def list_tutors_for_course(self, course_id: str) -> List[Dict[str, Any]]:
        resp = self._table("course_tutor_assignments").query(
            KeyConditionExpression=Key("course_id").eq(course_id),
        )
        return [_from_dynamo(item) for item in resp.get("Items", [])]

    # ------------------------------------------------------------------
    # Courses, Weeks & Days
    # ------------------------------------------------------------------
    def list_courses(self) -> List[Dict[str, Any]]:
        resp = self._table("courses").scan()
        items = [_from_dynamo(item) for item in resp.get("Items", [])]
        return sorted(items, key=lambda c: c.get("title", ""))

    def get_course(self, course_id: str) -> Optional[Dict[str, Any]]:
        resp = self._table("courses").get_item(Key={"course_id": course_id})
        item = resp.get("Item")
        return _from_dynamo(item) if item else None

    def update_course_duration_weeks(
        self, course_id: str, duration_weeks: int
    ) -> Optional[Dict[str, Any]]:
        course = self.get_course(course_id)
        if not course:
            return None
        updated = {**course, "duration_weeks": int(duration_weeks)}
        self._table("courses").put_item(Item=_to_dynamo(updated))
        return updated

    def list_weeks(self, course_id: str) -> List[Dict[str, Any]]:
        resp = self._table("course_weeks").query(
            KeyConditionExpression=Key("course_id").eq(course_id),
        )
        items = [_from_dynamo(item) for item in resp.get("Items", [])]
        return sorted(items, key=lambda w: w.get("week_number", 0))

    def get_week(self, course_id: str, week_id: str) -> Optional[Dict[str, Any]]:
        resp = self._table("course_weeks").get_item(
            Key={"course_id": course_id, "week_id": week_id}
        )
        item = resp.get("Item")
        return _from_dynamo(item) if item else None

    def create_week(self, course_id: str, data: Dict[str, Any]) -> Dict[str, Any]:
        week_id = f"week-{uuid.uuid4().hex[:10]}"
        item = {
            "course_id": course_id,
            "week_id": week_id,
            "week_number": data["week_number"],
            "title": data["title"],
            "description": data.get("description", ""),
            "is_unlocked_by_default": bool(data.get("is_unlocked_by_default", False)),
            "created_at": utc_now_iso(),
        }
        self._table("course_weeks").put_item(Item=_to_dynamo(item))
        return item

    def list_days(self, week_id: str) -> List[Dict[str, Any]]:
        resp = self._table("course_days").query(
            KeyConditionExpression=Key("week_id").eq(week_id),
        )
        items = [_from_dynamo(item) for item in resp.get("Items", [])]
        return sorted(items, key=lambda d: d.get("day_number", 0))

    def get_day(self, week_id: str, day_id: str) -> Optional[Dict[str, Any]]:
        resp = self._table("course_days").get_item(
            Key={"week_id": week_id, "day_id": day_id}
        )
        item = resp.get("Item")
        return _from_dynamo(item) if item else None

    def create_day(self, course_id: str, week_id: str, data: Dict[str, Any]) -> Dict[str, Any]:
        day_id = f"day-{uuid.uuid4().hex[:10]}"
        item = {
            "week_id": week_id,
            "day_id": day_id,
            "course_id": course_id,
            "day_number": data["day_number"],
            "title": data["title"],
            "created_at": utc_now_iso(),
        }
        self._table("course_days").put_item(Item=_to_dynamo(item))
        return item

    # ------------------------------------------------------------------
    # Lessons & Content Versions
    # ------------------------------------------------------------------
    def get_lesson(self, lesson_id: str) -> Optional[Dict[str, Any]]:
        resp = self._table("lesson_content").get_item(Key={"lesson_id": lesson_id})
        item = resp.get("Item")
        return _from_dynamo(item) if item else None

    def list_lessons_by_course(self, course_id: str) -> List[Dict[str, Any]]:
        resp = self._table("lesson_content").query(
            IndexName="course-index",
            KeyConditionExpression=Key("course_id").eq(course_id),
        )
        return [_from_dynamo(item) for item in resp.get("Items", [])]

    def put_lesson(self, lesson_item: Dict[str, Any]) -> Dict[str, Any]:
        self._table("lesson_content").put_item(Item=_to_dynamo(lesson_item))
        return lesson_item

    def put_content_version(self, version_item: Dict[str, Any]) -> Dict[str, Any]:
        self._table("content_versions").put_item(Item=_to_dynamo(version_item))
        return version_item

    def get_content_version(self, lesson_id: str, version_number: int) -> Optional[Dict[str, Any]]:
        resp = self._table("content_versions").get_item(
            Key={"lesson_id": lesson_id, "version_number": version_number}
        )
        item = resp.get("Item")
        return _from_dynamo(item) if item else None

    def list_content_versions(self, lesson_id: str) -> List[Dict[str, Any]]:
        resp = self._table("content_versions").query(
            KeyConditionExpression=Key("lesson_id").eq(lesson_id),
            ScanIndexForward=False,
        )
        return [_from_dynamo(item) for item in resp.get("Items", [])]

    # ------------------------------------------------------------------
    # Assignments
    # ------------------------------------------------------------------
    def get_assignment(self, assignment_id: str) -> Optional[Dict[str, Any]]:
        resp = self._table("assignments").get_item(Key={"assignment_id": assignment_id})
        item = resp.get("Item")
        return _from_dynamo(item) if item else None

    def get_assignment_by_lesson(self, lesson_id: str) -> Optional[Dict[str, Any]]:
        resp = self._table("assignments").query(
            IndexName="lesson-index",
            KeyConditionExpression=Key("lesson_id").eq(lesson_id),
        )
        items = resp.get("Items", [])
        return _from_dynamo(items[0]) if items else None

    def list_assignments_by_course(self, course_id: str) -> List[Dict[str, Any]]:
        resp = self._table("assignments").query(
            IndexName="course-index",
            KeyConditionExpression=Key("course_id").eq(course_id),
        )
        return [_from_dynamo(item) for item in resp.get("Items", [])]

    def put_assignment(self, item: Dict[str, Any]) -> Dict[str, Any]:
        self._table("assignments").put_item(Item=_to_dynamo(item))
        return item

    # ------------------------------------------------------------------
    # Student Progress, Submissions & Applications
    # ------------------------------------------------------------------
    def get_student_progress(self, student_id: str, lesson_id: str) -> Optional[Dict[str, Any]]:
        resp = self._table("student_progress").get_item(
            Key={"student_id": student_id, "lesson_id": lesson_id}
        )
        item = resp.get("Item")
        return _from_dynamo(item) if item else None

    def list_student_progress(self, student_id: str) -> List[Dict[str, Any]]:
        resp = self._table("student_progress").query(
            KeyConditionExpression=Key("student_id").eq(student_id),
        )
        return [_from_dynamo(item) for item in resp.get("Items", [])]

    def list_course_progress(self, course_id: str) -> List[Dict[str, Any]]:
        resp = self._table("student_progress").query(
            IndexName="course-index",
            KeyConditionExpression=Key("course_id").eq(course_id),
        )
        return [_from_dynamo(item) for item in resp.get("Items", [])]

    def put_student_progress(self, item: Dict[str, Any]) -> Dict[str, Any]:
        self._table("student_progress").put_item(Item=_to_dynamo(item))
        return item

    def get_submission(self, submission_id: str) -> Optional[Dict[str, Any]]:
        resp = self._table("student_submissions").get_item(Key={"submission_id": submission_id})
        item = resp.get("Item")
        return _from_dynamo(item) if item else None

    def put_submission(self, item: Dict[str, Any]) -> Dict[str, Any]:
        self._table("student_submissions").put_item(Item=_to_dynamo(item))
        return item

    def delete_submission(self, submission_id: str) -> None:
        self._table("student_submissions").delete_item(Key={"submission_id": submission_id})

    def list_submissions_by_course(self, course_id: str) -> List[Dict[str, Any]]:
        resp = self._table("student_submissions").query(
            IndexName="course-index",
            KeyConditionExpression=Key("course_id").eq(course_id),
        )
        items = [_from_dynamo(item) for item in resp.get("Items", [])]
        return dedupe_submissions(items)

    def list_submissions_by_student(self, student_id: str) -> List[Dict[str, Any]]:
        resp = self._table("student_submissions").query(
            IndexName="student-index",
            KeyConditionExpression=Key("student_id").eq(student_id),
        )
        items = [_from_dynamo(item) for item in resp.get("Items", [])]
        return dedupe_submissions(items)

    def get_application(self, application_id: str) -> Optional[Dict[str, Any]]:
        resp = self._table("internship_applications").get_item(
            Key={"application_id": application_id}
        )
        item = resp.get("Item")
        return _from_dynamo(item) if item else None

    def put_application(self, item: Dict[str, Any]) -> Dict[str, Any]:
        self._table("internship_applications").put_item(Item=_to_dynamo(item))
        return item

    def list_applications_by_student(self, student_id: str) -> List[Dict[str, Any]]:
        resp = self._table("internship_applications").query(
            IndexName="student-index",
            KeyConditionExpression=Key("student_id").eq(student_id),
        )
        items = [_from_dynamo(item) for item in resp.get("Items", [])]
        return sorted(items, key=lambda a: a.get("created_at", ""), reverse=True)

    def list_all_applications(self) -> List[Dict[str, Any]]:
        resp = self._table("internship_applications").scan()
        items = [_from_dynamo(item) for item in resp.get("Items", [])]
        return sorted(items, key=lambda a: a.get("created_at", ""), reverse=True)
