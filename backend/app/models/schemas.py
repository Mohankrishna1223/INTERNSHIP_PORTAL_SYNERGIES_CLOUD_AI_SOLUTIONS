"""Pydantic schemas for the Synergies Internship Learning Portal."""

from enum import Enum
from typing import List, Optional
from pydantic import BaseModel, Field


class ContentStatus(str, Enum):
    """Four-stage controlled publishing lifecycle states."""

    DRAFT = "draft"
    READY_TO_PUBLISH = "ready_to_publish"
    PUBLISHED = "published"
    UNPUBLISHED = "unpublished"


class TutorPermission(str, Enum):
    """Granular course-level permissions for tutors."""

    VIEW_COURSE = "view"
    UPLOAD_VIDEO = "upload_video"
    CREATE_ASSIGNMENT = "create_assignment"
    EDIT_LESSON = "edit_lesson"
    PUBLISH_LESSON = "publish_lesson"
    VIEW_PROGRESS = "view_progress"


class TutorOut(BaseModel):
    tutor_id: str
    name: str
    email: str
    specialty: str
    active: bool = True


class TutorProfileUpdate(BaseModel):
    name: str = Field(min_length=1)
    email: str = Field(min_length=3)
    specialty: str = ""
    settings: dict = Field(default_factory=dict)


class CourseOut(BaseModel):
    course_id: str
    title: str
    slug: str
    category: str
    description: str
    duration_weeks: int
    level: str
    assigned_tutors: List[str] = Field(default_factory=list)


class CourseScheduleUpdate(BaseModel):
    duration_weeks: int = Field(ge=1, le=52)
    days_per_week: int = Field(default=5, ge=1, le=7)


class WeekCreate(BaseModel):
    week_number: int = Field(ge=1)
    title: str = Field(min_length=1)
    description: str = ""
    is_unlocked_by_default: bool = False


class WeekOut(BaseModel):
    course_id: str
    week_id: str
    week_number: int
    title: str
    description: str = ""
    is_unlocked_by_default: bool = False
    created_at: str


class DayCreate(BaseModel):
    day_number: int = Field(ge=1)
    title: str = Field(min_length=1)


class DayOut(BaseModel):
    week_id: str
    day_id: str
    course_id: str
    day_number: int
    title: str
    created_at: str


class VideoMetadata(BaseModel):
    s3_key: str = ""
    title: str = ""
    description: str = ""
    duration_seconds: int = 0
    file_name: str = ""
    content_type: str = "video/mp4"
    playback_url: Optional[str] = None


class LearningMaterial(BaseModel):
    material_id: str
    title: str
    material_type: str = "PDF"  # PDF, Notes, Code, Reference
    s3_key: str
    file_name: str
    download_url: Optional[str] = None


class LearningMaterialCreate(BaseModel):
    title: str = Field(min_length=1)
    material_type: str = "PDF"
    s3_key: str = Field(min_length=1)
    file_name: str = Field(min_length=1)


class QuizQuestion(BaseModel):
    question_id: str
    prompt: str = Field(min_length=1)
    options: List[str] = Field(min_length=2)
    correct_index: int = Field(ge=0)


class AssessmentConfig(BaseModel):
    title: str = ""
    passing_score: int = Field(default=70, ge=0, le=100)
    questions: List[QuizQuestion] = Field(default_factory=list)


class AssignmentUpsert(BaseModel):
    title: str = Field(min_length=1)
    instructions: str = Field(min_length=1)
    attachment_s3_key: str = ""
    attachment_file_name: str = ""
    submission_formats: List[str] = Field(default_factory=lambda: ["PDF", "DOCX", "ZIP", "GitHub URL"])
    due_at: str = Field(min_length=1)
    max_score: int = Field(default=100, ge=1)


class AssignmentOut(BaseModel):
    assignment_id: str
    lesson_id: str
    course_id: str
    week_id: str
    day_id: str
    title: str
    instructions: str
    attachment_s3_key: str = ""
    attachment_file_name: str = ""
    attachment_url: Optional[str] = None
    submission_formats: List[str] = Field(default_factory=list)
    due_at: str
    max_score: int = 100
    created_by: str
    updated_at: str


