import React, { useEffect, useState } from "react";
import {
  ArrowsClockwise,
  CheckCircle,
  ClipboardText,
  GraduationCap,
  Key,
  List,
  Lock,
  Moon,
  Shield,
  SignOut,
  Sun,
  UserCircle,
  X,
} from "@phosphor-icons/react";
import { portalApi, setInMemoryAuthToken } from "./api";
import CognitoAuthPage from "./components/CognitoAuthPage";
import { FloatingDotsLoader } from "./components/LoadingStates";
import LoginPage from "./components/LoginPage";
import { PortalFooter } from "./components/PortalDesignBlocks";
import ProfileSettingsPage, { loadUserProfileState } from "./components/ProfileSettingsPage";
import PublishApprovalPage from "./components/PublishApprovalPage";
import StudentPortal from "./components/StudentPortal";
import TutorDashboard from "./components/TutorDashboard";

const AUTH_STORAGE_KEY = "synergy_auth_session";

const ROLE_ROUTES = {
  student: "/student",
  tutor: "/tutor",
  approvals: "/approvals",
};

const PROTOTYPE_LOGIN_ROUTE = "/prototype-login";
const UNAUTH_ROUTES = ["/login", "/cognito-login", PROTOTYPE_LOGIN_ROUTE, "/approvals"];

const ROLE_META = {
  student: {
    title: "Student Portal",
    subtitle: "Internship Learning Portal · Student Workspace",
    Icon: GraduationCap,
  },
  tutor: {
    title: "Tutor Dashboard",
    subtitle: "Internship Learning Portal · Tutor Studio",
    Icon: Shield,
  },
  approvals: {
    title: "Approvals Portal",
    subtitle: "Internship Learning Portal · Curriculum & Admissions Review",
    Icon: ClipboardText,
  },
};

function normalizePath(pathname) {
  const cleaned = (pathname || "/").replace(/\/+$/, "");
  return cleaned || "/";
}

