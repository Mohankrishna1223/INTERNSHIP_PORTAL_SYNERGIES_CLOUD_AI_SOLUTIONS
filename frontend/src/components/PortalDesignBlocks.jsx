import React, { useEffect, useRef, useState } from "react";
import { X } from "@phosphor-icons/react";

/**
 * Single-shot scroll reveal wrapper driven by IntersectionObserver (SKILL.md B7).
 */
export function RevealSection({ as: Tag = "section", className = "", children, ...props }) {
  const ref = useRef(null);
  const [visible, setVisible] = useState(() => {
    if (typeof window === "undefined") return true;
    return Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches);
  });

  useEffect(() => {
    if (visible) return;
    const node = ref.current;
    if (!node || typeof IntersectionObserver === "undefined") {
      setVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          observer.disconnect();
        }
      },
      { threshold: 0.08 }
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [visible]);

  return (
    <Tag
      ref={ref}
      className={`reveal-section ${visible ? "is-visible" : ""} ${className}`.trim()}
      {...props}
    >
      {children}
    </Tag>
  );
}

/**
 * Mandatory Tagline Reveal Section (SKILL.md B11).
 * Words transition individually in reading order as the section scrolls into view.
 */
export function TaglineRevealSection({
  kicker = "Built for focused cohorts",
  lines = ["Master cloud engineering", "one practical sprint at a time."],
  reducedMotion = false,
}) {
  const sectionRef = useRef(null);
  const wordsByLine = lines.map((line) => line.split(/\s+/).filter(Boolean));
  const totalWords = wordsByLine.reduce((sum, w) => sum + w.length, 0);

  const [litCount, setLitCount] = useState(() => {
    if (reducedMotion) return totalWords;
    if (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches) {
      return totalWords;
    }
    return 0;
  });

  useEffect(() => {
    if (
      reducedMotion ||
      (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches)
    ) {
      setLitCount(totalWords);
      return;
    }
    const el = sectionRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setLitCount(totalWords);
      return;
    }

    let rafId = null;
    let active = false;

    const updateWordsOnFrame = () => {
      if (!active || !sectionRef.current) return;
      const rect = sectionRef.current.getBoundingClientRect();
      const vh = window.innerHeight || 800;
      const ratio = Math.max(0, Math.min(1, (vh * 0.92 - rect.top) / Math.max(rect.height + vh * 0.25, 1)));
      const nextLit = Math.min(totalWords, Math.max(1, Math.ceil(ratio * totalWords)));
      setLitCount((prev) => Math.max(prev, nextLit));
    };

    const scheduleUpdate = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(updateWordsOnFrame);
    };

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        active = Boolean(entry?.isIntersecting);
        if (active) {
          scheduleUpdate();
        }
      },
      { threshold: [0, 0.2, 0.4, 0.6, 0.8, 1] }
    );

    observer.observe(el);
    window.addEventListener("scroll", scheduleUpdate, { passive: true });
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", scheduleUpdate);
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [totalWords, reducedMotion]);

  let wordCursor = 0;

  return (
    <section ref={sectionRef} className="tagline-reveal-section" aria-label="Portal promise">
      <div className="tagline-reveal-inner">
        <div className="caption-3" style={{ color: "var(--muted)", textTransform: "uppercase", marginBottom: 12 }}>
          {kicker}
        </div>
        <h2 className="heading-3">
          {wordsByLine.map((lineWords, li) => (
            <span key={li} style={{ display: "block" }}>
              {lineWords.map((word) => {
                const idx = wordCursor++;
                return (
                  <span key={idx} className={`tagline-reveal-word ${idx < litCount ? "lit" : ""}`}>
                    {word}
                  </span>
                );
              })}
            </span>
          ))}
        </h2>
      </div>
    </section>
  );
}

/**
 * Semantic portal footer with working Privacy Policy and Terms modals (SKILL.md B10).
 */
export function PortalFooter() {
  const [legalModal, setLegalModal] = useState(null); // "privacy" | "terms" | null

  return (
    <>
      <footer className="portal-footer">
        <div className="caption-2" style={{ color: "var(--muted)" }}>
          Synergy Cloud AI Solutions · Internship Learning Portal
        </div>
        <div className="row-gap">
          <button type="button" className="footer-link-btn" onClick={() => setLegalModal("privacy")}>
            Privacy Policy
          </button>
          <button type="button" className="footer-link-btn" onClick={() => setLegalModal("terms")}>
            Terms of Service
          </button>
        </div>
      </footer>

      {legalModal && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Legal notice">
          <div className="modal-panel" style={{ width: "min(520px, 100%)" }}>
            <div className="row-between" style={{ marginBottom: 16 }}>
              <h2 className="heading-5">
                {legalModal === "privacy" ? "Privacy Policy" : "Terms of Service"}
              </h2>
              <button type="button" className="btn btn-outline" onClick={() => setLegalModal(null)}>
                <X size={16} /> Close
              </button>
            </div>
            <p className="body-6" style={{ color: "var(--muted)", margin: 0 }}>
              {legalModal === "privacy"
                ? "Student applications, resume links, quiz attempts, and submitted assignments are stored privately within Synergy Cloud AI Solutions storage solely for internship evaluation and course progression."
                : "Course videos, learning materials, and lab assignments are provided for enrolled internship cohorts. Published lesson completion unlocks subsequent modules sequentially."}
            </p>
          </div>
        </div>
      )}
    </>
  );
}
