"""Provision DynamoDB tables and seed initial tutors, courses, and assignments."""

from datetime import datetime, timezone
import sys
from pathlib import Path

from botocore.exceptions import ClientError

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.config import get_settings
from app.services.aws_clients import get_dynamodb_client, get_dynamodb_resource


ALL_PERMISSIONS = [
    "view",
    "upload_video",
    "create_assignment",
    "edit_lesson",
    "publish_lesson",
    "view_progress",
]


TABLE_DEFINITIONS = [
    {
        "base": "tutors",
        "KeySchema": [{"AttributeName": "tutor_id", "KeyType": "HASH"}],
        "AttributeDefinitions": [{"AttributeName": "tutor_id", "AttributeType": "S"}],
    },
    {
        "base": "courses",
        "KeySchema": [{"AttributeName": "course_id", "KeyType": "HASH"}],
        "AttributeDefinitions": [{"AttributeName": "course_id", "AttributeType": "S"}],
    },
    {
        "base": "course_tutor_assignments",
        "KeySchema": [
            {"AttributeName": "course_id", "KeyType": "HASH"},
            {"AttributeName": "tutor_id", "KeyType": "RANGE"},
        ],
        "AttributeDefinitions": [
            {"AttributeName": "course_id", "AttributeType": "S"},
            {"AttributeName": "tutor_id", "AttributeType": "S"},
        ],
        "GlobalSecondaryIndexes": [
            {
                "IndexName": "tutor-index",
                "KeySchema": [{"AttributeName": "tutor_id", "KeyType": "HASH"}],
                "Projection": {"ProjectionType": "ALL"},
            }
        ],
    },
    {
        "base": "course_weeks",
        "KeySchema": [
            {"AttributeName": "course_id", "KeyType": "HASH"},
            {"AttributeName": "week_id", "KeyType": "RANGE"},
        ],
        "AttributeDefinitions": [
            {"AttributeName": "course_id", "AttributeType": "S"},
            {"AttributeName": "week_id", "AttributeType": "S"},
        ],
    },
    {
        "base": "course_days",
        "KeySchema": [
            {"AttributeName": "week_id", "KeyType": "HASH"},
            {"AttributeName": "day_id", "KeyType": "RANGE"},
        ],
        "AttributeDefinitions": [
            {"AttributeName": "week_id", "AttributeType": "S"},
            {"AttributeName": "day_id", "AttributeType": "S"},
        ],
    },
    {
        "base": "lesson_content",
        "KeySchema": [{"AttributeName": "lesson_id", "KeyType": "HASH"}],
        "AttributeDefinitions": [
            {"AttributeName": "lesson_id", "AttributeType": "S"},
            {"AttributeName": "course_id", "AttributeType": "S"},
        ],
        "GlobalSecondaryIndexes": [
            {
                "IndexName": "course-index",
                "KeySchema": [{"AttributeName": "course_id", "KeyType": "HASH"}],
                "Projection": {"ProjectionType": "ALL"},
            }
        ],
    },
    {
        "base": "content_versions",
        "KeySchema": [
            {"AttributeName": "lesson_id", "KeyType": "HASH"},
            {"AttributeName": "version_number", "KeyType": "RANGE"},
        ],
        "AttributeDefinitions": [
            {"AttributeName": "lesson_id", "AttributeType": "S"},
            {"AttributeName": "version_number", "AttributeType": "N"},
        ],
    },
    {
        "base": "assignments",
        "KeySchema": [{"AttributeName": "assignment_id", "KeyType": "HASH"}],
        "AttributeDefinitions": [
            {"AttributeName": "assignment_id", "AttributeType": "S"},
            {"AttributeName": "lesson_id", "AttributeType": "S"},
            {"AttributeName": "course_id", "AttributeType": "S"},
        ],
        "GlobalSecondaryIndexes": [
            {
                "IndexName": "lesson-index",
                "KeySchema": [{"AttributeName": "lesson_id", "KeyType": "HASH"}],
                "Projection": {"ProjectionType": "ALL"},
            },
            {
                "IndexName": "course-index",
                "KeySchema": [{"AttributeName": "course_id", "KeyType": "HASH"}],
                "Projection": {"ProjectionType": "ALL"},
            },
        ],
    },
    {
        "base": "student_progress",
        "KeySchema": [
            {"AttributeName": "student_id", "KeyType": "HASH"},
            {"AttributeName": "lesson_id", "KeyType": "RANGE"},
        ],
        "AttributeDefinitions": [
            {"AttributeName": "student_id", "AttributeType": "S"},
            {"AttributeName": "lesson_id", "AttributeType": "S"},
            {"AttributeName": "course_id", "AttributeType": "S"},
        ],
        "GlobalSecondaryIndexes": [
            {
                "IndexName": "course-index",
                "KeySchema": [{"AttributeName": "course_id", "KeyType": "HASH"}],
                "Projection": {"ProjectionType": "ALL"},
            }
        ],
    },
    {
        "base": "student_submissions",
        "KeySchema": [{"AttributeName": "submission_id", "KeyType": "HASH"}],
        "AttributeDefinitions": [
            {"AttributeName": "submission_id", "AttributeType": "S"},
            {"AttributeName": "course_id", "AttributeType": "S"},
            {"AttributeName": "student_id", "AttributeType": "S"},
        ],
        "GlobalSecondaryIndexes": [
            {
                "IndexName": "course-index",
                "KeySchema": [{"AttributeName": "course_id", "KeyType": "HASH"}],
                "Projection": {"ProjectionType": "ALL"},
            },
            {
                "IndexName": "student-index",
                "KeySchema": [{"AttributeName": "student_id", "KeyType": "HASH"}],
                "Projection": {"ProjectionType": "ALL"},
            },
        ],
    },
    {
        "base": "internship_applications",
        "KeySchema": [{"AttributeName": "application_id", "KeyType": "HASH"}],
        "AttributeDefinitions": [
            {"AttributeName": "application_id", "AttributeType": "S"},
            {"AttributeName": "student_id", "AttributeType": "S"},
        ],
        "GlobalSecondaryIndexes": [
            {
                "IndexName": "student-index",
                "KeySchema": [{"AttributeName": "student_id", "KeyType": "HASH"}],
                "Projection": {"ProjectionType": "ALL"},
            }
        ],
    },
]


