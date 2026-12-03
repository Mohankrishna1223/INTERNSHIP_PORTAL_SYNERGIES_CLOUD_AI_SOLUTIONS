import React, { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  CheckCircle,
  EnvelopeSimple,
  Eye,
  EyeSlash,
  Key,
  Lock,
  Shield,
  ShieldCheck,
  SignIn,
  UserPlus,
} from "@phosphor-icons/react";
import { portalApi } from "../api";
import { FloatingDotsLoader } from "./LoadingStates";

export default function CognitoAuthPage({ onLoginSuccess }) {
  const [mode, setMode] = useState("signin"); // "signin" | "signup" | "confirm" | "tutor_signin"
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [mobileNumber, setMobileNumber] = useState("");
  const [password, setPassword] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [infoMessage, setInfoMessage] = useState("");
  const [googleClientId, setGoogleClientId] = useState(() =>
    (import.meta.env.VITE_GOOGLE_CLIENT_ID || "").trim()
  );
  const [googleButtonRendered, setGoogleButtonRendered] = useState(false);
  const googleBtnRef = useRef(null);
  const onLoginSuccessRef = useRef(onLoginSuccess);
  onLoginSuccessRef.current = onLoginSuccess;

  useEffect(() => {
    let active = true;
    if (googleClientId) return undefined;
    portalApi
      .getGoogleConfig()
      .then((res) => {
        if (active && res?.client_id) {
          setGoogleClientId(String(res.client_id).trim());
        }
      })
      .catch(() => {
        // Ignore if Google OAuth config endpoint is unreachable
      });
    return () => {
      active = false;
    };
  }, [googleClientId]);

  useEffect(() => {
    if (!googleClientId || (mode !== "signin" && mode !== "tutor_signin")) {
      setGoogleButtonRendered(false);
      return undefined;
    }

    let cancelled = false;
    let attempts = 0;

    function initGoogleButton() {
      if (cancelled) return false;
      const gsi = window.google?.accounts?.id;
      const container = googleBtnRef.current;
      if (!gsi || !container) return false;

      container.innerHTML = "";
      gsi.initialize({
        client_id: googleClientId,
        callback: async (response) => {
          if (!response?.credential) return;
          setError("");
          setInfoMessage("");
          setBusy(true);
          try {
            const res = await portalApi.googleLogin(response.credential);
            onLoginSuccessRef.current(res);
          } catch (err) {
            setError(err.message || "Google sign-in failed.");
          } finally {
            setBusy(false);
          }
        },
      });
      gsi.renderButton(container, {
        theme: "outline",
        size: "large",
        shape: "pill",
        text: "continue_with",
        width: 340,
      });
      setGoogleButtonRendered(true);
      return true;
    }

    if (initGoogleButton()) {
      return undefined;
    }

    const timer = setInterval(() => {
      attempts += 1;
      if (initGoogleButton() || attempts >= 24) {
        clearInterval(timer);
      }
    }, 250);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [googleClientId, mode]);

  async function handleSignIn(e) {
    e.preventDefault();
    setError("");
    setInfoMessage("");
    setBusy(true);
    try {
      const res = await portalApi.cognitoLogin(email.trim(), password);
      onLoginSuccess(res);
    } catch (err) {
      setError(err.message || "Unable to sign in. Check your email and password.");
    } finally {
      setBusy(false);
    }
  }

  async function handleTutorSignIn(e) {
    e.preventDefault();
    setError("");
    setInfoMessage("");
    setBusy(true);
    try {
      const res = await portalApi.cognitoTutorLogin(email.trim(), password);
      onLoginSuccess(res);
    } catch (err) {
      const msg = err.message || "Unable to sign in to Tutor Studio.";
      setError(msg);
      if (err.status === 403 && msg.toLowerCase().includes("not verified")) {
        setInfoMessage("Enter the verification OTP sent to your Tutor email under Verify OTP.");
      }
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
      setError(err.message || "Unable to register your account.");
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
      setInfoMessage(`A fresh email verification OTP was sent to ${email.trim()}.`);
    } catch (err) {
      setError(err.message || "Failed to resend confirmation code.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-shell">
      <div className="login-grid">
        <section className="hero-banner login-hero" aria-label="Portal account verification flow">
          <div className="hero-watermark" aria-hidden="true">
            <img src="/logo.png" alt="" className="hero-watermark-img" />
          </div>
          <div className="hero-content">
            <div className="hero-eyebrow">
              <ShieldCheck size={12} /> Verified Learning Portal
            </div>
            <h1 className="hero-title">
              Verify Email &
              <br />
              Unlock Portal Access
            </h1>
            <p className="hero-sub">
              Every learner must create an account, validate their email via OTP, and receive Reviewer approval on the Approvals portal before enrolling in internships.
            </p>

            <div className="login-role-list">
              <div className="login-role-card" style={{ cursor: "default" }}>
                <div className="row-between" style={{ marginBottom: 4 }}>
                  <span className="row-gap body-4">
                    <UserPlus size={16} /> 1. Create Portal Account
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
                  Confirm the 6-digit verification code sent to your inbox.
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

        <section className="card login-card" aria-label="Portal authentication form">
          <div style={{ marginBottom: 24 }}>
            <div className="row-between" style={{ marginBottom: 12, gap: 8, flexWrap: "wrap" }}>
              <span className="badge badge-info">Portal Account Auth</span>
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
                <button
                  type="button"
                  className={`student-tab ${mode === "tutor_signin" ? "active" : ""}`}
                  onClick={() => {
                    setMode("tutor_signin");
                    setError("");
                  }}
                >
                  <Shield size={14} /> Tutor Login
                </button>
              </div>
            </div>

            <h2 className="heading-5" style={{ marginBottom: 8 }}>
              {mode === "signup"
                ? "Create your portal account"
                : mode === "confirm"
                ? "Verify your email address"
                : mode === "tutor_signin"
                ? "Tutor Studio Sign In"
                : "Sign in to your account"}
            </h2>
            <p className="body-6 muted" style={{ margin: 0 }}>
              {mode === "signup"
                ? "We will email a verification code to validate your email."
                : mode === "confirm"
                ? "Enter your email and the verification OTP code sent to your inbox."
                : mode === "tutor_signin"
                ? "Sign in with the Tutor email ID and password configured for you on the Approvals portal."
                : "Sign in with your verified Cognito email and password for Learner or Approval Reviewer access."}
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

          {(mode === "signin" || mode === "tutor_signin") && (
            <form onSubmit={mode === "tutor_signin" ? handleTutorSignIn : handleSignIn}>
              <div className="field">
                <label htmlFor="cognito-signin-email">
                  {mode === "tutor_signin" ? "Tutor Login Email" : "Verified Email"}
                </label>
                <input
                  id="cognito-signin-email"
                  type="email"
                  className="input"
                  placeholder={mode === "tutor_signin" ? "tutor@synergiescloud.ai" : "you@domain.com"}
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
                    placeholder="Enter your password"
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
                {busy
                  ? "Signing in..."
                  : mode === "tutor_signin"
                  ? "Sign In to Tutor Studio"
                  : "Sign In"}
                {!busy && <ArrowRight size={16} />}
              </button>

              <div style={{ margin: "16px 0", display: "flex", alignItems: "center", gap: 12 }}>
                <div style={{ flex: 1, height: 1, background: "var(--border)" }} />
                <span className="caption-2 muted">OR</span>
                <div style={{ flex: 1, height: 1, background: "var(--border)" }} />
              </div>

              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
                <div
                  ref={googleBtnRef}
                  style={{
                    display: googleClientId && googleButtonRendered ? "flex" : "none",
                    justifyContent: "center",
                    width: "100%",
                  }}
                />
                {(!googleClientId || !googleButtonRendered) && (
                  <button
                    type="button"
                    className="btn btn-outline"
                    style={{ width: "100%", justifyContent: "center" }}
                    disabled={busy}
                    onClick={() => {
                      if (!googleClientId) {
                        setError(
                          "Google OAuth is not configured yet. Set GOOGLE_CLIENT_ID in environment variables."
                        );
                        return;
                      }
                      if (window.google?.accounts?.id) {
                        window.google.accounts.id.prompt();
                      } else {
                        setError("Google Sign-In script is still loading. Please retry in a moment.");
                      }
                    }}
                  >
                    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        fill="#4285F4"
                        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                      />
                      <path
                        fill="#34A853"
                        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                      />
                      <path
                        fill="#FBBC05"
                        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                      />
                      <path
                        fill="#EA4335"
                        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                      />
                    </svg>
                    Continue with Google
                  </button>
                )}
              </div>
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
              <FloatingDotsLoader inline label="Verifying your account..." />
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
