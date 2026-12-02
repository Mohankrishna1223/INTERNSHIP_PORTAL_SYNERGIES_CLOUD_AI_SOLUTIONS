import React from "react";
import { CheckCircle, FileText, Lock, PlayCircle, RocketLaunch, X } from "@phosphor-icons/react";

export default function LessonPreviewModal({ lesson, onClose, onMarkReady, onPublish, busy }) {
  if (!lesson) return null;

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true">
      <div className="modal-panel">
        <div className="row-between" style={{ marginBottom: 16 }}>
          <div>
            <span className="badge badge-purple">Student Preview Mode</span>
            <h2 className="heading-5" style={{ marginTop: 8, marginBottom: 4 }}>{lesson.title}</h2>
            <p className="muted" style={{ margin: 0 }}>
              Draft Version v{lesson.current_draft_version} · Status: {lesson.status}
            </p>
          </div>
          <button type="button" className="btn btn-outline" onClick={onClose}>
            <X size={16} /> Close
          </button>
        </div>

        <div className="card" style={{ background: "var(--surface-alt)", marginBottom: 16 }}>
          <h4 className="title-3" style={{ marginBottom: 8 }}>Learning Objectives & Lesson Description</h4>
          <p className="body-6" style={{ margin: 0 }}>{lesson.description || "No description added yet."}</p>
        </div>

        <div className="card" style={{ marginBottom: 16 }}>
          <div className="row-gap" style={{ marginBottom: 8 }}>
            <PlayCircle size={18} color="var(--brand)" />
            <strong className="title-3">Training Video</strong>
          </div>
          {lesson.video?.s3_key ? (
            <div>
              <p className="body-6" style={{ margin: "4px 0" }}>
                <strong>{lesson.video.title}</strong> ·{" "}
                <span className="muted">{lesson.video.file_name || lesson.video.s3_key}</span>
              </p>
              {lesson.video.playback_url ? (
                <video
                  key={lesson.video.playback_url}
                  controls
                  preload="metadata"
                  style={{ width: "100%", borderRadius: 8, maxHeight: 320, background: "#000" }}
                  src={lesson.video.playback_url}
                />
              ) : (
                <div className="alert alert-warning">
                  S3 key recorded ({lesson.video.s3_key}). Configure CloudFront and S3 credentials to stream playback.
                </div>
              )}
            </div>
          ) : (
            <div className="alert alert-error">No MP4 training video uploaded yet.</div>
          )}
        </div>

        <div className="grid-2" style={{ marginBottom: 16 }}>
          <div className="card">
            <div className="row-gap" style={{ marginBottom: 8 }}>
              <FileText size={18} color="var(--brand)" />
              <strong className="title-3">Learning Materials ({lesson.materials?.length || 0})</strong>
            </div>
            {lesson.materials?.length ? (
              <ul style={{ margin: 0, paddingLeft: 16 }}>
                {lesson.materials.map((m) => (
                  <li key={m.material_id} className="body-6" style={{ marginBottom: 4 }}>
                    <strong>[{m.material_type}]</strong> {m.title} ({m.file_name})
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted" style={{ margin: 0 }}>
                No supplementary PDFs, notes, or code examples attached.
              </p>
            )}
          </div>

          <div className="card">
            <strong className="title-3">Assignment Configuration</strong>
            {lesson.assignment ? (
              <div className="body-6" style={{ marginTop: 8 }}>
                <p style={{ margin: "0 0 4px" }}>
                  <strong>{lesson.assignment.title}</strong>
                </p>
                <p className="muted" style={{ margin: "0 0 8px" }}>
                  {lesson.assignment.instructions}
                </p>
                <p style={{ margin: 0 }}>
                  Formats: <strong>{lesson.assignment.submission_formats?.join(", ")}</strong>
                </p>
                <p style={{ margin: "4px 0 0" }}>
                  Deadline: <strong>{lesson.assignment.due_at}</strong>
                </p>
              </div>
            ) : (
              <div className="alert alert-error" style={{ marginTop: 8 }}>
                No assignment configured yet before publishing.
              </div>
            )}
          </div>
        </div>

        <div className="row-between" style={{ paddingTop: 12, borderTop: "1px solid var(--border)" }}>
          <span className="muted">
            {lesson.publish_approved
              ? "Approved for publishing. Click Publish to make live in the Student Portal."
              : "Publish stays locked until approved on the Approvals page."}
          </span>
          <div className="row-gap">
            <button type="button" className="btn btn-warning" onClick={onMarkReady} disabled={busy}>
              <CheckCircle size={16} /> Mark Ready to Publish
            </button>
            <button
              type="button"
              className="btn btn-success"
              onClick={onPublish}
              disabled={busy || !lesson.publish_approved}
              title={
                lesson.publish_approved
                  ? "Publish lesson to Student Portal"
                  : "Locked until approved on Approvals"
              }
            >
              {lesson.publish_approved ? <RocketLaunch size={16} /> : <Lock size={16} />} Publish to Student Portal
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
