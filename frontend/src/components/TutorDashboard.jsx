import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowsClockwise,
  BookOpen,
  Calendar,
  CaretDown,
  CaretRight,
  CheckCircle,
  ClipboardText,
  ClockCounterClockwise,
  Eye,
  FileText,
  FloppyDisk,
  FolderPlus,
  Lock,
  Plus,
  RocketLaunch,
  Trash,
  Users,
  VideoCamera,
  WarningCircle,
  XCircle,
} from "@phosphor-icons/react";
import { portalApi } from "../api";
import LessonPreviewModal from "./LessonPreviewModal";
import { CircularProgressOverlay, TutorDashboardSkeleton } from "./LoadingStates";
import { RevealSection, TaglineRevealSection } from "./PortalDesignBlocks";

const SUBMISSION_FORMAT_OPTIONS = ["PDF", "DOCX", "ZIP", "GitHub URL"];

function StatusBadge({ status }) {
  const labels = {
    draft: "Draft (Private)",
    ready_to_publish: "Ready to Publish",
    published: "Published (Live)",
    unpublished: "Unpublished (Hidden)",
  };
  return <span className={`badge badge-${status || "draft"}`}>{labels[status] || status}</span>;
}

function toDateInputValue(isoString) {
  if (!isoString) return "2026-12-20";
  const match = String(isoString).match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : "2026-12-20";
}

function fromDateInputValue(dateStr) {
  if (!dateStr) return "2026-12-20T23:59:00Z";
  return `${dateStr}T23:59:00Z`;
}

