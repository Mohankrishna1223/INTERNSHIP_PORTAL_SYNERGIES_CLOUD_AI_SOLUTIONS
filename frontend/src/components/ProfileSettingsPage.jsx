import React, { useEffect, useRef, useState } from "react";
import {
  ArrowCounterClockwise,
  ArrowLeft,
  Bell,
  Camera,
  CheckCircle,
  Eye,
  EyeSlash,
  FloppyDisk,
  Key,
  Lock,
  Moon,
  ShieldCheck,
  SlidersHorizontal,
  Sparkle,
  Sun,
  Trash,
  User,
} from "@phosphor-icons/react";
import { portalApi } from "../api";

const SUBMISSION_FORMATS = ["PDF", "DOCX", "ZIP", "GitHub URL"];

export function getDefaultUserSettings(role) {
  if (role === "tutor") {
    return {
      reducedMotion: false,
      emailAlerts: true,
      requirePreviewReminder: true,
      defaultSubmissionFormats: ["PDF", "GitHub URL"],
      defaultMaxScore: 100,
      defaultPassingScore: 70,
    };
  }
  return {
    reducedMotion: false,
    deadlineReminders: true,
    weeklyProgressDigest: true,
    autoFillApplication: true,
    defaultSubmissionFormat: "GitHub URL",
    videoPreload: "metadata",
    defaultPlaybackRate: "1",
  };
}

export function loadUserProfileState(userId, role, baseProfile) {
  const defaults = {
    name: baseProfile.name || "",
    email: baseProfile.email || "",
    mobileNumber: baseProfile.mobile_number || "",
    specialty: baseProfile.specialty || "",
    portfolioUrl: baseProfile.portfolio_url || "",
    resumeDriveUrl: baseProfile.resume_drive_url || "",
    bio: baseProfile.bio || "",
    settings: {
      ...getDefaultUserSettings(role),
      ...(baseProfile.settings || {}),
    },
  };
  try {
    const raw = localStorage.getItem(`synergy_profile_${role}_${userId}`);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return {
      ...defaults,
      ...parsed,
      name: baseProfile.name || parsed.name || "",
      email: baseProfile.email || parsed.email || "",
      mobileNumber: baseProfile.mobile_number ?? parsed.mobileNumber ?? "",
      specialty: baseProfile.specialty || parsed.specialty || "",
      portfolioUrl: baseProfile.portfolio_url ?? parsed.portfolioUrl ?? "",
      resumeDriveUrl: baseProfile.resume_drive_url ?? parsed.resumeDriveUrl ?? "",
      bio: baseProfile.bio ?? parsed.bio ?? "",
      settings: {
        ...defaults.settings,
        ...(parsed.settings || {}),
        ...(baseProfile.settings || {}),
      },
    };
  } catch {
    return defaults;
  }
}

