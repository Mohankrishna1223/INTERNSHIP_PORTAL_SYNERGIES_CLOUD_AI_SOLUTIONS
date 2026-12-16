/**
 * Unified API client for Synergies Internship Learning Portal.
 * Supports same-origin Vercel (/api/*) or external VITE_API_BASE_URL,
 * plus automatic S3 presigned upload fallback when files exceed Vercel's 4.5 MB body limit.
 */

const API_BASE = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/+$/, "");
const DIRECT_UPLOAD_MAX_BYTES = 4 * 1024 * 1024;

async function request(path, options = {}) {
  const res = await fetch(`${API_BASE}${path}`, options);
  const contentType = res.headers.get("content-type") || "";
  const data = contentType.includes("application/json") ? await res.json() : await res.text();
  if (!res.ok) {
    const detail = data?.detail;
    const message =
      typeof detail === "string"
        ? detail
        : detail?.message || (Array.isArray(detail?.errors) ? detail.errors.join(" ") : `Request failed (${res.status})`);
    const err = new Error(message);
    err.status = res.status;
    err.code = detail?.code;
    err.errors = detail?.errors || [];
    throw err;
  }
  return data;
}

const MIME_BY_EXT = {
  mp4: "video/mp4",
  m4v: "video/x-m4v",
  mov: "video/quicktime",
  webm: "video/webm",
  mkv: "video/x-matroska",
  avi: "video/x-msvideo",
  pdf: "application/pdf",
  zip: "application/zip",
};

function resolveFileContentType(file) {
  if (file?.type) return file.type;
  const ext = (file?.name || "").split(".").pop()?.toLowerCase();
  return (ext && MIME_BY_EXT[ext]) || "application/octet-stream";
}

async function uploadWithPresignFallback({
  file,
  directPath,
  directForm,
  directHeaders,
  presignPath,
  presignHeaders,
  presignBody,
}) {
  if (file.size <= DIRECT_UPLOAD_MAX_BYTES) {
    try {
      return await request(directPath, {
        method: "POST",
        headers: directHeaders,
        body: directForm,
      });
    } catch (err) {
      if (err.status !== 413) {
        throw err;
      }
    }
  }

  const contentType = resolveFileContentType(file);
  const presign = await request(presignPath, {
    method: "POST",
    headers: { ...presignHeaders, "Content-Type": "application/json" },
    body: JSON.stringify({ ...presignBody, file_name: file.name, content_type: contentType }),
  });

  let s3Res;
  try {
    s3Res = await fetch(presign.upload_url, {
      method: "PUT",
      headers: { "Content-Type": contentType },
      body: file,
    });
  } catch {
    throw new Error(
      "Direct S3 upload blocked by network or bucket CORS preflight (check S3 CORS allows PUT from this origin)."
    );
  }
  if (!s3Res.ok) {
    throw new Error(`Direct S3 upload failed (${s3Res.status}). Check S3 bucket CORS and IAM PutObject permissions.`);
  }

  return {
    s3_key: presign.s3_key,
    file_name: file.name,
    content_type: contentType,
    size_bytes: file.size,
    delivery_url: presign.delivery_url || "",
  };
}

export function tutorHeaders(tutorId, extra = {}) {
  return {
    "X-Tutor-Id": tutorId,
    ...extra,
  };
}

const AUTH_SESSION_STORAGE = "synergy_auth_session";

function getActiveAuthToken() {
  try {
    const raw = localStorage.getItem(AUTH_SESSION_STORAGE);
    if (!raw) return "";
    return JSON.parse(raw)?.token || "";
  } catch {
    return "";
  }
}

export function reviewerHeaders(extra = {}) {
  const headers = { ...extra };
  const token = getActiveAuthToken();
  if (token && !headers.Authorization) {
    headers.Authorization = `Bearer ${token}`;
  }
  return headers;
}

export function studentHeaders(student, extra = {}) {
  return {
    "X-Student-Id": student.student_id,
    "X-Student-Name": student.student_name,
    ...extra,
  };
}

