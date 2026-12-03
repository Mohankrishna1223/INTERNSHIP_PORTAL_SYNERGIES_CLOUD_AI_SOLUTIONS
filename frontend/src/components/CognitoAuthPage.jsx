import React, { useState } from "react";
import {
  ArrowRight,
  CheckCircle,
  EnvelopeSimple,
  Eye,
  EyeSlash,
  Key,
  Lock,
  ShieldCheck,
  SignIn,
  UserPlus,
} from "@phosphor-icons/react";
import { portalApi } from "../api";
import { FloatingDotsLoader } from "./LoadingStates";

export default function CognitoAuthPage({ onLoginSuccess, onOpenPrototypeLogin }) {
  const [mode, setMode] = useState("signin"); // "signin" | "signup" | "confirm"
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [mobileNumber, setMobileNumber] = useState("");
  const [password, setPassword] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [infoMessage, setInfoMessage] = useState("");

  async function handleSignIn(e) {
    e.preventDefault();
    setError("");
    setInfoMessage("");
    setBusy(true);
    try {
      const res = await portalApi.cognitoLogin(email.trim(), password);
      onLoginSuccess(res);
    } catch (err) {
      setError(err.message || "Unable to sign in with AWS Cognito.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSignUp(e) {
    e.preventDefault();
    setError("");
    setInfoMessage("");
    setBusy(true);
    try {
      const res = await portalApi.cognitoSignup({
        name: name.trim(),
        email: email.trim(),
        mobile_number: mobileNumber.trim(),
        password,
      });
      setInfoMessage(
        res.message ||
          "Verification OTP sent to your email. Enter the code below to verify your email address."
      );
      setMode("confirm");
    } catch (err) {
      setError(err.message || "Unable to register account in AWS Cognito.");
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmOtp(e) {
    e.preventDefault();
    setError("");
    setInfoMessage("");
    setBusy(true);
    try {
      const res = await portalApi.cognitoConfirm({
        email: email.trim(),
        code: otpCode.trim(),
      });
      setInfoMessage(
        res.message ||
          "Email verified! An Approval Reviewer must approve your portal access before you can enroll in internships."
      );
      setOtpCode("");
      setMode("signin");
    } catch (err) {
      setError(err.message || "Verification code check failed.");
    } finally {
      setBusy(false);
    }
  }

  async function handleResendOtp() {
    if (!email.trim() || busy) return;
    setError("");
    setInfoMessage("");
    setBusy(true);
    try {
      await portalApi.cognitoResendCode(email.trim());
      setInfoMessage(`A fresh AWS Cognito verification OTP was sent to ${email.trim()}.`);
    } catch (err) {
      setError(err.message || "Failed to resend confirmation code.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-shell">
      <div className="login-grid">
        <section className="hero-banner login-hero" aria-label="AWS Cognito verification flow">
          <div className="hero-watermark" aria-hidden="true">
            <img src="/logo.png" alt="" className="hero-watermark-img" />
          </div>
          <div className="hero-content">
            <div className="hero-eyebrow">
              <ShieldCheck size={12} /> AWS Cognito Verified Portal
            </div>
            <h1 className="hero-title">
              Verify Email &
              <br />
              Unlock Portal Access
            </h1>
            <p className="hero-sub">
              Every learner must create an account, validate their email via AWS Cognito OTP, and receive Reviewer approval on the Approvals portal before enrolling in internships.
            </p>

            <div className="login-role-list">
              <div className="login-role-card" style={{ cursor: "default" }}>
                <div className="row-between" style={{ marginBottom: 4 }}>
                  <span className="row-gap body-4">
                    <UserPlus size={16} /> 1. Sign Up in Cognito
                  </span>
                  <span className="badge badge-info">Step 1</span>
                </div>
                <div className="caption-2 muted">
                  Register with your full name, valid email address, and a strong password.
                </div>
              </div>

              <div className="login-role-card" style={{ cursor: "default" }}>
                <div className="row-between" style={{ marginBottom: 4 }}>
                  <span className="row-gap body-4">
                    <EnvelopeSimple size={16} /> 2. Email OTP Validation
                  </span>
                  <span className="badge badge-info">Step 2</span>
                </div>
                <div className="caption-2 muted">
                  Confirm the 6-digit AWS Cognito verification code sent to your inbox.
                </div>
              </div>

              <div className="login-role-card" style={{ cursor: "default" }}>
                <div className="row-between" style={{ marginBottom: 4 }}>
                  <span className="row-gap body-4">
                    <Lock size={16} /> 3. Reviewer Portal Approval
                  </span>
                  <span className="badge badge-ready_to_publish">Step 3</span>
                </div>
                <div className="caption-2 muted">
                  Internship applications stay locked until an Approval Reviewer activates your portal access.
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="card login-card" aria-label="Cognito authentication form">
          <div style={{ marginBottom: 24 }}>
            <div className="row-between" style={{ marginBottom: 12, gap: 8, flexWrap: "wrap" }}>
              <span className="badge badge-info">AWS Cognito Auth</span>
              <div className="student-tabs">
                <button
                  type="button"
                  className={`student-tab ${mode === "signin" ? "active" : ""}`}
                  onClick={() => {
                    setMode("signin");
                    setError("");
                  }}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  className={`student-tab ${mode === "signup" ? "active" : ""}`}
                  onClick={() => {
                    setMode("signup");
                    setError("");
                  }}
                >
                  Sign Up
                </button>
                <button
                  type="button"
                  className={`student-tab ${mode === "confirm" ? "active" : ""}`}
                  onClick={() => {
                    setMode("confirm");
                    setError("");
                  }}
                >
                  Verify OTP
                </button>
              </div>
            </div>

            <h2 className="heading-5" style={{ marginBottom: 8 }}>
              {mode === "signup"
                ? "Create your Cognito account"
                : mode === "confirm"
                ? "Verify your email address"
                : "Sign in with AWS Cognito"}
            </h2>
            <p className="body-6 muted" style={{ margin: 0 }}>
              {mode === "signup"
                ? "Cognito will email a verification code to validate your email."
                : mode === "confirm"
                ? "Enter your email and the verification OTP code sent by AWS Cognito."
                : "Sign in with your verified Cognito email and password to check portal access or open courses."}
            </p>
          </div>

          {infoMessage && (
            <div className="alert alert-success" style={{ marginBottom: 16 }}>
              <CheckCircle size={16} style={{ verticalAlign: "middle", marginRight: 8 }} />
              {infoMessage}
            </div>
          )}

          {error && (
            <div className="alert alert-error" role="alert" style={{ marginBottom: 16 }}>
              {error}
            </div>
          )}

          {mode === "signin" && (
            <form onSubmit={handleSignIn}>
              <div className="field">
                <label htmlFor="cognito-signin-email">Verified Email</label>
                <input
                  id="cognito-signin-email"
                  type="email"
                  className="input"
                  placeholder="you@domain.com"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>

              <div className="field">
                <label htmlFor="cognito-signin-password">Password</label>
                <div style={{ position: "relative" }}>
                  <input
                    id="cognito-signin-password"
                    type={showPassword ? "text" : "password"}
                    className="input"
                    style={{ width: "100%", paddingRight: 40 }}
                    placeholder="Enter Cognito password"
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

              <button
                type="submit"
                className="btn btn-primary"
                style={{ width: "100%", justifyContent: "center" }}
                disabled={busy}
              >
                <SignIn size={16} />
                {busy ? "Signing in..." : "Sign In with Cognito"}
                {!busy && <ArrowRight size={16} />}
              </button>
            </form>
          )}

          {mode === "signup" && (
            <form onSubmit={handleSignUp}>
              <div className="field">
                <label htmlFor="cognito-signup-name">Full Name</label>
                <input
                  id="cognito-signup-name"
                  className="input"
                  placeholder="Enter your full name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  required
                />
              </div>

              <div className="field">
                <label htmlFor="cognito-signup-email">Email Address</label>
                <input
                  id="cognito-signup-email"
                  type="email"
                  className="input"
                  placeholder="you@domain.com"
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>

              <div className="field">
                <label htmlFor="cognito-signup-mobile">Mobile Number (with country code)</label>
                <input
                  id="cognito-signup-mobile"
                  type="tel"
                  className="input"
                  placeholder="+919876543210"
                  autoComplete="tel"
                  value={mobileNumber}
                  onChange={(e) => setMobileNumber(e.target.value)}
                  required
                />
              </div>

              <div className="field">
                <label htmlFor="cognito-signup-password">Password (min 8 chars, mixed case, number & symbol)</label>
                <div style={{ position: "relative" }}>
                  <input
                    id="cognito-signup-password"
                    type={showPassword ? "text" : "password"}
                    className="input"
                    style={{ width: "100%", paddingRight: 40 }}
                    placeholder="Create a strong password"
                    autoComplete="new-password"
                    minLength={8}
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

              <button
                type="submit"
                className="btn btn-primary"
                style={{ width: "100%", justifyContent: "center" }}
                disabled={busy}
              >
                <UserPlus size={16} />
                {busy ? "Sending Verification Email..." : "Create Account & Send OTP"}
              </button>
            </form>
          )}

          {mode === "confirm" && (
            <form onSubmit={handleConfirmOtp}>
              <div className="field">
                <label htmlFor="cognito-confirm-email">Email Address</label>
                <input
                  id="cognito-confirm-email"
                  type="email"
                  className="input"
                  placeholder="you@domain.com"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </div>

              <div className="field">
                <label htmlFor="cognito-confirm-code">6-Digit Email Verification Code</label>
                <input
                  id="cognito-confirm-code"
                  className="input"
                  placeholder="123456"
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value)}
                  required
                />
              </div>

              <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                <button
                  type="submit"
                  className="btn btn-primary"
                  style={{ width: "100%", justifyContent: "center" }}
                  disabled={busy}
                >
                  <Key size={16} />
                  {busy ? "Verifying Code..." : "Confirm Email Code"}
                </button>
                <button
                  type="button"
                  className="btn btn-outline"
                  style={{ width: "100%", justifyContent: "center" }}
                  onClick={handleResendOtp}
                  disabled={busy || !email.trim()}
                >
                  Resend Verification Code
                </button>
              </div>
            </form>
          )}

          {busy && (
            <div style={{ marginTop: 12 }}>
              <FloatingDotsLoader inline label="Communicating with AWS Cognito..." />
            </div>
          )}

          {onOpenPrototypeLogin && (
            <div
              style={{
                marginTop: 24,
                paddingTop: 16,
                borderTop: "1px solid var(--border)",
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: 8,
                flexWrap: "wrap",
              }}
            >
              <span className="caption-2 muted">Prototype demo & reviewer/tutor accounts:</span>
              <button type="button" className="btn btn-outline" onClick={onOpenPrototypeLogin}>
                Open Prototype Login
              </button>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
