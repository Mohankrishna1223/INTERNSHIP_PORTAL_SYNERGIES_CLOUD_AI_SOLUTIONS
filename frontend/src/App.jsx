import React, { useEffect, useState } from "react";
import {
  ClipboardText,
  GraduationCap,
  List,
  Moon,
  Shield,
  SignOut,
  Sun,
  UserCircle,
  X,
} from "@phosphor-icons/react";
import { portalApi } from "./api";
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
  const [showProfilePage, setShowProfilePage] = useState(false);
  const [theme, setTheme] = useState(() => localStorage.getItem("synergy_theme") || "light");
  const [settingsVersion, setSettingsVersion] = useState(0);
  const [pendingApprovalCount, setPendingApprovalCount] = useState(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  function navigateTo(nextPath, { replace = false } = {}) {
    const target = normalizePath(nextPath);
    if (normalizePath(window.location.pathname) !== target) {
      window.history[replace ? "replaceState" : "pushState"](null, "", target);
    }
    setRoutePath(target);
  }

  async function refreshApprovalCount() {
    try {
      const [pubRes, appRes] = await Promise.all([
        portalApi.listPublishRequests(),
        portalApi.listApplicationRequests(),
      ]);
      setPendingApprovalCount((pubRes.pending_count ?? 0) + (appRes.pending_count ?? 0));
    } catch {
      // Keep UI responsive even if backend counts fail briefly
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
      if (routePath !== "/login") {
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
    localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(nextSession));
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
    localStorage.removeItem(AUTH_STORAGE_KEY);
    setAuthSession(null);
    setShowProfilePage(false);
    setMobileMenuOpen(false);
    setPendingApprovalCount(0);
    setIntendedPath("");
    navigateTo("/login", { replace: true });
  }

  function handleToggleTheme() {
    setTheme((prev) => (prev === "light" ? "dark" : "light"));
  }

  function handleProfileSaved(savedForm) {
    if (authSession?.user) {
      const updatedSession = {
        ...authSession,
        user: {
          ...authSession.user,
          name: savedForm.name || authSession.user.name,
          email: savedForm.email || authSession.user.email,
          specialty: savedForm.specialty ?? authSession.user.specialty,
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
        specialty: authUser.specialty || "",
      }
    : { name: "", email: "", specialty: "" };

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
        }
      : null;

  const roleMeta = activeRole ? ROLE_META[activeRole] : null;
  const RoleIcon = roleMeta?.Icon || Shield;

  return (
    <div>
      <a href="#main-content" className="skip-link">
        Skip to main content
      </a>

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
                {roleMeta ? roleMeta.subtitle : "Internship Learning Portal · Secure Portal Sign In"}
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

                {(activeRole === "student" || activeRole === "tutor") && (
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
                    <UserCircle size={16} /> Profile & Settings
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
            ) : (
              <div className="desktop-nav-controls">
                <span className="badge badge-info">Portal Sign In</span>
              </div>
            )}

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

              {(activeRole === "student" || activeRole === "tutor") && (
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
                <div className="body-4">{activeUserState.name || authUser.name}</div>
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
          <LoginPage intendedPath={intendedPath} onLoginSuccess={handleLoginSuccess} />
        ) : showProfilePage && (activeRole === "student" || activeRole === "tutor") ? (
          <ProfileSettingsPage
            key={`${activeRole}-${activeUserId}-${settingsVersion}`}
            role={activeRole}
            userId={activeUserId}
            baseProfile={activeBaseProfile}
            theme={theme}
            onToggleTheme={handleToggleTheme}
            onProfileSaved={handleProfileSaved}
            onBack={() => setShowProfilePage(false)}
          />
        ) : activeRole === "approvals" ? (
          <PublishApprovalPage
            reviewerName={authUser.name || "Curriculum Lead Reviewer"}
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

      <PortalFooter />
    </div>
  );
}
