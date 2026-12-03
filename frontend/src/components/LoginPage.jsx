import React, { useState } from "react";
import {
  ArrowRight,
  ClipboardText,
  Eye,
  EyeSlash,
  Lock,
  SignIn,
} from "@phosphor-icons/react";
import { portalApi } from "../api";
import { FloatingDotsLoader } from "./LoadingStates";

const DEMO_ACCOUNTS = [
  {
    role: "approvals",
    route: "/approvals",
    label: "Approvals Reviewer",
    name: "Curriculum Lead Reviewer",
    email: "approvals@synergiescloud.ai",
    password: "approver123",
    description: "Manage user approvals, tutor accounts, permissions, and publish reviews.",
    Icon: ClipboardText,
  },
];

const ROUTE_LABELS = {
  "/approvals": "Approvals Portal",
};

export default function LoginPage({ intendedPath = "", onLoginSuccess }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const intendedLabel = ROUTE_LABELS[intendedPath] || "";

  async function handleSubmit(e) {
    e.preventDefault();
    setError("");
    setSubmitting(true);
    try {
      const res = await portalApi.login(email.trim(), password);
      if (res?.user?.role !== "approvals") {
        setError("Only Approval Reviewer sign-in is allowed here. Students and Tutors should use the main login page.");
        return;
      }
      onLoginSuccess(res);
    } catch (err) {
      setError(err.message || "Invalid email or password.");
    } finally {
      setSubmitting(false);
    }
  }

  function handleSelectDemo(account) {
    setEmail(account.email);
    setPassword(account.password);
    setError("");
  }

  return (
    <div className="login-shell">
      <div className="login-grid">
        <section className="hero-banner login-hero" aria-label="Portal overview">
          <div className="hero-watermark" aria-hidden="true">
            <img src="/logo.png" alt="" className="hero-watermark-img" />
          </div>
          <div className="hero-content">
            <div className="hero-eyebrow">
              <Lock size={12} /> Approval Reviewer Access
            </div>
            <h1 className="hero-title">
              Synergy Cloud AI
              <br />
              Approvals Console
            </h1>
            <p className="hero-sub">
              Sign in with the Approvals Reviewer credentials to open the review queue, tutor registration, and permission manager.
            </p>

            <div className="login-role-list">
              {DEMO_ACCOUNTS.map((acc) => {
                const Icon = acc.Icon;
                const isSelected = email.trim().toLowerCase() === acc.email;
                return (
                  <button
                    key={acc.role}
                    type="button"
                    className={`login-role-card ${isSelected ? "active" : ""}`}
                    onClick={() => handleSelectDemo(acc)}
                  >
                    <div className="row-between" style={{ marginBottom: 4 }}>
                      <span className="row-gap body-4">
                        <Icon size={16} /> {acc.label}
                      </span>
                      <span className="badge badge-info">{acc.route}</span>
                    </div>
                    <div className="caption-2 muted" style={{ textAlign: "left" }}>
                      {acc.email} · {acc.description}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        <section className="card login-card" aria-label="Sign in form">
          <div style={{ marginBottom: 24 }}>
            <div className="row-between" style={{ marginBottom: 12 }}>
              <span className="badge badge-info">Account Sign In</span>
              {intendedLabel && (
                <span className="badge badge-ready_to_publish">Required for {intendedLabel}</span>
              )}
            </div>
            <h2 className="heading-5" style={{ marginBottom: 8 }}>
              Sign in as Approval Reviewer
            </h2>
            <p className="body-6 muted" style={{ margin: 0 }}>
              Enter reviewer credentials or select Approvals Reviewer on the left to autofill access.
            </p>
          </div>

          <form onSubmit={handleSubmit}>
            <div className="field">
              <label htmlFor="login-email">Work or Intern Email</label>
              <input
                id="login-email"
                type="email"
                className="input"
                placeholder="name@synergiescloud.ai"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
              />
            </div>

            <div className="field">
              <label htmlFor="login-password">Password</label>
              <div style={{ position: "relative" }}>
                <input
                  id="login-password"
                  type={showPassword ? "text" : "password"}
                  className="input"
                  style={{ width: "100%", paddingRight: 40 }}
                  placeholder="Enter password"
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
                <button
                  type="button"
                  className="btn-icon-ghost"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? <EyeSlash size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            {error && (
              <div className="alert alert-error" role="alert" style={{ marginBottom: 16 }}>
                {error}
              </div>
            )}

            <button
              type="submit"
              className="btn btn-primary"
              style={{ width: "100%", justifyContent: "center" }}
              disabled={submitting}
            >
              <SignIn size={16} />
              {submitting ? "Signing in..." : "Sign In"}
              {!submitting && <ArrowRight size={16} />}
            </button>

            {submitting && (
              <div style={{ marginTop: 12 }}>
                <FloatingDotsLoader inline label="Verifying credentials..." />
              </div>
            )}
          </form>
        </section>
      </div>
    </div>
  );
}
