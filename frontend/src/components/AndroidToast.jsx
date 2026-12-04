import React, { useEffect, useRef, useState } from "react";
import { CheckCircle, WarningCircle, X, XCircle } from "@phosphor-icons/react";

/**
 * Shared Android-style floating side notification toast that slides in from the right
 * and automatically disappears after a short duration.
 */
export default function AndroidToast({ banner, onClear }) {
  const [closing, setClosing] = useState(false);
  const closeTimerRef = useRef(null);
  const onClearRef = useRef(onClear);
  onClearRef.current = onClear;

  const hasErrorsList = Array.isArray(banner?.errors) && banner.errors.length > 0;
  const durationMs = hasErrorsList ? 6000 : 4000;

  useEffect(() => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (!banner) return undefined;

    setClosing(false);
    const fadeTimer = setTimeout(() => {
      setClosing(true);
    }, Math.max(400, durationMs - 300));
    const clearTimer = setTimeout(() => {
      setClosing(false);
      onClearRef.current?.();
    }, durationMs);

    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(clearTimer);
    };
  }, [banner, durationMs]);

  if (!banner) return null;

  const variant =
    banner.type === "error" ? "error" : banner.type === "warning" ? "warning" : "success";
  const title =
    banner.title ||
    (variant === "error"
      ? "Action Failed"
      : variant === "warning"
      ? "Notice"
      : "Completed");

  function handleDismiss() {
    setClosing(true);
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    closeTimerRef.current = setTimeout(() => {
      setClosing(false);
      closeTimerRef.current = null;
      onClearRef.current?.();
    }, 240);
  }

  return (
    <div className="toast-stack" role="status" aria-live="polite">
      <div className={`android-toast toast-${variant}${closing ? " closing" : ""}`}>
        <div className="android-toast-icon" aria-hidden="true">
          {variant === "error" ? (
            <XCircle size={20} weight="fill" />
          ) : variant === "warning" ? (
            <WarningCircle size={20} weight="fill" />
          ) : (
            <CheckCircle size={20} weight="fill" />
          )}
        </div>
        <div className="android-toast-body">
          <div className="android-toast-title">{title}</div>
          <div className="android-toast-text">{banner.text}</div>
          {hasErrorsList && (
            <ul className="android-toast-errors">
              {banner.errors.map((errMsg, idx) => (
                <li key={idx}>{errMsg}</li>
              ))}
            </ul>
          )}
        </div>
        <button
          type="button"
          className="android-toast-close"
          aria-label="Dismiss notification"
          onClick={handleDismiss}
        >
          <X size={16} />
        </button>
        <div
          className="android-toast-progress"
          style={{ animationDuration: `${Math.max(1000, durationMs - 200)}ms` }}
          aria-hidden="true"
        />
      </div>
    </div>
  );
}
