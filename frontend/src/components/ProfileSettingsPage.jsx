import React, { useEffect, useState } from "react";
import {
  ArrowCounterClockwise,
  ArrowLeft,
  Bell,
  CheckCircle,
  FloppyDisk,
  Moon,
  ShieldCheck,
  SlidersHorizontal,
  Sparkle,
  Sun,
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
    defaultSubmissionFormat: "GitHub URL",
    videoPreload: "metadata",
  };
}

export function loadUserProfileState(userId, role, baseProfile) {
  const defaults = {
    name: baseProfile.name || "",
    email: baseProfile.email || "",
    specialty: baseProfile.specialty || "",
    portfolioUrl: baseProfile.portfolioUrl || "",
    bio: baseProfile.bio || "",
    settings: getDefaultUserSettings(role),
  };
  try {
    const raw = localStorage.getItem(`synergy_profile_${role}_${userId}`);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw);
    return {
      ...defaults,
      ...parsed,
      settings: {
        ...defaults.settings,
        ...(parsed.settings || {}),
      },
    };
  } catch {
    return defaults;
  }
}

export default function ProfileSettingsPage({
  role, // "student" | "tutor"
  userId,
  baseProfile,
  theme,
  onToggleTheme,
  onProfileSaved,
  onBack,
}) {
  const [form, setForm] = useState(() => loadUserProfileState(userId, role, baseProfile));
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState(null);

  useEffect(() => {
    setForm(loadUserProfileState(userId, role, baseProfile));
    setBanner(null);
  }, [userId, role, baseProfile.name, baseProfile.email, baseProfile.specialty]);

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
      if (role === "tutor") {
        await portalApi.updateTutorProfile(userId, {
          name: form.name,
          email: form.email,
          specialty: form.specialty,
          settings: form.settings,
        });
      }
      onProfileSaved?.(form);
      setBanner({
        type: "success",
        text:
          role === "tutor"
            ? "Profile and workspace settings saved to DynamoDB and browser preferences."
            : "Student profile and learning preferences saved.",
      });
    } catch (err) {
      setBanner({ type: "error", text: err.message });
    } finally {
      setBusy(false);
    }
  }

  function handleReset() {
    const reset = {
      name: baseProfile.name || "",
      email: baseProfile.email || "",
      specialty: baseProfile.specialty || "",
      portfolioUrl: "",
      bio: "",
      settings: getDefaultUserSettings(role),
    };
    setForm(reset);
    localStorage.setItem(`synergy_profile_${role}_${userId}`, JSON.stringify(reset));
    onProfileSaved?.(reset);
    setBanner({ type: "success", text: "Settings reset to defaults." });
  }

  return (
    <div className="student-shell reveal-up">
      <div className="card">
        <div className="row-between">
          <div className="row-gap" style={{ gap: 16 }}>
            <div className="profile-avatar-lg">{initials || "SC"}</div>
            <div>
              <div className="row-gap">
                <span className="badge badge-info">
                  {role === "tutor" ? "Instructor Account" : "Student Account"}
                </span>
                <span className="badge badge-published">ID: {userId}</span>
              </div>
              <h1 className="heading-5" style={{ marginTop: 8, marginBottom: 4 }}>{form.name || userId}</h1>
              <p className="muted" style={{ margin: 0 }}>
                {form.email || "No email set"} · Manage your personal details, appearance, and workspace preferences.
              </p>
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
            <label>Display Name</label>
            <input
              className="input"
              value={form.name}
              onChange={(e) => setForm({ ...form, name: e.target.value })}
              required
            />
          </div>

          <div className="field">
            <label>Email Address</label>
            <input
              type="email"
              className="input"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              required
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
                <label>Portfolio / GitHub Profile URL</label>
                <input
                  className="input"
                  placeholder="https://github.com/username"
                  value={form.portfolioUrl}
                  onChange={(e) => setForm({ ...form, portfolioUrl: e.target.value })}
                />
              </div>
              <div className="field">
                <label>Learning Bio & Goals</label>
                <textarea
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
              <FloppyDisk size={16} /> Save Profile & Settings
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
