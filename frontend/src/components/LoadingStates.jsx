import React from "react";

export function CircularProgressOverlay({
  title = "Processing...",
  subtitle = "Please wait while we finish your request.",
  percent = 0,
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(percent)));
  const radius = 46;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - (clamped / 100) * circumference;

  return (
    <div
      className="circular-loading-backdrop"
      role="status"
      aria-live="polite"
      aria-busy="true"
    >
      <div className="circular-loading-card" style={{ minWidth: 290 }}>
        <div className="circular-progress-wrap">
          <svg className="circular-progress-svg" viewBox="0 0 112 112" aria-hidden="true">
            <circle className="circular-progress-track" cx="56" cy="56" r={radius} />
            <circle
              className="circular-progress-bar"
              cx="56"
              cy="56"
              r={radius}
              strokeDasharray={circumference}
              strokeDashoffset={offset}
            />
          </svg>
          <span className="circular-progress-value">{clamped}%</span>
        </div>
        <div className="title-3">{title}</div>
        <div className="caption-2 muted">{subtitle}</div>
        <div className="progress-bar-track" style={{ width: "100%" }}>
          <div className="progress-bar-fill" style={{ width: `${clamped}%` }} />
        </div>
      </div>
    </div>
  );
}

export function FloatingDotsLoader({ label = "Loading...", fullPage = false, inline = false }) {
  const dots = (
    <span className="floating-dots" aria-hidden="true">
      <span className="floating-dot" />
      <span className="floating-dot" />
      <span className="floating-dot" />
      <span className="floating-dot" />
    </span>
  );

  if (inline) {
    return (
      <div className="floating-dots-inline" role="status" aria-live="polite">
        {dots}
        <span>{label}</span>
      </div>
    );
  }

  if (fullPage) {
    return (
      <div className="floating-dots-page" role="status" aria-live="polite">
        <div className="floating-dots-card">
          <img
            src="/logo.png"
            alt="Synergy Cloud AI Solutions"
            style={{ height: 56, width: "auto", objectFit: "contain" }}
          />
          {dots}
          <div className="body-1">{label}</div>
          <div className="caption-2 muted">Syncing courses, lessons, and permissions...</div>
        </div>
      </div>
    );
  }

  return (
    <div className="card" role="status" aria-live="polite" style={{ display: "grid", placeItems: "center", padding: 32 }}>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 12 }}>
        {dots}
        <strong className="body-4">{label}</strong>
      </div>
    </div>
  );
}

export function TutorDashboardSkeleton({ variant = "overview" }) {
  if (variant === "progress") {
    return (
      <div className="grid-2" aria-busy="true">
        <div className="card">
          <div className="skeleton skeleton-title" />
          {[1, 2, 3].map((i) => (
            <div key={i} className="skeleton skeleton-line" style={{ width: `${95 - i * 10}%`, height: 18 }} />
          ))}
        </div>
        <div className="card">
          <div className="skeleton skeleton-title" />
          <div className="skeleton skeleton-box" style={{ marginBottom: 12 }} />
          <div className="skeleton skeleton-box" />
        </div>
      </div>
    );
  }

  if (variant === "curriculum") {
    return (
      <div className="grid-2" aria-busy="true">
        <div className="card">
          <div className="skeleton skeleton-title" />
          <div className="skeleton skeleton-line" style={{ width: "85%", height: 36 }} />
          <div className="skeleton skeleton-line" style={{ width: "70%", height: 36 }} />
          <div className="skeleton skeleton-line" style={{ width: "45%", height: 36 }} />
        </div>
        <div className="card">
          <div className="skeleton skeleton-title" />
          <div className="skeleton skeleton-box" style={{ marginBottom: 12 }} />
          <div className="skeleton skeleton-box" />
        </div>
      </div>
    );
  }

  return (
    <div aria-busy="true" style={{ display: "flex", flexDirection: "column", gap: 24 }}>
      <div className="stats-grid">
        {[1, 2, 3, 4, 5].map((i) => (
          <div key={i} className="stat-card">
            <div className="skeleton skeleton-line" style={{ width: "65%" }} />
            <div className="skeleton" style={{ width: 52, height: 30, marginTop: 8 }} />
          </div>
        ))}
      </div>
      <div className="card">
        <div className="skeleton skeleton-title" style={{ width: "36%" }} />
        <div className="grid-2">
          {[1, 2].map((i) => (
            <div key={i} className="card" style={{ background: "var(--surface-alt)" }}>
              <div className="row-between" style={{ marginBottom: 12 }}>
                <div className="skeleton skeleton-pill" />
                <div className="skeleton skeleton-line" style={{ width: 64, marginBottom: 0 }} />
              </div>
              <div className="skeleton skeleton-title" style={{ width: "75%" }} />
              <div className="skeleton skeleton-line" style={{ width: "92%" }} />
              <div className="skeleton skeleton-line" style={{ width: "60%" }} />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function StudentPortalSkeleton({ variant = "catalog" }) {
  if (variant === "learn") {
    return (
      <div aria-busy="true" style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <div className="card">
          <div className="skeleton skeleton-title" style={{ width: "42%" }} />
          <div className="skeleton skeleton-line" style={{ width: "70%" }} />
        </div>
        <div className="grid-2" style={{ gridTemplateColumns: "320px 1fr" }}>
          <div className="card">
            <div className="skeleton skeleton-title" style={{ width: "70%" }} />
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="skeleton skeleton-line" style={{ height: 38, width: "100%" }} />
            ))}
          </div>
          <div className="card">
            <div className="skeleton skeleton-pill" style={{ marginBottom: 12 }} />
            <div className="skeleton skeleton-title" style={{ width: "60%" }} />
            <div className="skeleton skeleton-box" style={{ height: 220, marginBottom: 12 }} />
            <div className="skeleton skeleton-line" style={{ width: "85%" }} />
            <div className="skeleton skeleton-line" style={{ width: "65%" }} />
          </div>
        </div>
      </div>
    );
  }

  if (variant === "progress") {
    return (
      <div className="card" aria-busy="true">
        <div className="skeleton skeleton-title" style={{ width: "38%" }} />
        {[1, 2, 3].map((i) => (
          <div key={i} className="skeleton skeleton-line" style={{ height: 22, width: `${96 - i * 8}%` }} />
        ))}
      </div>
    );
  }

  return (
    <div className="catalog-grid" aria-busy="true">
      {[1, 2, 3, 4, 5, 6].map((i) => (
        <div key={i} className="catalog-card">
          <div>
            <div className="row-between" style={{ marginBottom: 12 }}>
              <div className="skeleton skeleton-pill" />
              <div className="skeleton skeleton-pill" style={{ width: 105 }} />
            </div>
            <div className="skeleton skeleton-title" style={{ width: "80%" }} />
            <div className="skeleton skeleton-line" style={{ width: "95%" }} />
            <div className="skeleton skeleton-line" style={{ width: "70%" }} />
          </div>
          <div className="row-between">
            <div className="skeleton skeleton-line" style={{ width: 90, marginBottom: 0 }} />
            <div className="skeleton" style={{ width: 112, height: 32, borderRadius: 8 }} />
          </div>
        </div>
      ))}
    </div>
  );
}
