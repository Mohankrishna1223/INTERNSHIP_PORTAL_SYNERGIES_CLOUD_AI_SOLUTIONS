import React, { useEffect, useRef, useState } from "react";
import {
  ArrowSquareOut,
  ArrowsClockwise,
  CheckCircle,
  ClipboardText,
  Clock,
  Eye,
  EyeSlash,
  FileText,
  GraduationCap,
  Key,
  Lock,
  LockOpen,
  MagnifyingGlass,
  PlayCircle,
  Plus,
  Prohibit,
  ShieldCheck,
  SlidersHorizontal,
  Trash,
  UserPlus,
  Users,
  WarningCircle,
  X,
  XCircle,
} from "@phosphor-icons/react";
import { portalApi } from "../api";
import { CircularProgressOverlay, FloatingDotsLoader } from "./LoadingStates";

const APPROVAL_BADGES = {
  pending: { className: "badge-ready_to_publish", label: "Pending Approval" },
  changes_requested: { className: "badge-unpublished", label: "Edit Suggested" },
  approved: { className: "badge-published", label: "Approved" },
  rejected: { className: "badge-unpublished", label: "Rejected" },
  blocked: { className: "badge-unpublished", label: "Blocked" },
};

export default function PublishApprovalPage({
  reviewerName = "Curriculum Approver",
  initialTab = "",
  onRequestsChanged,
}) {
  const validTabs = ["users", "applications", "publish", "permissions"];
  const [sectionTab, setSectionTab] = useState(
    validTabs.includes(initialTab) ? initialTab : "users"
  ); // "users" | "applications" | "publish" | "permissions"
  const hasAutoFocusedRef = useRef(false);
  const closeTimerRef = useRef(null);
  const [requests, setRequests] = useState([]);
  const [applications, setApplications] = useState([]);
  const [portalUsers, setPortalUsers] = useState([]);
  const [permSummary, setPermSummary] = useState({
    total_users: 0,
    approved_users: 0,
    pending_users: 0,
    blocked_users: 0,
    total_tutors: 0,
    active_tutors: 0,
    inactive_tutors: 0,
  });
  const [userScopesMeta, setUserScopesMeta] = useState([]);
  const [tutorScopesMeta, setTutorScopesMeta] = useState([]);
  const [permUsers, setPermUsers] = useState([]);
  const [permTutors, setPermTutors] = useState([]);
  const [permCourses, setPermCourses] = useState([]);
  const [permSubTab, setPermSubTab] = useState("users"); // "users" | "tutors"
  const [permSearch, setPermSearch] = useState("");
  const [permStatusFilter, setPermStatusFilter] = useState("all"); // "all" | "approved" | "blocked" | "pending"
  const [userDraftPerms, setUserDraftPerms] = useState({});
  const [blockReasonByUser, setBlockReasonByUser] = useState({});
  const [tutorCoursePermsDraft, setTutorCoursePermsDraft] = useState({});
  const [newCourseByTutor, setNewCourseByTutor] = useState({});
  const [newTutorForm, setNewTutorForm] = useState({
    name: "",
    email: "",
    password: "",
    mobile_number: "",
    specialty: "",
    course_ids: [],
    permissions: ["view", "upload_video", "edit_lesson", "create_assignment", "publish_lesson", "view_progress"],
  });
  const [showNewTutorPassword, setShowNewTutorPassword] = useState(false);
  const [showAddTutorForm, setShowAddTutorForm] = useState(false);
  const [pendingTutorOtpEmail, setPendingTutorOtpEmail] = useState("");
  const [pendingTutorOtpCode, setPendingTutorOtpCode] = useState("");
  const [publishPendingCount, setPublishPendingCount] = useState(0);
  const [appPendingCount, setAppPendingCount] = useState(0);
  const [userPendingCount, setUserPendingCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [filterMode, setFilterMode] = useState("pending"); // "pending" | "all"
  const [suggestionByLesson, setSuggestionByLesson] = useState({});
  const [banner, setBanner] = useState(null);
  const [bannerClosing, setBannerClosing] = useState(false);
  const [actionProgress, setActionProgress] = useState(null);

  async function loadAllApprovals() {
    setLoading(true);
    try {
      const [pubData, appData, userData, permData] = await Promise.all([
        portalApi.listPublishRequests(),
        portalApi.listApplicationRequests(),
        portalApi.listUserAccessRequests(),
        portalApi.getPermissionManager(),
      ]);
      const pCount = pubData.pending_count ?? 0;
      const aCount = appData.pending_count ?? 0;
      const uCount = userData.pending_count ?? 0;
      setRequests(pubData.requests || []);
      setApplications(appData.applications || []);
      setPortalUsers(userData.users || []);
      setPermSummary(permData.summary || {});
      setUserScopesMeta(permData.user_scopes || []);
      setTutorScopesMeta(permData.tutor_scopes || []);
      setPermUsers(permData.users || []);
      setPermTutors(permData.tutors || []);
      setPermCourses(permData.courses || []);

      const nextUserDrafts = {};
      (permData.users || []).forEach((u) => {
        nextUserDrafts[u.user_id] = Array.isArray(u.permissions) ? u.permissions : [];
      });
      setUserDraftPerms(nextUserDrafts);

      const nextTutorDrafts = {};
      (permData.tutors || []).forEach((t) => {
        (t.course_assignments || []).forEach((ca) => {
          nextTutorDrafts[`${t.tutor_id}::${ca.course_id}`] = ca.permissions || [];
        });
      });
      setTutorCoursePermsDraft(nextTutorDrafts);

      setPublishPendingCount(pCount);
      setAppPendingCount(aCount);
      setUserPendingCount(uCount);
      onRequestsChanged?.(pCount + aCount + uCount);
      if (!hasAutoFocusedRef.current) {
        hasAutoFocusedRef.current = true;
        if (validTabs.includes(initialTab)) setSectionTab(initialTab);
        else if (uCount > 0) setSectionTab("users");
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

  useEffect(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (!banner) return undefined;
    setBannerClosing(false);
    const fadeTimer = setTimeout(() => {
      setBannerClosing(true);
    }, 3700);
    const clearTimer = setTimeout(() => {
      setBanner(null);
      setBannerClosing(false);
    }, 4050);
    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(clearTimer);
    };
  }, [banner]);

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
      subtitle: `Approving learner ${userItem.name}...`,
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

  function toggleUserScope(userId, scopeKey) {
    setUserDraftPerms((prev) => {
      const current = prev[userId] || [];
      const exists = current.includes(scopeKey);
      return {
        ...prev,
        [userId]: exists ? current.filter((k) => k !== scopeKey) : [...current, scopeKey],
      };
    });
  }

  async function handleSaveUserPermissions(userItem) {
    setBanner(null);
    setActionProgress({
      title: "Updating User Scope...",
      subtitle: `Saving permissions for ${userItem.name}...`,
      percent: 45,
    });
    try {
      await portalApi.updateUserPermissions(
        userItem.user_id,
        userDraftPerms[userItem.user_id] || [],
        reviewerName
      );
      await loadAllApprovals();
      setBanner({
        type: "success",
        text: `Updated permission scope for ${userItem.name}.`,
      });
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setActionProgress(null);
    }
  }

  async function handleBlockUser(userItem) {
    setBanner(null);
    setActionProgress({
      title: "Blocking User...",
      subtitle: `Revoking portal access for ${userItem.name}...`,
      percent: 45,
    });
    try {
      const reason = (blockReasonByUser[userItem.user_id] || "").trim();
      await portalApi.blockUserAccess(userItem.user_id, reason, reviewerName);
      await loadAllApprovals();
      setBanner({
        type: "warning",
        text: `${userItem.name} (${userItem.email}) is now blocked from portal access.`,
      });
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setActionProgress(null);
    }
  }

  async function handleUnblockUser(userItem) {
    setBanner(null);
    setActionProgress({
      title: "Restoring Access...",
      subtitle: `Unblocking ${userItem.name}...`,
      percent: 45,
    });
    try {
      await portalApi.unblockUserAccess(userItem.user_id, reviewerName);
      await loadAllApprovals();
      setBanner({
        type: "success",
        text: `Restored portal access for ${userItem.name} (${userItem.email}).`,
      });
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setActionProgress(null);
    }
  }

  async function handleRemoveUser(userItem) {
    if (
      !window.confirm(
        `Remove student ${userItem.name} (${userItem.email}) from the portal? This action cannot be undone.`
      )
    ) {
      return;
    }
    setBanner(null);
    setActionProgress({
      title: "Removing Student...",
      subtitle: `Deleting portal record for ${userItem.name}...`,
      percent: 50,
    });
    try {
      const res = await portalApi.removePortalUser(userItem.user_id);
      await loadAllApprovals();
      setBanner({
        type: "warning",
        text: res.message || `Removed student ${userItem.name}.`,
      });
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setActionProgress(null);
    }
  }

  function toggleTutorCourseScope(tutorId, courseId, permKey) {
    const key = `${tutorId}::${courseId}`;
    setTutorCoursePermsDraft((prev) => {
      const current = prev[key] || [];
      const exists = current.includes(permKey);
      return {
        ...prev,
        [key]: exists ? current.filter((k) => k !== permKey) : [...current, permKey],
      };
    });
  }

  async function handleToggleTutorActive(tutor) {
    const nextActive = !tutor.active;
    setBanner(null);
    setActionProgress({
      title: nextActive ? "Activating Tutor..." : "Blocking Tutor...",
      subtitle: `Updating account access for ${tutor.name}...`,
      percent: 45,
    });
    try {
      await portalApi.updateTutorPermissions(tutor.tutor_id, { active: nextActive });
      await loadAllApprovals();
      setBanner({
        type: nextActive ? "success" : "warning",
        text: nextActive
          ? `${tutor.name} can now access Tutor Studio.`
          : `${tutor.name} has been blocked from Tutor Studio.`,
      });
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setActionProgress(null);
    }
  }

  async function handleRemoveTutor(tutor) {
    if (
      !window.confirm(
        `Remove tutor ${tutor.name} (${tutor.email}) and clear all course assignments?`
      )
    ) {
      return;
    }
    setBanner(null);
    setActionProgress({
      title: "Removing Tutor...",
      subtitle: `Removing ${tutor.name} and course assignments...`,
      percent: 50,
    });
    try {
      const res = await portalApi.removeTutor(tutor.tutor_id);
      await loadAllApprovals();
      setBanner({
        type: "warning",
        text: res.message || `Removed tutor ${tutor.name}.`,
      });
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setActionProgress(null);
    }
  }

  async function handleSaveTutorCourseScope(tutor, courseId) {
    const key = `${tutor.tutor_id}::${courseId}`;
    setBanner(null);
    setActionProgress({
      title: "Saving Tutor Scope...",
      subtitle: `Updating course permissions for ${tutor.name}...`,
      percent: 45,
    });
    try {
      await portalApi.updateTutorPermissions(tutor.tutor_id, {
        course_id: courseId,
        permissions: tutorCoursePermsDraft[key] || ["view"],
      });
      await loadAllApprovals();
      setBanner({
        type: "success",
        text: `Updated ${courseId} scope for ${tutor.name}.`,
      });
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setActionProgress(null);
    }
  }

  async function handleRemoveTutorCourse(tutor, courseId) {
    setBanner(null);
    setActionProgress({
      title: "Removing Course Scope...",
      subtitle: `Unassigning ${courseId} from ${tutor.name}...`,
      percent: 45,
    });
    try {
      await portalApi.updateTutorPermissions(tutor.tutor_id, {
        course_id: courseId,
        remove_course: true,
      });
      await loadAllApprovals();
      setBanner({
        type: "warning",
        text: `Removed ${courseId} access from ${tutor.name}.`,
      });
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setActionProgress(null);
    }
  }

  async function handleAssignTutorCourse(tutor) {
    const chosenCourseId = newCourseByTutor[tutor.tutor_id];
    if (!chosenCourseId) return;
    setBanner(null);
    setActionProgress({
      title: "Assigning Course Scope...",
      subtitle: `Granting ${chosenCourseId} access to ${tutor.name}...`,
      percent: 45,
    });
    try {
      await portalApi.updateTutorPermissions(tutor.tutor_id, {
        course_id: chosenCourseId,
        permissions: ["view", "edit_lesson", "create_assignment", "upload_video", "view_progress"],
      });
      setNewCourseByTutor((prev) => ({ ...prev, [tutor.tutor_id]: "" }));
      await loadAllApprovals();
      setBanner({
        type: "success",
        text: `Assigned ${chosenCourseId} permissions to ${tutor.name}.`,
      });
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setActionProgress(null);
    }
  }

  async function handleRegisterTutor(e) {
    e.preventDefault();
    setBanner(null);
    setActionProgress({
      title: "Registering Tutor in Cognito...",
      subtitle: `Creating ${newTutorForm.name || newTutorForm.email} and configuring course scope...`,
      percent: 45,
    });
    try {
      const res = await portalApi.registerTutor(
        {
          name: newTutorForm.name.trim(),
          email: newTutorForm.email.trim(),
          password: newTutorForm.password,
          mobile_number: newTutorForm.mobile_number.trim(),
          specialty: newTutorForm.specialty.trim(),
          course_ids: newTutorForm.course_ids,
          permissions: newTutorForm.permissions,
        },
        reviewerName
      );
      if (!res.email_confirmed) {
        setPendingTutorOtpEmail(newTutorForm.email.trim().toLowerCase());
        setShowAddTutorForm(true);
      } else {
        setPendingTutorOtpEmail("");
        setShowAddTutorForm(false);
      }
      setNewTutorForm({
        name: "",
        email: "",
        password: "",
        mobile_number: "",
        specialty: "",
        course_ids: [],
        permissions: ["view", "upload_video", "edit_lesson", "create_assignment", "publish_lesson", "view_progress"],
      });
      await loadAllApprovals();
      setBanner({
        type: res.email_confirmed ? "success" : "warning",
        text: res.message || "Tutor registered and configured.",
      });
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setActionProgress(null);
    }
  }

  async function handleConfirmNewTutorOtp(e) {
    e.preventDefault();
    if (!pendingTutorOtpEmail || !pendingTutorOtpCode.trim()) return;
    setBanner(null);
    setActionProgress({
      title: "Verifying Tutor Email OTP...",
      subtitle: `Confirming ${pendingTutorOtpEmail} in Cognito...`,
      percent: 50,
    });
    try {
      const res = await portalApi.cognitoConfirm({
        email: pendingTutorOtpEmail,
        code: pendingTutorOtpCode.trim(),
      });
      setPendingTutorOtpEmail("");
      setPendingTutorOtpCode("");
      setShowAddTutorForm(false);
      await loadAllApprovals();
      setBanner({
        type: "success",
        text: res.message || "Tutor email verified! Ready for Tutor Login.",
      });
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setActionProgress(null);
    }
  }

  const normalizedSearch = permSearch.trim().toLowerCase();
  const filteredPermUsers = permUsers.filter((u) => {
    const statusMatch =
      permStatusFilter === "all" || (u.portal_access_status || "pending") === permStatusFilter;
    const textMatch =
      !normalizedSearch ||
      (u.name || "").toLowerCase().includes(normalizedSearch) ||
      (u.email || "").toLowerCase().includes(normalizedSearch);
    return statusMatch && textMatch;
  });

  const filteredPermTutors = permTutors.filter((t) => {
    if (!normalizedSearch) return true;
    return (
      (t.name || "").toLowerCase().includes(normalizedSearch) ||
      (t.email || "").toLowerCase().includes(normalizedSearch) ||
      (t.specialty || "").toLowerCase().includes(normalizedSearch)
    );
  });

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
              Approve verified learner registrations, student course enrollments, and Ready to Publish lessons.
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
              <button
                type="button"
                className={`student-tab ${sectionTab === "permissions" ? "active" : ""}`}
                onClick={() => setSectionTab("permissions")}
              >
                <ShieldCheck size={14} /> Permission Manager
              </button>
            </div>
            {sectionTab !== "permissions" && (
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
            )}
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
        <div className="toast-stack" role="status" aria-live="polite">
          <div
            className={`android-toast toast-${
              banner.type === "error" ? "error" : banner.type === "warning" ? "warning" : "success"
            }${bannerClosing ? " closing" : ""}`}
          >
            <div className="android-toast-icon" aria-hidden="true">
              {banner.type === "error" ? (
                <XCircle size={20} weight="fill" />
              ) : banner.type === "warning" ? (
                <WarningCircle size={20} weight="fill" />
              ) : (
                <CheckCircle size={20} weight="fill" />
              )}
            </div>
            <div className="android-toast-body">
              <div className="android-toast-title">
                {banner.type === "error"
                  ? "Action Failed"
                  : banner.type === "warning"
                  ? "Access Updated"
                  : "Completed"}
              </div>
              <div className="android-toast-text">{banner.text}</div>
            </div>
            <button
              type="button"
              className="android-toast-close"
              aria-label="Dismiss notification"
              onClick={() => {
                setBannerClosing(true);
                if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
                closeTimerRef.current = setTimeout(() => {
                  setBanner(null);
                  setBannerClosing(false);
                  closeTimerRef.current = null;
                }, 240);
              }}
            >
              <X size={16} />
            </button>
            <div className="android-toast-progress" aria-hidden="true" />
          </div>
        </div>
      )}

      {loading ? (
        <div className="card">
          <FloatingDotsLoader inline label="Loading Approval Requests..." />
        </div>
      ) : sectionTab === "permissions" ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
          <div className="stats-grid">
            <div className="card stat-card">
              <div className="stat-label">Approved Users</div>
              <div className="stat-value">{permSummary.approved_users ?? 0}</div>
              <div className="caption-2 muted">{permSummary.total_users ?? 0} total registered</div>
            </div>
            <div className="card stat-card">
              <div className="stat-label">Pending Approval</div>
              <div className="stat-value">{permSummary.pending_users ?? 0}</div>
              <div className="caption-2 muted">Awaiting portal unlock</div>
            </div>
            <div className="card stat-card">
              <div className="stat-label">Blocked Users</div>
              <div className="stat-value">{permSummary.blocked_users ?? 0}</div>
              <div className="caption-2 muted">Restricted from portal</div>
            </div>
            <div className="card stat-card">
              <div className="stat-label">Active Tutors</div>
              <div className="stat-value">
                {permSummary.active_tutors ?? 0}/{permSummary.total_tutors ?? 0}
              </div>
              <div className="caption-2 muted">{permSummary.inactive_tutors ?? 0} blocked tutors</div>
            </div>
          </div>

          <div className="card">
            <div className="row-between" style={{ gap: 12, flexWrap: "wrap", marginBottom: 16 }}>
              <div className="row-gap">
                <SlidersHorizontal size={18} color="var(--brand)" />
                <h2 className="card-title">Role Scope Definitions & Controls</h2>
              </div>
              <div className="student-tabs">
                <button
                  type="button"
                  className={`student-tab ${permSubTab === "users" ? "active" : ""}`}
                  onClick={() => setPermSubTab("users")}
                >
                  <Users size={14} /> Users Scope & Blocking ({permUsers.length})
                </button>
                <button
                  type="button"
                  className={`student-tab ${permSubTab === "tutors" ? "active" : ""}`}
                  onClick={() => setPermSubTab("tutors")}
                >
                  <ShieldCheck size={14} /> Tutors Course Scope ({permTutors.length})
                </button>
              </div>
            </div>

            <div className="grid-2" style={{ marginBottom: 16 }}>
              <div
                className="card"
                style={{ background: "var(--surface-alt)", padding: 16 }}
              >
                <div className="title-4" style={{ marginBottom: 8 }}>
                  Learner (User) Scope Boundaries
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  {userScopesMeta.map((s) => (
                    <div key={s.key} className="caption-2 muted">
                      <strong>{s.label}:</strong> {s.description}
                    </div>
                  ))}
                </div>
              </div>

              <div
                className="card"
                style={{ background: "var(--surface-alt)", padding: 16 }}
              >
                <div className="title-4" style={{ marginBottom: 8 }}>
                  Instructor (Tutor) Scope Boundaries
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  {tutorScopesMeta.map((s) => (
                    <div key={s.key} className="caption-2 muted">
                      <strong>{s.label}:</strong> {s.description}
                    </div>
                  ))}
                </div>
              </div>
            </div>

            <div className="row-between" style={{ gap: 12, flexWrap: "wrap" }}>
              <div style={{ position: "relative", flex: "1 1 260px", maxWidth: 420 }}>
                <MagnifyingGlass
                  size={16}
                  style={{ position: "absolute", left: 12, top: "50%", transform: "translateY(-50%)", color: "var(--muted)" }}
                />
                <input
                  className="input"
                  style={{ width: "100%", paddingLeft: 32 }}
                  placeholder={
                    permSubTab === "users"
                      ? "Search users by name or email..."
                      : "Search tutors by name, email, or specialty..."
                  }
                  value={permSearch}
                  onChange={(e) => setPermSearch(e.target.value)}
                />
              </div>

              {permSubTab === "users" && (
                <div className="student-tabs">
                  {[
                    { id: "all", label: "All Users" },
                    { id: "approved", label: "Approved" },
                    { id: "blocked", label: "Blocked" },
                    { id: "pending", label: "Pending" },
                  ].map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      className={`student-tab ${permStatusFilter === st.id ? "active" : ""}`}
                      onClick={() => setPermStatusFilter(st.id)}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>

          {permSubTab === "users" ? (
            filteredPermUsers.length === 0 ? (
              <div className="card">
                <p className="muted" style={{ margin: 0 }}>
                  No users match your current filter.
                </p>
              </div>
            ) : (
              filteredPermUsers.map((u) => {
                const statusVal = u.portal_access_status || "pending";
                const badgeCfg = APPROVAL_BADGES[statusVal] || APPROVAL_BADGES.pending;
                const isBlocked = statusVal === "blocked";
                const draftPerms = userDraftPerms[u.user_id] || [];
                return (
                  <div key={u.user_id} className="card">
                    <div className="row-between" style={{ gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
                      <div>
                        <div className="row-gap" style={{ marginBottom: 8 }}>
                          <span className={`badge ${badgeCfg.className}`}>{badgeCfg.label}</span>
                          <span className="badge badge-info">
                            {u.email_verified ? "Email Verified" : "OTP Pending"}
                          </span>
                          <span className="badge badge-draft">
                            {u.approved_courses || 0} Approved Courses
                          </span>
                        </div>
                        <h3 className="card-title" style={{ margin: "4px 0" }}>
                          {u.name}
                        </h3>
                        <div className="caption-2 muted">
                          {u.email}
                          {u.mobile_number ? ` · ${u.mobile_number}` : ""}
                        </div>
                      </div>

                      <div className="row-gap" style={{ flexWrap: "wrap" }}>
                        {statusVal === "pending" && (
                          <button
                            type="button"
                            className="btn btn-success"
                            onClick={() => handleApproveUserAccess(u)}
                            disabled={Boolean(actionProgress)}
                          >
                            <CheckCircle size={16} /> Approve Portal Access
                          </button>
                        )}
                        {isBlocked ? (
                          <button
                            type="button"
                            className="btn btn-success"
                            onClick={() => handleUnblockUser(u)}
                            disabled={Boolean(actionProgress)}
                          >
                            <LockOpen size={16} /> Unblock User
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-danger"
                            onClick={() => handleBlockUser(u)}
                            disabled={Boolean(actionProgress)}
                          >
                            <Prohibit size={16} /> Block User
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-outline"
                          onClick={() => handleRemoveUser(u)}
                          disabled={Boolean(actionProgress)}
                        >
                          <Trash size={16} /> Remove Student
                        </button>
                      </div>
                    </div>

                    {isBlocked && (
                      <div className="alert alert-error" style={{ marginBottom: 12 }}>
                        <strong>Blocked:</strong> {u.block_reason || "Blocked by Permission Manager."}
                        {u.blocked_by ? ` (by ${u.blocked_by})` : ""}
                      </div>
                    )}

                    <div
                      className="card"
                      style={{ background: "var(--surface-alt)", padding: 16 }}
                    >
                      <div className="row-between" style={{ gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
                        <strong className="body-4">Allowed User Scopes</strong>
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() => handleSaveUserPermissions(u)}
                          disabled={Boolean(actionProgress) || isBlocked}
                        >
                          <ShieldCheck size={16} /> Save User Scope
                        </button>
                      </div>

                      <div className="chip-group" style={{ marginBottom: isBlocked ? 0 : 12 }}>
                        {userScopesMeta.map((scope) => {
                          const enabled = !isBlocked && draftPerms.includes(scope.key);
                          return (
                            <button
                              key={scope.key}
                              type="button"
                              className={`chip ${enabled ? "selected" : ""}`}
                              onClick={() => toggleUserScope(u.user_id, scope.key)}
                              disabled={Boolean(actionProgress) || isBlocked}
                              title={scope.description}
                            >
                              {scope.label}
                            </button>
                          );
                        })}
                      </div>

                      {!isBlocked && (
                        <div className="row-gap" style={{ gap: 8, flexWrap: "wrap" }}>
                          <input
                            className="input"
                            style={{ flex: "1 1 240px" }}
                            placeholder="Optional block reason (e.g. Policy violation, spam)..."
                            value={blockReasonByUser[u.user_id] || ""}
                            onChange={(e) =>
                              setBlockReasonByUser((prev) => ({
                                ...prev,
                                [u.user_id]: e.target.value,
                              }))
                            }
                          />
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
              <div className="card">
                <div className="row-between" style={{ gap: 12, flexWrap: "wrap", marginBottom: showAddTutorForm || pendingTutorOtpEmail ? 16 : 0 }}>
                  <div className="row-gap">
                    <UserPlus size={18} color="var(--brand)" />
                    <div>
                      <h3 className="card-title" style={{ margin: 0 }}>
                        Tutor Accounts &amp; Course Scope
                      </h3>
                      <div className="caption-2 muted">
                        Add a new Tutor account in Cognito or manage permissions and removal for existing tutors.
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    className={`btn ${showAddTutorForm ? "btn-outline" : "btn-primary"}`}
                    onClick={() => setShowAddTutorForm((prev) => !prev)}
                    disabled={Boolean(actionProgress)}
                  >
                    {showAddTutorForm ? (
                      <>
                        <XCircle size={16} /> Cancel
                      </>
                    ) : (
                      <>
                        <Plus size={16} /> Add New Tutor
                      </>
                    )}
                  </button>
                </div>

                {(showAddTutorForm || pendingTutorOtpEmail) && (
                  <>
                    {pendingTutorOtpEmail && (
                  <form
                    onSubmit={handleConfirmNewTutorOtp}
                    className="alert alert-warning"
                    style={{ marginBottom: 16 }}
                  >
                    <div className="body-4" style={{ marginBottom: 8 }}>
                      <strong>OTP Verification Required for {pendingTutorOtpEmail}:</strong> Enter the email verification code sent by Cognito to activate immediate sign-in.
                    </div>
                    <div className="row-gap" style={{ gap: 8, flexWrap: "wrap" }}>
                      <input
                        className="input"
                        style={{ flex: "1 1 180px" }}
                        placeholder="6-digit OTP code"
                        value={pendingTutorOtpCode}
                        onChange={(e) => setPendingTutorOtpCode(e.target.value)}
                        required
                      />
                      <button
                        type="submit"
                        className="btn btn-primary"
                        disabled={Boolean(actionProgress)}
                      >
                        <Key size={16} /> Confirm Tutor OTP
                      </button>
                    </div>
                  </form>
                )}

                <form onSubmit={handleRegisterTutor}>
                  <div className="form-grid">
                    <div className="field">
                      <label htmlFor="new-tutor-name">Tutor Full Name *</label>
                      <input
                        id="new-tutor-name"
                        className="input"
                        placeholder="e.g. Dr. Kavya Rao"
                        value={newTutorForm.name}
                        onChange={(e) =>
                          setNewTutorForm((prev) => ({ ...prev, name: e.target.value }))
                        }
                        required
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="new-tutor-email">Tutor Login Email *</label>
                      <input
                        id="new-tutor-email"
                        type="email"
                        className="input"
                        placeholder="tutor.name@synergiescloud.ai"
                        value={newTutorForm.email}
                        onChange={(e) =>
                          setNewTutorForm((prev) => ({ ...prev, email: e.target.value }))
                        }
                        required
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="new-tutor-password">Password * (min 8 chars, mixed case, number &amp; symbol)</label>
                      <div style={{ position: "relative" }}>
                        <input
                          id="new-tutor-password"
                          type={showNewTutorPassword ? "text" : "password"}
                          className="input"
                          style={{ width: "100%", paddingRight: 40 }}
                          placeholder="Create Cognito password"
                          minLength={8}
                          value={newTutorForm.password}
                          onChange={(e) =>
                            setNewTutorForm((prev) => ({ ...prev, password: e.target.value }))
                          }
                          required
                        />
                        <button
                          type="button"
                          className="btn-icon-ghost"
                          onClick={() => setShowNewTutorPassword((prev) => !prev)}
                          aria-label={showNewTutorPassword ? "Hide password" : "Show password"}
                        >
                          {showNewTutorPassword ? <EyeSlash size={16} /> : <Eye size={16} />}
                        </button>
                      </div>
                    </div>
                    <div className="field">
                      <label htmlFor="new-tutor-specialty">Teaching Specialty</label>
                      <input
                        id="new-tutor-specialty"
                        className="input"
                        placeholder="e.g. Cloud Security & DevOps"
                        value={newTutorForm.specialty}
                        onChange={(e) =>
                          setNewTutorForm((prev) => ({ ...prev, specialty: e.target.value }))
                        }
                      />
                    </div>
                  </div>

                  <div className="field">
                    <label htmlFor="new-tutor-mobile">Mobile Number (Optional, with country code)</label>
                    <input
                      id="new-tutor-mobile"
                      type="tel"
                      className="input"
                      placeholder="+919876543210"
                      value={newTutorForm.mobile_number}
                      onChange={(e) =>
                        setNewTutorForm((prev) => ({ ...prev, mobile_number: e.target.value }))
                      }
                    />
                  </div>

                  {permCourses.length > 0 && (
                    <div className="field">
                      <label>Assign Initial Courses</label>
                      <div className="chip-group">
                        {permCourses.map((c) => {
                          const selected = newTutorForm.course_ids.includes(c.course_id);
                          return (
                            <button
                              key={c.course_id}
                              type="button"
                              className={`chip ${selected ? "selected" : ""}`}
                              onClick={() =>
                                setNewTutorForm((prev) => ({
                                  ...prev,
                                  course_ids: selected
                                    ? prev.course_ids.filter((id) => id !== c.course_id)
                                    : [...prev.course_ids, c.course_id],
                                }))
                              }
                            >
                              {c.title}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  <div className="field">
                    <label>Initial Course Permissions Scope</label>
                    <div className="chip-group">
                      {tutorScopesMeta.map((scope) => {
                        const selected = newTutorForm.permissions.includes(scope.key);
                        return (
                          <button
                            key={scope.key}
                            type="button"
                            className={`chip ${selected ? "selected" : ""}`}
                            onClick={() =>
                              setNewTutorForm((prev) => ({
                                ...prev,
                                permissions: selected
                                  ? prev.permissions.filter((k) => k !== scope.key)
                                  : [...prev.permissions, scope.key],
                              }))
                            }
                            title={scope.description}
                          >
                            {scope.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={Boolean(actionProgress)}
                  >
                    <UserPlus size={16} /> Register New Tutor in Cognito
                  </button>
                </form>
                  </>
                )}
              </div>

              {filteredPermTutors.length === 0 ? (
                <div className="card">
                  <p className="muted" style={{ margin: 0 }}>
                    No tutors match your search.
                  </p>
                </div>
              ) : (
                filteredPermTutors.map((t) => {
                  const assignedSet = new Set((t.course_assignments || []).map((c) => c.course_id));
                  const unassignedCourses = permCourses.filter((c) => !assignedSet.has(c.course_id));
                  return (
                    <div key={t.tutor_id} className="card">
                      <div className="row-between" style={{ gap: 12, flexWrap: "wrap", marginBottom: 16 }}>
                        <div>
                          <div className="row-gap" style={{ marginBottom: 8 }}>
                            <span className={`badge ${t.active ? "badge-published" : "badge-unpublished"}`}>
                              {t.active ? "Active Tutor" : "Blocked Tutor"}
                            </span>
                            <span className="badge badge-info">
                              {(t.course_assignments || []).length} Assigned Courses
                            </span>
                          </div>
                          <h3 className="card-title" style={{ margin: "4px 0" }}>
                            {t.name}
                          </h3>
                          <div className="caption-2 muted">
                            {t.email}
                            {t.specialty ? ` · ${t.specialty}` : ""}
                          </div>
                        </div>

                        <div className="row-gap" style={{ flexWrap: "wrap" }}>
                          <button
                            type="button"
                            className={`btn ${t.active ? "btn-danger" : "btn-success"}`}
                            onClick={() => handleToggleTutorActive(t)}
                            disabled={Boolean(actionProgress)}
                          >
                            {t.active ? (
                              <>
                                <Prohibit size={16} /> Block Tutor Access
                              </>
                            ) : (
                              <>
                                <LockOpen size={16} /> Activate Tutor
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            className="btn btn-outline"
                            onClick={() => handleRemoveTutor(t)}
                            disabled={Boolean(actionProgress)}
                          >
                            <Trash size={16} /> Remove Tutor
                          </button>
                        </div>
                      </div>

                      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                        {(t.course_assignments || []).length === 0 ? (
                          <div className="alert alert-warning">
                            This tutor has no assigned courses. Assign a course below to grant permissions.
                          </div>
                        ) : (
                          (t.course_assignments || []).map((ca) => {
                            const draftKey = `${t.tutor_id}::${ca.course_id}`;
                            const currentPerms = tutorCoursePermsDraft[draftKey] || [];
                            return (
                              <div
                                key={ca.course_id}
                                className="card"
                                style={{ background: "var(--surface-alt)", padding: 16 }}
                              >
                                <div className="row-between" style={{ gap: 12, flexWrap: "wrap", marginBottom: 12 }}>
                                  <div>
                                    <div className="body-4" style={{ fontWeight: 600 }}>
                                      {ca.course_title}
                                    </div>
                                    <div className="caption-2 muted">{ca.course_id}</div>
                                  </div>
                                  <div className="row-gap">
                                    <button
                                      type="button"
                                      className="btn btn-primary"
                                      onClick={() => handleSaveTutorCourseScope(t, ca.course_id)}
                                      disabled={Boolean(actionProgress)}
                                    >
                                      <CheckCircle size={16} /> Save Scope
                                    </button>
                                    <button
                                      type="button"
                                      className="btn btn-outline"
                                      onClick={() => handleRemoveTutorCourse(t, ca.course_id)}
                                      disabled={Boolean(actionProgress)}
                                    >
                                      <Trash size={16} /> Remove
                                    </button>
                                  </div>
                                </div>

                                <div className="chip-group">
                                  {tutorScopesMeta.map((scope) => {
                                    const enabled = currentPerms.includes(scope.key);
                                    return (
                                      <button
                                        key={scope.key}
                                        type="button"
                                        className={`chip ${enabled ? "selected" : ""}`}
                                        onClick={() =>
                                          toggleTutorCourseScope(t.tutor_id, ca.course_id, scope.key)
                                        }
                                        disabled={Boolean(actionProgress)}
                                        title={scope.description}
                                      >
                                        {scope.label}
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            );
                          })
                        )}

                        {unassignedCourses.length > 0 && (
                          <div className="row-gap" style={{ gap: 8, flexWrap: "wrap" }}>
                            <select
                              className="select"
                              style={{ flex: "1 1 240px" }}
                              value={newCourseByTutor[t.tutor_id] || ""}
                              onChange={(e) =>
                                setNewCourseByTutor((prev) => ({
                                  ...prev,
                                  [t.tutor_id]: e.target.value,
                                }))
                              }
                            >
                              <option value="">Select a course to assign scope...</option>
                              {unassignedCourses.map((c) => (
                                <option key={c.course_id} value={c.course_id}>
                                  {c.title} ({c.course_id})
                                </option>
                              ))}
                            </select>
                            <button
                              type="button"
                              className="btn btn-outline"
                              onClick={() => handleAssignTutorCourse(t)}
                              disabled={!newCourseByTutor[t.tutor_id] || Boolean(actionProgress)}
                            >
                              <Plus size={16} /> Assign Course
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      ) : sectionTab === "users" ? (
        visibleUsers.length === 0 ? (
          <div className="card">
            <p className="muted" style={{ margin: 0 }}>
              {filterMode === "pending"
                ? "No pending learner portal access requests right now."
                : "No learners have registered yet."}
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
                          {userItem.email_verified ? "Email Verified" : "OTP Pending"}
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
                    {accessStatus === "blocked" ? (
                      <button
                        type="button"
                        className="btn btn-outline"
                        onClick={() => handleUnblockUser(userItem)}
                        disabled={Boolean(actionProgress)}
                      >
                        <LockOpen size={16} /> Unblock User
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-outline"
                        onClick={() => handleBlockUser(userItem)}
                        disabled={Boolean(actionProgress)}
                      >
                        <Prohibit size={16} /> Block User
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-outline"
                      onClick={() => handleRemoveUser(userItem)}
                      disabled={Boolean(actionProgress)}
                    >
                      <Trash size={16} /> Remove Student
                    </button>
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