function readStoredSession() {
  try {
    const raw = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.token || !parsed?.user?.role || !ROLE_ROUTES[parsed.user.role]) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export default function App() {
  const [routePath, setRoutePath] = useState(() => normalizePath(window.location.pathname));
  const [intendedPath, setIntendedPath] = useState(() => {
    const initial = normalizePath(window.location.pathname);
    return Object.values(ROLE_ROUTES).includes(initial) ? initial : "";
  });
  const [authSession, setAuthSession] = useState(() => readStoredSession());
  const [verifyingSession, setVerifyingSession] = useState(() => Boolean(readStoredSession()?.token));
  const [refreshingAccess, setRefreshingAccess] = useState(false);
  const [sendingAccessRequest, setSendingAccessRequest] = useState(false);
  const [accessRequestNote, setAccessRequestNote] = useState("");
  const [accessBanner, setAccessBanner] = useState(null);
  const [showProfilePage, setShowProfilePage] = useState(false);
  const [theme, setTheme] = useState(() => localStorage.getItem("synergy_theme") || "light");
  const [settingsVersion, setSettingsVersion] = useState(0);
  const [pendingApprovalCount, setPendingApprovalCount] = useState(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [approvalsSsoError, setApprovalsSsoError] = useState("");
  const [hrEmbedMode, setHrEmbedMode] = useState(false);
  const [hrTargetTab, setHrTargetTab] = useState("");

  function navigateTo(nextPath, { replace = false } = {}) {
    const target = normalizePath(nextPath);
    if (normalizePath(window.location.pathname) !== target) {
      window.history[replace ? "replaceState" : "pushState"](null, "", target);
    }
    setRoutePath(target);
  }

  async function refreshApprovalCount() {
    try {
      const [pubRes, appRes, userRes] = await Promise.all([
        portalApi.listPublishRequests(),
        portalApi.listApplicationRequests(),
        portalApi.listUserAccessRequests(),
      ]);
      setPendingApprovalCount(
        (pubRes.pending_count ?? 0) + (appRes.pending_count ?? 0) + (userRes.pending_count ?? 0)
      );
    } catch {
      // Keep UI responsive even if backend counts fail briefly
    }
  }

  async function handleRefreshAccessStatus() {
    if (!authSession?.token || refreshingAccess) return;
    setRefreshingAccess(true);
    setAccessBanner(null);
    try {
      const res = await portalApi.getAuthMe(authSession.token);
      const nextSession = { token: authSession.token, user: res.user };
      localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(nextSession));
      setAuthSession(nextSession);
      if (res.user?.portal_access_status !== "approved") {
        setAccessBanner({
          type: "warning",
          text:
            res.user?.portal_access_status === "rejected"
              ? "Portal access status is still declined."
              : "Still pending Reviewer approval on Approvals -> User Access.",
        });
      }
    } catch {
      handleLogout();
    } finally {
      setRefreshingAccess(false);
    }
  }

  async function handleSendAccessRequest(e) {
    e.preventDefault();
    if (!authSession?.token || sendingAccessRequest) return;
    setSendingAccessRequest(true);
    setAccessBanner(null);
    try {
      const res = await portalApi.requestPortalAccess(authSession.token, accessRequestNote);
      const updatedUser = {
        ...authSession.user,
        portal_access_status: res.user?.portal_access_status || authSession.user.portal_access_status,
      };
      const nextSession = { token: authSession.token, user: updatedUser };
      localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(nextSession));
      setAuthSession(nextSession);
      setAccessBanner({
        type: "success",
        text: res.message || "Approval request sent to the Approvals Reviewer queue.",
      });
    } catch (err) {
      setAccessBanner({ type: "error", text: err.message || "Failed to send approval request." });
    } finally {
      setSendingAccessRequest(false);
    }
  }

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    localStorage.setItem("synergy_theme", theme);
  }, [theme]);

  useEffect(() => {
    const onPopState = () => {
      setRoutePath(normalizePath(window.location.pathname));
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const ticket = (params.get("ticket") || "").trim();
    const embedParam = params.get("embed") === "1" || params.get("embed") === "true";
    const tabParam = (params.get("tab") || "").trim();
    const currentPath = normalizePath(window.location.pathname);

    if (currentPath === "/approvals" && ticket) {
      setVerifyingSession(true);
      setApprovalsSsoError("");
      portalApi
        .exchangeApproverTicket(ticket)
        .then((res) => {
          setInMemoryAuthToken(res.token);
          setHrEmbedMode(Boolean(res.embed || embedParam));
          setHrTargetTab(res.target_tab || tabParam || "");
          setAuthSession({ token: res.token, user: res.user });
          window.history.replaceState(null, "", "/approvals");
          return refreshApprovalCount();
        })
        .catch((err) => {
          setInMemoryAuthToken("");
          setAuthSession(null);
          window.history.replaceState(null, "", "/approvals");
          setApprovalsSsoError(
            err.message || "Launch ticket expired or already used. Re-open from your HR dashboard."
          );
        })
        .finally(() => {
          setVerifyingSession(false);
        });
      return;
    }

    const stored = readStoredSession();
    if (!stored?.token) {
      setVerifyingSession(false);
      return;
    }
    setVerifyingSession(true);
    portalApi
      .getAuthMe(stored.token)
      .then((res) => {
        const nextSession = { token: stored.token, user: res.user };
        localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(nextSession));
        setAuthSession(nextSession);
        if (res.user?.role === "approvals") {
          return refreshApprovalCount();
        }
        return undefined;
      })
      .catch(() => {
        localStorage.removeItem(AUTH_STORAGE_KEY);
        setAuthSession(null);
      })
      .finally(() => {
        setVerifyingSession(false);
      });
  }, []);

  const authUser = authSession?.user || null;
  const activeRole = authUser?.role || null;
  const expectedRoute = activeRole ? ROLE_ROUTES[activeRole] : "/login";

  useEffect(() => {
    if (verifyingSession) return;
    if (!authUser) {
      if (Object.values(ROLE_ROUTES).includes(routePath)) {
        setIntendedPath(routePath);
      }
      if (!UNAUTH_ROUTES.includes(routePath)) {
        navigateTo("/login", { replace: true });
      }
      return;
    }
    if (routePath !== expectedRoute) {
      setShowProfilePage(false);
      navigateTo(expectedRoute, { replace: true });
    }
  }, [authUser, expectedRoute, routePath, verifyingSession]);

  function handleLoginSuccess(loginResponse) {
    const nextSession = {
      token: loginResponse.token,
      user: loginResponse.user,
    };
    if (nextSession.user?.auth_provider === "hr_sso") {
      setInMemoryAuthToken(nextSession.token);
    } else {
      setInMemoryAuthToken("");
      localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(nextSession));
    }
    setAuthSession(nextSession);
    setShowProfilePage(false);
    setIntendedPath("");
    setMobileMenuOpen(false);
    if (nextSession.user.role === "approvals") {
      refreshApprovalCount();
    }
    navigateTo(ROLE_ROUTES[nextSession.user.role] || "/login", { replace: true });
  }

  function handleLogout() {
    const returnPath =
      authUser?.auth_provider === "hr_sso"
        ? "/approvals"
        : authUser?.auth_provider === "cognito"
        ? "/login"
        : PROTOTYPE_LOGIN_ROUTE;
    localStorage.removeItem(AUTH_STORAGE_KEY);
    setInMemoryAuthToken("");
    setHrEmbedMode(false);
    setHrTargetTab("");
    setAuthSession(null);
    setShowProfilePage(false);
    setMobileMenuOpen(false);
    setPendingApprovalCount(0);
    setIntendedPath("");
    navigateTo(returnPath, { replace: true });
  }

  function handleToggleTheme() {
    setTheme((prev) => (prev === "light" ? "dark" : "light"));
  }

  function handleProfileSaved(savedForm, serverResponse) {
    if (serverResponse?.token && serverResponse?.user) {
      const updatedSession = {
        token: serverResponse.token,
        user: serverResponse.user,
      };
      localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(updatedSession));
      setAuthSession(updatedSession);
    } else if (authSession?.user) {
      const updatedSession = {
        ...authSession,
        user: {
          ...authSession.user,
          name: savedForm.name || authSession.user.name,
          email: savedForm.email || authSession.user.email,
          mobile_number: savedForm.mobileNumber ?? authSession.user.mobile_number,
          specialty: savedForm.specialty ?? authSession.user.specialty,
          portfolio_url: savedForm.portfolioUrl ?? authSession.user.portfolio_url,
          resume_drive_url: savedForm.resumeDriveUrl ?? authSession.user.resume_drive_url,
          bio: savedForm.bio ?? authSession.user.bio,
          settings: savedForm.settings ?? authSession.user.settings,
        },
      };
      localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(updatedSession));
      setAuthSession(updatedSession);
    }
    setSettingsVersion((v) => v + 1);
  }

  const activeUserId = authUser?.user_id || "";
  const activeBaseProfile = authUser
    ? {
        name: authUser.name || activeUserId,
        email: authUser.email || "",
        mobile_number: authUser.mobile_number || "",
        specialty: authUser.specialty || "",
        portfolio_url: authUser.portfolio_url || "",
        resume_drive_url: authUser.resume_drive_url || "",
        bio: authUser.bio || "",
        settings: authUser.settings || {},
      }
    : { name: "", email: "", mobile_number: "", specialty: "", portfolio_url: "", resume_drive_url: "", bio: "", settings: {} };

  const activeUserState =
    authUser && (activeRole === "student" || activeRole === "tutor")
      ? loadUserProfileState(activeUserId, activeRole, activeBaseProfile)
      : { name: activeBaseProfile.name, email: activeBaseProfile.email, settings: {} };

  const currentStudent =
    activeRole === "student"
      ? {
          student_id: activeUserId,
          student_name: activeUserState.name || authUser.name || "Intern",
          email: activeUserState.email || authUser.email || "",
          portfolio_url: activeUserState.portfolioUrl || authUser.portfolio_url || "",
          resume_drive_url: activeUserState.resumeDriveUrl || authUser.resume_drive_url || "",
        }
      : null;

  const isCognitoPendingApproval =
    Boolean(authUser) &&
    authUser.auth_provider === "cognito" &&
    authUser.portal_access_status !== "approved";

  const roleMeta = activeRole ? ROLE_META[activeRole] : null;
  const RoleIcon = roleMeta?.Icon || Shield;

  const hideChrome = hrEmbedMode && activeRole === "approvals";

  return (
    <div>
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

      {!hideChrome && (
        <div className="topbar-wrap">
          <nav className="topbar" aria-label="Main navigation">
            <div className="brand">
              <div className="brand-logo-badge">
                <img
                  src="/logo.png"
                  alt="Synergy Cloud AI Solutions logo"
                  className="brand-logo-img"
                />
              </div>
              <div>
                <div className="brand-title">Synergy Cloud AI Solutions</div>
                <div className="brand-sub">
                  {roleMeta
                    ? roleMeta.subtitle
                    : routePath === "/approvals"
                    ? "Internship Learning Portal · HR Platform SSO"
                    : routePath === PROTOTYPE_LOGIN_ROUTE
                    ? "Internship Learning Portal · Internal Prototype Access"
                    : "Internship Learning Portal · Verified Portal Sign In"}
                </div>
              </div>
            </div>

          <div className="topbar-controls">
            {authUser ? (
              <div className="desktop-nav-controls">
                {activeRole === "approvals" ? (
                  <span className="badge badge-info" style={{ gap: 8 }}>
                    <RoleIcon size={16} /> Approvals Portal · {pendingApprovalCount} Pending
                  </span>
                ) : (
                  <button
                    type="button"
                    className={`mode-btn ${!showProfilePage ? "active" : ""}`}
                    onClick={() => setShowProfilePage(false)}
                  >
                    <RoleIcon size={16} /> {roleMeta.title}
                  </button>
                )}

                <span className="badge badge-draft">
                  {activeUserState.name || authUser.name}
                </span>

                {(activeRole === "student" || activeRole === "tutor") && !isCognitoPendingApproval && (
                  <button
                    type="button"
                    className="profile-trigger-btn"
                    style={{
                      background: showProfilePage ? "var(--brand)" : undefined,
                      color: showProfilePage ? (theme === "dark" ? "#000000" : "#FFFFFF") : undefined,
                      borderColor: showProfilePage ? "var(--brand)" : undefined,
                    }}
                    onClick={() => setShowProfilePage((prev) => !prev)}
                    title="View Profile & Settings"
                  >
                    {authUser?.avatar_url ? (
                      <span className="profile-avatar-sm">
                        <img src={authUser.avatar_url} alt={authUser.name} className="profile-avatar-img" />
                      </span>
                    ) : (
                      <UserCircle size={16} />
                    )}{" "}
                    Profile & Settings
                  </button>
                )}

                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={handleLogout}
                  title="Sign out of current portal"
                >
                  <SignOut size={16} /> Log Out
                </button>
              </div>
            ) : null}

            <button
              type="button"
              className="theme-orb-btn"
              onClick={handleToggleTheme}
              aria-label={theme === "light" ? "Switch to dark theme" : "Switch to light theme"}
              title={theme === "light" ? "Switch to dark theme" : "Switch to light theme"}
            >
              <span key={theme} className="theme-orb-icon">
                {theme === "light" ? <Sun size={18} /> : <Moon size={18} />}
              </span>
            </button>

            {authUser && (
              <button
                type="button"
                className="mobile-menu-toggle"
                aria-label={mobileMenuOpen ? "Close menu" : "Open menu"}
                aria-expanded={mobileMenuOpen}
                onClick={() => setMobileMenuOpen((prev) => !prev)}
              >
                <span className={`menu-toggle-icon ${mobileMenuOpen ? "open" : ""}`}>
                  {mobileMenuOpen ? <X size={18} /> : <List size={18} />}
                </span>
              </button>
            )}
          </div>
        </nav>
      </div>
      )}

      {authUser && (
        <div className={`mobile-nav-panel ${mobileMenuOpen ? "open" : ""}`} aria-hidden={!mobileMenuOpen}>
          <div>
            <div className="row-between" style={{ marginBottom: 24 }}>
              <div className="title-2">{roleMeta?.title || "Navigation"}</div>
              <button
                type="button"
                className="btn btn-outline"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
              >
                <X size={16} /> Close
              </button>
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <button
                type="button"
                className={`nav-item mobile-nav-item ${!showProfilePage ? "active" : ""}`}
                style={{ animationDelay: "0ms" }}
                onClick={() => {
                  setShowProfilePage(false);
                  setMobileMenuOpen(false);
                }}
              >
                <RoleIcon size={18} /> {roleMeta?.title}
                {activeRole === "approvals" && ` (${pendingApprovalCount})`}
              </button>

              {(activeRole === "student" || activeRole === "tutor") && !isCognitoPendingApproval && (
                <button
                  type="button"
                  className={`nav-item mobile-nav-item ${showProfilePage ? "active" : ""}`}
                  style={{ animationDelay: "60ms" }}
                  onClick={() => {
                    setShowProfilePage(true);
                    setMobileMenuOpen(false);
                  }}
                >
                  <UserCircle size={18} /> Profile & Settings
                </button>
              )}

              <div className="mobile-nav-item card" style={{ animationDelay: "120ms", marginTop: 8 }}>
                <div className="caption-3" style={{ color: "var(--muted)", marginBottom: 4 }}>
                  Signed In Account
                </div>
                <div className="row-gap">
                  {authUser?.avatar_url && (
                    <span className="profile-avatar-sm">
                      <img src={authUser.avatar_url} alt={authUser.name} className="profile-avatar-img" />
                    </span>
                  )}
                  <div className="body-4">{activeUserState.name || authUser.name}</div>
                </div>
                <div className="caption-2 muted">{authUser.email}</div>
              </div>

              <button
                type="button"
                className="btn btn-outline mobile-nav-item"
                style={{ animationDelay: "180ms", justifyContent: "center" }}
                onClick={handleLogout}
              >
                <SignOut size={16} /> Log Out
              </button>
            </div>
          </div>
        </div>
      )}

      <main id="main-content">
        {verifyingSession ? (
          <FloatingDotsLoader fullPage label="Verifying Portal Session..." />
        ) : !authUser ? (
          routePath === "/approvals" ? (
            <div className="student-shell reveal-up" style={{ maxWidth: 560, margin: "0 auto" }}>
              <div className="card">
                <div className="row-gap" style={{ marginBottom: 12 }}>
                  <span className="badge badge-info">
                    <Key size={14} /> Single-Use HR SSO Protected
                  </span>
                </div>
                <h1 className="heading-5" style={{ marginBottom: 8 }}>
                  Launch from your HR Dashboard
                </h1>
                <p className="body-6 muted" style={{ margin: "0 0 16px" }}>
                  For security, static API keys are disabled in the browser. Open this Approvals &amp; Permission Manager directly from your HR Dashboard using a one-time launch ticket, or sign in as the Approval Reviewer.
                </p>

                {approvalsSsoError && (
                  <div className="alert alert-error" role="alert" style={{ marginBottom: 16 }}>
                    {approvalsSsoError}
                  </div>
                )}

                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => navigateTo(PROTOTYPE_LOGIN_ROUTE)}
                >
                  <Lock size={16} /> Open Reviewer Sign In
                </button>
              </div>
            </div>
          ) : routePath === PROTOTYPE_LOGIN_ROUTE ? (
            <LoginPage intendedPath={intendedPath} onLoginSuccess={handleLoginSuccess} />
          ) : (
            <CognitoAuthPage onLoginSuccess={handleLoginSuccess} />
          )
        ) : isCognitoPendingApproval ? (
          <div className="student-shell reveal-up">
            <div className="card">
              <div className="row-between" style={{ marginBottom: 16, gap: 12, flexWrap: "wrap" }}>
                <div className="row-gap">
                  <span className="badge badge-published">
                    <CheckCircle size={12} /> Email Verified
                  </span>
                  <span
                    className={`badge ${
                      authUser.portal_access_status === "rejected" ||
                      authUser.portal_access_status === "blocked"
                        ? "badge-unpublished"
                        : "badge-ready_to_publish"
                    }`}
                  >
                    <Lock size={12} />{" "}
                    {authUser.portal_access_status === "blocked"
                      ? "Account Blocked"
                      : authUser.portal_access_status === "rejected"
                      ? "Portal Access Declined"
                      : "Pending Reviewer Approval"}
                  </span>
                </div>
                <div className="row-gap">
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={handleRefreshAccessStatus}
                    disabled={refreshingAccess}
                  >
                    <ArrowsClockwise size={16} />{" "}
                    {refreshingAccess ? "Checking..." : "Refresh Access Status"}
                  </button>
                  <button type="button" className="btn btn-outline" onClick={handleLogout}>
                    <SignOut size={16} /> Log Out
                  </button>
                </div>
              </div>

              <h1 className="heading-5" style={{ marginBottom: 8 }}>
                {authUser.portal_access_status === "blocked"
                  ? "Your portal access has been blocked"
                  : authUser.portal_access_status === "rejected"
                  ? "Portal access was declined"
                  : "Waiting for Approval Reviewer"}
              </h1>
              <p className="body-6 muted" style={{ margin: "0 0 16px" }}>
                Signed in as <strong>{authUser.name}</strong> ({authUser.email}
                {authUser.mobile_number ? ` · ${authUser.mobile_number}` : ""}).{" "}
                {authUser.portal_access_status === "blocked"
                  ? "An administrator has restricted portal and course access for this account."
                  : "You cannot enroll in internships or open courses until an Approval Reviewer grants portal access on the Approvals page."}
              </p>

              <div
                className={`alert ${
                  authUser.portal_access_status === "rejected" ||
                  authUser.portal_access_status === "blocked"
                    ? "alert-error"
                    : "alert-warning"
                }`}
                style={{ marginBottom: 16 }}
              >
                <Lock size={16} style={{ verticalAlign: "middle", marginRight: 8 }} />
                {authUser.portal_access_status === "blocked"
                  ? authUser.block_reason ||
                    "Your account is currently blocked by the Permission Manager. Contact the administrator to restore access."
                  : authUser.portal_access_status === "rejected"
                  ? "Your account request was declined by the Approval Reviewer. You can submit an updated access request below."
                  : "Once an Approval Reviewer approves your account under Approvals -> User Access, click Refresh Access Status above."}
              </div>

              {accessBanner && (
                <div
                  className={`alert alert-${
                    accessBanner.type === "error"
                      ? "error"
                      : accessBanner.type === "warning"
                      ? "warning"
                      : "success"
                  }`}
                  style={{ marginBottom: 16 }}
                >
                  {accessBanner.text}
                </div>
              )}

              {authUser.portal_access_status !== "blocked" && (
                <form onSubmit={handleSendAccessRequest}>
                  <div className="field">
                    <label htmlFor="portal-access-note">Message for Approval Reviewer (Optional)</label>
                    <input
                      id="portal-access-note"
                      className="input"
                      placeholder="e.g. Verified email, requesting internship portal access"
                      value={accessRequestNote}
                      onChange={(e) => setAccessRequestNote(e.target.value)}
                    />
                  </div>
                  <button
                    type="submit"
                    className="btn btn-primary"
                    disabled={sendingAccessRequest}
                  >
                    {sendingAccessRequest ? "Sending Request..." : "Send Approval Request"}
                  </button>
                </form>
              )}
            </div>
          </div>
        ) : showProfilePage && (activeRole === "student" || activeRole === "tutor") ? (
          <ProfileSettingsPage
            key={`${activeRole}-${activeUserId}-${settingsVersion}`}
            role={activeRole}
            userId={activeUserId}
            token={authSession?.token || ""}
            authUser={authUser}
            baseProfile={activeBaseProfile}
            theme={theme}
            onToggleTheme={handleToggleTheme}
            onProfileSaved={handleProfileSaved}
            onBack={() => setShowProfilePage(false)}
          />
        ) : activeRole === "approvals" ? (
          <PublishApprovalPage
            reviewerName={authUser.name || "Curriculum Lead Reviewer"}
            initialTab={hrTargetTab}
            onRequestsChanged={(count) => setPendingApprovalCount(count)}
          />
        ) : activeRole === "tutor" ? (
          <TutorDashboard
            tutorId={activeUserId}
            userSettings={activeUserState.settings}
          />
        ) : (
          <StudentPortal
            student={currentStudent}
            userSettings={activeUserState.settings}
          />
        )}
      </main>

      {!hideChrome && <PortalFooter />}
    </div>
  );
}
