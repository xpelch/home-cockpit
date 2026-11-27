import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { CockpitClient } from "../api/client";
import { ticketStageTooltip } from "../domain/badgeTooltips";
import { stageStampTone } from "../domain/filters";
import {
  fileBasename,
  isMarkdownPath,
  prioritizeTicketFiles,
} from "../domain/ticketFiles";
import type { AsyncState, FilePreview, Handoff, Note, Ticket } from "../domain/types";
import { MarkdownPreview } from "./MarkdownPreview";
import { Tooltip } from "./Tooltip";

export type DrawerSelection =
  | { readonly kind: "ticket"; readonly ticket: Ticket }
  | { readonly kind: "handoff"; readonly handoff: Handoff }
  | { readonly kind: "note"; readonly note: Note };

interface DetailDrawerProps {
  readonly selection: DrawerSelection | null;
  readonly client: CockpitClient;
  readonly onClose: () => void;
  readonly onOpenEditor: (targetPath: string) => void;
  readonly onCopyText: (text: string, message: string) => void;
  readonly onArchiveItem: (kind: "ticket" | "handoff", itemId: string) => void;
}

const maxVisibleTabs = 4;

function defaultFileForSelection(selection: DrawerSelection): string | null {
  switch (selection.kind) {
    case "ticket":
      return prioritizeTicketFiles(selection.ticket.files)[0] ?? null;
    case "handoff":
      return selection.handoff.relativePath;
    case "note":
      return selection.note.relativePath;
  }
}

