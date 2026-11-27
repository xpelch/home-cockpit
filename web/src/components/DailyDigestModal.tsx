import type { ReactNode } from "react";
import { buildDailyDigest } from "../domain/dailyDigest";
import type { RadarSnapshot, Snapshot, TelemetrySnapshot } from "../domain/types";
import { MarkdownPreview } from "./MarkdownPreview";

interface DailyDigestModalProps {
  readonly isOpen: boolean;
  readonly snapshot: Snapshot;
  readonly radar: RadarSnapshot | null;
  readonly telemetry: TelemetrySnapshot | null;
  readonly isSaving: boolean;
  readonly onClose: () => void;
  readonly onCopyMarkdown: (markdown: string) => void;
  readonly onSaveNote: (filename: string, content: string) => void;
}

export function DailyDigestModal({
  isOpen,
  snapshot,
  radar,
  telemetry,
  isSaving,
  onClose,
  onCopyMarkdown,
  onSaveNote,
}: DailyDigestModalProps): ReactNode {
  if (!isOpen) {
    return null;
  }

  const digest = buildDailyDigest({
    snapshot,
    radar,
    telemetry,
    nowIso: new Date().toISOString(),
  });

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isSaving) {
          onClose();
        }
      }}
    >
      <div
        className="modal-card digest-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="daily-digest-title"
      >
        <div className="modal-header">
          <div>
            <p className="section-heading" style={{ margin: 0 }}>
              notes/{digest.filename}
            </p>
            <h2 id="daily-digest-title" className="drawer-title">
              Daily Engineering Digest
            </h2>
          </div>
          <div className="ledger-row-actions">
            <button
              type="button"
              className="btn"
              onClick={() => onCopyMarkdown(digest.markdown)}
            >
              Copy Markdown
            </button>
            <button
              type="button"
              className="btn btn-primary"
              disabled={isSaving}
              onClick={() => onSaveNote(digest.filename, digest.markdown)}
            >
              {isSaving ? "Saving..." : "Save to notes/"}
            </button>
            <button
              type="button"
              className="btn"
              disabled={isSaving}
              onClick={onClose}
            >
              Close
            </button>
          </div>
        </div>

        <div className="digest-modal-body">
          <MarkdownPreview content={digest.markdown} />
        </div>
      </div>
    </div>
  );
}