class LessonDraftUpsert(BaseModel):
    course_id: str
    week_id: str
    day_id: str
    title: str = Field(min_length=1)
    description: str = ""
    video: Optional[VideoMetadata] = None
    materials: List[LearningMaterial] = Field(default_factory=list)
    assessment: Optional[AssessmentConfig] = None
    change_note: str = ""


class LessonOut(BaseModel):
    lesson_id: str
    course_id: str
    week_id: str
    day_id: str
    title: str
    description: str
    status: ContentStatus
    current_draft_version: int = 1
    published_version: Optional[int] = None
    video: Optional[VideoMetadata] = None
    materials: List[LearningMaterial] = Field(default_factory=list)
    assessment: Optional[AssessmentConfig] = None
    assignment: Optional[AssignmentOut] = None
    published_by: Optional[str] = None
    published_by_name: Optional[str] = None
    published_at: Optional[str] = None
    unpublished_by: Optional[str] = None
    unpublished_at: Optional[str] = None
    updated_by: Optional[str] = None
    updated_at: str


class ContentVersionOut(BaseModel):
    lesson_id: str
    version_number: int
    course_id: str
    week_id: str
    day_id: str
    title: str
    description: str
    status: ContentStatus
    video: Optional[VideoMetadata] = None
    materials: List[LearningMaterial] = Field(default_factory=list)
    assessment: Optional[AssessmentConfig] = None
    assignment_snapshot: Optional[dict] = None
    created_by: str
    created_at: str
    published_by: Optional[str] = None
    published_by_name: Optional[str] = None
    published_at: Optional[str] = None
    unpublished_by: Optional[str] = None
    unpublished_at: Optional[str] = None
    change_note: str = ""


class PublishValidationResult(BaseModel):
    valid: bool
    errors: List[str] = Field(default_factory=list)


class PublishActionRequest(BaseModel):
    note: str = ""


class ReviewDecisionRequest(BaseModel):
    note: str = ""


class SuggestEditRequest(BaseModel):
    suggestion: str = Field(min_length=1)


class PresignUploadRequest(BaseModel):
    course_id: str
    category: str  # "videos", "materials", "assignments", "submissions"
    file_name: str
    content_type: str = "application/octet-stream"
    replace_s3_key: Optional[str] = None


class PresignUploadResponse(BaseModel):
    s3_key: str
    upload_url: str
    expires_in: int


class StudentSubmissionCreate(BaseModel):
    assignment_id: str
    submission_format: str
    submission_s3_key: str = ""
    submission_file_name: str = ""
    github_url: str = ""
    notes: str = ""


class SubmissionReviewRequest(BaseModel):
    score: int = Field(ge=0, le=100)
    feedback: str = ""


class StudentSubmissionOut(BaseModel):
    submission_id: str
    assignment_id: str
    lesson_id: str
    course_id: str
    student_id: str
    student_name: str
    submission_format: str
    submission_s3_key: str = ""
    submission_file_name: str = ""
    submission_url: Optional[str] = None
    github_url: str = ""
    notes: str = ""
    status: str
    score: Optional[int] = None
    feedback: str = ""
    submitted_at: str


class VideoProgressUpdate(BaseModel):
    watched_seconds: int = Field(ge=0)
    completed: bool = False


class AssessmentAttemptRequest(BaseModel):
    answers: List[int]


class AssessmentQuestionResult(BaseModel):
    question_id: str
    selected_index: int
    correct_index: int
    correct_option: str = ""
    is_correct: bool


class AssessmentAttemptOut(BaseModel):
    lesson_id: str
    score: int
    passed: bool
    correct_count: int
    total_questions: int
    results: List[AssessmentQuestionResult] = Field(default_factory=list)


class InternshipApplicationCreate(BaseModel):
    student_name: str = Field(min_length=1)
    student_email: str = Field(min_length=3)
    course_id: str
    motivation: str = Field(min_length=5)
    portfolio_url: str = ""
    resume_drive_url: str = ""


class InternshipApplicationOut(BaseModel):
    application_id: str
    student_id: str
    student_name: str
    student_email: str
    course_id: str
    motivation: str
    portfolio_url: str = ""
    resume_drive_url: str = ""
    status: str
    created_at: str
