import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { CockpitClient } from "../api/client";
import { gitStatusBadge, splitFilePath } from "../domain/gitStatusBadge";
import type {
  AsyncState,
  CommitDetails,
  FileDiffPreview,
  WorkingTreeInspection,
} from "../domain/types";
import { DiffViewer, type DiffLineReference } from "./DiffViewer";
import { Tooltip } from "./Tooltip";

type DiffSidebarTab = "files" | "commits";

const LARGE_COMMIT_FILE_THRESHOLD = 6;

function isEditableKeyboardTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (target.isContentEditable) {
    return true;
  }
  const tagName = target.tagName;
  return tagName === "INPUT" || tagName === "TEXTAREA" || tagName === "SELECT";
}

interface DiffWorkspaceProps {
  readonly inspectPath: string;
  readonly inspection: WorkingTreeInspection;
  readonly client: CockpitClient;
  readonly showSidebar: boolean;
  readonly sidebarWidth: number;
  readonly sidebarResizeHandle: ReactNode;
  readonly selectedFile: string | null;
  readonly fileDiffState: AsyncState<FileDiffPreview> | null;
  readonly allChangesLabel: string;
  readonly emptyWorkingTreeMessage: string;
  readonly onSelectFile: (filePath: string | null) => void;
  readonly onCopyText?: (text: string, message: string) => void;
  readonly onCommentLine?: (lineRef: DiffLineReference, commitHash?: string) => void;
}