export default function ProfileSettingsPage({
  role, // "student" | "tutor"
  userId,
  token = "",
  authUser = null,
  baseProfile,
  theme,
  onToggleTheme,
  onProfileSaved,
  onBack,
}) {
  const [form, setForm] = useState(() => loadUserProfileState(userId, role, baseProfile));
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState(null);
  const [avatarUrl, setAvatarUrl] = useState(authUser?.avatar_url || baseProfile?.avatar_url || "");
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarBroken, setAvatarBroken] = useState(false);
  const avatarInputRef = useRef(null);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPasswords, setShowPasswords] = useState(false);
  const [pwdBusy, setPwdBusy] = useState(false);
  const [pwdBanner, setPwdBanner] = useState(null);

  const isVerifiedAccount = authUser?.auth_provider === "cognito";

  useEffect(() => {
    setForm(loadUserProfileState(userId, role, baseProfile));
    setAvatarUrl(authUser?.avatar_url || baseProfile?.avatar_url || "");
    setAvatarBroken(false);
    setBanner(null);
  }, [
    userId,
    role,
    baseProfile.name,
    baseProfile.email,
    baseProfile.mobile_number,
    baseProfile.specialty,
    baseProfile.portfolio_url,
    baseProfile.resume_drive_url,
    baseProfile.bio,
    authUser?.avatar_url,
  ]);

  const initials = (form.name || userId || "U")
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase())
    .join("");

  function updateSetting(key, value) {
    setForm((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        [key]: value,
      },
    }));
  }

  async function handleSave(e) {
    e.preventDefault();
    setBusy(true);
    setBanner(null);
    try {
      localStorage.setItem(`synergy_profile_${role}_${userId}`, JSON.stringify(form));
      let serverResponse = null;
      if (token) {
        serverResponse = await portalApi.updateMyProfile(token, {
          name: form.name,
          email: form.email,
          mobile_number: form.mobileNumber || "",
          specialty: form.specialty || "",
          portfolio_url: form.portfolioUrl || "",
          resume_drive_url: form.resumeDriveUrl || "",
          bio: form.bio || "",
          settings: form.settings || {},
        });
      } else if (role === "tutor") {
        await portalApi.updateTutorProfile(userId, {
          name: form.name,
          email: form.email,
          specialty: form.specialty,
          settings: form.settings,
        });
      }
      onProfileSaved?.(form, serverResponse);
      setBanner({
        type: "success",
        text: "Profile details and account preferences saved.",
      });
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  async function handleReset() {
    const reset = {
      name: baseProfile.name || "",
      email: baseProfile.email || "",
      mobileNumber: baseProfile.mobile_number || "",
      specialty: baseProfile.specialty || "",
      portfolioUrl: baseProfile.portfolio_url || "",
      resumeDriveUrl: baseProfile.resume_drive_url || "",
      bio: baseProfile.bio || "",
      settings: getDefaultUserSettings(role),
    };
    setForm(reset);
    localStorage.setItem(`synergy_profile_${role}_${userId}`, JSON.stringify(reset));
    if (token) {
      try {
        const res = await portalApi.updateMyProfile(token, {
          name: reset.name,
          email: reset.email,
          mobile_number: reset.mobileNumber,
          specialty: reset.specialty,
          portfolio_url: reset.portfolioUrl,
          resume_drive_url: reset.resumeDriveUrl,
          bio: reset.bio,
          settings: reset.settings,
        });
        onProfileSaved?.(reset, res);
      } catch {
        onProfileSaved?.(reset);
      }
    } else {
      onProfileSaved?.(reset);
    }
    setBanner({ type: "success", text: "Preferences reset to defaults." });
  }

  async function handlePasswordUpdate(e) {
    e.preventDefault();
    setPwdBanner(null);
    if (newPassword !== confirmPassword) {
      setPwdBanner({ type: "error", text: "New password and confirmation do not match." });
      return;
    }
    if (!token) {
      setPwdBanner({ type: "error", text: "Please sign in again to update your password." });
      return;
    }
    setPwdBusy(true);
    try {
      const res = await portalApi.changeMyPassword(token, currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPwdBanner({
        type: "success",
        text: res.message || "Password updated successfully.",
      });
    } catch (err) {
      setPwdBanner({ type: "error", text: err.message || "Unable to update password." });
    } finally {
      setPwdBusy(false);
    }
  }

  async function handleAvatarSelected(e) {
    const file = e.target.files?.[0];
    if (e.target) e.target.value = "";
    if (!file) return;
    if (!token) {
      setBanner({ type: "error", text: "Please sign in again before uploading a photo." });
      return;
    }
    const allowed = ["image/jpeg", "image/jpg", "image/png", "image/webp", "image/gif"];
    if (!allowed.includes((file.type || "").toLowerCase())) {
      setBanner({ type: "error", text: "Please choose a PNG, JPG, WEBP, or GIF image." });
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setBanner({ type: "error", text: "Profile photo must be 4 MB or smaller." });
      return;
    }

    setAvatarBusy(true);
    setBanner(null);
    try {
      const res = await portalApi.uploadMyAvatar(token, file);
      setAvatarUrl(res.avatar_url || res.user?.avatar_url || "");
      setAvatarBroken(false);
      onProfileSaved?.(form, res);
      setBanner({ type: "success", text: "Profile photo uploaded and saved." });
    } catch (err) {
      setBanner({ type: "error", text: err.message || "Failed to upload profile photo." });
    } finally {
      setAvatarBusy(false);
    }
  }

  async function handleRemoveAvatar() {
    if (!token || avatarBusy) return;
    setAvatarBusy(true);
    setBanner(null);
    try {
      const res = await portalApi.removeMyAvatar(token);
      setAvatarUrl("");
      setAvatarBroken(false);
      onProfileSaved?.(form, res);
      setBanner({ type: "success", text: "Profile photo removed." });
    } catch (err) {
      setBanner({ type: "error", text: err.message || "Failed to remove profile photo." });
    } finally {
      setAvatarBusy(false);
    }
  }

  return (
    <div className="student-shell reveal-up">
      <div className="card">
        <div className="row-between" style={{ gap: 16, flexWrap: "wrap" }}>
          <div className="row-gap" style={{ gap: 16, flexWrap: "wrap" }}>
            <div className="profile-avatar-lg">
              {avatarUrl && !avatarBroken ? (
                <img
                  src={avatarUrl}
                  alt={form.name || "Profile photo"}
                  className="profile-avatar-img"
                  onError={() => setAvatarBroken(true)}
                />
              ) : (
                initials || "SC"
              )}
            </div>
            <div>
              <div className="row-gap">
                <span className="badge badge-info">
                  {role === "tutor"
                    ? "Instructor Account"
                    : isVerifiedAccount
                    ? "Verified Learner"
                    : "Student Account"}
                </span>
                {isVerifiedAccount && (
                  <span className="badge badge-published">
                    <ShieldCheck size={12} /> Email Verified
                  </span>
                )}
              </div>
              <h1 className="heading-5" style={{ marginTop: 8, marginBottom: 4 }}>{form.name || userId}</h1>
              <p className="muted" style={{ margin: "0 0 8px" }}>
                {form.email || "No email set"}
                {form.mobileNumber ? ` · ${form.mobileNumber}` : ""} · Manage your photo, name, and preferences.
              </p>
              <div className="row-gap" style={{ flexWrap: "wrap" }}>
                <input
                  ref={avatarInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  style={{ display: "none" }}
                  onChange={handleAvatarSelected}
                />
                <button
                  type="button"
                  className="btn btn-outline"
                  onClick={() => avatarInputRef.current?.click()}
                  disabled={avatarBusy || !token}
                >
                  <Camera size={16} />{" "}
                  {avatarBusy ? "Uploading Photo..." : avatarUrl ? "Change Photo" : "Upload Photo"}
                </button>
                {avatarUrl && (
                  <button
                    type="button"
                    className="btn btn-outline"
                    onClick={handleRemoveAvatar}
                    disabled={avatarBusy}
                  >
                    <Trash size={16} /> Remove
                  </button>
                )}
              </div>
            </div>
          </div>
          <button type="button" className="btn btn-outline" onClick={onBack}>
            <ArrowLeft size={16} /> Back to {role === "tutor" ? "Tutor Dashboard" : "Student Portal"}
          </button>
        </div>
      </div>

      {banner && (
        <div className={`alert alert-${banner.type === "error" ? "error" : "success"}`}>
          <strong>{banner.text}</strong>
        </div>
      )}

      <form onSubmit={handleSave} className="grid-2">
        <div className="card">
          <div className="card-header">
            <div className="row-gap">
              <User size={18} color="var(--brand)" />
              <h2 className="card-title">Individual Profile</h2>
            </div>
          </div>

          <div className="field">
            <label htmlFor="profile-display-name">Display Name</label>
            <input
              id="profile-display-name"
              className="input"
              minLength={2}
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
            />
          </div>

          <div className="field">
            <label htmlFor="profile-email">Email Address</label>
            <input
              id="profile-email"
              type="email"
              className="input"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              disabled={isVerifiedAccount}
              required
            />
            {isVerifiedAccount && (
              <div className="caption-2 muted" style={{ marginTop: 4 }}>
                Your verified sign-in email cannot be modified.
              </div>
            )}
          </div>

          <div className="field">
            <label htmlFor="profile-mobile">Mobile Number (with country code)</label>
            <input
              id="profile-mobile"
              type="tel"
              className="input"
              placeholder="+919876543210"
              value={form.mobileNumber || ""}
              onChange={(e) => setForm({ ...form, mobileNumber: e.target.value })}
            />
          </div>

          {role === "tutor" ? (
            <>
              <div className="field">
                <label>Teaching Specialty</label>
                <input
                  className="input"
                  placeholder="e.g. Generative AI & Agentic AI"
                  value={form.specialty}
                  onChange={(e) => setForm({ ...form, specialty: e.target.value })}
                />
              </div>
              {baseProfile.assigned_course_ids?.length > 0 && (
                <div className="field">
                  <label>Assigned Courses (Course-Level RBAC)</label>
                  <div className="chip-group">
                    {baseProfile.assigned_course_ids.map((cid) => (
                      <span key={cid} className="badge badge-info">
                        <ShieldCheck size={12} /> {cid}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="field">
                <label htmlFor="profile-track">Learning Track / Focus</label>
                <input
                  id="profile-track"
                  className="input"
                  placeholder="e.g. Generative AI & Full Stack"
                  value={form.specialty}
                  onChange={(e) => setForm({ ...form, specialty: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="profile-resume-url">Default Resume Drive Link</label>
                <input
                  id="profile-resume-url"
                  type="url"
                  className="input"
                  placeholder="https://drive.google.com/file/d/.../view"
                  value={form.resumeDriveUrl || ""}
                  onChange={(e) => setForm({ ...form, resumeDriveUrl: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="profile-portfolio-url">Portfolio / GitHub Profile URL</label>
                <input
                  id="profile-portfolio-url"
                  className="input"
                  placeholder="https://github.com/username"
                  value={form.portfolioUrl}
                  onChange={(e) => setForm({ ...form, portfolioUrl: e.target.value })}
                />
              </div>
              <div className="field">
                <label htmlFor="profile-bio">Learning Bio & Goals</label>
                <textarea
                  id="profile-bio"
                  rows={3}
                  className="textarea"
                  placeholder="What skills are you focusing on during this internship?"
                  value={form.bio}
                  onChange={(e) => setForm({ ...form, bio: e.target.value })}
                />
              </div>
            </>
          )}
        </div>

        <div className="card">
          <div className="card-header">
            <div className="row-gap">
              <SlidersHorizontal size={18} color="var(--brand)" />
              <h2 className="card-title">Portal & Workspace Settings</h2>
            </div>
          </div>

          <div className="settings-toggle-row">
            <div>
              <div className="row-gap">
                {theme === "light" ? <Sun size={16} color="var(--warning)" /> : <Moon size={16} color="var(--brand)" />}
                <strong className="body-4">Appearance Mode ({theme === "light" ? "Daylight" : "Night Dark"})</strong>
              </div>
              <div className="muted">Switch between crisp Daylight and Night Dark mode.</div>
            </div>
            <button type="button" className="btn btn-outline" onClick={onToggleTheme}>
              {theme === "light" ? <Moon size={15} /> : <Sun size={15} />}
              {theme === "light" ? "Switch to Dark" : "Switch to Daylight"}
            </button>
          </div>

          <div className="settings-toggle-row">
            <div>
              <div className="row-gap">
                <Sparkle size={16} color="var(--brand)" />
                <strong className="body-4">Reduce Scroll & Transition Motion</strong>
              </div>
              <div className="muted">Keep interface transitions calm and immediate for distraction free focus.</div>
            </div>
            <input
              type="checkbox"
              checked={Boolean(form.settings.reducedMotion)}
              onChange={(e) => updateSetting("reducedMotion", e.target.checked)}
            />
          </div>

          {role === "student" ? (
            <>
              <div className="settings-toggle-row">
                <div>
                  <div className="row-gap">
                    <Bell size={16} color="var(--success)" />
                    <strong className="body-4">Deadline & Unlock Reminders</strong>
                  </div>
                  <div className="muted">Highlight upcoming assignment due dates and newly unlocked days.</div>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(form.settings.deadlineReminders)}
                  onChange={(e) => updateSetting("deadlineReminders", e.target.checked)}
                />
              </div>

              <div className="settings-toggle-row">
                <div>
                  <div className="row-gap">
                    <CheckCircle size={16} color="var(--brand)" />
                    <strong className="body-4">Weekly Learning Progress Digest</strong>
                  </div>
                  <div className="muted">Receive summaries of completed days, quizzes, and pending submissions.</div>
                </div>
                <input
                  type="checkbox"
                  checked={form.settings.weeklyProgressDigest !== false}
                  onChange={(e) => updateSetting("weeklyProgressDigest", e.target.checked)}
                />
              </div>

              <div className="settings-toggle-row">
                <div>
                  <div className="row-gap">
                    <ShieldCheck size={16} color="var(--brand)" />
                    <strong className="body-4">Auto-fill Resume & Portfolio in Applications</strong>
                  </div>
                  <div className="muted">Pre-populate saved resume and portfolio links when applying for internships.</div>
                </div>
                <input
                  type="checkbox"
                  checked={form.settings.autoFillApplication !== false}
                  onChange={(e) => updateSetting("autoFillApplication", e.target.checked)}
                />
              </div>

              <div className="form-grid" style={{ marginTop: 12 }}>
                <div className="field">
                  <label>Default Submission Format</label>
                  <select
                    className="select"
                    value={form.settings.defaultSubmissionFormat}
                    onChange={(e) => updateSetting("defaultSubmissionFormat", e.target.value)}
                  >
                    {SUBMISSION_FORMATS.map((fmt) => (
                      <option key={fmt} value={fmt}>
                        {fmt}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Video Stream Preload</label>
                  <select
                    className="select"
                    value={form.settings.videoPreload}
                    onChange={(e) => updateSetting("videoPreload", e.target.value)}
                  >
                    <option value="metadata">Fast Metadata Preload</option>
                    <option value="none">Save Bandwidth (On Click)</option>
                  </select>
                </div>
              </div>

              <div className="field">
                <label>Default Video Playback Speed</label>
                <select
                  className="select"
                  value={form.settings.defaultPlaybackRate || "1"}
                  onChange={(e) => updateSetting("defaultPlaybackRate", e.target.value)}
                >
                  <option value="1">1x (Normal)</option>
                  <option value="1.25">1.25x</option>
                  <option value="1.5">1.5x</option>
                  <option value="2">2x</option>
                </select>
              </div>
            </>
          ) : (
            <>
              <div className="settings-toggle-row">
                <div>
                  <div className="row-gap">
                    <CheckCircle size={16} color="var(--success)" />
                    <strong className="body-4">Submission & Review Alerts</strong>
                  </div>
                  <div className="muted">Show pending student review counts prominently on overview.</div>
                </div>
                <input
                  type="checkbox"
                  checked={Boolean(form.settings.emailAlerts)}
                  onChange={(e) => updateSetting("emailAlerts", e.target.checked)}
                />
              </div>

              <div className="field" style={{ marginTop: 12 }}>
                <label>Default Allowed Submission Formats (New Assignments)</label>
                <div className="chip-group">
                  {SUBMISSION_FORMATS.map((fmt) => {
                    const current = form.settings.defaultSubmissionFormats || [];
                    const active = current.includes(fmt);
                    return (
                      <button
                        key={fmt}
                        type="button"
                        className={`chip ${active ? "selected" : ""}`}
                        onClick={() => {
                          const next = active ? current.filter((f) => f !== fmt) : [...current, fmt];
                          updateSetting("defaultSubmissionFormats", next.length ? next : [fmt]);
                        }}
                      >
                        {fmt}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="form-grid">
                <div className="field">
                  <label>Default Assignment Max Score</label>
                  <input
                    type="number"
                    min="1"
                    max="1000"
                    className="input"
                    value={form.settings.defaultMaxScore}
                    onChange={(e) => updateSetting("defaultMaxScore", Number(e.target.value) || 100)}
                  />
                </div>
                <div className="field">
                  <label>Default Quiz Passing Score (%)</label>
                  <input
                    type="number"
                    min="1"
                    max="100"
                    className="input"
                    value={form.settings.defaultPassingScore}
                    onChange={(e) => updateSetting("defaultPassingScore", Number(e.target.value) || 70)}
                  />
                </div>
              </div>
            </>
          )}

          <div className="row-between" style={{ marginTop: 16, paddingTop: 16, borderTop: "1px solid var(--border)" }}>
            <button type="button" className="btn btn-outline" onClick={handleReset} disabled={busy}>
              <ArrowCounterClockwise size={16} /> Reset Defaults
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              <FloppyDisk size={16} /> {busy ? "Saving..." : "Save Profile & Settings"}
            </button>
          </div>
        </div>
      </form>

      {isVerifiedAccount && (
        <div className="card" style={{ marginTop: 24 }}>
          <div className="card-header">
            <div className="row-gap">
              <Lock size={18} color="var(--brand)" />
              <h2 className="card-title">Account Security & Password</h2>
            </div>
            <div className="row-gap">
              <span className="badge badge-published">
                <CheckCircle size={12} /> Email Verified
              </span>
              <span className="badge badge-info">
                Portal Access: {authUser?.portal_access_status === "approved" ? "Approved" : "Pending"}
              </span>
            </div>
          </div>

          {pwdBanner && (
            <div
              className={`alert alert-${pwdBanner.type === "error" ? "error" : "success"}`}
              style={{ marginBottom: 16 }}
            >
              <strong>{pwdBanner.text}</strong>
            </div>
          )}

          <form onSubmit={handlePasswordUpdate}>
            <div className="form-grid">
              <div className="field">
                <label htmlFor="settings-current-password">Current Password</label>
                <div style={{ position: "relative" }}>
                  <input
                    id="settings-current-password"
                    type={showPasswords ? "text" : "password"}
                    className="input"
                    style={{ width: "100%", paddingRight: 40 }}
                    placeholder="Enter current password"
                    autoComplete="current-password"
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    required
                  />
                  <button
                    type="button"
                    className="btn-icon-ghost"
                    onClick={() => setShowPasswords((prev) => !prev)}
                    aria-label={showPasswords ? "Hide passwords" : "Show passwords"}
                  >
                    {showPasswords ? <EyeSlash size={16} /> : <Eye size={16} />}
                  </button>
                </div>
              </div>

              <div className="field">
                <label htmlFor="settings-new-password">New Password (min 8 chars, mixed case, number & symbol)</label>
                <input
                  id="settings-new-password"
                  type={showPasswords ? "text" : "password"}
                  className="input"
                  placeholder="Create new password"
                  autoComplete="new-password"
                  minLength={8}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  required
                />
              </div>
            </div>

            <div className="field">
              <label htmlFor="settings-confirm-password">Confirm New Password</label>
              <input
                id="settings-confirm-password"
                type={showPasswords ? "text" : "password"}
                className="input"
                placeholder="Re-enter new password"
                autoComplete="new-password"
                minLength={8}
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
              />
            </div>

            <button type="submit" className="btn btn-primary" disabled={pwdBusy}>
              <Key size={16} /> {pwdBusy ? "Updating Password..." : "Update Password"}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
