import React, { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  BookOpen,
  CaretDown,
  CheckCircle,
  ClipboardText,
  DownloadSimple,
  FileArrowUp,
  FileText,
  Lock,
  LockOpen,
  MagnifyingGlass,
  PaperPlaneTilt,
  PlayCircle,
  Trophy,
  X,
  XCircle,
} from "@phosphor-icons/react";
import { portalApi } from "../api";
import { FloatingDotsLoader, StudentPortalSkeleton } from "./LoadingStates";
import { RevealSection, TaglineRevealSection } from "./PortalDesignBlocks";

export default function StudentPortal({ student, userSettings = {}, onApprovalQueueChanged }) {
  const [activeTab, setActiveTab] = useState("catalog"); // "catalog" | "learn" | "progress"
  const [catalogView, setCatalogView] = useState("live"); // "live" | "coming_soon"
  const [lessonTab, setLessonTab] = useState("video"); // "video" | "materials" | "assignment"
  const [courses, setCourses] = useState([]);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedCategory, setSelectedCategory] = useState("All");
  const [selectedCourseId, setSelectedCourseId] = useState("");
  const [selectedWeekId, setSelectedWeekId] = useState("");
  const [curriculum, setCurriculum] = useState(null);
  const [selectedDay, setSelectedDay] = useState(null);
  const [submissions, setSubmissions] = useState([]);
  const [showOlderSubmissions, setShowOlderSubmissions] = useState(false);
  const [applications, setApplications] = useState([]);
  const [banner, setBanner] = useState(null);
  const [busy, setBusy] = useState(false);
  const [catalogLoading, setCatalogLoading] = useState(true);
  const [curriculumLoading, setCurriculumLoading] = useState(false);

  // Internship application modal state
  const [applyModalCourse, setApplyModalCourse] = useState(null);
  const [appForm, setAppForm] = useState({
    student_email: student.email || "",
    motivation: "",
    portfolio_url: userSettings.autoFillApplication !== false ? student.portfolio_url || "" : "",
    resume_drive_url: userSettings.autoFillApplication !== false ? student.resume_drive_url || "" : "",
  });

  // Assignment submission form
  const [subFormat, setSubFormat] = useState("GitHub URL");
  const [githubUrl, setGithubUrl] = useState("");
  const [subNotes, setSubNotes] = useState("");
  const [uploadedFile, setUploadedFile] = useState({ s3_key: "", file_name: "" });

  // Quiz answers state
  const [quizAnswers, setQuizAnswers] = useState({});
  const [quizResult, setQuizResult] = useState(null);
  const [quizSubmitting, setQuizSubmitting] = useState(false);
  const [quizError, setQuizError] = useState("");

  useEffect(() => {
    loadInitial();
  }, [student.student_id]);

  const applicationByCourse = useMemo(() => {
    const map = new Map();
    applications.forEach((a) => {
      const prev = map.get(a.course_id);
      if (!prev || a.status === "approved" || prev.status === "rejected") {
        map.set(a.course_id, a);
      }
    });
    return map;
  }, [applications]);

  const enrolledCourseIds = useMemo(
    () => new Set(applications.filter((a) => a.status === "approved").map((a) => a.course_id)),
    [applications]
  );

  useEffect(() => {
    if (selectedCourseId && activeTab === "learn") {
      if (enrolledCourseIds.has(selectedCourseId)) {
        loadCourseCurriculum(selectedCourseId);
      } else {
        setCurriculum(null);
      }
    }
  }, [selectedCourseId, student.student_id, activeTab, enrolledCourseIds]);

  async function loadInitial() {
    setCatalogLoading(true);
    try {
      const [cRes, sRes, aRes] = await Promise.allSettled([
        portalApi.listCourses(),
        portalApi.listStudentSubmissions(student),
        portalApi.listApplications(student),
      ]);
      const courseList = cRes.status === "fulfilled" ? cRes.value.courses || [] : [];
      setCourses(courseList);
      if (sRes.status === "fulfilled") {
        setSubmissions(sRes.value.submissions || []);
      }
      if (aRes.status === "fulfilled") {
        setApplications(aRes.value.applications || []);
      }
      if (cRes.status === "rejected") {
        setBanner({ type: "error", text: cRes.reason?.message || "Failed to load courses." });
      }
      if (courseList.length > 0) {
        const firstLive = courseList.find((c) => (c.published_lesson_count || 0) > 0);
        setSelectedCourseId((prev) => prev || firstLive?.course_id || courseList[0].course_id);
      }
    } finally {
      setCatalogLoading(false);
    }
  }

  async function loadCourseCurriculum(courseId, { preserveLessonView = false } = {}) {
    setCurriculumLoading(true);
    try {
      const data = await portalApi.getStudentCurriculum(student, courseId);
      setCurriculum(data);
      const weeks = data.weeks || [];
      setSelectedWeekId((prev) =>
        weeks.some((w) => w.week_id === prev) ? prev : weeks[0]?.week_id || ""
      );
      const allDays = weeks.flatMap((w) => w.days || []);
      setSelectedDay((prev) => {
        if (!prev) return null;
        return allDays.find((d) => d.day_id === prev.day_id) || null;
      });
      if (!preserveLessonView) {
        setLessonTab("video");
        setQuizResult(null);
        setQuizAnswers({});
        setQuizError("");
      }
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setCurriculumLoading(false);
    }
  }

  function handleSelectDay(dayObj) {
    setSelectedDay(dayObj);
    if (dayObj?.lesson?.assignment?.submission_formats?.length) {
      const formats = dayObj.lesson.assignment.submission_formats;
      const pref = userSettings.defaultSubmissionFormat;
      setSubFormat(pref && formats.includes(pref) ? pref : formats[0]);
    }
    setLessonTab("video");
    setQuizError("");
    const savedQuizResult = dayObj?.progress?.assessment_result || null;
    setQuizResult(savedQuizResult);
    if (savedQuizResult?.results?.length) {
      const restored = {};
      savedQuizResult.results.forEach((r, idx) => {
        if (typeof r.selected_index === "number" && r.selected_index >= 0) {
          restored[idx] = r.selected_index;
        }
      });
      setQuizAnswers(restored);
    } else {
      setQuizAnswers({});
    }
  }

  function openApplyModal(course) {
    const autoFill = userSettings.autoFillApplication !== false;
    setAppForm({
      student_email: student.email || "",
      motivation: "",
      portfolio_url: autoFill ? student.portfolio_url || "" : "",
      resume_drive_url: autoFill ? student.resume_drive_url || "" : "",
    });
    setApplyModalCourse(course);
  }

  function handleOpenCourse(courseId) {
    setSelectedWeekId("");
    setSelectedDay(null);
    setSelectedCourseId(courseId);
    setActiveTab("learn");
  }

  async function handleApplyInternship(e) {
    e.preventDefault();
    if (!applyModalCourse) return;
    setBusy(true);
    setBanner(null);
    try {
      await portalApi.applyInternship(student, {
        student_name: student.student_name,
        course_id: applyModalCourse.course_id,
        ...appForm,
      });
      await loadInitial();
      onApprovalQueueChanged?.();
      setApplyModalCourse(null);
      setAppForm((prev) => ({ ...prev, motivation: "", portfolio_url: "", resume_drive_url: "" }));
      setBanner({
        type: "success",
        text: `Application submitted for ${applyModalCourse.title}! Course stays locked until approved on the Approvals page.`,
      });
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function handleMarkVideoCompleted() {
    if (!selectedDay?.lesson) return;
    setBusy(true);
    setBanner(null);
    try {
      const duration = selectedDay.lesson.video?.duration_seconds || 600;
      await portalApi.updateVideoProgress(student, selectedDay.lesson.lesson_id, duration, true);
      await loadCourseCurriculum(selectedCourseId);
      setBanner({ type: "success", text: "Video marked as completed! Complete the assignment to unlock the next lesson." });
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function handleUploadDeliverable(e) {
    const file = e.target.files?.[0];
    if (!file || !selectedCourseId) return;
    setBusy(true);
    try {
      const res = await portalApi.uploadStudentSubmissionFile(student, selectedCourseId, file);
      setUploadedFile({ s3_key: res.s3_key, file_name: res.file_name });
      setBanner({ type: "success", text: `Uploaded deliverable: ${res.file_name}` });
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitAssignment(e) {
    e.preventDefault();
    const assignment = selectedDay?.lesson?.assignment;
    if (!assignment || busy) return;
    setBusy(true);
    setBanner(null);
    try {
      await portalApi.submitAssignment(student, {
        assignment_id: assignment.assignment_id,
        submission_format: subFormat,
        submission_s3_key: uploadedFile.s3_key,
        submission_file_name: uploadedFile.file_name,
        github_url: githubUrl,
        notes: subNotes,
      });
      setGithubUrl("");
      setSubNotes("");
      setUploadedFile({ s3_key: "", file_name: "" });
      await Promise.all([loadCourseCurriculum(selectedCourseId), loadInitial()]);
      setBanner({ type: "success", text: "Assignment submitted! Lesson completion updated." });
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitQuiz() {
    const lessonId = selectedDay?.lesson?.lesson_id;
    const questions = selectedDay?.lesson?.assessment?.questions || [];
    const alreadySubmitted = Boolean(quizResult || selectedDay?.progress?.assessment_result);
    if (!lessonId || !questions.length || alreadySubmitted || quizSubmitting) return;

    setQuizSubmitting(true);
    setQuizError("");
    try {
      const answers = questions.map((_, idx) => quizAnswers[idx] ?? -1);
      const res = await portalApi.submitAssessment(student, lessonId, answers);
      setQuizResult(res);
      const mergeQuizProgress = (day) =>
        day.lesson_id === lessonId
          ? {
              ...day,
              progress: {
                ...(day.progress || {}),
                assessment_score: res.score,
                assessment_passed: res.passed,
                assessment_result: res,
              },
            }
          : day;
      setSelectedDay((prev) => (prev ? mergeQuizProgress(prev) : prev));
      setCurriculum((prev) =>
        prev
          ? {
              ...prev,
              weeks: (prev.weeks || []).map((w) => ({
                ...w,
                days: (w.days || []).map(mergeQuizProgress),
              })),
            }
          : prev
      );
    } catch (err) {
      setQuizError(err.message || "Failed to submit quiz.");
      setBanner({ type: "error", text: err.message });
    } finally {
      setQuizSubmitting(false);
    }
  }

  const liveCourses = useMemo(
    () =>
      courses
        .filter((c) => (c.published_lesson_count || 0) > 0)
        .sort((a, b) =>
          (b.latest_published_at || "").localeCompare(a.latest_published_at || "") ||
          (b.published_lesson_count || 0) - (a.published_lesson_count || 0)
        ),
    [courses]
  );

  const comingSoonCourses = useMemo(
    () => courses.filter((c) => (c.published_lesson_count || 0) === 0),
    [courses]
  );

  const visibleCatalogBase = catalogView === "live" ? liveCourses : comingSoonCourses;

  const categories = useMemo(() => {
    const unique = Array.from(new Set(visibleCatalogBase.map((c) => c.category).filter(Boolean)));
    return ["All", ...unique];
  }, [visibleCatalogBase]);

  const filteredCourses = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return visibleCatalogBase.filter((c) => {
      const matchesCat = selectedCategory === "All" || c.category === selectedCategory;
      const matchesQuery =
        !q ||
        c.title?.toLowerCase().includes(q) ||
        c.category?.toLowerCase().includes(q) ||
        c.description?.toLowerCase().includes(q);
      return matchesCat && matchesQuery;
    });
  }, [visibleCatalogBase, searchQuery, selectedCategory]);

  return (
    <div className="student-shell reveal-up">
      <section className="hero-banner">
        <div className="hero-watermark" aria-hidden="true">
          <img src="/logo.png" alt="" className="hero-watermark-img" />
        </div>
        <div className="hero-content">
          <div className="hero-eyebrow">Synergy Cloud AI Solutions · Student Portal</div>
          <h1 className="hero-title">
            Welcome back,
            <br />
            {student.student_name}
          </h1>
          <p className="hero-sub">
            Apply for an internship track below,
            <br />
            complete daily lessons, and submit your weekly labs.
          </p>
        </div>
        <div className="hero-metrics">
          <button
            type="button"
            className="hero-pill-stat"
            onClick={() => {
              setCatalogView("live");
              setActiveTab("catalog");
            }}
          >
            <strong>{liveCourses.length}</strong>
            <span>Live Internships</span>
          </button>
          <button
            type="button"
            className="hero-pill-stat"
            onClick={() => {
              if (activeTab !== "learn") {
                setActiveTab("catalog");
              }
            }}
          >
            <strong>
              {activeTab === "learn"
                ? `${curriculum?.completion_percent ?? 0}%`
                : courses.reduce((sum, c) => sum + (c.published_lesson_count || 0), 0)}
            </strong>
            <span>{activeTab === "learn" ? "Course Progress" : "Live Lessons"}</span>
          </button>
          <button
            type="button"
            className="hero-pill-stat"
            onClick={() => setActiveTab("progress")}
          >
            <strong>{enrolledCourseIds.size}</strong>
            <span>Enrolled</span>
          </button>
          <button
            type="button"
            className="hero-pill-stat"
            onClick={() => setActiveTab("progress")}
          >
            <strong>{submissions.length}</strong>
            <span>Submissions</span>
          </button>
        </div>
      </section>

      <nav className="student-nav-bar" aria-label="Student Navigation">
        <div className="student-tabs">
          <button
            className={`student-tab ${activeTab === "catalog" || activeTab === "learn" ? "active" : ""}`}
            onClick={() => setActiveTab("catalog")}
          >
            <BookOpen size={16} /> 1. Internship Catalog
          </button>
          <button
            type="button"
            className={`student-tab ${activeTab === "progress" ? "active" : ""}`}
            onClick={() => setActiveTab("progress")}
          >
            <Trophy size={16} /> 2. Progress & Submissions
          </button>
        </div>
      </nav>

      {banner && (
        <div className={`alert alert-${banner.type === "error" ? "error" : "success"}`}>
          <strong>{banner.text}</strong>
        </div>
      )}

      {activeTab === "catalog" && (
        catalogLoading ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <div>
              <FloatingDotsLoader inline label="Loading Internship Course Catalog..." />
            </div>
            <StudentPortalSkeleton variant="catalog" />
          </div>
        ) : (
          <>
            <div className="card" style={{ padding: "16px 24px" }}>
              <div className="row-between" style={{ marginBottom: 12 }}>
                <div className="student-tabs">
                  <button
                    type="button"
                    className={`student-tab ${catalogView === "live" ? "active" : ""}`}
                    onClick={() => {
                      setCatalogView("live");
                      setSelectedCategory("All");
                    }}
                  >
                    Live Internships ({liveCourses.length})
                  </button>
                  <button
                    type="button"
                    className={`student-tab ${catalogView === "coming_soon" ? "active" : ""}`}
                    onClick={() => {
                      setCatalogView("coming_soon");
                      setSelectedCategory("All");
                    }}
                  >
                    Coming Soon ({comingSoonCourses.length})
                  </button>
                </div>
                <div style={{ position: "relative", minWidth: 240 }}>
                  <MagnifyingGlass
                    size={16}
                    color="var(--muted)"
                    style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)" }}
                  />
                  <input
                    className="input"
                    style={{ paddingLeft: 32 }}
                    placeholder="Search internship tracks..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                  />
                </div>
              </div>
              {categories.length > 1 && (
                <div className="chip-group">
                  {categories.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      className={`chip ${selectedCategory === cat ? "selected" : ""}`}
                      onClick={() => setSelectedCategory(cat)}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {filteredCourses.length === 0 ? (
              <div className="card">
                <div className="row-between">
                  <p className="muted" style={{ margin: 0 }}>
                    {catalogView === "live"
                      ? "No live internship tracks have been published yet. Tutors are preparing new postings."
                      : "No upcoming tracks match your filter."}
                  </p>
                  {catalogView === "live" && comingSoonCourses.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-outline"
                      onClick={() => {
                        setCatalogView("coming_soon");
                        setSelectedCategory("All");
                      }}
                    >
                      View Coming Soon ({comingSoonCourses.length})
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="catalog-grid">
                {filteredCourses.map((c, idx) => {
                  const appRecord = applicationByCourse.get(c.course_id);
                  const isApproved = appRecord?.status === "approved";
                  const isPending = appRecord?.status === "pending";
                  const isRejected = appRecord?.status === "rejected";
                  const isLive = (c.published_lesson_count || 0) > 0;
                  return (
                    <article key={c.course_id} className="catalog-card">
                      <div>
                        <div className="row-between" style={{ marginBottom: 12 }}>
                          <span className="badge badge-info">{c.category}</span>
                          {isLive ? (
                            <span className="badge badge-published">
                              {idx === 0 && c.latest_published_at ? "New · " : ""}
                              {c.published_lesson_count} Live Lessons
                            </span>
                          ) : (
                            <span className="badge badge-draft">Coming Soon</span>
                          )}
                        </div>
                        <h3 className="title-3" style={{ margin: "0 0 8px" }}>{c.title}</h3>
                        <p className="muted" style={{ margin: 0 }}>{c.description}</p>
                      </div>

                      <div>
                        <div className="row-between" style={{ marginBottom: 12 }}>
                          <span className="muted">
                            <strong>{c.duration_weeks} Weeks</strong> · {c.level}
                          </span>
                          {isApproved ? (
                            <span className="badge badge-published">
                              <CheckCircle size={12} /> Approved
                            </span>
                          ) : isPending ? (
                            <span className="badge badge-ready_to_publish">
                              <Lock size={12} /> Pending Approval
                            </span>
                          ) : isRejected ? (
                            <span className="badge badge-unpublished">
                              <Lock size={12} /> Declined
                            </span>
                          ) : (
                            <span className="badge badge-draft">
                              <Lock size={12} /> Locked
                            </span>
                          )}
                        </div>
                        <div className="row-gap">
                          <button
                            className="btn btn-primary"
                            style={{ flex: 1, justifyContent: "center" }}
                            disabled={!isApproved}
                            onClick={() => handleOpenCourse(c.course_id)}
                            title={
                              isApproved
                                ? "Open approved course"
                                : "Apply and get approved on the Approvals page to unlock"
                            }
                          >
                            {isApproved ? (
                              <>
                                <PlayCircle size={15} /> Open Course
                              </>
                            ) : (
                              <>
                                <Lock size={15} /> Course Locked
                              </>
                            )}
                          </button>
                          {isApproved ? (
                            <button className="btn btn-outline" disabled>
                              Enrolled
                            </button>
                          ) : isPending ? (
                            <button className="btn btn-outline" disabled>
                              Pending
                            </button>
                          ) : (
                            <button
                              className="btn btn-outline"
                              onClick={() => openApplyModal(c)}
                            >
                              {isRejected ? "Apply again" : "Apply"}
                            </button>
                          )}
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )
      )}

      {activeTab === "learn" && (
        !enrolledCourseIds.has(selectedCourseId) ? (
          <div className="card">
            <div className="row-between" style={{ marginBottom: 12 }}>
              <button className="btn btn-outline" onClick={() => setActiveTab("catalog")}>
                <ArrowLeft size={15} /> All Courses
              </button>
              <span className="badge badge-draft">
                <Lock size={12} /> Course Locked
              </span>
            </div>
            <div className="alert alert-warning">
              <Lock size={16} style={{ verticalAlign: "middle", marginRight: 8 }} />
              <strong>Access Locked:</strong> Submit an application and wait for approval on the Approvals page to unlock this course.
            </div>
          </div>
        ) : curriculumLoading ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <div>
              <FloatingDotsLoader inline label="Opening Course Workspace..." />
            </div>
            <StudentPortalSkeleton variant="learn" />
          </div>
        ) : (
          <>
            <div className="card">
              <div className="row-between">
                <div className="row-gap">
                  <button className="btn btn-outline" onClick={() => setActiveTab("catalog")}>
                    <ArrowLeft size={16} /> All Courses
                  </button>
                  <div>
                    <div className="row-gap" style={{ marginBottom: 4 }}>
                      <span className="badge badge-info">
                        {curriculum?.weeks?.length || curriculum?.course?.duration_weeks || 0} Total Weeks
                      </span>
                      <span className="badge badge-published">
                        {curriculum?.published_lesson_count ?? 0} Published Lessons
                      </span>
                    </div>
                    <h2 className="card-title">{curriculum?.course?.title || "Course Workspace"}</h2>
                    <p className="muted" style={{ margin: "2px 0 0" }}>
                      Select a Week below, then click a specific Day to open its video, notes, and assignment.
                    </p>
                  </div>
                </div>
                <div style={{ minWidth: 240 }}>
                  <div className="row-between" style={{ marginBottom: 4 }}>
                    <span className="muted">
                      Course Progress ({curriculum?.completed_lesson_count ?? 0}/
                      {curriculum?.total_lesson_count || (curriculum?.course?.duration_weeks || 4) * 5} days)
                    </span>
                    <strong>{curriculum?.completion_percent ?? 0}%</strong>
                  </div>
                  <div className="progress-bar-track">
                    <div
                      className="progress-bar-fill"
                      style={{ width: `${curriculum?.completion_percent ?? 0}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>

            {(() => {
              const weeksList = curriculum?.weeks || [];
              const totalWeeksCount =
                weeksList.length || curriculum?.course?.duration_weeks || 0;
              const activeWeek =
                weeksList.find((w) => w.week_id === selectedWeekId) || weeksList[0] || null;

              return (
                <>
                  {/* Mobile-Only Compact Week & Day Switcher (PC remains unchanged below) */}
                  <div className="card mobile-week-day-bar">
                    <div className="row-between" style={{ marginBottom: 12 }}>
                      <strong className="body-1">Choose Week & Day</strong>
                      <span className="badge badge-info">{totalWeeksCount} Weeks</span>
                    </div>

                    {weeksList.length === 0 ? (
                      <p className="caption-2 muted" style={{ margin: 0 }}>
                        This {totalWeeksCount}-week course does not have published weeks yet.
                      </p>
                    ) : (
                      <>
                        <div className="mobile-picker-grid">
                          <div className="field" style={{ marginBottom: 0 }}>
                            <label htmlFor="mobile-week-select">Week</label>
                            <select
                              id="mobile-week-select"
                              className="select"
                              value={activeWeek?.week_id || ""}
                              onChange={(e) => {
                                const nextWeek = weeksList.find((w) => w.week_id === e.target.value);
                                setSelectedWeekId(e.target.value);
                                if (nextWeek?.days?.length) {
                                  handleSelectDay(nextWeek.days[0]);
                                } else {
                                  setSelectedDay(null);
                                }
                              }}
                            >
                              {weeksList.map((w) => (
                                <option key={w.week_id} value={w.week_id}>
                                  Week {w.week_number}: {w.title} ({w.unlocked ? "Unlocked" : "Locked"})
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="field" style={{ marginBottom: 0 }}>
                            <label htmlFor="mobile-day-select">Day</label>
                            <select
                              id="mobile-day-select"
                              className="select"
                              disabled={!(activeWeek?.days || []).length}
                              value={selectedDay?.day_id || ""}
                              onChange={(e) => {
                                const nextDay = (activeWeek?.days || []).find(
                                  (d) => d.day_id === e.target.value
                                );
                                if (nextDay) handleSelectDay(nextDay);
                              }}
                            >
                              <option value="">
                                {(activeWeek?.days || []).length
                                  ? "Select a day..."
                                  : "No days published yet"}
                              </option>
                              {(activeWeek?.days || []).map((d) => (
                                <option key={d.day_id} value={d.day_id}>
                                  Day {d.day_number}: {d.title}{" "}
                                  {d.completed ? "(Done)" : d.unlocked ? "" : "(Locked)"}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>

                        {(activeWeek?.days || []).length > 0 && (
                          <div className="mobile-day-strip" aria-label="Quick Day Selector">
                            {activeWeek.days.map((d) => {
                              const isSelected = selectedDay?.day_id === d.day_id;
                              return (
                                <button
                                  key={d.day_id}
                                  type="button"
                                  className={`mobile-day-pill ${isSelected ? "active" : ""}`}
                                  onClick={() => handleSelectDay(d)}
                                >
                                  {d.completed ? (
                                    <CheckCircle
                                      size={14}
                                      color={isSelected ? "#ffffff" : "#059669"}
                                    />
                                  ) : d.unlocked ? (
                                    <PlayCircle
                                      size={14}
                                      color={isSelected ? "#ffffff" : "#00a8ec"}
                                    />
                                  ) : (
                                    <Lock
                                      size={13}
                                      color={isSelected ? "#ffffff" : "#94a3b8"}
                                    />
                                  )}
                                  <span>Day {d.day_number}</span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </>
                    )}
                  </div>

                  {/* Desktop Week Schedule Card (PC layout preserved) */}
                  <div className="card desktop-week-schedule">
                    <div className="card-header">
                      <div>
                        <h3 className="card-title">
                          Course Schedule ({totalWeeksCount} Weeks)
                        </h3>
                        <p className="muted" style={{ margin: "2px 0 0" }}>
                          Click a week to view its days, then click a day to open that lesson.
                        </p>
                      </div>
                    </div>

                    {weeksList.length === 0 ? (
                      <p className="muted" style={{ margin: 0 }}>
                        This {totalWeeksCount}-week course does not have published weeks yet.
                      </p>
                    ) : (
                      <div className="week-tabs-grid" style={{ marginBottom: 0 }}>
                        {weeksList.map((w) => {
                          const isActiveWeek = activeWeek?.week_id === w.week_id;
                          const doneCount = (w.days || []).filter((d) => d.completed).length;
                          return (
                            <button
                              key={w.week_id}
                              type="button"
                              className={`week-tab-card ${isActiveWeek ? "active" : ""}`}
                              onClick={() => {
                                setSelectedWeekId(w.week_id);
                                setSelectedDay(null);
                              }}
                            >
                              <div className="row-between">
                                <span className="badge badge-info">Week {w.week_number}</span>
                                <span
                                  className="row-gap caption-2 muted"
                                  style={{ fontWeight: 600, gap: 4 }}
                                >
                                  {w.unlocked ? (
                                    <>
                                      <LockOpen size={13} color="var(--success)" /> Unlocked
                                    </>
                                  ) : (
                                    <>
                                      <Lock size={13} /> Locked
                                    </>
                                  )}
                                </span>
                              </div>
                              <strong style={{ fontSize: 14, marginTop: 4 }}>{w.title}</strong>
                              <span className="muted" style={{ fontSize: 12 }}>
                                {(w.days || []).length > 0
                                  ? `${doneCount}/${w.days.length} days completed`
                                  : "No published days yet"}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {activeWeek && (
                    <div className="course-workspace-grid">
                      <aside className="course-days-sidebar">
                        <div className="row-between" style={{ marginBottom: 12 }}>
                          <div>
                            <div className="sidebar-section-label" style={{ padding: 0 }}>
                              Week {activeWeek.week_number} · Day-Wise
                            </div>
                            <strong style={{ fontSize: 14 }}>{activeWeek.title}</strong>
                          </div>
                          <span className="badge badge-info">
                            {(activeWeek.days || []).length} Days
                          </span>
                        </div>

                        {!(activeWeek.days || []).length ? (
                          <div className="note-banner" style={{ padding: "12px" }}>
                            <span className="note-kicker">Upcoming</span>
                            <span className="note-text caption-2">
                              No lessons published for Week {activeWeek.week_number} yet.
                            </span>
                          </div>
                        ) : (
                          activeWeek.days.map((d) => {
                            const isSelected = selectedDay?.day_id === d.day_id;
                            return (
                              <button
                                key={d.day_id}
                                type="button"
                                className={`sidebar-day-item ${isSelected ? "active" : ""}`}
                                onClick={() => handleSelectDay(d)}
                              >
                                <div style={{ minWidth: 0 }}>
                                  <div className="caption-2" style={{ fontWeight: 600, color: "var(--brand-cyan-deep)" }}>
                                    Day {d.day_number}
                                  </div>
                                  <div
                                    style={{
                                      fontSize: 14,
                                      fontWeight: 600,
                                      whiteSpace: "nowrap",
                                      overflow: "hidden",
                                      textOverflow: "ellipsis",
                                    }}
                                  >
                                    {d.title}
                                  </div>
                                </div>
                                {d.completed ? (
                                  <CheckCircle size={16} color="#059669" style={{ flexShrink: 0 }} />
                                ) : d.unlocked ? (
                                  <PlayCircle size={16} color="#00a8ec" style={{ flexShrink: 0 }} />
                                ) : (
                                  <Lock size={15} color="#94a3b8" style={{ flexShrink: 0 }} />
                                )}
                              </button>
                            );
                          })
                        )}
                      </aside>

                      <div className="card reveal-up">
                        {!selectedDay ? (
                          <div style={{ padding: "24px 8px" }}>
                            <span className="badge badge-info" style={{ marginBottom: 12 }}>
                              Week {activeWeek.week_number} Selected
                            </span>
                            <h3 style={{ margin: "4px 0 8px" }}>{activeWeek.title}</h3>
                            <p className="muted" style={{ margin: 0 }}>
                              {(activeWeek.days || []).length > 0
                                ? "Select a day from the sidebar on the left to open that day's video lesson, notes, and assignment."
                                : `No lessons have been published for Week ${activeWeek.week_number} yet. Choose another week above.`}
                            </p>
                          </div>
                        ) : !selectedDay.unlocked ? (
                          <div className="alert alert-warning" style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            <Lock size={16} />
                            <span>
                              <strong>Lesson Locked:</strong> {selectedDay.lock_reason}
                            </span>
                          </div>
                        ) : (
                          <>
                            <div className="row-between" style={{ marginBottom: 16 }}>
                              <div>
                                <span className="badge badge-published">
                                  Week {activeWeek.week_number} · Day {selectedDay.day_number} · Published v{selectedDay.lesson.version_number}
                                </span>
                                <h2 style={{ margin: "8px 0 2px" }}>{selectedDay.lesson.title}</h2>
                                <p className="muted" style={{ margin: 0 }}>
                                  Published by {selectedDay.lesson.published_by_name}
                                </p>
                              </div>
                              <div className="row-gap">
                                {selectedDay.completed && (
                                  <span className="badge badge-published">
                                    <CheckCircle size={14} /> Completed
                                  </span>
                                )}
                                <button
                                  type="button"
                                  className="btn btn-outline"
                                  onClick={() => setSelectedDay(null)}
                                >
                                  <X size={14} /> Close Day
                                </button>
                              </div>
                            </div>

                    <div className="lesson-step-tabs">
                      <button
                        type="button"
                        className={`student-tab ${lessonTab === "video" ? "active" : ""}`}
                        onClick={() => setLessonTab("video")}
                      >
                        <PlayCircle size={16} /> 1. Video Lesson
                      </button>
                      <button
                        type="button"
                        className={`student-tab ${lessonTab === "materials" ? "active" : ""}`}
                        onClick={() => setLessonTab("materials")}
                      >
                        <FileText size={16} /> 2. Notes & Materials ({selectedDay.lesson.materials?.length || 0})
                      </button>
                      <button
                        type="button"
                        className={`student-tab ${lessonTab === "assignment" ? "active" : ""}`}
                        onClick={() => setLessonTab("assignment")}
                      >
                        <ClipboardText size={16} /> 3. Assignment & Quiz
                      </button>
                    </div>

                    {lessonTab === "video" && (
                      <div>
                        <p style={{ marginTop: 0 }}>{selectedDay.lesson.description}</p>
                        <div className="card" style={{ background: "var(--surface-alt)" }}>
                          <div className="row-between" style={{ marginBottom: 12 }}>
                            <strong>{selectedDay.lesson.video?.title}</strong>
                            <span className="muted">Private S3 Stream</span>
                          </div>
                          {selectedDay.lesson.video?.playback_url ? (
                            <video
                              key={selectedDay.lesson.video.playback_url}
                              controls
                              preload={userSettings.videoPreload || "metadata"}
                              onLoadedMetadata={(e) => {
                                const rate = Number(userSettings.defaultPlaybackRate || 1);
                                if (rate > 0) e.currentTarget.playbackRate = rate;
                              }}
                              style={{ width: "100%", borderRadius: 12, maxHeight: 420, background: "#000" }}
                              src={selectedDay.lesson.video.playback_url}
                            />
                          ) : (
                            <div className="alert alert-warning">Video stream URL unavailable.</div>
                          )}
                          <div className="row-between" style={{ marginTop: 12 }}>
                            <span className="muted">
                              {selectedDay.progress?.video_completed
                                ? "Step 1 complete! Proceed to Assignment & Quiz to unlock the next lesson."
                                : "After watching the video, click Mark Video Watched."}
                            </span>
                            <button
                              className="btn btn-primary"
                              onClick={handleMarkVideoCompleted}
                              disabled={busy || selectedDay.progress?.video_completed}
                            >
                              <CheckCircle size={15} />{" "}
                              {selectedDay.progress?.video_completed ? "Video Completed" : "Mark Video Watched"}
                            </button>
                          </div>
                        </div>
                      </div>
                    )}

                    {lessonTab === "materials" && (
                      <div>
                        {!selectedDay.lesson.materials?.length ? (
                          <p className="muted" style={{ margin: 0 }}>
                            No downloadable PDFs or notes attached to this lesson.
                          </p>
                        ) : (
                          <div className="grid-2">
                            {selectedDay.lesson.materials.map((m) => (
                              <div key={m.material_id} className="card" style={{ background: "var(--surface-alt)" }}>
                                <div className="row-between">
                                  <div>
                                    <span className="badge badge-info">{m.material_type}</span>
                                    <h4 style={{ margin: "8px 0 2px" }}>{m.title}</h4>
                                    <span className="muted">{m.file_name}</span>
                                  </div>
                                  {m.download_url && (
                                    <a className="btn btn-primary" href={m.download_url} target="_blank" rel="noreferrer">
                                      <DownloadSimple size={14} /> Open
                                    </a>
                                  )}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {lessonTab === "assignment" && (
                      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
                        {selectedDay.lesson.assignment ? (
                          <div className="card" style={{ background: "var(--surface-alt)" }}>
                            <div className="row-between">
                              <h3 style={{ marginTop: 0 }}>{selectedDay.lesson.assignment.title}</h3>
                              <span className="badge badge-info">
                                Due: {selectedDay.lesson.assignment.due_at}
                              </span>
                            </div>
                            <p>{selectedDay.lesson.assignment.instructions}</p>
                            {selectedDay.lesson.assignment.attachment_url && (
                              <p>
                                <a
                                  href={selectedDay.lesson.assignment.attachment_url}
                                  target="_blank"
                                  rel="noreferrer"
                                >
                                  Download reference brief ({selectedDay.lesson.assignment.attachment_file_name})
                                </a>
                              </p>
                            )}
                            <form onSubmit={handleSubmitAssignment}>
                              <div className="form-grid">
                                <div className="field">
                                  <label>Submission Format</label>
                                  <select
                                    className="select"
                                    value={subFormat}
                                    onChange={(e) => setSubFormat(e.target.value)}
                                  >
                                    {(selectedDay.lesson.assignment.submission_formats || []).map((f) => (
                                      <option key={f} value={f}>
                                        {f}
                                      </option>
                                    ))}
                                  </select>
                                </div>
                                {subFormat === "GitHub URL" ? (
                                  <div className="field">
                                    <label>GitHub Repository / PR URL</label>
                                    <input
                                      className="input"
                                      placeholder="https://github.com/username/project"
                                      value={githubUrl}
                                      onChange={(e) => setGithubUrl(e.target.value)}
                                      required
                                    />
                                  </div>
                                ) : (
                                  <div className="field">
                                    <label>Upload Deliverable ({subFormat} → Private S3)</label>
                                    <input type="file" onChange={handleUploadDeliverable} />
                                    {uploadedFile.file_name && (
                                      <span className="muted">Uploaded: {uploadedFile.file_name}</span>
                                    )}
                                  </div>
                                )}
                              </div>
                              <div className="field">
                                <label>Submission Notes</label>
                                <input
                                  className="input"
                                  placeholder="Summary of your work..."
                                  value={subNotes}
                                  onChange={(e) => setSubNotes(e.target.value)}
                                />
                              </div>
                              <button className="btn btn-success" type="submit" disabled={busy}>
                                <FileArrowUp size={16} /> Submit Assignment
                              </button>
                            </form>
                          </div>
                        ) : (
                          <p className="muted" style={{ margin: 0 }}>
                            No assignment configured for this lesson.
                          </p>
                        )}

                        {selectedDay.lesson.assessment?.questions?.length > 0 && (() => {
                          const activeQuizResult = quizResult || selectedDay?.progress?.assessment_result || null;
                          const isQuizSubmitted = Boolean(activeQuizResult);
                          return (
                            <div className="card" style={{ background: "var(--surface-alt)" }}>
                              <div className="row-between" style={{ marginBottom: 12 }}>
                                <h3 style={{ margin: 0 }}>
                                  Quiz: {selectedDay.lesson.assessment.title} (Pass:{" "}
                                  {selectedDay.lesson.assessment.passing_score}%)
                                </h3>
                                {isQuizSubmitted && (
                                  <span className="badge badge-info">Single Attempt Submitted</span>
                                )}
                              </div>
                              {selectedDay.lesson.assessment.questions.map((q, qi) => {
                                const qResult =
                                  activeQuizResult?.results?.find((r) => r.question_id === q.question_id) ||
                                  activeQuizResult?.results?.[qi];
                                const selectedIndex =
                                  quizAnswers[qi] !== undefined ? quizAnswers[qi] : qResult?.selected_index;
                                return (
                                  <div key={q.question_id} style={{ marginBottom: 16 }}>
                                    <strong>
                                      {qi + 1}. {q.prompt}
                                    </strong>
                                    <div style={{ marginTop: 8, display: "grid", gap: 8 }}>
                                      {q.options.map((opt, oi) => {
                                        const isCorrectOption = qResult && oi === qResult.correct_index;
                                        const isWrongSelected =
                                          qResult && oi === qResult.selected_index && !qResult.is_correct;
                                        const optionAlertClass = isCorrectOption
                                          ? "alert alert-success"
                                          : isWrongSelected
                                          ? "alert alert-error"
                                          : "";
                                        return (
                                          <label
                                            key={oi}
                                            className={optionAlertClass}
                                            style={{
                                              display: "flex",
                                              alignItems: "center",
                                              justifyContent: "space-between",
                                              gap: 8,
                                              fontSize: 14,
                                              padding: qResult ? "8px 12px" : "2px 0",
                                              margin: 0,
                                              borderRadius: 8,
                                              cursor: isQuizSubmitted || quizSubmitting ? "default" : "pointer",
                                            }}
                                          >
                                            <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                                              <input
                                                type="radio"
                                                name={`q-${qi}`}
                                                disabled={isQuizSubmitted || quizSubmitting}
                                                checked={selectedIndex === oi}
                                                onChange={() => {
                                                  if (!isQuizSubmitted && !quizSubmitting) {
                                                    setQuizAnswers({ ...quizAnswers, [qi]: oi });
                                                  }
                                                }}
                                              />
                                              <span>{opt}</span>
                                            </span>
                                            {isCorrectOption && (
                                              <span
                                                className="badge badge-published"
                                                style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
                                              >
                                                <CheckCircle size={12} /> Correct Answer
                                              </span>
                                            )}
                                            {isWrongSelected && (
                                              <span
                                                className="badge badge-unpublished"
                                                style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
                                              >
                                                <XCircle size={12} /> Your Answer
                                              </span>
                                            )}
                                          </label>
                                        );
                                      })}
                                    </div>
                                    {qResult && (
                                      <div
                                        className={`alert ${qResult.is_correct ? "alert-success" : "alert-error"}`}
                                        style={{
                                          marginTop: 8,
                                          marginBottom: 0,
                                          padding: "8px 12px",
                                          fontSize: 12,
                                          display: "flex",
                                          alignItems: "center",
                                          gap: 8,
                                        }}
                                      >
                                        {qResult.is_correct ? (
                                          <>
                                            <CheckCircle size={14} />
                                            <span>
                                              Correct! Answer: <strong>{qResult.correct_option}</strong>
                                            </span>
                                          </>
                                        ) : (
                                          <>
                                            <XCircle size={14} />
                                            <span>
                                              Incorrect. Correct answer:{" "}
                                              <strong>{qResult.correct_option}</strong>
                                            </span>
                                          </>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                );
                              })}
                              {!isQuizSubmitted && (
                                <button
                                  type="button"
                                  className="btn btn-primary"
                                  onClick={handleSubmitQuiz}
                                  disabled={quizSubmitting}
                                >
                                  {quizSubmitting ? "Submitting Answer..." : "Submit Quiz"}
                                </button>
                              )}
                              {quizSubmitting && (
                                <div style={{ marginTop: 12 }}>
                                  <FloatingDotsLoader inline label="Checking submitted answers..." />
                                </div>
                              )}
                              {quizError && (
                                <div className="alert alert-error" style={{ marginTop: 12 }}>
                                  {quizError}
                                </div>
                              )}
                              {activeQuizResult && (
                                <div
                                  className={`alert ${activeQuizResult.passed ? "alert-success" : "alert-warning"}`}
                                  style={{ marginTop: 12 }}
                                >
                                  Score: <strong>{activeQuizResult.score}%</strong> (
                                  {activeQuizResult.correct_count}/{activeQuizResult.total_questions}) —{" "}
                                  {activeQuizResult.passed ? "Passed" : "Completed"} (One attempt recorded)
                                </div>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    )}
                            </>
                          )}
                      </div>
                    </div>
                  )}
                </>
              );
            })()}
          </>
        )
      )}

      {activeTab === "progress" && (
        catalogLoading ? (
          <StudentPortalSkeleton variant="progress" />
        ) : (
          <div className="grid-2">
            <div className="card">
              <div className="card-header">
                <h2 className="card-title">My Enrolled Internships ({applications.length})</h2>
              </div>
              {applications.length === 0 ? (
                <p className="muted">You haven't applied to an internship yet. Pick one from the catalog!</p>
              ) : (
                applications.map((a) => {
                  const isApproved = a.status === "approved";
                  const badgeCls =
                    isApproved
                      ? "badge-published"
                      : a.status === "rejected"
                      ? "badge-unpublished"
                      : "badge-ready_to_publish";
                  return (
                    <div key={a.application_id} className="card" style={{ background: "var(--surface-alt)", marginBottom: 12 }}>
                      <div className="row-between">
                        <strong>{a.course_id}</strong>
                        <span className={`badge ${badgeCls}`}>{a.status}</span>
                      </div>
                      <p className="muted" style={{ margin: "8px 0" }}>{a.motivation}</p>
                      {a.resume_drive_url && (
                        <p className="body-2" style={{ margin: "0 0 8px" }}>
                          Resume Drive Link:{" "}
                          <a href={a.resume_drive_url} target="_blank" rel="noreferrer">
                            {a.resume_drive_url}
                          </a>
                        </p>
                      )}
                      <button
                        className="btn btn-primary"
                        disabled={!isApproved}
                        onClick={() => handleOpenCourse(a.course_id)}
                      >
                        {isApproved ? "Open Course" : "Locked (Pending Approval)"}
                      </button>
                    </div>
                  );
                })
              )}
            </div>

            <div className="card">
              <div className="card-header">
                <h2 className="card-title">My Assignment Submissions ({submissions.length})</h2>
                {submissions.length > 1 && (
                  <button
                    type="button"
                    className="btn btn-outline"
                    style={{ padding: "8px 12px" }}
                    aria-expanded={showOlderSubmissions}
                    onClick={() => setShowOlderSubmissions((prev) => !prev)}
                  >
                    <CaretDown
                      size={14}
                      style={{
                        transform: showOlderSubmissions ? "rotate(180deg)" : "rotate(0deg)",
                        transition: "transform 200ms var(--ease-curve)",
                      }}
                    />
                    {showOlderSubmissions
                      ? `Hide Previous (${submissions.length - 1})`
                      : `Previous Submissions (${submissions.length - 1})`}
                  </button>
                )}
              </div>
              {submissions.length === 0 ? (
                <p className="muted">You have not submitted any assignments yet.</p>
              ) : (
                <table className="table">
                  <thead>
                    <tr>
                      <th>Week / Day</th>
                      <th>Course & Assignment</th>
                      <th>Deliverable</th>
                      <th>Status</th>
                      <th>Feedback</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(showOlderSubmissions ? submissions : submissions.slice(0, 1)).map((s) => {
                      const scheduleLabel =
                        s.week_number != null && s.day_number != null
                          ? `Week ${s.week_number} · Day ${s.day_number}`
                          : s.week_number != null
                          ? `Week ${s.week_number}`
                          : "—";
                      return (
                        <tr key={s.submission_id}>
                          <td>
                            <span className="badge badge-info">{scheduleLabel}</span>
                          </td>
                          <td>
                            <div>{s.assignment_title || s.lesson_title || s.course_id}</div>
                            <div className="caption-2 muted">{s.course_id}</div>
                          </td>
                          <td>
                            {s.github_url ? (
                              <a href={s.github_url} target="_blank" rel="noreferrer">
                                GitHub Link
                              </a>
                            ) : (
                              s.submission_file_name
                            )}
                          </td>
                          <td>
                            <span className={`badge ${s.status === "reviewed" ? "badge-published" : "badge-ready_to_publish"}`}>
                              {s.status} {s.score !== null && s.score !== undefined ? `(${s.score}/100)` : ""}
                            </span>
                          </td>
                          <td>{s.feedback || "—"}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        )
      )}

      <RevealSection>
        <TaglineRevealSection
          kicker="Structured Internship Learning"
          lines={[
            "Learn daily cloud systems",
            "ship verified production projects.",
          ]}
          reducedMotion={Boolean(userSettings.reducedMotion)}
        />
      </RevealSection>

      {applyModalCourse && (
        <div className="modal-backdrop" role="dialog" aria-modal="true">
          <div className="modal-panel" style={{ width: "min(540px, 100%)" }}>
            <div className="row-between" style={{ marginBottom: 16 }}>
              <div>
                <span className="badge badge-info">{applyModalCourse.category}</span>
                <h2 style={{ margin: "8px 0 0" }}>Apply: {applyModalCourse.title}</h2>
              </div>
              <button className="btn btn-outline" onClick={() => setApplyModalCourse(null)}>
                <X size={16} /> Close
              </button>
            </div>
            <form onSubmit={handleApplyInternship}>
              <div className="field">
                <label>Full Name</label>
                <input className="input" value={student.student_name} disabled />
              </div>
              <div className="field">
                <label>Email</label>
                <input
                  type="email"
                  className="input"
                  value={appForm.student_email}
                  onChange={(e) => setAppForm({ ...appForm, student_email: e.target.value })}
                  required
                />
              </div>
              <div className="field">
                <label>Resume Drive Link *</label>
                <input
                  type="url"
                  className="input"
                  placeholder="https://drive.google.com/file/d/.../view"
                  value={appForm.resume_drive_url}
                  onChange={(e) => setAppForm({ ...appForm, resume_drive_url: e.target.value })}
                  required
                />
              </div>
              <div className="field">
                <label>Portfolio / GitHub Profile</label>
                <input
                  className="input"
                  placeholder="https://github.com/..."
                  value={appForm.portfolio_url}
                  onChange={(e) => setAppForm({ ...appForm, portfolio_url: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Why do you want to join this internship?</label>
                <textarea
                  rows={3}
                  className="textarea"
                  value={appForm.motivation}
                  onChange={(e) => setAppForm({ ...appForm, motivation: e.target.value })}
                  required
                />
              </div>
              <div className="row-gap" style={{ justifyContent: "flex-end" }}>
                <button type="button" className="btn btn-outline" onClick={() => setApplyModalCourse(null)}>
                  Cancel
                </button>
                <button className="btn btn-success" type="submit" disabled={busy}>
                  <PaperPlaneTilt size={16} /> Submit Application
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
