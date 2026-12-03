import React, { useEffect, useRef, useState } from "react";
import {
  ArrowSquareOut,
  ArrowsClockwise,
  CheckCircle,
  ClipboardText,
  Clock,
  FileText,
  GraduationCap,
  Lock,
  PlayCircle,
  ShieldCheck,
  Users,
  WarningCircle,
  XCircle,
} from "@phosphor-icons/react";
import { portalApi } from "../api";
import { CircularProgressOverlay, FloatingDotsLoader } from "./LoadingStates";

const APPROVAL_BADGES = {
  pending: { className: "badge-ready_to_publish", label: "Pending Approval" },
  changes_requested: { className: "badge-unpublished", label: "Edit Suggested" },
  approved: { className: "badge-published", label: "Approved" },
  rejected: { className: "badge-unpublished", label: "Rejected" },
};

export default function PublishApprovalPage({
  reviewerName = "Curriculum Approver",
  onRequestsChanged,
}) {
  const [sectionTab, setSectionTab] = useState("users"); // "users" | "applications" | "publish"
  const hasAutoFocusedRef = useRef(false);
  const [requests, setRequests] = useState([]);
  const [applications, setApplications] = useState([]);
  const [portalUsers, setPortalUsers] = useState([]);
  const [publishPendingCount, setPublishPendingCount] = useState(0);
  const [appPendingCount, setAppPendingCount] = useState(0);
  const [userPendingCount, setUserPendingCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [filterMode, setFilterMode] = useState("pending"); // "pending" | "all"
  const [suggestionByLesson, setSuggestionByLesson] = useState({});
  const [banner, setBanner] = useState(null);
  const [actionProgress, setActionProgress] = useState(null);

  async function loadAllApprovals() {
    setLoading(true);
    try {
      const [pubData, appData, userData] = await Promise.all([
        portalApi.listPublishRequests(),
        portalApi.listApplicationRequests(),
        portalApi.listUserAccessRequests(),
      ]);
      const pCount = pubData.pending_count ?? 0;
      const aCount = appData.pending_count ?? 0;
      const uCount = userData.pending_count ?? 0;
      setRequests(pubData.requests || []);
      setApplications(appData.applications || []);
      setPortalUsers(userData.users || []);
      setPublishPendingCount(pCount);
      setAppPendingCount(aCount);
      setUserPendingCount(uCount);
      onRequestsChanged?.(pCount + aCount + uCount);
      if (!hasAutoFocusedRef.current) {
        hasAutoFocusedRef.current = true;
        if (uCount > 0) setSectionTab("users");
        else if (aCount > 0) setSectionTab("applications");
        else if (pCount > 0) setSectionTab("publish");
      }
    } catch (err) {
      setBanner({ type: "error", text: err.message || "Failed to load approval requests." });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAllApprovals();
  }, []);

  async function handleApproveToPublish(item) {
    setBanner(null);
    setActionProgress({
      title: "Approving to Publish...",
      subtitle: `Granting publish access for "${item.lesson?.title || item.lesson_id}"...`,
      percent: 35,
    });
    try {
      await portalApi.approveLessonPublish(item.lesson_id, reviewerName);
      setActionProgress((prev) => (prev ? { ...prev, percent: 85 } : prev));
      await loadAllApprovals();
      setBanner({
        type: "success",
        text: `Approved "${item.lesson?.title}". The Publish button is now unlocked on the Tutor Dashboard.`,
      });
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setActionProgress(null);
    }
  }

  async function handleSuggestEdit(item) {
    const text = (suggestionByLesson[item.lesson_id] || "").trim();
    if (!text) {
      setBanner({
        type: "error",
        text: "Please enter edit feedback in the Suggest an Edit box before submitting.",
      });
      return;
    }
    setBanner(null);
    setActionProgress({
      title: "Sending Edit Suggestion...",
      subtitle: `Returning "${item.lesson?.title || item.lesson_id}" to Draft with feedback...`,
      percent: 35,
    });
    try {
      await portalApi.suggestLessonEdit(item.lesson_id, text, reviewerName);
      setSuggestionByLesson((prev) => ({ ...prev, [item.lesson_id]: "" }));
      setActionProgress((prev) => (prev ? { ...prev, percent: 85 } : prev));
      await loadAllApprovals();
      setBanner({
        type: "success",
        text: `Edit suggestion sent for "${item.lesson?.title}". Lesson returned to Draft and Publish stays locked.`,
      });
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setActionProgress(null);
    }
  }

  async function handleApproveApplication(appItem) {
    setBanner(null);
    setActionProgress({
      title: "Approving Course Access...",
      subtitle: `Unlocking "${appItem.course_title}" for ${appItem.student_name}...`,
      percent: 40,
    });
    try {
      await portalApi.approveStudentApplication(appItem.application_id, reviewerName);
      setActionProgress((prev) => (prev ? { ...prev, percent: 85 } : prev));
      await loadAllApprovals();
      setBanner({
        type: "success",
        text: `Approved ${appItem.student_name} for ${appItem.course_title}. Course is now unlocked in Student Portal.`,
      });
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setActionProgress(null);
    }
  }

  async function handleRejectApplication(appItem) {
    setBanner(null);
    setActionProgress({
      title: "Updating Application...",
      subtitle: `Declining request for ${appItem.student_name}...`,
      percent: 40,
    });
    try {
      await portalApi.rejectStudentApplication(appItem.application_id, reviewerName);
      setActionProgress((prev) => (prev ? { ...prev, percent: 85 } : prev));
      await loadAllApprovals();
      setBanner({
        type: "warning",
        text: `Declined ${appItem.student_name}'s request for ${appItem.course_title}. Course remains locked.`,
      });
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setActionProgress(null);
    }
  }

  async function handleApproveUserAccess(userItem) {
    setBanner(null);
    setActionProgress({
      title: "Granting Portal Access...",
      subtitle: `Approving Cognito learner ${userItem.name}...`,
      percent: 45,
    });
    try {
      await portalApi.approveUserAccess(userItem.user_id, reviewerName);
      setActionProgress((prev) => (prev ? { ...prev, percent: 90 } : prev));
      await loadAllApprovals();
      setBanner({
        type: "success",
        text: `Granted portal access to ${userItem.name} (${userItem.email}). They can now enroll in internships.`,
      });
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setActionProgress(null);
    }
  }

  async function handleRejectUserAccess(userItem) {
    setBanner(null);
    setActionProgress({
      title: "Updating Portal Access...",
      subtitle: `Declining portal access for ${userItem.name}...`,
      percent: 45,
    });
    try {
      await portalApi.rejectUserAccess(userItem.user_id, reviewerName);
      setActionProgress((prev) => (prev ? { ...prev, percent: 90 } : prev));
      await loadAllApprovals();
      setBanner({
        type: "warning",
        text: `Declined portal access for ${userItem.name}. Internship enrollment remains blocked.`,
      });
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setActionProgress(null);
    }
  }

  const visibleRequests =
    filterMode === "pending"
      ? requests.filter((r) => r.approval_status === "pending")
      : requests;

  const visibleApplications =
    filterMode === "pending"
      ? applications.filter((a) => a.status === "pending")
      : applications;

  const visibleUsers = (
    filterMode === "pending"
      ? portalUsers.filter((u) => (u.portal_access_status || "pending") === "pending")
      : portalUsers
  )
    .slice()
    .sort((a, b) => Number(Boolean(b.email_verified)) - Number(Boolean(a.email_verified)));

  return (
    <div className="student-shell reveal-up">
      <div className="card">
        <div className="row-between" style={{ gap: 16 }}>
          <div>
            <div className="row-gap" style={{ marginBottom: 8 }}>
              <span className="badge badge-info">
                <ClipboardText size={14} /> Approval Center
              </span>
              <span className="badge badge-ready_to_publish">
                {publishPendingCount + appPendingCount + userPendingCount} Pending Total
              </span>
            </div>
            <h1 className="heading-5" style={{ marginTop: 4, marginBottom: 4 }}>
              Approvals Queue
            </h1>
            <p className="muted" style={{ margin: 0 }}>
              Approve verified Cognito user registrations, student course enrollments, and Ready to Publish lessons.
            </p>
          </div>
          <div className="row-gap" style={{ flexWrap: "wrap" }}>
            <div className="student-tabs">
              <button
                type="button"
                className={`student-tab ${sectionTab === "users" ? "active" : ""}`}
                onClick={() => setSectionTab("users")}
              >
                <Users size={14} /> User Access ({userPendingCount})
              </button>
              <button
                type="button"
                className={`student-tab ${sectionTab === "applications" ? "active" : ""}`}
                onClick={() => setSectionTab("applications")}
              >
                <GraduationCap size={14} /> Course Applications ({appPendingCount})
              </button>
              <button
                type="button"
                className={`student-tab ${sectionTab === "publish" ? "active" : ""}`}
                onClick={() => setSectionTab("publish")}
              >
                <ClipboardText size={14} /> Publish Requests ({publishPendingCount})
              </button>
            </div>
            <div className="student-tabs">
              <button
                type="button"
                className={`student-tab ${filterMode === "pending" ? "active" : ""}`}
                onClick={() => setFilterMode("pending")}
              >
                Pending Only
              </button>
              <button
                type="button"
                className={`student-tab ${filterMode === "all" ? "active" : ""}`}
                onClick={() => setFilterMode("all")}
              >
                All History
              </button>
            </div>
            <button
              type="button"
              className="btn btn-outline"
              onClick={loadAllApprovals}
              disabled={loading || Boolean(actionProgress)}
            >
              <ArrowsClockwise size={16} /> Refresh
            </button>
          </div>
        </div>
      </div>

      {banner && (
        <div
          className={`alert alert-${
            banner.type === "error" ? "error" : banner.type === "warning" ? "warning" : "success"
          }`}
        >
          <strong>{banner.text}</strong>
        </div>
      )}

      {loading ? (
        <div className="card">
          <FloatingDotsLoader inline label="Loading Approval Requests..." />
        </div>
      ) : sectionTab === "users" ? (
        visibleUsers.length === 0 ? (
          <div className="card">
            <p className="muted" style={{ margin: 0 }}>
              {filterMode === "pending"
                ? "No pending Cognito user portal access requests right now."
                : "No Cognito users have registered yet."}
            </p>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            {visibleUsers.map((userItem) => {
              const accessStatus = userItem.portal_access_status || "pending";
              const badgeCfg = APPROVAL_BADGES[accessStatus] || APPROVAL_BADGES.pending;
              const isPending = accessStatus === "pending";
              return (
                <div key={userItem.user_id} className="card">
                  <div className="row-between" style={{ marginBottom: 8, gap: 12, flexWrap: "wrap" }}>
                    <div>
                      <div className="row-gap" style={{ marginBottom: 8 }}>
                        <span className="badge badge-info">
                          <ShieldCheck size={12} />{" "}
                          {userItem.email_verified ? "Email Verified (Cognito)" : "OTP Pending"}
                        </span>
                        <span className={`badge ${badgeCfg.className}`}>{badgeCfg.label}</span>
                        {accessStatus !== "approved" && (
                          <span className="badge badge-draft">
                            <Lock size={12} /> Portal Access Locked
                          </span>
                        )}
                      </div>
                      <h2 className="card-title" style={{ margin: "4px 0" }}>
                        {userItem.name}
                      </h2>
                      <div className="caption-2 muted">
                        {userItem.email}
                        {userItem.mobile_number ? ` · ${userItem.mobile_number}` : ""}
                        {` · Registered at ${userItem.created_at}`}
                      </div>
                    </div>
                  </div>

                  {userItem.access_note && (
                    <p className="body-6" style={{ margin: "0 0 12px" }}>
                      <strong>Learner Note:</strong> {userItem.access_note}
                    </p>
                  )}

                  {userItem.reviewed_by && (
                    <p className="caption-2 muted" style={{ margin: "0 0 12px" }}>
                      Reviewed by <strong>{userItem.reviewed_by}</strong> at {userItem.reviewed_at}
                    </p>
                  )}

                  <div className="row-gap" style={{ flexWrap: "wrap" }}>
                    <button
                      type="button"
                      className="btn btn-success"
                      onClick={() => handleApproveUserAccess(userItem)}
                      disabled={Boolean(actionProgress) || accessStatus === "approved"}
                    >
                      <CheckCircle size={16} />{" "}
                      {accessStatus === "approved" ? "Portal Access Approved" : "Approve Portal Access"}
                    </button>
                    {isPending && (
                      <button
                        type="button"
                        className="btn btn-danger"
                        onClick={() => handleRejectUserAccess(userItem)}
                        disabled={Boolean(actionProgress)}
                      >
                        <XCircle size={16} /> Decline Access
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )
      ) : sectionTab === "applications" ? (
        visibleApplications.length === 0 ? (
          <div className="card">
            <p className="muted" style={{ margin: 0 }}>
              {filterMode === "pending"
                ? "No pending student course application requests right now."
                : "No student course applications submitted yet."}
            </p>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            {visibleApplications.map((appItem) => {
              const badgeCfg = APPROVAL_BADGES[appItem.status] || APPROVAL_BADGES.pending;
              const isPending = appItem.status === "pending";
              return (
                <div key={appItem.application_id} className="card">
                  <div className="row-between" style={{ marginBottom: 8 }}>
                    <div>
                      <div className="row-gap" style={{ marginBottom: 8 }}>
                        <span className="badge badge-info">{appItem.course_title}</span>
                        <span className={`badge ${badgeCfg.className}`}>{badgeCfg.label}</span>
                        {appItem.status !== "approved" && (
                          <span className="badge badge-draft">
                            <Lock size={12} /> Course Locked
                          </span>
                        )}
                      </div>
                      <h2 className="card-title" style={{ margin: "2px 0" }}>
                        {appItem.student_name}
                      </h2>
                      <div className="caption-2 muted">
                        {appItem.student_email} · Applied at {appItem.created_at}
                      </div>
                    </div>

                    {isPending && (
                      <div className="row-gap">
                        <button
                          type="button"
                          className="btn btn-success"
                          onClick={() => handleApproveApplication(appItem)}
                          disabled={Boolean(actionProgress)}
                        >
                          <CheckCircle size={16} /> Approve Access
                        </button>
                        <button
                          type="button"
                          className="btn btn-danger"
                          onClick={() => handleRejectApplication(appItem)}
                          disabled={Boolean(actionProgress)}
                        >
                          <XCircle size={16} /> Reject
                        </button>
                      </div>
                    )}
                  </div>

                  <p className="body-6" style={{ margin: "8px 0" }}>{appItem.motivation}</p>

                  <div className="row-gap" style={{ flexWrap: "wrap" }}>
                    {appItem.resume_drive_url && (
                      <a
                        className="btn btn-outline"
                        href={appItem.resume_drive_url}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <ArrowSquareOut size={14} /> Open Resume Drive Link
                      </a>
                    )}
                    {appItem.portfolio_url && (
                      <a
                        className="btn btn-outline"
                        href={appItem.portfolio_url}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <ArrowSquareOut size={14} /> Portfolio Link
                      </a>
                    )}
                  </div>

                  {appItem.status === "approved" && (
                    <div className="alert alert-success" style={{ marginTop: 12 }}>
                      <CheckCircle size={14} style={{ verticalAlign: "middle", marginRight: 8 }} />
                      Approved by {appItem.reviewed_by || reviewerName}. Course unlocked for student.
                    </div>
                  )}
                  {appItem.status === "rejected" && (
                    <div className="alert alert-error" style={{ marginTop: 12 }}>
                      <XCircle size={14} style={{ verticalAlign: "middle", marginRight: 8 }} />
                      Declined by {appItem.reviewed_by || reviewerName}. Course stays locked.
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )
      ) : visibleRequests.length === 0 ? (
        <div className="card">
          <p className="muted" style={{ margin: 0 }}>
            {filterMode === "pending"
              ? "No pending Ready-to-Publish approval requests right now."
              : "No approval requests have been submitted yet."}
          </p>
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          {visibleRequests.map((item) => {
            const lesson = item.lesson || {};
            const badgeCfg = APPROVAL_BADGES[item.approval_status] || APPROVAL_BADGES.pending;
            const isPending = item.approval_status === "pending";

            return (
              <div key={item.lesson_id} className="card">
                <div className="row-between" style={{ marginBottom: 12 }}>
                  <div>
                    <div className="row-gap" style={{ marginBottom: 8 }}>
                      <span className="badge badge-info">{item.course_title}</span>
                      <span className="badge badge-draft">
                        Week {item.week_number} · Day {item.day_number}
                      </span>
                      <span className={`badge ${badgeCfg.className}`}>{badgeCfg.label}</span>
                      {!lesson.publish_approved && (
                        <span className="badge badge-draft">
                          <Lock size={12} /> Publish Locked
                        </span>
                      )}
                    </div>
                    <h2 className="card-title" style={{ margin: "4px 0 2px" }}>
                      {lesson.title} (v{lesson.current_draft_version || 1})
                    </h2>
                    <div className="caption-2 muted">
                      <Clock size={12} style={{ verticalAlign: "middle", marginRight: 4 }} />
                      Requested by{" "}
                      <strong>{lesson.publish_requested_by_name || lesson.updated_by || "Tutor"}</strong>
                      {lesson.publish_requested_at ? ` at ${lesson.publish_requested_at}` : ""}
                    </div>
                  </div>
                </div>

                <p style={{ margin: "0 0 12px" }}>
                  {lesson.description || "No lesson description provided."}
                </p>

                <div className="grid-2" style={{ marginBottom: 16 }}>
                  <div className="card" style={{ background: "var(--surface-alt)", padding: 16 }}>
                    <div className="row-gap" style={{ marginBottom: 8 }}>
                      <PlayCircle size={16} color="var(--brand)" />
                      <strong className="title-4">Training Video & Materials</strong>
                    </div>
                    <div className="body-6">
                      Video:{" "}
                      <strong>{lesson.video?.title || lesson.video?.file_name || "None"}</strong>
                    </div>
                    <div className="muted caption-4" style={{ marginTop: 4 }}>
                      Materials attached: {lesson.materials?.length || 0} · Quiz questions:{" "}
                      {lesson.assessment?.questions?.length || 0}
                    </div>
                  </div>

                  <div className="card" style={{ background: "var(--surface-alt)", padding: 16 }}>
                    <div className="row-gap" style={{ marginBottom: 8 }}>
                      <FileText size={16} color="var(--brand)" />
                      <strong className="title-4">Assignment Details</strong>
                    </div>
                    {lesson.assignment ? (
                      <div className="body-6">
                        <div>
                          <strong>{lesson.assignment.title}</strong>
                        </div>
                        <div className="muted" style={{ marginTop: 4 }}>
                          {lesson.assignment.instructions}
                        </div>
                      </div>
                    ) : (
                      <div className="muted">
                        No assignment attached.
                      </div>
                    )}
                  </div>
                </div>

                {item.approval_status === "changes_requested" && lesson.edit_suggestion && (
                  <div className="alert alert-error" style={{ marginBottom: 12 }}>
                    <WarningCircle size={16} style={{ verticalAlign: "middle", marginRight: 8 }} />
                    <strong>Edit Suggested ({lesson.publish_reviewed_by}):</strong>{" "}
                    {lesson.edit_suggestion}
                  </div>
                )}

                {item.approval_status === "approved" && (
                  <div className="alert alert-success">
                    <CheckCircle size={16} style={{ verticalAlign: "middle", marginRight: 8 }} />
                    <strong>Approved to Publish</strong> by {lesson.publish_reviewed_by || reviewerName}
                    {lesson.publish_reviewed_at ? ` at ${lesson.publish_reviewed_at}` : ""}. Tutor can now click Publish to Student Portal.
                  </div>
                )}

                {isPending && (
                  <div
                    className="card"
                    style={{
                      background: "var(--surface-alt)",
                      border: "1px solid var(--border-strong)",
                      padding: 16,
                    }}
                  >
                    <div className="grid-2" style={{ alignItems: "end" }}>
                      <div>
                        <div className="title-4" style={{ marginBottom: 8 }}>
                          1. Approve to Publish
                        </div>
                        <p className="muted" style={{ margin: "0 0 12px" }}>
                          Grants publishing access and unlocks the Publish button on the Tutor Dashboard.
                        </p>
                        <button
                          type="button"
                          className="btn btn-success"
                          onClick={() => handleApproveToPublish(item)}
                          disabled={Boolean(actionProgress)}
                        >
                          <CheckCircle size={16} /> Approve to Publish
                        </button>
                      </div>

                      <div>
                        <label
                          htmlFor={`suggest-${item.lesson_id}`}
                          className="title-4"
                          style={{ display: "block", marginBottom: 8 }}
                        >
                          2. Suggest an Edit
                        </label>
                        <textarea
                          id={`suggest-${item.lesson_id}`}
                          className="textarea"
                          rows={2}
                          placeholder="Describe edits needed before publishing..."
                          value={suggestionByLesson[item.lesson_id] || ""}
                          onChange={(e) =>
                            setSuggestionByLesson((prev) => ({
                              ...prev,
                              [item.lesson_id]: e.target.value,
                            }))
                          }
                          style={{ marginBottom: 8 }}
                        />
                        <button
                          type="button"
                          className="btn btn-warning"
                          onClick={() => handleSuggestEdit(item)}
                          disabled={Boolean(actionProgress)}
                        >
                          <WarningCircle size={16} /> Suggest an Edit
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {actionProgress && (
        <CircularProgressOverlay
          title={actionProgress.title}
          subtitle={actionProgress.subtitle}
          percent={actionProgress.percent}
        />
      )}
    </div>
  );
}