export default function TutorDashboard({
  tutorId,
  userSettings = {},
  onApprovalQueueChanged,
}) {
  // Streamlined 3 tabs: "courses" (My Courses & Schedule) | "studio" (Lesson Editor) | "progress" (Learner Grading)
  const [activeTab, setActiveTab] = useState("studio");
  const [overview, setOverview] = useState(null);
  const [selectedCourseId, setSelectedCourseId] = useState("");
  const [curriculum, setCurriculum] = useState(null);
  const [selectedWeekId, setSelectedWeekId] = useState("");
  const [selectedDayId, setSelectedDayId] = useState("");
  const [progressData, setProgressData] = useState(null);
  const [versions, setVersions] = useState([]);
  const [previewLesson, setPreviewLesson] = useState(null);

  const [banner, setBanner] = useState(null);
  const [busy, setBusy] = useState(false);
  const [actionProgress, setActionProgress] = useState(null);
  const [overviewLoading, setOverviewLoading] = useState(true);
  const [curriculumLoading, setCurriculumLoading] = useState(false);
  const [progressLoading, setProgressLoading] = useState(false);
  const [refreshingStatus, setRefreshingStatus] = useState(false);

  // Collapsible optional sections (keep UI clean and minimal typing by default)
  const [showScheduleControls, setShowScheduleControls] = useState(false);
  const [showVideoExtras, setShowVideoExtras] = useState(false);
  const [showMaterialsSection, setShowMaterialsSection] = useState(false);
  const [showAssignmentExtras, setShowAssignmentExtras] = useState(false);
  const [expandedSubmissionUsers, setExpandedSubmissionUsers] = useState({});
  const [showQuizSection, setShowQuizSection] = useState(false);
  const [showAuditHistory, setShowAuditHistory] = useState(false);

  // Schedule state
  const [scheduleWeeks, setScheduleWeeks] = useState(4);
  const [weekForm, setWeekForm] = useState({
    week_number: 1,
    title: "",
    description: "",
    is_unlocked_by_default: false,
  });
  const [dayForm, setDayForm] = useState({ day_number: 1, title: "" });

  // Lesson Draft Editor state
  const [lessonId, setLessonId] = useState("");
  const [lessonStatus, setLessonStatus] = useState("draft");
  const [lessonMeta, setLessonMeta] = useState({
    current_draft_version: 1,
    published_version: null,
    published_by_name: "",
    published_at: "",
  });
  const [lessonApproval, setLessonApproval] = useState({
    publish_approved: false,
    publish_approval_status: "none",
    edit_suggestion: "",
    publish_reviewed_by: "",
    publish_reviewed_at: "",
  });
  const [lessonTitle, setLessonTitle] = useState("");
  const [lessonDescription, setLessonDescription] = useState("");
  const [changeNote, setChangeNote] = useState("");

  // Video state
  const [video, setVideo] = useState({
    s3_key: "",
    title: "",
    description: "",
    duration_seconds: 0,
    file_name: "",
    content_type: "video/mp4",
  });
  const [videoUploadState, setVideoUploadState] = useState({ status: "idle", message: "" });

  // Materials state
  const [materials, setMaterials] = useState([]);
  const [materialTitle, setMaterialTitle] = useState("");
  const [materialType, setMaterialType] = useState("PDF");

  // Assignment state
  const [assignment, setAssignment] = useState({
    title: "",
    instructions: "",
    attachment_s3_key: "",
    attachment_file_name: "",
    submission_formats: userSettings.defaultSubmissionFormats?.length
      ? userSettings.defaultSubmissionFormats
      : ["PDF", "GitHub URL"],
    due_at: "2026-12-20T23:59:00Z",
    max_score: userSettings.defaultMaxScore || 100,
  });

  // Quiz state
  const [assessmentTitle, setAssessmentTitle] = useState("");
  const [passingScore, setPassingScore] = useState(userSettings.defaultPassingScore || 70);
  const [questions, setQuestions] = useState([]);

  // Submission review state
  const [reviewDraft, setReviewDraft] = useState({});

  const assignedCourses = useMemo(() => overview?.courses || [], [overview]);

  useEffect(() => {
    loadOverview();
  }, [tutorId]);

  useEffect(() => {
    if (selectedCourseId) {
      loadCurriculum(selectedCourseId);
      loadProgress(selectedCourseId);
    }
  }, [selectedCourseId, tutorId]);

  useEffect(() => {
    if (!actionProgress) return;
    const id = setInterval(() => {
      setActionProgress((prev) => {
        if (!prev || prev.percent >= prev.ceiling) return prev;
        return { ...prev, percent: prev.percent + 1 };
      });
    }, 180);
    return () => clearInterval(id);
  }, [Boolean(actionProgress)]);

  function updateActionStep(percent, ceiling, subtitle) {
    setActionProgress((prev) =>
      prev
        ? {
            ...prev,
            percent: Math.max(prev.percent, percent),
            ceiling: Math.max(prev.ceiling, ceiling),
            subtitle: subtitle || prev.subtitle,
          }
        : prev
    );
  }

  async function loadOverview() {
    setOverviewLoading(true);
    try {
      setBanner(null);
      const data = await portalApi.getTutorOverview(tutorId);
      setOverview(data);
      const firstCourse = data.courses?.[0]?.course_id || "";
      setSelectedCourseId((prev) =>
        data.courses?.some((c) => c.course_id === prev) ? prev : firstCourse
      );
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setOverviewLoading(false);
    }
  }

  async function loadCurriculum(courseId) {
    setCurriculumLoading(true);
    try {
      const data = await portalApi.getTutorCurriculum(tutorId, courseId);
      setCurriculum(data);
      if (data.course?.duration_weeks) {
        setScheduleWeeks(data.course.duration_weeks);
      }
      const weeks = data.weeks || [];
      if (weeks.length > 0) {
        const nextWeek = weeks.find((w) => w.week_id === selectedWeekId) || weeks[0];
        setSelectedWeekId(nextWeek.week_id);
        const days = nextWeek.days || [];
        if (days.length > 0) {
          const nextDay = days.find((d) => d.day_id === selectedDayId) || days[0];
          setSelectedDayId(nextDay.day_id);
          loadDayIntoEditor(nextDay);
        } else {
          setSelectedDayId("");
          resetLessonEditor();
        }
      } else {
        setSelectedWeekId("");
        setSelectedDayId("");
        resetLessonEditor();
      }
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setCurriculumLoading(false);
    }
  }

  async function handleRefreshPublishStatus() {
    if (!selectedCourseId || refreshingStatus) return;
    setRefreshingStatus(true);
    try {
      const data = await portalApi.getTutorCurriculum(tutorId, selectedCourseId);
      setCurriculum(data);
      const weeks = data.weeks || [];
      const activeWeek = weeks.find((w) => w.week_id === selectedWeekId) || weeks[0];
      const days = activeWeek?.days || [];
      const activeDay = days.find((d) => d.day_id === selectedDayId) || days[0];
      const l = activeDay?.lesson || null;

      if (l) {
        setLessonStatus(l.status || "draft");
        setLessonMeta({
          current_draft_version: l.current_draft_version || 1,
          published_version: l.published_version ?? null,
          published_by_name: l.published_by_name || "",
          published_at: l.published_at || "",
        });
        setLessonApproval({
          publish_approved: Boolean(l.publish_approved),
          publish_approval_status: l.publish_approval_status || "none",
          edit_suggestion: l.edit_suggestion || "",
          publish_reviewed_by: l.publish_reviewed_by || "",
          publish_reviewed_at: l.publish_reviewed_at || "",
        });
        try {
          const vData = await portalApi.listLessonVersions(tutorId, l.lesson_id);
          setVersions(vData.versions || []);
        } catch {
          // Non-blocking audit log refresh
        }

        if (l.status === "published") {
          setBanner({
            type: "success",
            text: `Refreshed: "${l.title}" is Published (v${l.published_version}) on Student Portal.`,
          });
        } else if (l.publish_approved) {
          setBanner({
            type: "success",
            text: `Refreshed: Approved to Publish by ${l.publish_reviewed_by || "Reviewer"}. Publish button unlocked.`,
          });
        } else if (l.publish_approval_status === "changes_requested") {
          setBanner({
            type: "warning",
            text: `Refreshed: Reviewer suggested edits on "${l.title}" (Publish remains locked).`,
          });
        } else if (l.status === "ready_to_publish") {
          setBanner({
            type: "warning",
            text: `Refreshed: "${l.title}" is waiting for Publish Approval (not yet approved/published).`,
          });
        } else {
          setBanner({
            type: "success",
            text: `Refreshed: "${l.title}" is currently in Draft (not published).`,
          });
        }
      } else {
        setLessonStatus("draft");
        setLessonApproval({
          publish_approved: false,
          publish_approval_status: "none",
          edit_suggestion: "",
          publish_reviewed_by: "",
          publish_reviewed_at: "",
        });
        setBanner({
          type: "warning",
          text: "Refreshed: No saved lesson content yet for this day (not published).",
        });
      }
      onApprovalQueueChanged?.();
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setRefreshingStatus(false);
    }
  }

  async function loadProgress(courseId) {
    setProgressLoading(true);
    try {
      const data = await portalApi.getTutorCourseProgress(tutorId, courseId);
      setProgressData(data);
    } catch {
      setProgressData(null);
    } finally {
      setProgressLoading(false);
    }
  }

  function resetLessonEditor() {
    setLessonId("");
    setLessonStatus("draft");
    setLessonMeta({
      current_draft_version: 1,
      published_version: null,
      published_by_name: "",
      published_at: "",
    });
    setLessonApproval({
      publish_approved: false,
      publish_approval_status: "none",
      edit_suggestion: "",
      publish_reviewed_by: "",
      publish_reviewed_at: "",
    });
    setLessonTitle("");
    setLessonDescription("");
    setChangeNote("");
    setVideo({
      s3_key: "",
      title: "",
      description: "",
      duration_seconds: 0,
      file_name: "",
      content_type: "video/mp4",
    });
    setVideoUploadState({ status: "idle", message: "" });
    setMaterials([]);
    setShowMaterialsSection(false);
    setAssignment({
      title: "",
      instructions: "",
      attachment_s3_key: "",
      attachment_file_name: "",
      submission_formats: userSettings.defaultSubmissionFormats?.length
        ? userSettings.defaultSubmissionFormats
        : ["PDF", "GitHub URL"],
      due_at: "2026-12-20T23:59:00Z",
      max_score: userSettings.defaultMaxScore || 100,
    });
    setAssessmentTitle("");
    setPassingScore(userSettings.defaultPassingScore || 70);
    setQuestions([]);
    setShowQuizSection(false);
    setVersions([]);
  }

  async function loadDayIntoEditor(dayObj) {
    if (!dayObj || !dayObj.lesson) {
      resetLessonEditor();
      return;
    }
    const l = dayObj.lesson;
    setLessonId(l.lesson_id);
    setLessonStatus(l.status || "draft");
    setLessonMeta({
      current_draft_version: l.current_draft_version || 1,
      published_version: l.published_version ?? null,
      published_by_name: l.published_by_name || "",
      published_at: l.published_at || "",
    });
    setLessonApproval({
      publish_approved: Boolean(l.publish_approved),
      publish_approval_status: l.publish_approval_status || "none",
      edit_suggestion: l.edit_suggestion || "",
      publish_reviewed_by: l.publish_reviewed_by || "",
      publish_reviewed_at: l.publish_reviewed_at || "",
    });
    setLessonTitle(l.title || "");
    setLessonDescription(l.description || "");
    setVideo(
      l.video || {
        s3_key: "",
        title: "",
        description: "",
        duration_seconds: 0,
        file_name: "",
        content_type: "video/mp4",
      }
    );
    setVideoUploadState(
      l.video?.s3_key
        ? { status: "done", message: `Stored in S3: ${l.video.s3_key}` }
        : { status: "idle", message: "" }
    );
    const mats = l.materials || [];
    setMaterials(mats);
    setShowMaterialsSection(mats.length > 0);
    if (l.assignment) {
      setAssignment({
        title: l.assignment.title || "",
        instructions: l.assignment.instructions || "",
        attachment_s3_key: l.assignment.attachment_s3_key || "",
        attachment_file_name: l.assignment.attachment_file_name || "",
        submission_formats: l.assignment.submission_formats || ["PDF", "GitHub URL"],
        due_at: l.assignment.due_at || "2026-12-20T23:59:00Z",
        max_score: l.assignment.max_score || 100,
      });
    } else {
      setAssignment({
        title: "",
        instructions: "",
        attachment_s3_key: "",
        attachment_file_name: "",
        submission_formats: ["PDF", "GitHub URL"],
        due_at: "2026-12-20T23:59:00Z",
        max_score: 100,
      });
    }
    if (l.assessment) {
      setAssessmentTitle(l.assessment.title || "");
      setPassingScore(l.assessment.passing_score ?? 70);
      const loadedQ = l.assessment.questions || [];
      setQuestions(loadedQ);
      setShowQuizSection(loadedQ.length > 0);
    } else {
      setAssessmentTitle("");
      setPassingScore(70);
      setQuestions([]);
      setShowQuizSection(false);
    }
    try {
      const vData = await portalApi.listLessonVersions(tutorId, l.lesson_id);
      setVersions(vData.versions || []);
    } catch {
      setVersions([]);
    }
  }

  async function handleUpdateSchedule(e) {
    e.preventDefault();
    if (!selectedCourseId) return;
    setBusy(true);
    setBanner(null);
    try {
      const weeksNum = Math.max(1, Number(scheduleWeeks) || 4);
      await portalApi.updateCourseSchedule(tutorId, selectedCourseId, {
        duration_weeks: weeksNum,
        days_per_week: 5,
      });
      await Promise.all([loadCurriculum(selectedCourseId), loadOverview()]);
      setBanner({
        type: "success",
        text: `Updated internship schedule to ${weeksNum} weeks (5 days per week).`,
      });
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateWeek(e) {
    e.preventDefault();
    if (!selectedCourseId) return;
    setBusy(true);
    setBanner(null);
    try {
      await portalApi.createWeek(tutorId, selectedCourseId, {
        ...weekForm,
        week_number: Number(weekForm.week_number),
      });
      setWeekForm((prev) => ({
        ...prev,
        week_number: Number(prev.week_number) + 1,
        title: "",
        description: "",
      }));
      await loadCurriculum(selectedCourseId);
      await loadOverview();
      setBanner({ type: "success", text: "Week created successfully." });
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function handleCreateDay(e) {
    e.preventDefault();
    if (!selectedCourseId || !selectedWeekId) return;
    setBusy(true);
    setBanner(null);
    try {
      await portalApi.createDay(tutorId, selectedCourseId, selectedWeekId, {
        day_number: Number(dayForm.day_number),
        title: dayForm.title,
      });
      setDayForm((prev) => ({ ...prev, day_number: Number(prev.day_number) + 1, title: "" }));
      await loadCurriculum(selectedCourseId);
      setBanner({ type: "success", text: "Day lesson slot created successfully." });
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function handleVideoUpload(e) {
    const file = e.target.files?.[0];
    if (!file || !selectedCourseId) return;
    setBusy(true);
    setBanner(null);
    const existingS3Key = video?.s3_key || "";
    setVideoUploadState({
      status: "uploading",
      message: existingS3Key
        ? `Replacing existing S3 video with ${file.name}...`
        : `Uploading ${file.name} to S3...`,
    });
    try {
      const uploaded = await portalApi.uploadTutorFile(tutorId, selectedCourseId, "videos", file, {
        replaceS3Key: existingS3Key,
      });
      const fallbackTitle =
        lessonTitle.trim() || file.name.replace(/\.[^/.]+$/, "");
      setVideo((prev) => ({
        ...prev,
        s3_key: uploaded.s3_key,
        file_name: uploaded.file_name,
        content_type: uploaded.content_type || "video/mp4",
        playback_url: uploaded.delivery_url || prev.playback_url,
        title: prev.title?.trim() || fallbackTitle,
      }));
      setVideoUploadState({ status: "done", message: `Uploaded: ${uploaded.file_name}` });
      setBanner({
        type: "success",
        text: existingS3Key
          ? `Replaced video at same S3 location: ${uploaded.s3_key}`
          : `Uploaded video: ${uploaded.file_name}`,
      });
    } catch (err) {
      setVideoUploadState({ status: "error", message: `Upload failed: ${err.message}` });
      setBanner({ type: "error", text: err.message });
    } finally {
      e.target.value = "";
      setBusy(false);
    }
  }

  async function handleMaterialUpload(e) {
    const file = e.target.files?.[0];
    if (!file || !selectedCourseId) return;
    setBusy(true);
    setBanner(null);
    try {
      const uploaded = await portalApi.uploadTutorFile(tutorId, selectedCourseId, "materials", file);
      setMaterials((prev) => [
        ...prev,
        {
          material_id: `mat-${Date.now()}`,
          title: materialTitle.trim() || file.name,
          material_type: materialType,
          s3_key: uploaded.s3_key,
          file_name: uploaded.file_name,
        },
      ]);
      setMaterialTitle("");
      setBanner({ type: "success", text: `Added material: ${uploaded.file_name}` });
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function handleAssignmentAttachmentUpload(e) {
    const file = e.target.files?.[0];
    if (!file || !selectedCourseId) return;
    setBusy(true);
    setBanner(null);
    try {
      const uploaded = await portalApi.uploadTutorFile(tutorId, selectedCourseId, "assignments", file);
      setAssignment((prev) => ({
        ...prev,
        attachment_s3_key: uploaded.s3_key,
        attachment_file_name: uploaded.file_name,
      }));
      setBanner({ type: "success", text: `Uploaded assignment attachment: ${uploaded.file_name}` });
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function saveDraftAndMaybeAssignment(rangeStart = 10, rangeEnd = 100) {
    if (!selectedCourseId || !selectedWeekId || !selectedDayId) {
      throw new Error("Select a Course, Week, and Day first.");
    }
    const span = rangeEnd - rangeStart;
    const at = (ratio) => Math.round(rangeStart + span * ratio);

    const resolvedVideo = video.s3_key
      ? {
          ...video,
          title:
            video.title?.trim() ||
            lessonTitle.trim() ||
            video.file_name?.replace(/\.[^/.]+$/, "") ||
            "Lesson Video",
          duration_seconds: Number(video.duration_seconds) || 0,
        }
      : null;

    const assessmentPayload =
      questions.length > 0
        ? {
            title: assessmentTitle.trim() || `${lessonTitle || "Lesson"} Quiz`,
            passing_score: Number(passingScore) || 70,
            questions,
          }
        : null;

    updateActionStep(at(0.1), at(0.35), "Saving lesson content draft...");
    const draftRes = await portalApi.saveLessonDraft(tutorId, {
      course_id: selectedCourseId,
      week_id: selectedWeekId,
      day_id: selectedDayId,
      title: lessonTitle,
      description: lessonDescription,
      video: resolvedVideo,
      materials,
      assessment: assessmentPayload,
      change_note: changeNote,
    });
    const savedLesson = draftRes.lesson;
    setLessonId(savedLesson.lesson_id);

    if (assignment.title.trim() && assignment.instructions.trim()) {
      updateActionStep(at(0.42), at(0.58), "Saving lesson assignment...");
      await portalApi.upsertAssignment(tutorId, savedLesson.lesson_id, {
        ...assignment,
        due_at: assignment.due_at || "2026-12-20T23:59:00Z",
        max_score: Number(assignment.max_score) || 100,
      });
    }
    updateActionStep(at(0.62), at(0.78), "Refreshing course curriculum...");
    await loadCurriculum(selectedCourseId);
    updateActionStep(at(0.8), at(0.92), "Updating dashboard overview...");
    await loadOverview();
    updateActionStep(at(0.93), Math.min(98, at(0.99)), "Syncing version history...");
    const vData = await portalApi.listLessonVersions(tutorId, savedLesson.lesson_id);
    setVersions(vData.versions || []);
    return savedLesson;
  }

  async function handleSaveDraft() {
    setBusy(true);
    setBanner(null);
    setActionProgress({
      title: "Saving Draft...",
      subtitle: "Updating lesson content and assignment privately.",
      percent: 10,
      ceiling: 32,
    });
    try {
      const saved = await saveDraftAndMaybeAssignment(10, 98);
      setActionProgress((prev) => (prev ? { ...prev, percent: 100, ceiling: 100 } : prev));
      setBanner({
        type: "success",
        text: `Draft v${saved.current_draft_version} saved privately.`,
      });
    } catch (err) {
      setBanner({ type: "error", text: err.message, errors: err.errors });
    } finally {
      setActionProgress(null);
      setBusy(false);
    }
  }

  async function handleOpenPreview() {
    setBusy(true);
    setBanner(null);
    setActionProgress({
      title: "Loading Student Preview...",
      subtitle: "Saving latest draft changes and generating preview...",
      percent: 10,
      ceiling: 30,
    });
    try {
      const saved = await saveDraftAndMaybeAssignment(10, 75);
      updateActionStep(78, 95, "Loading student-facing preview...");
      const preview = await portalApi.previewLesson(tutorId, saved.lesson_id);
      setActionProgress((prev) => (prev ? { ...prev, percent: 100, ceiling: 100 } : prev));
      setPreviewLesson(preview.lesson);
    } catch (err) {
      setBanner({ type: "error", text: err.message, errors: err.errors });
    } finally {
      setActionProgress(null);
      setBusy(false);
    }
  }

  async function handleMarkReady(explicitLessonId = null) {
    setBusy(true);
    setBanner(null);
    setActionProgress({
      title: "Marking Ready to Publish...",
      subtitle: "Validating lesson requirements...",
      percent: 12,
      ceiling: 35,
    });
    try {
      let targetId = explicitLessonId;
      if (!targetId) {
        const saved = await saveDraftAndMaybeAssignment(12, 65);
        targetId = saved.lesson_id;
      }
      updateActionStep(targetId && explicitLessonId ? 30 : 68, 82, "Submitting publish approval request...");
      const res = await portalApi.markReadyToPublish(tutorId, targetId);
      setLessonStatus(res.lesson.status);
      setLessonApproval({
        publish_approved: Boolean(res.lesson.publish_approved),
        publish_approval_status: res.lesson.publish_approval_status || "pending",
        edit_suggestion: res.lesson.edit_suggestion || "",
        publish_reviewed_by: res.lesson.publish_reviewed_by || "",
        publish_reviewed_at: res.lesson.publish_reviewed_at || "",
      });
      if (previewLesson) setPreviewLesson(res.lesson);
      updateActionStep(84, 93, "Refreshing course curriculum...");
      await loadCurriculum(selectedCourseId);
      updateActionStep(94, 98, "Updating dashboard overview...");
      await loadOverview();
      onApprovalQueueChanged?.();
      setActionProgress((prev) => (prev ? { ...prev, percent: 100, ceiling: 100 } : prev));
      setBanner({
        type: "success",
        text: "Validation passed! Sent to Publish Approvals. Publish unlocks once approved.",
      });
    } catch (err) {
      setBanner({ type: "error", text: err.message, errors: err.errors });
    } finally {
      setActionProgress(null);
      setBusy(false);
    }
  }

  async function handlePublish(explicitLessonId = null) {
    const targetId = explicitLessonId || lessonId;
    if (!targetId) {
      setBanner({ type: "error", text: "Save and submit this lesson for approval before publishing." });
      return;
    }
    setBusy(true);
    setBanner(null);
    try {
      const res = await portalApi.publishLesson(tutorId, targetId, changeNote);
      setLessonStatus(res.lesson.status);
      setLessonApproval({
        publish_approved: Boolean(res.lesson.publish_approved),
        publish_approval_status: res.lesson.publish_approval_status || "approved",
        edit_suggestion: res.lesson.edit_suggestion || "",
        publish_reviewed_by: res.lesson.publish_reviewed_by || "",
        publish_reviewed_at: res.lesson.publish_reviewed_at || "",
      });
      setPreviewLesson(null);
      await loadCurriculum(selectedCourseId);
      await loadOverview();
      onApprovalQueueChanged?.();
      const vData = await portalApi.listLessonVersions(tutorId, targetId);
      setVersions(vData.versions || []);
      setBanner({
        type: "success",
        text: `Published v${res.lesson.published_version} to Student Portal!`,
      });
    } catch (err) {
      setBanner({ type: "error", text: err.message, errors: err.errors });
    } finally {
      setBusy(false);
    }
  }

  async function handleUnpublish() {
    if (!lessonId) return;
    setBusy(true);
    setBanner(null);
    try {
      const res = await portalApi.unpublishLesson(tutorId, lessonId);
      setLessonStatus(res.lesson.status);
      setLessonApproval({
        publish_approved: false,
        publish_approval_status: "none",
        edit_suggestion: "",
        publish_reviewed_by: "",
        publish_reviewed_at: "",
      });
      await loadCurriculum(selectedCourseId);
      await loadOverview();
      onApprovalQueueChanged?.();
      setBanner({
        type: "warning",
        text: "Lesson unpublished from Student Portal. Student progress & submissions preserved.",
      });
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  function addQuizQuestion() {
    setShowQuizSection(true);
    setQuestions((prev) => [
      ...prev,
      {
        question_id: `q-${Date.now()}`,
        prompt: "",
        options: ["", "", "", ""],
        correct_index: 0,
      },
    ]);
  }

  async function handleReviewSubmission(submissionId) {
    const draft = reviewDraft[submissionId] || { score: 90, feedback: "Good work!" };
    setBusy(true);
    try {
      await portalApi.reviewSubmission(tutorId, submissionId, {
        score: Number(draft.score),
        feedback: draft.feedback || "",
      });
      await loadProgress(selectedCourseId);
      setBanner({ type: "success", text: "Submission reviewed and graded." });
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  const currentWeek = curriculum?.weeks?.find((w) => w.week_id === selectedWeekId);
  const currentDays = currentWeek?.days || [];

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="sidebar-section-label">Tutor Workspace</div>
        <button
          className={`nav-item ${activeTab === "studio" ? "active" : ""}`}
          onClick={() => setActiveTab("studio")}
        >
          <VideoCamera size={17} /> Lesson Editor
        </button>
        <button
          className={`nav-item ${activeTab === "courses" ? "active" : ""}`}
          onClick={() => setActiveTab("courses")}
        >
          <BookOpen size={17} /> Courses & Schedule
        </button>
        <button
          className={`nav-item ${activeTab === "progress" ? "active" : ""}`}
          onClick={() => setActiveTab("progress")}
        >
          <Users size={16} /> Learner Grading
        </button>

        <div className="sidebar-section-label" style={{ marginTop: 16 }}>
          Active Course
        </div>
        <select
          className="select"
          value={selectedCourseId}
          onChange={(e) => setSelectedCourseId(e.target.value)}
        >
          {assignedCourses.map((c) => (
            <option key={c.course_id} value={c.course_id}>
              {c.title}
            </option>
          ))}
        </select>

        <div className="stats-grid" style={{ gridTemplateColumns: "1fr 1fr", marginTop: 12, gap: 8 }}>
          <div className="stat-card" style={{ padding: 12 }}>
            <div className="caption-2 muted">Drafts</div>
            <div className="stat-value" style={{ fontSize: 18 }}>{overview?.stats?.drafts ?? 0}</div>
          </div>
          <div className="stat-card" style={{ padding: 12 }}>
            <div className="caption-2 muted">Live</div>
            <div className="stat-value" style={{ fontSize: 18, color: "var(--success)" }}>
              {overview?.stats?.published_lessons ?? 0}
            </div>
          </div>
        </div>
      </aside>

      <main className="main-area">
        <section className="hero-banner">
          <div className="hero-watermark" aria-hidden="true">
            <img src="/logo.png" alt="" className="hero-watermark-img" />
          </div>
          <div className="hero-content">
            <div className="hero-eyebrow">
              {overview?.tutor?.name || "Tutor Studio"} · {overview?.tutor?.specialty || "Course Author"}
            </div>
            <h1 className="hero-title">
              {activeTab === "studio" ? (
                <>
                  Lesson Authoring
                  <br />
                  and Publish Studio
                </>
              ) : activeTab === "courses" ? (
                <>
                  Assigned Courses
                  <br />
                  and Week Schedule
                </>
              ) : (
                <>
                  Learner Progress
                  <br />
                  and Lab Grading
                </>
              )}
            </h1>
            <p className="hero-sub">
              {activeTab === "studio" ? (
                <>
                  Pick a day, add lesson details and assignment,
                  <br />
                  then request publish approval.
                </>
              ) : activeTab === "courses" ? (
                <>
                  Select a course track or open any week
                  <br />
                  and day slot to author content.
                </>
              ) : (
                <>
                  Track cohort completion rates
                  <br />
                  and grade submitted lab work.
                </>
              )}
            </p>
          </div>
          <div className="hero-metrics">
            <div className="hero-pill-stat">
              <strong>{overview?.stats?.assigned_courses ?? 0}</strong>
              <span>Courses</span>
            </div>
            <div className="hero-pill-stat">
              <strong>{overview?.stats?.ready_to_publish ?? 0}</strong>
              <span>Pending Approval</span>
            </div>
            <div className="hero-pill-stat">
              <strong>{overview?.stats?.pending_submissions ?? 0}</strong>
              <span>To Grade</span>
            </div>
          </div>
        </section>

        {banner && (
          <div className={`alert alert-${banner.type === "error" ? "error" : banner.type === "warning" ? "warning" : "success"}`}>
            <strong>{banner.text}</strong>
            {banner.errors?.length > 0 && (
              <ul style={{ margin: "8px 0 0", paddingLeft: 16 }}>
                {banner.errors.map((e, i) => (
                  <li key={i}>{e}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {activeTab === "courses" && (
          overviewLoading || curriculumLoading ? (
            <TutorDashboardSkeleton variant="curriculum" />
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              <div className="grid-2">
                {assignedCourses.map((c) => {
                  const isActive = c.course_id === selectedCourseId;
                  return (
                    <div
                      key={c.course_id}
                      className="card interactive-card"
                      onClick={() => setSelectedCourseId(c.course_id)}
                      style={{
                        cursor: "pointer",
                        borderColor: isActive ? "var(--brand-cyan)" : undefined,
                        background: isActive ? "var(--primary-soft)" : undefined,
                      }}
                    >
                      <div className="row-between" style={{ marginBottom: 8 }}>
                        <span className="badge badge-info">{c.category}</span>
                        <span className="muted">{c.week_count} Weeks</span>
                      </div>
                      <h3 style={{ margin: "4px 0" }}>{c.title}</h3>
                      <p className="caption-2 muted" style={{ margin: "0 0 12px" }}>{c.description}</p>
                      <div className="row-between">
                        <div className="row-gap">
                          <span className="badge badge-draft">Draft: {c.lesson_counts?.draft ?? 0}</span>
                          <span className="badge badge-published">Live: {c.lesson_counts?.published ?? 0}</span>
                        </div>
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedCourseId(c.course_id);
                            setActiveTab("studio");
                          }}
                        >
                          Open Editor
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="card">
                <div className="card-header">
                  <div>
                    <h2 className="card-title">{curriculum?.course?.title || "Course Schedule"} — Weeks & Days</h2>
                    <p className="muted" style={{ margin: "2px 0 0" }}>
                      Switch course below or click any day to open it in the Lesson Editor.
                    </p>
                  </div>
                  <div className="row-gap">
                    <select
                      className="select"
                      style={{ minWidth: 210 }}
                      aria-label="Select Course Schedule"
                      value={selectedCourseId}
                      onChange={(e) => setSelectedCourseId(e.target.value)}
                    >
                      {assignedCourses.map((c) => (
                        <option key={c.course_id} value={c.course_id}>
                          {c.title}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="btn btn-outline"
                      onClick={() => setShowScheduleControls((prev) => !prev)}
                    >
                      {showScheduleControls ? <CaretDown size={15} /> : <CaretRight size={15} />}
                      Schedule Settings ({scheduleWeeks} Weeks)
                    </button>
                  </div>
                </div>

                {showScheduleControls && (
                  <div
                    className="card"
                    style={{ background: "var(--surface-alt)", marginBottom: 16, padding: 16 }}
                  >
                    <form onSubmit={handleUpdateSchedule} className="row-gap" style={{ alignItems: "end", flexWrap: "wrap", marginBottom: 16 }}>
                      <div className="field" style={{ marginBottom: 0, minWidth: 180 }}>
                        <label>Course Duration (Weeks × 5 Days)</label>
                        <input
                          type="number"
                          min="1"
                          max="52"
                          className="input"
                          value={scheduleWeeks}
                          onChange={(e) => setScheduleWeeks(e.target.value)}
                          required
                        />
                      </div>
                      <button className="btn btn-primary" type="submit" disabled={busy}>
                        <Calendar size={16} /> Apply {scheduleWeeks} Weeks
                      </button>
                    </form>

                    <div className="grid-2">
                      <form onSubmit={handleCreateWeek}>
                        <strong className="body-2">Add Custom Week</strong>
                        <div className="row-gap" style={{ marginTop: 8 }}>
                          <input
                            type="number"
                            min="1"
                            className="input"
                            style={{ width: 80 }}
                            placeholder="#"
                            value={weekForm.week_number}
                            onChange={(e) => setWeekForm({ ...weekForm, week_number: e.target.value })}
                            required
                          />
                          <input
                            className="input"
                            placeholder="Week title..."
                            value={weekForm.title}
                            onChange={(e) => setWeekForm({ ...weekForm, title: e.target.value })}
                            required
                          />
                          <button className="btn btn-outline" type="submit" disabled={busy}>
                            <FolderPlus size={16} /> Add
                          </button>
                        </div>
                      </form>

                      <form onSubmit={handleCreateDay}>
                        <strong className="body-2">Add Extra Day Slot</strong>
                        <div className="row-gap" style={{ marginTop: 8 }}>
                          <select
                            className="select"
                            style={{ maxWidth: 140 }}
                            value={selectedWeekId}
                            onChange={(e) => setSelectedWeekId(e.target.value)}
                          >
                            {(curriculum?.weeks || []).map((w) => (
                              <option key={w.week_id} value={w.week_id}>
                                Week {w.week_number}
                              </option>
                            ))}
                          </select>
                          <input
                            type="number"
                            min="1"
                            className="input"
                            style={{ width: 70 }}
                            value={dayForm.day_number}
                            onChange={(e) => setDayForm({ ...dayForm, day_number: e.target.value })}
                            required
                          />
                          <input
                            className="input"
                            placeholder="Day title..."
                            value={dayForm.title}
                            onChange={(e) => setDayForm({ ...dayForm, title: e.target.value })}
                            required
                          />
                          <button className="btn btn-outline" type="submit" disabled={busy || !selectedWeekId}>
                            <Plus size={16} /> Add
                          </button>
                        </div>
                      </form>
                    </div>
                  </div>
                )}

                {!(curriculum?.weeks || []).length ? (
                  <p className="muted">No weeks created yet.</p>
                ) : (
                  <div className="grid-2">
                    {(curriculum?.weeks || []).map((w) => (
                      <div key={w.week_id} className="card" style={{ background: "var(--surface-alt)", padding: 16 }}>
                        <div className="row-between" style={{ marginBottom: 8 }}>
                          <strong>Week {w.week_number}: {w.title}</strong>
                          <span className="badge badge-info">
                            {w.is_unlocked_by_default ? "Unlocked" : "Sequential"}
                          </span>
                        </div>
                        {(w.days || []).map((d) => (
                          <div
                            key={d.day_id}
                            className="row-between"
                            style={{
                              padding: "8px 12px",
                              background: "var(--card-solid)",
                              borderRadius: 8,
                              border: "1px solid var(--border)",
                              marginBottom: 8,
                            }}
                          >
                            <div style={{ minWidth: 0 }}>
                              <strong className="body-2">Day {d.day_number}:</strong>{" "}
                              <span className="body-2">{d.lesson?.title || d.title}</span>
                            </div>
                            <div className="row-gap">
                              {d.lesson ? (
                                <StatusBadge status={d.lesson.status} />
                              ) : (
                                <span className="badge badge-draft">Empty</span>
                              )}
                              <button
                                className="btn btn-outline"
                                style={{ padding: "5px 10px", fontSize: 12 }}
                                onClick={() => {
                                  setSelectedWeekId(w.week_id);
                                  setSelectedDayId(d.day_id);
                                  loadDayIntoEditor(d);
                                  setActiveTab("studio");
                                }}
                              >
                                Edit
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )
        )}

        {activeTab === "studio" && (
          <>
            {/* Compact Target Picker + Workflow Status */}
            <div className="card" style={{ padding: "16px 24px" }}>
              <div className="row-between" style={{ marginBottom: 12 }}>
                <div className="row-gap">
                  <StatusBadge status={lessonStatus} />
                  <span className="caption-2 muted">
                    Draft v{lessonMeta.current_draft_version}
                    {lessonMeta.published_version ? ` · Live v${lessonMeta.published_version}` : ""}
                  </span>
                </div>
                <div className="row-gap">
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={handleRefreshPublishStatus}
                    disabled={refreshingStatus || busy || !selectedCourseId}
                    title="Refresh this lesson's approval & publish status"
                  >
                    <ArrowsClockwise size={16} /> {refreshingStatus ? "Refreshing..." : "Refresh Status"}
                  </button>
                </div>
              </div>

              <div className="form-grid" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(190px, 1fr))", marginBottom: 12 }}>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Course</label>
                  <select
                    className="select"
                    value={selectedCourseId}
                    onChange={(e) => setSelectedCourseId(e.target.value)}
                  >
                    {assignedCourses.map((c) => (
                      <option key={c.course_id} value={c.course_id}>
                        {c.title}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Week</label>
                  <select
                    className="select"
                    value={selectedWeekId}
                    onChange={(e) => {
                      const wid = e.target.value;
                      setSelectedWeekId(wid);
                      const w = curriculum?.weeks?.find((item) => item.week_id === wid);
                      const firstDay = w?.days?.[0];
                      setSelectedDayId(firstDay?.day_id || "");
                      loadDayIntoEditor(firstDay);
                    }}
                  >
                    <option value="">Select week...</option>
                    {(curriculum?.weeks || []).map((w) => (
                      <option key={w.week_id} value={w.week_id}>
                        Week {w.week_number}: {w.title}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field" style={{ marginBottom: 0 }}>
                  <label>Day</label>
                  <select
                    className="select"
                    value={selectedDayId}
                    onChange={(e) => {
                      const did = e.target.value;
                      setSelectedDayId(did);
                      const d = currentDays.find((item) => item.day_id === did);
                      loadDayIntoEditor(d);
                    }}
                  >
                    <option value="">Select day...</option>
                    {currentDays.map((d) => (
                      <option key={d.day_id} value={d.day_id}>
                        Day {d.day_number}: {d.title}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="pipeline" style={{ marginBottom: lessonApproval.edit_suggestion || lessonMeta.published_version ? 10 : 0 }}>
                {[
                  { key: "draft", title: "1. Draft", sub: "Save edits privately" },
                  { key: "ready_to_publish", title: "2. Ready", sub: "Sent for approval" },
                  { key: "published", title: "3. Published", sub: "Live for students" },
                  { key: "unpublished", title: "4. Unpublished", sub: "Hidden from learners" },
                ].map((step) => (
                  <div
                    key={step.key}
                    className={`pipeline-step ${lessonStatus === step.key ? "active" : ""}`}
                    style={{ padding: "8px 10px" }}
                  >
                    <div className="pipeline-step-title">{step.title}</div>
                    <div className="pipeline-step-sub">{step.sub}</div>
                  </div>
                ))}
              </div>

              {lessonMeta.published_version && (
                <div className="note-banner" style={{ padding: "8px 12px" }}>
                  <span className="note-kicker">Live v{lessonMeta.published_version}</span>
                  <span className="note-text" style={{ fontSize: 12.5 }}>
                    Students see v{lessonMeta.published_version}. Saving edits creates Draft v
                    {lessonMeta.current_draft_version} privately.
                  </span>
                </div>
              )}
            </div>

            {/* Clean 2-Card Essential Editor */}
            <div className="grid-2">
              <div className="card">
                <h3 style={{ marginTop: 0 }}>1. Lesson & Training Video *</h3>
                <div className="field">
                  <label>Lesson Title *</label>
                  <input
                    className="input"
                    placeholder="e.g. Introduction to Generative AI"
                    value={lessonTitle}
                    onChange={(e) => setLessonTitle(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label>Lesson Summary *</label>
                  <textarea
                    rows={2}
                    className="textarea"
                    placeholder="What will the student learn in this lesson?"
                    value={lessonDescription}
                    onChange={(e) => setLessonDescription(e.target.value)}
                  />
                </div>
                <div className="field">
                  <label>Training Video (MP4 / WebM / MOV) *</label>
                  <input
                    type="file"
                    accept="video/mp4,.mp4,.mov,.webm,.mkv,.m4v,video/*"
                    onChange={handleVideoUpload}
                    disabled={busy}
                  />
                  {videoUploadState.status === "uploading" && (
                    <div className="alert alert-warning" style={{ marginTop: 8 }}>
                      {videoUploadState.message}
                    </div>
                  )}
                  {videoUploadState.status === "error" && (
                    <div className="alert alert-error" style={{ marginTop: 8 }}>
                      {videoUploadState.message}
                    </div>
                  )}
                  {(videoUploadState.status === "done" || video.s3_key) &&
                    videoUploadState.status !== "uploading" &&
                    videoUploadState.status !== "error" && (
                      <div className="alert alert-success" style={{ marginTop: 8, padding: "8px 12px" }}>
                        Uploaded: <strong>{video.file_name || video.s3_key}</strong>
                        {video.title ? ` (${video.title})` : ""}
                      </div>
                    )}
                  {video.playback_url && (
                    <video
                      key={video.playback_url}
                      controls
                      preload="metadata"
                      style={{
                        width: "100%",
                        borderRadius: 10,
                        maxHeight: 200,
                        background: "#000",
                        marginTop: 8,
                      }}
                      src={video.playback_url}
                    />
                  )}
                </div>

                <div className="row-gap" style={{ flexWrap: "wrap", marginTop: 8 }}>
                  <button
                    type="button"
                    className="btn btn-outline"
                    style={{ fontSize: 12, padding: "8px 12px" }}
                    onClick={() => setShowVideoExtras((p) => !p)}
                  >
                    {showVideoExtras ? <CaretDown size={14} /> : <CaretRight size={14} />}
                    Video Title / Notes (Auto-filled)
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline"
                    style={{ fontSize: 12, padding: "8px 12px" }}
                    onClick={() => setShowMaterialsSection((p) => !p)}
                  >
                    {showMaterialsSection ? <CaretDown size={14} /> : <CaretRight size={14} />}
                    Materials ({materials.length})
                  </button>
                </div>

                {showVideoExtras && (
                  <div style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid var(--border)" }}>
                    <div className="field">
                      <label>Video Title (auto-fills if empty)</label>
                      <input
                        className="input"
                        placeholder={lessonTitle || "Auto-filled from video filename"}
                        value={video.title}
                        onChange={(e) => setVideo({ ...video, title: e.target.value })}
                      />
                    </div>
                    <div className="field" style={{ marginBottom: 0 }}>
                      <label>Video Notes (Optional)</label>
                      <input
                        className="input"
                        placeholder="Quick summary of this video..."
                        value={video.description}
                        onChange={(e) => setVideo({ ...video, description: e.target.value })}
                      />
                    </div>
                  </div>
                )}

                {showMaterialsSection && (
                  <div style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid var(--border)" }}>
                    <h4 className="body-2" style={{ margin: "0 0 8px", fontWeight: 600 }}>Optional PDFs / Notes / Code</h4>
                    <div className="row-gap" style={{ marginBottom: 8 }}>
                      <input
                        className="input"
                        placeholder="Title (optional, defaults to filename)"
                        value={materialTitle}
                        onChange={(e) => setMaterialTitle(e.target.value)}
                        style={{ flex: 1 }}
                      />
                      <select
                        className="select"
                        style={{ width: 120 }}
                        value={materialType}
                        onChange={(e) => setMaterialType(e.target.value)}
                      >
                        <option>PDF</option>
                        <option>Notes</option>
                        <option>Code</option>
                        <option>Reference</option>
                      </select>
                    </div>
                    <input type="file" onChange={handleMaterialUpload} disabled={busy} />
                    {materials.length > 0 && (
                      <ul style={{ paddingLeft: 16, marginTop: 8, marginBottom: 0 }}>
                        {materials.map((m) => (
                          <li key={m.material_id} className="row-between body-2" style={{ marginBottom: 4 }}>
                            <span>
                              <strong>[{m.material_type}]</strong> {m.title}
                            </span>
                            <button
                              type="button"
                              className="btn btn-outline"
                              style={{ padding: "4px 8px" }}
                              onClick={() =>
                                setMaterials((prev) => prev.filter((x) => x.material_id !== m.material_id))
                              }
                            >
                              <Trash size={14} />
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                )}
              </div>

              <div className="card">
                <h3 style={{ marginTop: 0 }}>2. Assignment *</h3>
                <div className="field">
                  <label>Assignment Title *</label>
                  <input
                    className="input"
                    placeholder="e.g. Prompt Engineering Lab"
                    value={assignment.title}
                    onChange={(e) => setAssignment({ ...assignment, title: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label>Instructions *</label>
                  <textarea
                    rows={2}
                    className="textarea"
                    placeholder="Clear steps for what the student should submit..."
                    value={assignment.instructions}
                    onChange={(e) => setAssignment({ ...assignment, instructions: e.target.value })}
                  />
                </div>
                <div className="form-grid" style={{ alignItems: "end" }}>
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label>Submission Formats *</label>
                    <div className="chip-group">
                      {SUBMISSION_FORMAT_OPTIONS.map((fmt) => {
                        const active = assignment.submission_formats.includes(fmt);
                        return (
                          <button
                            key={fmt}
                            type="button"
                            className={`chip ${active ? "selected" : ""}`}
                            onClick={() => {
                              const next = active
                                ? assignment.submission_formats.filter((f) => f !== fmt)
                                : [...assignment.submission_formats, fmt];
                              setAssignment({ ...assignment, submission_formats: next });
                            }}
                          >
                            {fmt}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                  <div className="field" style={{ marginBottom: 0 }}>
                    <label>Due Date *</label>
                    <input
                      type="date"
                      className="input"
                      value={toDateInputValue(assignment.due_at)}
                      onChange={(e) =>
                        setAssignment({
                          ...assignment,
                          due_at: fromDateInputValue(e.target.value),
                        })
                      }
                    />
                  </div>
                </div>

                <div className="row-gap" style={{ flexWrap: "wrap", marginTop: 16 }}>
                  <button
                    type="button"
                    className="btn btn-outline"
                    style={{ fontSize: 12, padding: "8px 12px" }}
                    onClick={() => setShowAssignmentExtras((p) => !p)}
                  >
                    {showAssignmentExtras ? <CaretDown size={14} /> : <CaretRight size={14} />}
                    Attachment & Max Score ({assignment.max_score})
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline"
                    style={{ fontSize: 12, padding: "8px 12px" }}
                    onClick={() => setShowQuizSection((p) => !p)}
                  >
                    {showQuizSection ? <CaretDown size={14} /> : <CaretRight size={14} />}
                    Quiz ({questions.length} {questions.length === 1 ? "Question" : "Questions"})
                  </button>
                </div>

                {showAssignmentExtras && (
                  <div style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid var(--border)" }}>
                    <div className="form-grid">
                      <div className="field" style={{ marginBottom: 0 }}>
                        <label>Reference File (Optional)</label>
                        <input type="file" onChange={handleAssignmentAttachmentUpload} disabled={busy} />
                        {assignment.attachment_file_name && (
                          <span className="muted" style={{ fontSize: 12 }}>
                            Attached: {assignment.attachment_file_name}
                          </span>
                        )}
                      </div>
                      <div className="field" style={{ marginBottom: 0 }}>
                        <label>Max Score</label>
                        <input
                          type="number"
                          className="input"
                          value={assignment.max_score}
                          onChange={(e) => setAssignment({ ...assignment, max_score: e.target.value })}
                        />
                      </div>
                    </div>
                  </div>
                )}

                {showQuizSection && (
                  <div style={{ marginTop: 12, paddingTop: 12, borderTop: "1px solid var(--border)" }}>
                    <div className="row-between" style={{ marginBottom: 8 }}>
                      <strong className="body-2" style={{ fontWeight: 600 }}>Optional Lesson Quiz</strong>
                      <button type="button" className="btn btn-outline" onClick={addQuizQuestion}>
                        <Plus size={14} /> Add Question
                      </button>
                    </div>
                    {questions.length > 0 && (
                      <div className="form-grid" style={{ marginBottom: 8 }}>
                        <div className="field" style={{ marginBottom: 0 }}>
                          <label>Quiz Title</label>
                          <input
                            className="input"
                            placeholder={`${lessonTitle || "Lesson"} Quiz`}
                            value={assessmentTitle}
                            onChange={(e) => setAssessmentTitle(e.target.value)}
                          />
                        </div>
                        <div className="field" style={{ marginBottom: 0 }}>
                          <label>Passing Score (%)</label>
                          <input
                            type="number"
                            className="input"
                            value={passingScore}
                            onChange={(e) => setPassingScore(e.target.value)}
                          />
                        </div>
                      </div>
                    )}
                    {questions.map((q, qi) => (
                      <div key={q.question_id} className="card" style={{ background: "var(--surface-alt)", marginBottom: 8, padding: 12 }}>
                        <div className="row-between" style={{ marginBottom: 8 }}>
                          <strong className="body-2">Question {qi + 1}</strong>
                          <button
                            type="button"
                            className="btn btn-outline"
                            style={{ padding: "4px 8px", fontSize: 12 }}
                            onClick={() => setQuestions((prev) => prev.filter((_, idx) => idx !== qi))}
                          >
                            Remove
                          </button>
                        </div>
                        <input
                          className="input"
                          placeholder="Enter question..."
                          value={q.prompt}
                          style={{ marginBottom: 8 }}
                          onChange={(e) => {
                            const next = [...questions];
                            next[qi] = { ...next[qi], prompt: e.target.value };
                            setQuestions(next);
                          }}
                        />
                        <div style={{ display: "grid", gap: 8 }}>
                          {q.options.map((opt, oi) => (
                            <div key={oi} className="row-gap">
                              <input
                                type="radio"
                                name={`correct-${q.question_id}`}
                                checked={q.correct_index === oi}
                                title="Mark this option as the correct answer"
                                onChange={() => {
                                  const next = [...questions];
                                  next[qi] = { ...next[qi], correct_index: oi };
                                  setQuestions(next);
                                }}
                              />
                              <input
                                className="input"
                                placeholder={`Option ${oi + 1}${q.correct_index === oi ? " (Correct Answer)" : ""}`}
                                value={opt}
                                onChange={(e) => {
                                  const next = [...questions];
                                  const nextOpts = [...next[qi].options];
                                  nextOpts[oi] = e.target.value;
                                  next[qi] = { ...next[qi], options: nextOpts };
                                  setQuestions(next);
                                }}
                              />
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* Publish & Approval Action Bar */}
            <div className="card">
              {lessonApproval.edit_suggestion && (
                <div className="alert alert-error" style={{ marginBottom: 12 }}>
                  <WarningCircle size={16} style={{ verticalAlign: "middle", marginRight: 8 }} />
                  <strong>Edit Suggested by {lessonApproval.publish_reviewed_by || "Reviewer"}:</strong>{" "}
                  {lessonApproval.edit_suggestion}
                </div>
              )}
              {!lessonApproval.publish_approved && lessonStatus === "ready_to_publish" && (
                <div className="alert alert-warning row-between" style={{ marginBottom: 12 }}>
                  <span>
                    <Lock size={14} style={{ verticalAlign: "middle", marginRight: 8 }} />
                    <strong>Publish Locked:</strong> Waiting for approval on Publish Approvals.
                  </span>
                  <div className="row-gap">
                    <button
                      type="button"
                      className="btn btn-outline"
                      onClick={handleRefreshPublishStatus}
                      disabled={refreshingStatus || busy}
                    >
                      <ArrowsClockwise size={14} /> {refreshingStatus ? "Refreshing..." : "Refresh Status"}
                    </button>
                  </div>
                </div>
              )}
              {lessonApproval.publish_approved && lessonStatus === "ready_to_publish" && (
                <div className="alert alert-success" style={{ marginBottom: 12 }}>
                  <CheckCircle size={14} style={{ verticalAlign: "middle", marginRight: 8 }} />
                  <strong>Approved to Publish</strong> by {lessonApproval.publish_reviewed_by || "Reviewer"}. Click Publish to Student Portal below.
                </div>
              )}

              <div className="row-between">
                <div className="row-gap" style={{ flexWrap: "wrap" }}>
                  <button className="btn btn-outline" onClick={handleSaveDraft} disabled={busy}>
                    <FloppyDisk size={16} /> Save Draft
                  </button>
                  <button className="btn btn-outline" onClick={handleOpenPreview} disabled={busy}>
                    <Eye size={16} /> Preview
                  </button>
                  <button
                    className="btn btn-warning"
                    onClick={() => handleMarkReady()}
                    disabled={busy || !selectedDayId}
                  >
                    <CheckCircle size={16} /> Mark Ready to Publish
                  </button>
                  <button
                    className="btn btn-success"
                    onClick={() => handlePublish()}
                    disabled={busy || !selectedDayId || !lessonApproval.publish_approved}
                    title={
                      lessonApproval.publish_approved
                        ? "Publish approved lesson to Student Portal"
                        : "Locked until approved on the Publish Approvals page"
                    }
                  >
                    {lessonApproval.publish_approved ? <RocketLaunch size={16} /> : <Lock size={16} />} Publish
                  </button>
                  {lessonStatus === "published" && (
                    <button className="btn btn-danger" onClick={handleUnpublish} disabled={busy}>
                      <XCircle size={16} /> Unpublish
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  className="btn btn-outline"
                  style={{ fontSize: 12, padding: "8px 12px" }}
                  onClick={() => setShowAuditHistory((p) => !p)}
                >
                  <ClockCounterClockwise size={14} /> Note & History ({versions.length})
                </button>
              </div>

              {showAuditHistory && (
                <div style={{ marginTop: 16, paddingTop: 12, borderTop: "1px solid var(--border)" }}>
                  <div className="field">
                    <label>Version Change Note (Optional)</label>
                    <input
                      className="input"
                      placeholder="e.g. Updated assignment instructions"
                      value={changeNote}
                      onChange={(e) => setChangeNote(e.target.value)}
                    />
                  </div>
                  {versions.length > 0 && (
                    <table className="table">
                      <thead>
                        <tr>
                          <th>Version</th>
                          <th>Status</th>
                          <th>Created</th>
                          <th>Published</th>
                          <th>Note</th>
                        </tr>
                      </thead>
                      <tbody>
                        {versions.map((v) => (
                          <tr key={v.version_number}>
                            <td><strong>v{v.version_number}</strong></td>
                            <td><StatusBadge status={v.status} /></td>
                            <td>
                              {v.created_by}
                              <div className="muted">{v.created_at}</div>
                            </td>
                            <td>
                              {v.published_by_name ? (
                                <>
                                  {v.published_by_name}
                                  <div className="muted">{v.published_at}</div>
                                </>
                              ) : (
                                <span className="muted">Not published</span>
                              )}
                            </td>
                            <td>{v.change_note}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              )}
            </div>
          </>
        )}

        {activeTab === "progress" && (
          progressLoading ? (
            <TutorDashboardSkeleton variant="progress" />
          ) : (
            <div className="grid-2">
              <div className="card">
                <div className="card-header">
                  <h2 className="card-title">Student Completion Progress</h2>
                  <span className="badge badge-info">
                    {progressData?.published_lesson_count ?? 0} / {progressData?.total_course_lessons ?? 0} Launched
                  </span>
                </div>
                {!(progressData?.students || []).length ? (
                  <p className="muted">No student progress recorded yet for this course.</p>
                ) : (
                  <table className="table">
                    <thead>
                      <tr>
                        <th>Student</th>
                        <th>Lessons</th>
                        <th>Assignments</th>
                        <th>Progress</th>
                      </tr>
                    </thead>
                    <tbody>
                      {progressData.students.map((st) => (
                        <tr key={st.student_id}>
                          <td><strong>{st.student_id}</strong></td>
                          <td>{st.completed_lessons} / {st.total_course_lessons || st.total_published_lessons}</td>
                          <td>{st.assignments_submitted}</td>
                          <td style={{ minWidth: 130 }}>
                            <div className="progress-bar-track">
                              <div
                                className="progress-bar-fill"
                                style={{ width: `${st.completion_percent}%` }}
                              />
                            </div>
                            <span className="muted">{st.completion_percent}%</span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>

              <div className="card">
                <div className="card-header">
                  <h2 className="card-title">Assignment Submissions & Grading</h2>
                </div>
                {(() => {
                  const sortedSubmissions = [...(progressData?.submissions || [])].sort((a, b) =>
                    (b.submitted_at || "").localeCompare(a.submitted_at || "")
                  );
                  const userGroupsMap = new Map();
                  for (const sub of sortedSubmissions) {
                    const sid = sub.student_id || "unknown";
                    if (!userGroupsMap.has(sid)) {
                      userGroupsMap.set(sid, {
                        student_id: sid,
                        student_name: sub.student_name || sid,
                        items: [],
                      });
                    }
                    userGroupsMap.get(sid).items.push(sub);
                  }
                  const userGroups = Array.from(userGroupsMap.values());
                  if (userGroups.length === 0) {
                    return <p className="muted">No assignment submissions yet for this course.</p>;
                  }

                  const renderSubmissionItem = (sub, isOlder = false) => {
                    const scheduleLabel =
                      sub.week_number != null && sub.day_number != null
                        ? `Week ${sub.week_number} · Day ${sub.day_number}`
                        : sub.week_number != null
                        ? `Week ${sub.week_number}`
                        : "Assignment";
                    const titleLabel = sub.assignment_title || sub.lesson_title || "";
                    return (
                      <div
                        key={sub.submission_id}
                        className="card"
                        style={{
                          background: isOlder ? "var(--card-solid)" : "var(--surface-alt)",
                          marginBottom: 0,
                          padding: 12,
                        }}
                      >
                        <div className="row-between" style={{ gap: 8, flexWrap: "wrap", marginBottom: 4 }}>
                          <div className="row-gap" style={{ gap: 8, flexWrap: "wrap" }}>
                            <span className="badge badge-info">{scheduleLabel}</span>
                            {titleLabel && <strong className="body-4">{titleLabel}</strong>}
                          </div>
                          <span className={`badge ${sub.status === "reviewed" ? "badge-published" : "badge-ready_to_publish"}`}>
                            {sub.status} {sub.score !== null && sub.score !== undefined ? `(${sub.score}/100)` : ""}
                          </span>
                        </div>
                        <p className="caption-2 muted" style={{ margin: "4px 0" }}>
                          Format: <strong>{sub.submission_format}</strong> · {sub.submitted_at}
                        </p>
                        {sub.github_url && (
                          <p className="caption-2" style={{ margin: "4px 0" }}>
                            GitHub: <a href={sub.github_url} target="_blank" rel="noreferrer">{sub.github_url}</a>
                          </p>
                        )}
                        {sub.submission_url && (
                          <p className="caption-2" style={{ margin: "4px 0" }}>
                            File: <a href={sub.submission_url} target="_blank" rel="noreferrer">{sub.submission_file_name || "Download deliverable"}</a>
                          </p>
                        )}
                        {sub.notes && (
                          <p className="caption-2 muted" style={{ margin: "4px 0" }}>
                            Notes: {sub.notes}
                          </p>
                        )}
                        <div className="row-gap" style={{ marginTop: 8 }}>
                          <input
                            type="number"
                            min="0"
                            max="100"
                            placeholder="Score"
                            className="input"
                            style={{ width: 90 }}
                            value={reviewDraft[sub.submission_id]?.score ?? sub.score ?? 90}
                            onChange={(e) =>
                              setReviewDraft({
                                ...reviewDraft,
                                [sub.submission_id]: {
                                  ...(reviewDraft[sub.submission_id] || {}),
                                  score: e.target.value,
                                },
                              })
                            }
                          />
                          <input
                            placeholder="Tutor feedback..."
                            className="input"
                            style={{ flex: 1 }}
                            value={reviewDraft[sub.submission_id]?.feedback ?? sub.feedback ?? ""}
                            onChange={(e) =>
                              setReviewDraft({
                                ...reviewDraft,
                                [sub.submission_id]: {
                                  ...(reviewDraft[sub.submission_id] || {}),
                                  feedback: e.target.value,
                                },
                              })
                            }
                          />
                          <button
                            type="button"
                            className="btn btn-primary"
                            onClick={() => handleReviewSubmission(sub.submission_id)}
                            disabled={busy}
                          >
                            <ClipboardText size={16} /> Grade
                          </button>
                        </div>
                      </div>
                    );
                  };

                  return (
                    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                      {userGroups.map((group) => {
                        const latest = group.items[0];
                        const older = group.items.slice(1);
                        const isExpanded = Boolean(expandedSubmissionUsers[group.student_id]);
                        return (
                          <div key={group.student_id} className="card" style={{ background: "var(--surface-alt)", padding: 16 }}>
                            <div className="row-between" style={{ marginBottom: 12, gap: 8, flexWrap: "wrap" }}>
                              <div>
                                <strong>{group.student_name} ({group.student_id})</strong>
                                <div className="caption-2 muted">
                                  Latest submission shown · {group.items.length}{" "}
                                  {group.items.length === 1 ? "submission" : "total submissions"}
                                </div>
                              </div>
                              {older.length > 0 && (
                                <button
                                  type="button"
                                  className="btn btn-outline"
                                  style={{ padding: "8px 12px" }}
                                  aria-expanded={isExpanded}
                                  onClick={() =>
                                    setExpandedSubmissionUsers((prev) => ({
                                      ...prev,
                                      [group.student_id]: !prev[group.student_id],
                                    }))
                                  }
                                >
                                  <CaretDown
                                    size={14}
                                    style={{
                                      transform: isExpanded ? "rotate(180deg)" : "rotate(0deg)",
                                      transition: "transform 200ms var(--ease-curve)",
                                    }}
                                  />
                                  {isExpanded
                                    ? `Hide Previous (${older.length})`
                                    : `Previous Submissions (${older.length})`}
                                </button>
                              )}
                            </div>

                            {renderSubmissionItem(latest, false)}

                            {isExpanded && older.length > 0 && (
                              <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 12 }}>
                                {older.map((oldSub) => renderSubmissionItem(oldSub, true))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  );
                })()}
              </div>
            </div>
          )
        )}

        <RevealSection>
          <TaglineRevealSection
            kicker="Controlled Cohort Publishing"
            lines={[
              "Draft lessons privately",
              "release verified training only after review.",
            ]}
            reducedMotion={Boolean(userSettings.reducedMotion)}
          />
        </RevealSection>
      </main>

      {actionProgress && (
        <CircularProgressOverlay
          title={actionProgress.title}
          subtitle={actionProgress.subtitle}
          percent={actionProgress.percent}
        />
      )}

      <LessonPreviewModal
        lesson={previewLesson}
        onClose={() => setPreviewLesson(null)}
        onMarkReady={() => handleMarkReady(previewLesson?.lesson_id)}
        onPublish={() => handlePublish(previewLesson?.lesson_id)}
        busy={busy}
      />
    </div>
  );
}