export function DetailDrawer({
  selection,
  client,
  onClose,
  onOpenEditor,
  onCopyText,
  onArchiveItem,
}: DetailDrawerProps): ReactNode {
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [previewState, setPreviewState] = useState<AsyncState<FilePreview>>({
    status: "loading",
  });
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!selection) {
      setSelectedFile(null);
      if (returnFocusRef.current) {
        returnFocusRef.current.focus();
        returnFocusRef.current = null;
      }
      return;
    }
    if (!returnFocusRef.current && document.activeElement instanceof HTMLElement) {
      returnFocusRef.current = document.activeElement;
    }
    setSelectedFile(defaultFileForSelection(selection));
    closeButtonRef.current?.focus();
  }, [selection]);

  useEffect(() => {
    if (!selection) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [selection, onClose]);

  useEffect(() => {
    if (!selection || !selectedFile) {
      return;
    }
    let cancelled = false;
    setPreviewState({ status: "loading" });

    client
      .fetchFilePreview(selectedFile)
      .then((preview) => {
        if (!cancelled) {
          setPreviewState({ status: "success", data: preview });
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          const message = error instanceof Error ? error.message : "Failed to load file";
          setPreviewState({ status: "error", message });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [selection, selectedFile, client]);

  const orderedFiles: readonly string[] = useMemo(() => {
    if (!selection) {
      return [];
    }
    if (selection.kind === "ticket") {
      return prioritizeTicketFiles(selection.ticket.files);
    }
    if (selection.kind === "handoff") {
      return [selection.handoff.relativePath];
    }
    return [selection.note.relativePath];
  }, [selection]);

  const primaryTabs = useMemo(() => {
    const slice = orderedFiles.slice(0, maxVisibleTabs);
    if (selectedFile && !slice.includes(selectedFile) && orderedFiles.includes(selectedFile)) {
      return [...slice.slice(0, maxVisibleTabs - 1), selectedFile];
    }
    return slice;
  }, [orderedFiles, selectedFile]);

  if (!selection) {
    return null;
  }

  const headerTitle =
    selection.kind === "ticket"
      ? selection.ticket.title
      : selection.kind === "handoff"
        ? selection.handoff.title
        : selection.note.title;

  const headerKey =
    selection.kind === "ticket"
      ? selection.ticket.key
      : selection.kind === "handoff"
        ? selection.handoff.filename
        : selection.note.filename;

  const editorTarget =
    selection.kind === "ticket"
      ? selection.ticket.relativeDir
      : selection.kind === "handoff"
        ? selection.handoff.relativePath
        : selection.note.relativePath;

  const prUrl =
    selection.kind === "ticket"
      ? (selection.ticket.matchedPr?.url ?? selection.ticket.prUrl)
      : undefined;

  return (
    <>
      <div className="drawer-backdrop" onClick={onClose} aria-hidden="true" />
      <aside
        className="drawer-panel"
        role="dialog"
        aria-modal="true"
        aria-label={headerTitle}
      >
        <div className="drawer-header">
          <div>
            <div className="ledger-row-meta">
              <span className="code-chip">{headerKey}</span>
              {selection.kind === "ticket" ? (
                <Tooltip content={ticketStageTooltip(selection.ticket.stage)}>
                  <span className={`stamp stamp-${stageStampTone(selection.ticket.stage)}`}>
                    {selection.ticket.stageLabel}
                  </span>
                </Tooltip>
              ) : null}
            </div>
            <h2 className="ledger-row-title" style={{ fontSize: "1.2rem", marginTop: "6px" }}>
              {headerTitle}
            </h2>
          </div>
          <button ref={closeButtonRef} type="button" className="btn" onClick={onClose}>
            Close
          </button>
        </div>

        <div className="drawer-actions">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onOpenEditor(editorTarget)}
          >
            Open in VS Code
          </button>
          {selection.kind === "ticket" ? (
            <button
              type="button"
              className="btn"
              onClick={() =>
                onCopyText(
                  selection.ticket.resumePrompt,
                  `Copied resume prompt for ${selection.ticket.key}`,
                )
              }
            >
              Copy resume prompt
            </button>
          ) : null}
          {selection.kind === "handoff" && previewState.status === "success" ? (
            <button
              type="button"
              className="btn"
              onClick={() =>
                onCopyText(
                  previewState.data.content,
                  `Copied ${selection.handoff.filename}`,
                )
              }
            >
              Copy handoff
            </button>
          ) : null}
          {prUrl ? (
            <a href={prUrl} target="_blank" rel="noreferrer" className="btn">
              Open PR
            </a>
          ) : null}
          {selection.kind === "ticket" || selection.kind === "handoff" ? (
            <button
              type="button"
              className="btn btn-danger"
              style={{ marginLeft: "auto" }}
              onClick={() => {
                onArchiveItem(
                  selection.kind,
                  selection.kind === "ticket"
                    ? selection.ticket.key
                    : selection.handoff.filename,
                );
                onClose();
              }}
            >
              Archive
            </button>
          ) : null}
        </div>

        {orderedFiles.length > 0 ? (
          <div className="drawer-file-bar">
            <div className="drawer-file-tabs" role="tablist" aria-label="Files">
              {primaryTabs.map((filePath) => (
                <button
                  key={filePath}
                  type="button"
                  role="tab"
                  aria-selected={selectedFile === filePath}
                  className="nav-tab"
                  style={{ fontFamily: "var(--font-mono)", textTransform: "none" }}
                  onClick={() => setSelectedFile(filePath)}
                >
                  {fileBasename(filePath)}
                </button>
              ))}
            </div>
            {orderedFiles.length > maxVisibleTabs ? (
              <select
                aria-label="All ticket files"
                className="input-control drawer-file-select"
                value={selectedFile ?? orderedFiles[0] ?? ""}
                onChange={(event) => setSelectedFile(event.target.value)}
              >
                {orderedFiles.map((filePath, index) => (
                  <option key={filePath} value={filePath}>
                    {index + 1}/{orderedFiles.length} · {fileBasename(filePath)}
                  </option>
                ))}
              </select>
            ) : null}
          </div>
        ) : null}

        <div className="drawer-body">
          {!selectedFile ? (
            <p className="ledger-row-note">No readable files in this ticket folder.</p>
          ) : previewState.status === "loading" ? (
            <p className="ledger-row-note">Loading preview...</p>
          ) : previewState.status === "error" ? (
            <p className="ledger-row-note" style={{ color: "var(--hold)" }}>
              {previewState.message}
            </p>
          ) : (
            <>
              {isMarkdownPath(selectedFile) ? (
                <MarkdownPreview content={previewState.data.content} />
              ) : (
                <pre className="code-preview">
                  <code>{previewState.data.content}</code>
                </pre>
              )}
              {previewState.data.truncated ? (
                <p className="notice-banner">Preview truncated at 512 KiB.</p>
              ) : null}
            </>
          )}
        </div>
      </aside>
    </>
  );
}
