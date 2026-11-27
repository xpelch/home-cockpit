import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { CockpitClient } from "../api/client";
import type {
  AsyncState,
  FileDiffPreview,
  WorkingTreeInspection,
} from "../domain/types";
import { DiffViewer } from "./DiffViewer";

export interface GitInspectTarget {
  readonly label: string;
  readonly path: string;
  readonly baseBranch?: string;
}

interface GitInspectDrawerProps {
  readonly target: GitInspectTarget | null;
  readonly client: CockpitClient;
  readonly onClose: () => void;
  readonly onOpenEditor: (targetPath: string) => void;
}

export function GitInspectDrawer({
  target,
  client,
  onClose,
  onOpenEditor,
}: GitInspectDrawerProps): ReactNode {
  const [inspectState, setInspectState] = useState<AsyncState<WorkingTreeInspection>>({
    status: "loading",
  });
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [fileDiffState, setFileDiffState] = useState<AsyncState<FileDiffPreview> | null>(
    null,
  );
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const returnFocusRef = useRef<HTMLElement | null>(null);

  const loadInspection = useCallback(
    (activeTarget: GitInspectTarget): void => {
      setInspectState({ status: "loading" });
      setSelectedFile(null);
      setFileDiffState(null);

      client
        .fetchGitInspect(activeTarget.path, activeTarget.baseBranch)
        .then((inspection) => {
          setInspectState({ status: "success", data: inspection });
        })
        .catch((error: unknown) => {
          const message =
            error instanceof Error ? error.message : "Failed to inspect working tree";
          setInspectState({ status: "error", message });
        });
    },
    [client],
  );

  useEffect(() => {
    if (!target) {
      if (returnFocusRef.current) {
        returnFocusRef.current.focus();
        returnFocusRef.current = null;
      }
      return;
    }
    if (!returnFocusRef.current && document.activeElement instanceof HTMLElement) {
      returnFocusRef.current = document.activeElement;
    }
    loadInspection(target);
    closeButtonRef.current?.focus();
  }, [target, loadInspection]);

  useEffect(() => {
    if (!target) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [target, onClose]);

  const handleSelectFile = (filePath: string | null): void => {
    setSelectedFile(filePath);
    if (!target || !filePath) {
      setFileDiffState(null);
      return;
    }
    setFileDiffState({ status: "loading" });
    client
      .fetchFileDiff(target.path, filePath)
      .then((preview) => {
        setFileDiffState({ status: "success", data: preview });
      })
      .catch((error: unknown) => {
        const message =
          error instanceof Error ? error.message : "Failed to load file diff";
        setFileDiffState({ status: "error", message });
      });
  };

  if (!target) {
    return null;
  }

  return (
    <>
      <div className="drawer-backdrop" onClick={onClose} aria-hidden="true" />
      <aside
        className="drawer-panel drawer-panel-wide"
        role="dialog"
        aria-modal="true"
        aria-label={`Git inspection: ${target.label}`}
      >
        <div className="drawer-header">
          <div>
            <div className="ledger-row-meta">
              <span className="code-chip">{target.path}</span>
              {inspectState.status === "success" ? (
                <>
                  <span className="code-chip">{inspectState.data.branch}</span>
                  {inspectState.data.ahead > 0 || inspectState.data.behind > 0 ? (
                    <span className="stamp stamp-new">
                      +{inspectState.data.ahead} / -{inspectState.data.behind} vs{" "}
                      {inspectState.data.baseBranch ?? "main"}
                    </span>
                  ) : null}
                </>
              ) : null}
            </div>
            <h2 className="ledger-row-title" style={{ fontSize: "1.2rem", marginTop: "6px" }}>
              {target.label}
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
            onClick={() => onOpenEditor(target.path)}
          >
            Open in VS Code
          </button>
          <button
            type="button"
            className="btn"
            onClick={() => loadInspection(target)}
          >
            Refresh diff
          </button>
        </div>

        <div className="drawer-body">
          {inspectState.status === "loading" ? (
            <p className="ledger-row-note">Inspecting working tree...</p>
          ) : inspectState.status === "error" ? (
            <p className="ledger-row-note" style={{ color: "var(--hold)" }}>
              {inspectState.message}
            </p>
          ) : (
            <div className="diff-split-grid">
              <div className="diff-sidebar">
                <div className="section-heading" style={{ marginTop: 0 }}>
                  <span>Changed files</span>
                  <span>{inspectState.data.files.length}</span>
                </div>
                <div className="changed-file-list">
                  <button
                    type="button"
                    className={
                      selectedFile === null
                        ? "changed-file-btn changed-file-btn-active"
                        : "changed-file-btn"
                    }
                    onClick={() => handleSelectFile(null)}
                  >
                    All tracked changes
                  </button>
                  {inspectState.data.files.map((changedFile) => (
                    <button
                      key={changedFile.path}
                      type="button"
                      className={
                        selectedFile === changedFile.path
                          ? "changed-file-btn changed-file-btn-active"
                          : "changed-file-btn"
                      }
                      onClick={() => handleSelectFile(changedFile.path)}
                    >
                      <span className="code-chip">{changedFile.kind}</span>
                      <span className="changed-file-path">{changedFile.path}</span>
                    </button>
                  ))}
                </div>

                {inspectState.data.commits.length > 0 ? (
                  <>
                    <div className="section-heading" style={{ marginTop: "18px" }}>
                      <span>Commits</span>
                      <span>{inspectState.data.commits.length}</span>
                    </div>
                    <div className="commit-list">
                      {inspectState.data.commits.map((commit) => (
                        <div key={commit.hash} className="commit-row">
                          <span className="code-chip">{commit.shortHash}</span>
                          <span className="commit-subject">{commit.subject}</span>
                          <span className="ledger-row-note" style={{ margin: 0 }}>
                            {commit.author} · {commit.relativeTime}
                          </span>
                        </div>
                      ))}
                    </div>
                  </>
                ) : null}
              </div>

              <div className="diff-main">
                {selectedFile && fileDiffState ? (
                  fileDiffState.status === "loading" ? (
                    <p className="ledger-row-note">Loading diff for {selectedFile}...</p>
                  ) : fileDiffState.status === "error" ? (
                    <p className="ledger-row-note" style={{ color: "var(--hold)" }}>
                      {fileDiffState.message}
                    </p>
                  ) : (
                    <DiffViewer
                      diff={fileDiffState.data.diff}
                      truncated={fileDiffState.data.truncated}
                      emptyMessage={`No tracked diff for ${selectedFile}.`}
                    />
                  )
                ) : (
                  <DiffViewer
                    diff={inspectState.data.diff}
                    truncated={inspectState.data.diffTruncated}
                    emptyMessage={
                      inspectState.data.files.length > 0
                        ? "Only untracked files present — select a file on the left to preview it."
                        : "Working tree is clean — no uncommitted diff."
                    }
                  />
                )}
              </div>
            </div>
          )}
        </div>
      </aside>
    </>
  );
}