def ensure_tables():
    settings = get_settings()
    client = get_dynamodb_client()
    existing = set(client.list_tables().get("TableNames", []))

    for spec in TABLE_DEFINITIONS:
        table_name = settings.table_name(spec["base"])
        if table_name in existing:
            print(f"Table exists: {table_name}")
            continue

        params = {
            "TableName": table_name,
            "KeySchema": spec["KeySchema"],
            "AttributeDefinitions": spec["AttributeDefinitions"],
            "BillingMode": "PAY_PER_REQUEST",
        }
        if "GlobalSecondaryIndexes" in spec:
            params["GlobalSecondaryIndexes"] = spec["GlobalSecondaryIndexes"]

        print(f"Creating table: {table_name}...")
        client.create_table(**params)
        waiter = client.get_waiter("table_exists")
        waiter.wait(TableName=table_name)
        print(f"Created table: {table_name}")


def seed_initial_data():
    settings = get_settings()
    ddb = get_dynamodb_resource()
    now = datetime.now(timezone.utc).isoformat()

    tutors = [
        {
            "tutor_id": "tutor-a",
            "name": "Tutor A — Dr. Aarav Sharma",
            "email": "tutor.a@synergiescloud.ai",
            "specialty": "Generative AI & Agentic AI",
            "active": True,
        },
        {
            "tutor_id": "tutor-b",
            "name": "Tutor B — Priya Nair",
            "email": "tutor.b@synergiescloud.ai",
            "specialty": "Python & Data Science",
            "active": True,
        },
        {
            "tutor_id": "tutor-c",
            "name": "Tutor C — Vikram Rao",
            "email": "tutor.c@synergiescloud.ai",
            "specialty": "AWS Cloud & DevOps",
            "active": True,
        },
        {
            "tutor_id": "tutor-d",
            "name": "Tutor D — Ananya Verma",
            "email": "tutor.d@synergiescloud.ai",
            "specialty": "Machine Learning & Deep Learning",
            "active": True,
        },
    ]

    courses = [
        {
            "course_id": "course-genai",
            "title": "Generative AI Engineering Internship",
            "slug": "generative-ai",
            "category": "Generative AI",
            "description": "Build production LLM apps, RAG pipelines, prompt engineering, and evaluation workflows.",
            "duration_weeks": 4,
            "level": "Intermediate",
        },
        {
            "course_id": "course-agentic-ai",
            "title": "Agentic AI Systems Internship",
            "slug": "agentic-ai",
            "category": "Agentic AI",
            "description": "Design autonomous tool-using agents, multi-agent orchestration, and memory architectures.",
            "duration_weeks": 4,
            "level": "Advanced",
        },
        {
            "course_id": "course-python",
            "title": "Python Backend & Automation Internship",
            "slug": "python",
            "category": "Python",
            "description": "Master modern Python, FastAPI services, async programming, and testing.",
            "duration_weeks": 4,
            "level": "Beginner",
        },
        {
            "course_id": "course-datascience",
            "title": "Applied Data Science Internship",
            "slug": "data-science",
            "category": "Data Science",
            "description": "Statistical modeling, exploratory analysis, feature engineering, and visualization.",
            "duration_weeks": 4,
            "level": "Intermediate",
        },
        {
            "course_id": "course-aws",
            "title": "AWS Cloud Architecture Internship",
            "slug": "aws-cloud",
            "category": "AWS Cloud",
            "description": "Architect serverless, DynamoDB, S3, CloudFront, IAM, and cloud-native workloads.",
            "duration_weeks": 4,
            "level": "Intermediate",
        },
        {
            "course_id": "course-devops",
            "title": "DevOps & CI/CD Engineering Internship",
            "slug": "devops",
            "category": "DevOps",
            "description": "Containers, Terraform, CI/CD automation, observability, and cloud deployments.",
            "duration_weeks": 4,
            "level": "Intermediate",
        },
        {
            "course_id": "course-ml",
            "title": "Machine Learning Engineering Internship",
            "slug": "machine-learning",
            "category": "Machine Learning",
            "description": "Supervised and unsupervised ML pipelines, model tuning, and deployment.",
            "duration_weeks": 4,
            "level": "Intermediate",
        },
        {
            "course_id": "course-dl",
            "title": "Deep Learning & Neural Networks Internship",
            "slug": "deep-learning",
            "category": "Deep Learning",
            "description": "PyTorch neural architectures, CNNs, transformers, and distributed training.",
            "duration_weeks": 4,
            "level": "Advanced",
        },
    ]

    assignments = [
        ("course-genai", "tutor-a"),
        ("course-agentic-ai", "tutor-a"),
        ("course-python", "tutor-b"),
        ("course-datascience", "tutor-b"),
        ("course-aws", "tutor-c"),
        ("course-devops", "tutor-c"),
        ("course-ml", "tutor-d"),
        ("course-dl", "tutor-d"),
    ]

    for tutor in tutors:
        ddb.Table(settings.table_name("tutors")).put_item(Item=tutor)
    for course in courses:
        ddb.Table(settings.table_name("courses")).put_item(Item=course)
    for course_id, tutor_id in assignments:
        ddb.Table(settings.table_name("course_tutor_assignments")).put_item(
            Item={
                "course_id": course_id,
                "tutor_id": tutor_id,
                "permissions": ALL_PERMISSIONS,
                "assigned_at": now,
            }
        )
    print("Seeded tutors, courses, and course-tutor permission assignments.")


if __name__ == "__main__":
    try:
        ensure_tables()
        seed_initial_data()
    except ClientError as exc:
        print(f"AWS DynamoDB error: {exc}", file=sys.stderr)
        sys.exit(1)