export const portalApi = {
  // Authentication
  login: (email, password) =>
    request("/api/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    }),

  getAuthMe: (token) =>
    request("/api/auth/me", {
      headers: { Authorization: `Bearer ${token}` },
    }),

  updateMyProfile: (token, payload) =>
    request("/api/auth/me/profile", {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    }),

  uploadMyAvatar: (token, file) => {
    const form = new FormData();
    form.append("file", file);
    return request("/api/auth/me/avatar", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
      },
      body: form,
    });
  },

  removeMyAvatar: (token) =>
    request("/api/auth/me/avatar", {
      method: "DELETE",
      headers: {
        Authorization: `Bearer ${token}`,
      },
    }),

  changeMyPassword: (token, currentPassword, newPassword) =>
    request("/api/auth/me/change-password", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({
        current_password: currentPassword,
        new_password: newPassword,
      }),
    }),

  cognitoSignup: (payload) =>
    request("/api/auth/cognito/signup", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  cognitoConfirm: (payload) =>
    request("/api/auth/cognito/confirm", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }),

  cognitoResendCode: (email) =>
    request("/api/auth/cognito/resend-code", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email }),
    }),

  cognitoLogin: (email, password) =>
    request("/api/auth/cognito/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    }),

  cognitoTutorLogin: (email, password) =>
    request("/api/auth/cognito/tutor-login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    }),

  getGoogleConfig: () => request("/api/auth/google/config"),

  googleLogin: (idToken) =>
    request("/api/auth/google", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id_token: idToken }),
    }),

  requestPortalAccess: (token, note = "") =>
    request("/api/auth/cognito/request-access", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ note }),
    }),

  // Public / shared
  listTutors: () => request("/api/tutors"),
  listCourses: () => request("/api/courses"),

  // Tutor Dashboard
  getTutorOverview: (tutorId) =>
    request("/api/tutors/me/overview", { headers: tutorHeaders(tutorId) }),

  updateTutorProfile: (tutorId, payload) =>
    request("/api/tutors/me/profile", {
      method: "PUT",
      headers: tutorHeaders(tutorId, { "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    }),

  getTutorCurriculum: (tutorId, courseId) =>
    request(`/api/tutors/me/courses/${courseId}/curriculum`, { headers: tutorHeaders(tutorId) }),

  createWeek: (tutorId, courseId, payload) =>
    request(`/api/courses/${courseId}/weeks`, {
      method: "POST",
      headers: tutorHeaders(tutorId, { "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    }),

  createDay: (tutorId, courseId, weekId, payload) =>
    request(`/api/courses/${courseId}/weeks/${weekId}/days`, {
      method: "POST",
      headers: tutorHeaders(tutorId, { "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    }),

  updateCourseSchedule: (tutorId, courseId, payload) =>
    request(`/api/courses/${courseId}/schedule`, {
      method: "PUT",
      headers: tutorHeaders(tutorId, { "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    }),

  uploadTutorFile: (tutorId, courseId, category, file, { replaceS3Key = "" } = {}) => {
    const form = new FormData();
    form.append("course_id", courseId);
    form.append("category", category);
    if (replaceS3Key) {
      form.append("replace_s3_key", replaceS3Key);
    }
    form.append("file", file);
    const presignBody = { course_id: courseId, category };
    if (replaceS3Key) {
      presignBody.replace_s3_key = replaceS3Key;
    }
    return uploadWithPresignFallback({
      file,
      directPath: "/api/tutor/content/uploads/direct",
      directForm: form,
      directHeaders: tutorHeaders(tutorId),
      presignPath: "/api/tutor/content/uploads/presign",
      presignHeaders: tutorHeaders(tutorId),
      presignBody,
    });
  },

  saveLessonDraft: (tutorId, payload) =>
    request("/api/tutor/content/lessons/draft", {
      method: "POST",
      headers: tutorHeaders(tutorId, { "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    }),

  previewLesson: (tutorId, lessonId) =>
    request(`/api/tutor/content/lessons/${lessonId}/preview`, {
      headers: tutorHeaders(tutorId),
    }),

  upsertAssignment: (tutorId, lessonId, payload) =>
    request(`/api/tutor/assignments/lesson/${lessonId}`, {
      method: "PUT",
      headers: tutorHeaders(tutorId, { "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    }),

  validateLesson: (tutorId, lessonId) =>
    request(`/api/tutor/publishing/lessons/${lessonId}/validate`, {
      headers: tutorHeaders(tutorId),
    }),

  markReadyToPublish: (tutorId, lessonId) =>
    request(`/api/tutor/publishing/lessons/${lessonId}/ready`, {
      method: "POST",
      headers: tutorHeaders(tutorId),
    }),

  publishLesson: (tutorId, lessonId, note = "") =>
    request(`/api/tutor/publishing/lessons/${lessonId}/publish`, {
      method: "POST",
      headers: tutorHeaders(tutorId, { "Content-Type": "application/json" }),
      body: JSON.stringify({ note }),
    }),

  unpublishLesson: (tutorId, lessonId) =>
    request(`/api/tutor/publishing/lessons/${lessonId}/unpublish`, {
      method: "POST",
      headers: tutorHeaders(tutorId),
    }),

  listLessonVersions: (tutorId, lessonId) =>
    request(`/api/tutor/publishing/lessons/${lessonId}/versions`, {
      headers: tutorHeaders(tutorId),
    }),

  listPublishRequests: () =>
    request("/api/reviewer/publishing/requests", { headers: reviewerHeaders() }),

  approveLessonPublish: (lessonId, reviewerName = "Curriculum Approver", note = "") =>
    request(`/api/reviewer/publishing/lessons/${lessonId}/approve`, {
      method: "POST",
      headers: reviewerHeaders({
        "Content-Type": "application/json",
        "X-Reviewer-Name": reviewerName,
      }),
      body: JSON.stringify({ note }),
    }),

  suggestLessonEdit: (lessonId, suggestion, reviewerName = "Curriculum Approver") =>
    request(`/api/reviewer/publishing/lessons/${lessonId}/suggest-edit`, {
      method: "POST",
      headers: reviewerHeaders({
        "Content-Type": "application/json",
        "X-Reviewer-Name": reviewerName,
      }),
      body: JSON.stringify({ suggestion }),
    }),

  listApplicationRequests: () =>
    request("/api/reviewer/applications", { headers: reviewerHeaders() }),

  approveStudentApplication: (applicationId, reviewerName = "Curriculum Approver", note = "") =>
    request(`/api/reviewer/applications/${applicationId}/approve`, {
      method: "POST",
      headers: reviewerHeaders({
        "Content-Type": "application/json",
        "X-Reviewer-Name": reviewerName,
      }),
      body: JSON.stringify({ note }),
    }),

  rejectStudentApplication: (applicationId, reviewerName = "Curriculum Approver", note = "") =>
    request(`/api/reviewer/applications/${applicationId}/reject`, {
      method: "POST",
      headers: reviewerHeaders({
        "Content-Type": "application/json",
        "X-Reviewer-Name": reviewerName,
      }),
      body: JSON.stringify({ note }),
    }),

  listUserAccessRequests: () =>
    request("/api/reviewer/users", { headers: reviewerHeaders() }),

  approveUserAccess: (userId, reviewerName = "Curriculum Approver", note = "") =>
    request(`/api/reviewer/users/${userId}/approve`, {
      method: "POST",
      headers: reviewerHeaders({
        "Content-Type": "application/json",
        "X-Reviewer-Name": reviewerName,
      }),
      body: JSON.stringify({ note }),
    }),

  rejectUserAccess: (userId, reviewerName = "Curriculum Approver", note = "") =>
    request(`/api/reviewer/users/${userId}/reject`, {
      method: "POST",
      headers: reviewerHeaders({
        "Content-Type": "application/json",
        "X-Reviewer-Name": reviewerName,
      }),
      body: JSON.stringify({ note }),
    }),

  getPermissionManager: () =>
    request("/api/reviewer/permissions", { headers: reviewerHeaders() }),

  updateUserPermissions: (userId, permissions, reviewerName = "Curriculum Approver") =>
    request(`/api/reviewer/users/${userId}/permissions`, {
      method: "PUT",
      headers: reviewerHeaders({
        "Content-Type": "application/json",
        "X-Reviewer-Name": reviewerName,
      }),
      body: JSON.stringify({ permissions }),
    }),

  blockUserAccess: (userId, reason = "", reviewerName = "Curriculum Approver") =>
    request(`/api/reviewer/users/${userId}/block`, {
      method: "POST",
      headers: reviewerHeaders({
        "Content-Type": "application/json",
        "X-Reviewer-Name": reviewerName,
      }),
      body: JSON.stringify({ reason }),
    }),

  unblockUserAccess: (userId, reviewerName = "Curriculum Approver", note = "") =>
    request(`/api/reviewer/users/${userId}/unblock`, {
      method: "POST",
      headers: reviewerHeaders({
        "Content-Type": "application/json",
        "X-Reviewer-Name": reviewerName,
      }),
      body: JSON.stringify({ note }),
    }),

  updateTutorPermissions: (tutorId, payload) =>
    request(`/api/reviewer/tutors/${tutorId}/permissions`, {
      method: "PUT",
      headers: reviewerHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    }),

  registerTutor: (payload, reviewerName = "Curriculum Approver") =>
    request("/api/reviewer/tutors", {
      method: "POST",
      headers: reviewerHeaders({
        "Content-Type": "application/json",
        "X-Reviewer-Name": reviewerName,
      }),
      body: JSON.stringify(payload),
    }),

  removePortalUser: (userId) =>
    request(`/api/reviewer/users/${userId}`, {
      method: "DELETE",
      headers: reviewerHeaders(),
    }),

  removeTutor: (tutorId) =>
    request(`/api/reviewer/tutors/${tutorId}`, {
      method: "DELETE",
      headers: reviewerHeaders(),
    }),

  getTutorCourseProgress: (tutorId, courseId) =>
    request(`/api/tutor/progress/course/${courseId}`, {
      headers: tutorHeaders(tutorId),
    }),

  listCourseSubmissions: (tutorId, courseId) =>
    request(`/api/tutor/assignments/course/${courseId}/submissions`, {
      headers: tutorHeaders(tutorId),
    }),

  reviewSubmission: (tutorId, submissionId, payload) =>
    request(`/api/tutor/assignments/submissions/${submissionId}/review`, {
      method: "POST",
      headers: tutorHeaders(tutorId, { "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    }),

  // Student Portal
  getStudentCurriculum: (student, courseId) =>
    request(`/api/student/courses/${courseId}/curriculum`, {
      headers: studentHeaders(student),
    }),

  updateVideoProgress: (student, lessonId, watchedSeconds, completed) =>
    request(`/api/student/progress/lessons/${lessonId}/video`, {
      method: "POST",
      headers: studentHeaders(student, { "Content-Type": "application/json" }),
      body: JSON.stringify({ watched_seconds: watchedSeconds, completed }),
    }),

  submitAssessment: (student, lessonId, answers) =>
    request(`/api/student/progress/lessons/${lessonId}/assessment`, {
      method: "POST",
      headers: studentHeaders(student, { "Content-Type": "application/json" }),
      body: JSON.stringify({ answers }),
    }),

  uploadStudentSubmissionFile: (student, courseId, file) => {
    const form = new FormData();
    form.append("course_id", courseId);
    form.append("file", file);
    return uploadWithPresignFallback({
      file,
      directPath: "/api/student/assignments/upload-submission",
      directForm: form,
      directHeaders: studentHeaders(student),
      presignPath: "/api/student/assignments/uploads/presign",
      presignHeaders: studentHeaders(student),
      presignBody: { course_id: courseId, category: "submissions" },
    });
  },

  submitAssignment: (student, payload) =>
    request("/api/student/assignments/submit", {
      method: "POST",
      headers: studentHeaders(student, { "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    }),

  listStudentSubmissions: (student) =>
    request("/api/student/submissions", { headers: studentHeaders(student) }),

  applyInternship: (student, payload) =>
    request("/api/student/applications", {
      method: "POST",
      headers: studentHeaders(student, { "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    }),

  listApplications: (student) =>
    request("/api/student/applications", { headers: studentHeaders(student) }),
};
