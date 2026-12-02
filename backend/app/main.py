"""FastAPI application entrypoint for Synergies Internship Learning Portal."""

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from app.config import get_settings
from app.routers import assignments, auth, content, courses, progress, publishing, student, tutors

settings = get_settings()

app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    description="Unified Student Portal and Multiple-Tutor Dashboard backed by DynamoDB, S3, and CloudFront.",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins_list,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router)
app.include_router(tutors.router)
app.include_router(courses.router)
app.include_router(content.router)
app.include_router(publishing.router)
app.include_router(assignments.router)
app.include_router(progress.router)
app.include_router(student.router)


@app.get("/health")
def health_check():
    """Health check endpoint."""
    return {"status": "ok", "service": settings.app_name, "version": settings.app_version}
