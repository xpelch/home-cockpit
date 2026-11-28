import type { ReactNode } from "react";
import { gitStatusBadge, splitFilePath } from "../domain/gitStatusBadge";
import type { AsyncState, CommitDetails, CommitSummary } from "../domain/types";
import { DiffViewer, type DiffLineReference } from "./DiffViewer";
import { Tooltip } from "./Tooltip";

interface CommitInspectorPanelProps {
  readonly commits: readonly CommitSummary[];
  readonly selectedCommitHash: string;
  readonly commitState: AsyncState<CommitDetails>;
  readonly selectedCommitFile: string | null;
  readonly commitFileState: AsyncState<CommitDetails> | null;
  readonly onSelectCommit: (commitHash: string) => void;
  readonly onSelectCommitFile: (filePath: string | null) => void;
  readonly onBackToWorkingTree: () => void;
  readonly onCopyHash?: (hash: string) => void;
  readonly onCommentLine?: (lineRef: DiffLineReference) => void;
}

export function CommitInspectorPanel({
  commits,
  selectedCommitHash,
  commitState,
  selectedCommitFile,
  commitFileState,
  onSelectCommit,
  onSelectCommitFile,
  onBackToWorkingTree,
  onCopyHash,
  onCommentLine,
}: CommitInspectorPanelProps): ReactNode {
  const currentIndex = commits.findIndex((commit) => commit.hash === selectedCommitHash);
  const newerCommit = currentIndex > 0 ? commits[currentIndex - 1] : undefined;
  const olderCommit =
    currentIndex >= 0 && currentIndex < commits.length - 1
      ? commits[currentIndex + 1]
      : undefined;
  const summaryFallback = currentIndex >= 0 ? commits[currentIndex] : undefined;

  const activeDiffText =
    selectedCommitFile && commitFileState?.status === "success"
      ? commitFileState.data.diff
      : commitState.status === "success"
        ? commitState.data.diff
        : "";

  const activeDiffTruncated =
    selectedCommitFile && commitFileState?.status === "success"
      ? commitFileState.data.diffTruncated
      : commitState.status === "success"
        ? commitState.data.diffTruncated
        : false;

  return (
    <div className="commit-inspector-panel">
      <div className="commit-inspector-header">
        <div className="commit-inspector-nav">
          <div className="ledger-row-actions">
            <button type="button" className="btn" onClick={onBackToWorkingTree}>
              ← Working tree
            </button>
            {commitState.status === "success" ? (
              onCopyHash ? (
                <Tooltip content={`Copy full commit hash (${commitState.data.hash})`}>
                  <button
                    type="button"
                    className="code-chip chip-btn"
                    onClick={() => onCopyHash(commitState.data.hash)}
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
            {commitState.status === "success" && commitState.data.parents.length > 1 ? (
              <Tooltip content="Merge commit — showing diff against first parent (target branch).">
                <span className="stamp stamp-new">Merge commit</span>
              </Tooltip>
            ) : null}
          </div>

          <div className="commit-inspector-stepper" role="group" aria-label="Commit navigation">
            <button
              type="button"
              className="btn"
              disabled={!newerCommit}
              onClick={() => {
                if (newerCommit) {
                  onSelectCommit(newerCommit.hash);
                }
              }}
            >
              ← Newer
            </button>
            <span className="ledger-row-note" style={{ margin: 0, whiteSpace: "nowrap" }}>
              {currentIndex >= 0
                ? `Commit ${currentIndex + 1} / ${commits.length}`
                : selectedCommitHash.slice(0, 7)}
            </span>
            <button
              type="button"
              className="btn"
              disabled={!olderCommit}
              onClick={() => {
                if (olderCommit) {
                  onSelectCommit(olderCommit.hash);
                }
              }}
            >
              Older →
            </button>
          </div>
        </div>

        {commitState.status === "success" ? (
          <>
            <div>
              <h4 className="commit-inspector-subject">{commitState.data.subject}</h4>
              <div className="ledger-row-note" style={{ margin: "2px 0 0" }}>
                {commitState.data.author} · {commitState.data.relativeTime} ·{" "}
                {commitState.data.files.length} changed file(s)
              </div>
              {commitState.data.body ? (
                <pre className="commit-body">{commitState.data.body}</pre>
              ) : null}
            </div>

            {commitState.data.files.length > 0 ? (
              <div className="commit-files-strip" role="group" aria-label="Commit changed files">
                <button
                  type="button"
                  className={
                    selectedCommitFile === null
                      ? "btn commit-file-pill commit-file-pill-active"
                      : "btn commit-file-pill"
                  }
                  onClick={() => onSelectCommitFile(null)}
                >
                  All files ({commitState.data.files.length})
                </button>
                {commitState.data.files.map((changedFile) => {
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
                            ? "btn commit-file-pill commit-file-pill-active"
                            : "btn commit-file-pill"
                        }
                        onClick={() => onSelectCommitFile(changedFile.path)}
                      >
                        <span className={`git-letter-badge git-letter-${badge.tone}`}>
                          {badge.letter}
                        </span>
                        <span className="commit-file-name">{split.basename}</span>
                        {changedFile.binary ? (
                          <span className="commit-stat-muted">binary</span>
                        ) : (
                          <span className="commit-stat-counts">
                            {changedFile.additions > 0 ? (
                              <span className="commit-stat-add">+{changedFile.additions}</span>
                            ) : null}
                            {changedFile.deletions > 0 ? (
                              <span className="commit-stat-del">-{changedFile.deletions}</span>
                            ) : null}
                          </span>
                        )}
                      </button>
                    </Tooltip>
                  );
                })}
              </div>
            ) : null}
          </>
        ) : summaryFallback ? (
          <div>
            <h4 className="commit-inspector-subject">{summaryFallback.subject}</h4>
            <div className="ledger-row-note" style={{ margin: "2px 0 0" }}>
              {summaryFallback.author} · {summaryFallback.relativeTime}
            </div>
          </div>
        ) : null}
      </div>

      {commitState.status === "loading" ? (
        <p className="ledger-row-note">Loading commit details...</p>
      ) : commitState.status === "error" ? (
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
          onCommentLine={onCommentLine}
        />
      )}
    </div>
  );
}