export function DiffWorkspace({
  inspectPath,
  inspection,
  client,
  showSidebar,
  sidebarWidth,
  sidebarResizeHandle,
  selectedFile,
  fileDiffState,
  allChangesLabel,
  emptyWorkingTreeMessage,
  onSelectFile,
  onCopyText,
  onCommentLine,
}: DiffWorkspaceProps): ReactNode {
  const [sidebarTab, setSidebarTab] = useState<DiffSidebarTab>("files");
  const [selectedCommitHash, setSelectedCommitHash] = useState<string | null>(null);
  const [commitState, setCommitState] = useState<AsyncState<CommitDetails> | null>(null);
  const [selectedCommitFile, setSelectedCommitFile] = useState<string | null>(null);
  const [commitFileState, setCommitFileState] = useState<AsyncState<CommitDetails> | null>(null);
  const [showCommitDetails, setShowCommitDetails] = useState<boolean>(false);
  const commitSeqRef = useRef<number>(0);

  useEffect(() => {
    commitSeqRef.current++;
    setSidebarTab("files");
    setSelectedCommitHash(null);
    setCommitState(null);
    setSelectedCommitFile(null);
    setCommitFileState(null);
    setShowCommitDetails(false);
  }, [inspectPath, inspection]);

  const exitCommitMode = useCallback((): void => {
    commitSeqRef.current++;
    setSelectedCommitHash(null);
    setCommitState(null);
    setSelectedCommitFile(null);
    setCommitFileState(null);
    setShowCommitDetails(false);
  }, []);

  const handleSelectCommitFile = useCallback(
    (filePath: string | null, commitHashOverride?: string): void => {
      const activeHash = commitHashOverride ?? selectedCommitHash;
      if (!activeHash) {
        return;
      }
      setSelectedCommitFile(filePath);
      if (!filePath) {
        setCommitFileState(null);
        return;
      }
      const requestSeq = ++commitSeqRef.current;
      setCommitFileState({ status: "loading" });
      client
        .fetchCommitDetails(inspectPath, activeHash, filePath)
        .then((details) => {
          if (commitSeqRef.current === requestSeq) {
            setCommitFileState({ status: "success", data: details });
          }
        })
        .catch((error: unknown) => {
          if (commitSeqRef.current === requestSeq) {
            const message =
              error instanceof Error ? error.message : "Failed to inspect commit file diff";
            setCommitFileState({ status: "error", message });
          }
        });
    },
    [client, inspectPath, selectedCommitHash],
  );

  const handleSelectCommit = useCallback(
    (commitHash: string): void => {
      const requestSeq = ++commitSeqRef.current;
      setSelectedCommitHash(commitHash);
      setSelectedCommitFile(null);
      setCommitFileState(null);
      setShowCommitDetails(false);
      setCommitState({ status: "loading" });
      setSidebarTab("files");

      client
        .fetchCommitDetails(inspectPath, commitHash)
        .then((details) => {
          if (commitSeqRef.current !== requestSeq) {
            return;
          }
          setCommitState({ status: "success", data: details });

          const isLargeCommit =
            details.files.length > LARGE_COMMIT_FILE_THRESHOLD || details.diffTruncated;
          const firstFile = details.files[0];
          if (isLargeCommit && firstFile) {
            setSelectedCommitFile(firstFile.path);
            setCommitFileState({ status: "loading" });
            client
              .fetchCommitDetails(inspectPath, commitHash, firstFile.path)
              .then((fileDetails) => {
                if (commitSeqRef.current === requestSeq) {
                  setCommitFileState({ status: "success", data: fileDetails });
                }
              })
              .catch((error: unknown) => {
                if (commitSeqRef.current === requestSeq) {
                  const message =
                    error instanceof Error ? error.message : "Failed to inspect commit file diff";
                  setCommitFileState({ status: "error", message });
                }
              });
          }
        })
        .catch((error: unknown) => {
          if (commitSeqRef.current === requestSeq) {
            const message =
              error instanceof Error ? error.message : "Failed to inspect commit";
            setCommitState({ status: "error", message });
          }
        });
    },
    [client, inspectPath],
  );

  const isCommitMode = Boolean(selectedCommitHash && commitState);
  const currentCommitIdx = selectedCommitHash
    ? inspection.commits.findIndex((commit) => commit.hash === selectedCommitHash)
    : -1;
  const newerCommit =
    currentCommitIdx > 0 ? inspection.commits[currentCommitIdx - 1] : undefined;
  const olderCommit =
    currentCommitIdx >= 0 && currentCommitIdx < inspection.commits.length - 1
      ? inspection.commits[currentCommitIdx + 1]
      : undefined;
  const summaryFallback =
    currentCommitIdx >= 0 ? inspection.commits[currentCommitIdx] : undefined;

  const commitFiles = commitState?.status === "success" ? commitState.data.files : [];
  const activeFilesCount = isCommitMode ? commitFiles.length : inspection.files.length;

  useEffect(() => {
    const handleDiffKeyDown = (event: KeyboardEvent): void => {
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
        return;
      }
      if (isEditableKeyboardTarget(event.target)) {
        return;
      }

      if (event.key === "ArrowLeft") {
        if (!isCommitMode) {
          return;
        }
        event.preventDefault();
        if (newerCommit) {
          handleSelectCommit(newerCommit.hash);
        } else {
          exitCommitMode();
        }
        return;
      }

      if (event.key === "ArrowRight") {
        if (isCommitMode && olderCommit) {
          event.preventDefault();
          handleSelectCommit(olderCommit.hash);
          return;
        }
        const latestCommit = inspection.commits[0];
        if (!isCommitMode && latestCommit) {
          event.preventDefault();
          handleSelectCommit(latestCommit.hash);
        }
        return;
      }

      if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        const filePaths = isCommitMode
          ? commitFiles.map((fileItem) => fileItem.path)
          : inspection.files.map((fileItem) => fileItem.path);
        if (filePaths.length === 0) {
          return;
        }
        event.preventDefault();

        const currentPath = isCommitMode ? selectedCommitFile : selectedFile;
        const currentIndex = currentPath ? filePaths.indexOf(currentPath) : -1;
        let nextIndex: number;
        if (currentIndex === -1) {
          nextIndex = event.key === "ArrowDown" ? 0 : filePaths.length - 1;
        } else if (event.key === "ArrowDown") {
          nextIndex = Math.min(filePaths.length - 1, currentIndex + 1);
        } else {
          nextIndex = Math.max(0, currentIndex - 1);
        }
        const nextPath = filePaths[nextIndex];
        if (!nextPath) {
          return;
        }
        if (isCommitMode) {
          handleSelectCommitFile(nextPath);
        } else {
          onSelectFile(nextPath);
        }
      }
    };

    window.addEventListener("keydown", handleDiffKeyDown);
    return () => window.removeEventListener("keydown", handleDiffKeyDown);
  }, [
    commitFiles,
    exitCommitMode,
    handleSelectCommit,
    handleSelectCommitFile,
    inspection.commits,
    inspection.files,
    isCommitMode,
    newerCommit,
    olderCommit,
    onSelectFile,
    selectedCommitFile,
    selectedFile,
  ]);

  const activeDiffText = isCommitMode
    ? selectedCommitFile && commitFileState?.status === "success"
      ? commitFileState.data.diff
      : commitState?.status === "success"
        ? commitState.data.diff
        : ""
    : selectedFile && fileDiffState?.status === "success"
      ? fileDiffState.data.diff
      : inspection.diff;

  const activeDiffTruncated = isCommitMode
    ? selectedCommitFile && commitFileState?.status === "success"
      ? commitFileState.data.diffTruncated
      : commitState?.status === "success"
        ? commitState.data.diffTruncated
        : false
    : selectedFile && fileDiffState?.status === "success"
      ? fileDiffState.data.truncated
      : inspection.diffTruncated;

  return (
    <div
      className={showSidebar ? "diff-split-grid" : "diff-split-grid diff-split-grid-hidden"}
      style={{ "--diff-sidebar-width": `${sidebarWidth}px` }}
    >
      {showSidebar ? (
        <>
          <div className="diff-sidebar">
            <div className="diff-sidebar-tabs" role="tablist" aria-label="Diff sidebar">
              <button
                type="button"
                role="tab"
                aria-selected={sidebarTab === "files"}
                className={
                  sidebarTab === "files"
                    ? "btn btn-choice-active diff-sidebar-tab"
                    : "btn diff-sidebar-tab"
                }
                onClick={() => setSidebarTab("files")}
              >
                Files ({activeFilesCount})
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={sidebarTab === "commits"}
                className={
                  sidebarTab === "commits"
                    ? "btn btn-choice-active diff-sidebar-tab"
                    : "btn diff-sidebar-tab"
                }
                onClick={() => setSidebarTab("commits")}
              >
                Commits ({inspection.commits.length})
              </button>
            </div>

            {sidebarTab === "files" ? (
              isCommitMode ? (
                <div className="changed-file-list">
                  <div className="diff-sidebar-commit-bar">
                    <span className="code-chip">
                      {commitState?.status === "success"
                        ? commitState.data.shortHash
                        : summaryFallback?.shortHash ?? selectedCommitHash?.slice(0, 7)}
                    </span>
                    <button
                      type="button"
                      className="decision-expand-btn"
                      onClick={exitCommitMode}
                    >
                      ← Working tree
                    </button>
                  </div>

                  {commitState?.status === "loading" ? (
                    <p className="ledger-row-note">Loading commit files...</p>
                  ) : commitState?.status === "error" ? (
                    <p className="ledger-row-note" style={{ color: "var(--hold)" }}>
                      {commitState.message}
                    </p>
                  ) : commitFiles.length === 0 ? (
                    <p className="ledger-row-note">No files changed in this commit.</p>
                  ) : (
                    <>
                      <button
                        type="button"
                        className={
                          selectedCommitFile === null
                            ? "changed-file-btn changed-file-btn-active"
                            : "changed-file-btn"
                        }
                        onClick={() => handleSelectCommitFile(null)}
                      >
                        All commit files ({commitFiles.length})
                      </button>
                      {commitFiles.map((changedFile) => {
                        const badge = gitStatusBadge(changedFile.kind);
                        const split = splitFilePath(changedFile.path);
                        const isActive = selectedCommitFile === changedFile.path;
                        return (
                          <Tooltip
                            key={changedFile.path}
                            content={`${badge.label}: ${changedFile.path}`}
                          >
                            <button
                              type="button"
                              className={
                                isActive
                                  ? "changed-file-btn changed-file-btn-active"
                                  : "changed-file-btn"
                              }
                              onClick={() => handleSelectCommitFile(changedFile.path)}
                            >
                              <span className={`git-letter-badge git-letter-${badge.tone}`}>
                                {badge.letter}
                              </span>
                              <span className="changed-file-info">
                                <span className="changed-file-path">{split.basename}</span>
                                {split.directory ? (
                                  <span className="changed-file-dir">{split.directory}</span>
                                ) : null}
                              </span>
                              {changedFile.binary ? (
                                <span className="commit-stat-muted">bin</span>
                              ) : (
                                <span className="commit-stat-counts">
                                  {changedFile.additions > 0 ? (
                                    <span className="commit-stat-add">
                                      +{changedFile.additions}
                                    </span>
                                  ) : null}
                                  {changedFile.deletions > 0 ? (
                                    <span className="commit-stat-del">
                                      -{changedFile.deletions}
                                    </span>
                                  ) : null}
                                </span>
                              )}
                            </button>
                          </Tooltip>
                        );
                      })}
                    </>
                  )}
                </div>
              ) : inspection.files.length === 0 ? (
                <p className="ledger-row-note">Clean working tree.</p>
              ) : (
                <div className="changed-file-list">
                  <button
                    type="button"
                    className={
                      selectedFile === null
                        ? "changed-file-btn changed-file-btn-active"
                        : "changed-file-btn"
                    }
                    onClick={() => onSelectFile(null)}
                  >
                    {allChangesLabel}
                  </button>
                  {inspection.files.map((changedFile) => {
                    const badge = gitStatusBadge(changedFile.kind);
                    const split = splitFilePath(changedFile.path);
                    return (
                      <Tooltip
                        key={changedFile.path}
                        content={`${badge.label}: ${changedFile.path}`}
                      >
                        <button
                          type="button"
                          className={
                            selectedFile === changedFile.path
                              ? "changed-file-btn changed-file-btn-active"
                              : "changed-file-btn"
                          }
                          onClick={() => onSelectFile(changedFile.path)}
                        >
                          <span className={`git-letter-badge git-letter-${badge.tone}`}>
                            {badge.letter}
                          </span>
                          <span className="changed-file-info">
                            <span className="changed-file-path">{split.basename}</span>
                            {split.directory ? (
                              <span className="changed-file-dir">{split.directory}</span>
                            ) : null}
                          </span>
                        </button>
                      </Tooltip>
                    );
                  })}
                </div>
              )
            ) : inspection.commits.length === 0 ? (
              <p className="ledger-row-note">No commits found.</p>
            ) : (
              <div className="commit-list">
                {inspection.commits.map((commit) => {
                  const isCommitSelected = selectedCommitHash === commit.hash;
                  return (
                    <button
                      key={commit.hash}
                      type="button"
                      aria-pressed={isCommitSelected}
                      className={
                        isCommitSelected
                          ? "commit-row commit-row-btn commit-row-active"
                          : "commit-row commit-row-btn"
                      }
                      onClick={() => handleSelectCommit(commit.hash)}
                    >
                      <div className="ledger-row-meta" style={{ marginBottom: 0 }}>
                        <span className="code-chip">{commit.shortHash}</span>
                        <span className="ledger-row-note" style={{ margin: 0 }}>
                          {commit.relativeTime}
                        </span>
                      </div>
                      <div className="commit-subject">{commit.subject}</div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {sidebarResizeHandle}
        </>
      ) : null}

      <div className="diff-main">
        {isCommitMode ? (
          <div className="commit-inspector-panel">
            <div className="commit-slim-bar">
              <button type="button" className="btn" onClick={exitCommitMode}>
                ← Working tree
              </button>
              {commitState?.status === "success" ? (
                onCopyText ? (
                  <Tooltip content={`Copy full commit hash (${commitState.data.hash})`}>
                    <button
                      type="button"
                      className="code-chip chip-btn"
                      onClick={() =>
                        onCopyText(
                          commitState.data.hash,
                          `Copied commit ${commitState.data.shortHash}`,
                        )
                      }
                    >
                      {commitState.data.shortHash}
                    </button>
                  </Tooltip>
                ) : (
                  <span className="code-chip">{commitState.data.shortHash}</span>
                )
              ) : summaryFallback ? (
                <span className="code-chip">{summaryFallback.shortHash}</span>
              ) : null}
              {commitState?.status === "success" && commitState.data.parents.length > 1 ? (
                <span className="stamp stamp-new">Merge</span>
              ) : null}
              <span
                className="commit-slim-subject"
                title={
                  commitState?.status === "success"
                    ? commitState.data.subject
                    : summaryFallback?.subject
                }
              >
                {commitState?.status === "success"
                  ? commitState.data.subject
                  : summaryFallback?.subject ?? selectedCommitHash}
              </span>
              <div className="commit-inspector-stepper" role="group" aria-label="Commit navigation">
                <button
                  type="button"
                  className="btn"
                  aria-label="Newer commit"
                  title="Newer commit (Alt+←)"
                  disabled={!newerCommit}
                  onClick={() => {
                    if (newerCommit) {
                      handleSelectCommit(newerCommit.hash);
                    }
                  }}
                >
                  ←
                </button>
                <span className="ledger-row-note" style={{ margin: 0, whiteSpace: "nowrap" }}>
                  {currentCommitIdx >= 0
                    ? `${currentCommitIdx + 1} / ${inspection.commits.length}`
                    : selectedCommitHash?.slice(0, 7)}
                </span>
                <button
                  type="button"
                  className="btn"
                  aria-label="Older commit"
                  title="Older commit (Alt+→)"
                  disabled={!olderCommit}
                  onClick={() => {
                    if (olderCommit) {
                      handleSelectCommit(olderCommit.hash);
                    }
                  }}
                >
                  →
                </button>
              </div>
              {commitState?.status === "success" ? (
                <button
                  type="button"
                  className="btn"
                  aria-expanded={showCommitDetails}
                  onClick={() => setShowCommitDetails((current) => !current)}
                >
                  {showCommitDetails ? "Details ▴" : "Details ▾"}
                </button>
              ) : null}
            </div>

            {showCommitDetails && commitState?.status === "success" ? (
              <div className="commit-details-drawer">
                <div className="commit-inspector-subject">{commitState.data.subject}</div>
                <div className="ledger-row-note" style={{ margin: "2px 0 0" }}>
                  {commitState.data.author} · {commitState.data.relativeTime} ·{" "}
                  {commitState.data.files.length} changed file(s)
                  {commitState.data.parents.length > 1
                    ? ` · ${commitState.data.parents.length} parents`
                    : ""}
                </div>
                {commitState.data.body ? (
                  <pre className="commit-body">{commitState.data.body}</pre>
                ) : null}
              </div>
            ) : null}

            {commitState?.status === "loading" ? (
              <p className="ledger-row-note">Loading commit details...</p>
            ) : commitState?.status === "error" ? (
              <div className="notice-banner notice-banner-error">{commitState.message}</div>
            ) : selectedCommitFile && commitFileState?.status === "loading" ? (
              <p className="ledger-row-note">Loading diff for {selectedCommitFile}...</p>
            ) : selectedCommitFile && commitFileState?.status === "error" ? (
              <div className="notice-banner notice-banner-error">{commitFileState.message}</div>
            ) : (
              <DiffViewer
                diff={activeDiffText}
                filePath={selectedCommitFile ?? undefined}
                truncated={activeDiffTruncated}
                emptyMessage="No diff lines recorded for this commit."
                onCommentLine={
                  onCommentLine
                    ? (lineRef) => onCommentLine(lineRef, selectedCommitHash ?? undefined)
                    : undefined
                }
              />
            )}
          </div>
        ) : fileDiffState?.status === "loading" ? (
          <p className="ledger-row-note">Loading diff...</p>
        ) : fileDiffState?.status === "error" ? (
          <p className="ledger-row-note" style={{ color: "var(--hold)" }}>
            {fileDiffState.message}
          </p>
        ) : (
          <DiffViewer
            diff={activeDiffText}
            filePath={selectedFile ?? undefined}
            truncated={activeDiffTruncated}
            emptyMessage={emptyWorkingTreeMessage}
            onCommentLine={
              onCommentLine ? (lineRef) => onCommentLine(lineRef) : undefined
            }
          />
        )}
      </div>
    </div>
  );
}
