import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { CockpitClient } from "../api/client";
import { ticketStageTooltip } from "../domain/badgeTooltips";
import { stageStampTone } from "../domain/filters";
import { gitStatusBadge, splitFilePath } from "../domain/gitStatusBadge";
import { findSessionsForTicket, resolveTicketWorktreePath } from "../domain/sessionLink";
import { isTicketReadyToMerge } from "../domain/triage";
import {
  fileBasename,
  isMarkdownPath,
  prioritizeTicketFiles,
} from "../domain/ticketFiles";
import { useResizableWidth } from "../domain/useResizableWidth";
import type {
  AgentSession,
  AsyncState,
  CommitDetails,
  DecisionGroup,
  FileDiffPreview,
  FilePreview,
  OpenTerminalInput,
  PRDetails,
  RadarSnapshot,
  RepoStatus,
  SaveDecisionInput,
  Ticket,
  WorkingTreeInspection,
} from "../domain/types";
import { ActionMenu } from "./ActionMenu";
import { CommitInspectorPanel } from "./CommitInspectorPanel";
import { DiffViewer } from "./DiffViewer";
import { InlineMarkdown, MarkdownPreview } from "./MarkdownPreview";
import { DecisionGroupCard } from "./NeedsYouView";
import { RadarSessionRow } from "./RadarView";
import { ResizeHandle } from "./ResizeHandle";
import { Tooltip } from "./Tooltip";

type WorkspaceSubTab = "overview" | "diff" | "pr" | "docs" | "sessions";

interface TicketWorkspaceProps {
  readonly ticket: Ticket;
  readonly decisionGroup?: DecisionGroup;
  readonly repos: readonly RepoStatus[];
  readonly radar: RadarSnapshot | null;
  readonly client: CockpitClient;
  readonly embedded?: boolean;
  readonly onBack: () => void;
  readonly onOpenEditor: (targetPath: string) => void;
  readonly onOpenTerminal: (input: OpenTerminalInput) => void;
  readonly onCopyText: (text: string, message: string) => void;
  readonly onCopyTicketPrompt: (ticket: Ticket) => void;
  readonly onArchiveTicket: (ticketKey: string) => void;
  readonly onSaveDecision: (input: SaveDecisionInput) => void;
  readonly onFixFailingCI?: (ticket: Ticket, checkName?: string, detailsUrl?: string) => void;
  readonly onInspectSession?: (sessionId: string) => void;
  readonly onOpenRepoPath?: (targetPath: string) => void;
}

const maxVisibleDocTabs = 4;

function checkConclusionTone(conclusion: string): "ok" | "hold" | "new" | "other" {
  switch (conclusion) {
    case "pass":
      return "ok";
    case "fail":
      return "hold";
    case "pending":
      return "new";
    default:
      return "other";
  }
}

function overviewSessionBadge(session: AgentSession): {
  readonly label: string;
  readonly toneClass: string;
} {
  if (session.activityPhase === "waiting-input") {
    return { label: "Waiting", toneClass: "stamp-ok" };
  }
  if (session.activityPhase === "running-tool") {
    return { label: session.activeTool || "Running", toneClass: "stamp-new" };
  }
  if (session.state === "active" || session.state === "expiring") {
    return { label: session.state, toneClass: "stamp-new" };
  }
  return { label: session.state, toneClass: "stamp-other" };
}

export function TicketWorkspace({
  ticket,
  decisionGroup,
  repos,
  radar,
  client,
  embedded = false,
  onBack,
  onOpenEditor,
  onOpenTerminal,
  onCopyText,
  onCopyTicketPrompt,
  onArchiveTicket,
  onSaveDecision,
  onFixFailingCI,
  onInspectSession,
  onOpenRepoPath,
}: TicketWorkspaceProps): ReactNode {
  const [subTab, setSubTab] = useState<WorkspaceSubTab>("overview");
  const orderedFiles = useMemo(() => prioritizeTicketFiles(ticket.files), [ticket.files]);
  const [selectedFile, setSelectedFile] = useState<string | null>(
    () => orderedFiles[0] ?? null,
  );
  const [docState, setDocState] = useState<AsyncState<FilePreview>>({
    status: "loading",
  });
  const loadedDocRef = useRef<{ readonly client: CockpitClient; readonly path: string } | null>(
    null,
  );

  const [inspectState, setInspectState] = useState<AsyncState<WorkingTreeInspection>>({
    status: "loading",
  });
  const [selectedDiffFile, setSelectedDiffFile] = useState<string | null>(null);
  const [fileDiffState, setFileDiffState] = useState<AsyncState<FileDiffPreview> | null>(
    null,
  );
  const [selectedCommitHash, setSelectedCommitHash] = useState<string | null>(null);
  const [commitState, setCommitState] = useState<AsyncState<CommitDetails> | null>(null);
  const [selectedCommitFile, setSelectedCommitFile] = useState<string | null>(null);
  const [commitFileState, setCommitFileState] = useState<AsyncState<CommitDetails> | null>(
    null,
  );
  const commitSeqRef = useRef<number>(0);

  const [prState, setPrState] = useState<AsyncState<PRDetails>>({
    status: "loading",
  });
  const [showFilesSidebar, setShowFilesSidebar] = useState<boolean>(true);
  const diffSidebarResize = useResizableWidth("home-cockpit-diff-sidebar-width", 200, 150, 420);

  useEffect(() => {
    setSubTab("overview");
    setSelectedFile(orderedFiles[0] ?? null);
    setSelectedDiffFile(null);
    setFileDiffState(null);
    commitSeqRef.current++;
    setSelectedCommitHash(null);
    setCommitState(null);
    setSelectedCommitFile(null);
    setCommitFileState(null);
  }, [ticket.key, orderedFiles]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        onBack();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onBack]);

  const matchedRepo = useMemo(
    () => repos.find((repo) => repo.name === ticket.repo),
    [repos, ticket.repo],
  );

  const gitTargetPath = resolveTicketWorktreePath(ticket, repos);
  const baseBranch = matchedRepo?.defaultBranch;

  const relatedSessions: readonly AgentSession[] = useMemo(
    () => findSessionsForTicket(ticket, radar?.sessions ?? [], repos),
    [radar, repos, ticket],
  );

  const primaryDocFile = orderedFiles[0];

  useEffect(() => {
    const targetDocPath =
      subTab === "overview"
        ? (primaryDocFile ?? null)
        : subTab === "docs"
          ? selectedFile
          : null;
    if (!targetDocPath) {
      return;
    }
    if (
      loadedDocRef.current?.client === client &&
      loadedDocRef.current?.path === targetDocPath
    ) {
      return;
    }
    let cancelled = false;
    setDocState({ status: "loading" });

    client
      .fetchFilePreview(targetDocPath)
      .then((preview) => {
        if (!cancelled) {
          loadedDocRef.current = { client, path: targetDocPath };
          setDocState({ status: "success", data: preview });
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          loadedDocRef.current = null;
          const message = error instanceof Error ? error.message : "Failed to load file";
          setDocState({ status: "error", message });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [subTab, primaryDocFile, selectedFile, client]);

  const loadGitDiff = useCallback((): void => {
    if (!gitTargetPath) {
      return;
    }
    commitSeqRef.current++;
    setInspectState({ status: "loading" });
    setSelectedDiffFile(null);
    setFileDiffState(null);
    setSelectedCommitHash(null);
    setCommitState(null);
    setSelectedCommitFile(null);
    setCommitFileState(null);
    client
      .fetchGitInspect(gitTargetPath, baseBranch)
      .then((inspection) => {
        setInspectState({ status: "success", data: inspection });
      })
      .catch((error: unknown) => {
        const message =
          error instanceof Error ? error.message : "Failed to inspect working tree";
        setInspectState({ status: "error", message });
      });
  }, [baseBranch, client, gitTargetPath]);

  useEffect(() => {
    if (subTab === "diff" && gitTargetPath) {
      loadGitDiff();
    }
  }, [subTab, gitTargetPath, loadGitDiff]);

  const prNumber = ticket.matchedPr?.number;
  const loadPRDetails = useCallback((): void => {
    if (!prNumber) {
      return;
    }
    setPrState({ status: "loading" });
    client
      .fetchPRDetails(ticket.repo, prNumber)
      .then((details) => {
        setPrState({ status: "success", data: details });
      })
      .catch((error: unknown) => {
        const message =
          error instanceof Error ? error.message : "Failed to load PR details";
        setPrState({ status: "error", message });
      });
  }, [client, prNumber, ticket.repo]);

  useEffect(() => {
    if (subTab === "pr" && prNumber) {
      loadPRDetails();
    }
  }, [subTab, prNumber, loadPRDetails]);

  const clearCommitSelection = (): void => {
    commitSeqRef.current++;
    setSelectedCommitHash(null);
    setCommitState(null);
    setSelectedCommitFile(null);
    setCommitFileState(null);
  };

  const handleSelectDiffFile = (filePath: string | null): void => {
    clearCommitSelection();
    setSelectedDiffFile(filePath);
    if (!gitTargetPath || !filePath) {
      setFileDiffState(null);
      return;
    }
    setFileDiffState({ status: "loading" });
    client
      .fetchFileDiff(gitTargetPath, filePath)
      .then((preview) => {
        setFileDiffState({ status: "success", data: preview });
      })
      .catch((error: unknown) => {
        const message =
          error instanceof Error ? error.message : "Failed to load file diff";
        setFileDiffState({ status: "error", message });
      });
  };

  const handleSelectCommit = (commitHash: string): void => {
    if (!gitTargetPath) {
      return;
    }
    const requestSeq = ++commitSeqRef.current;
    setSelectedCommitHash(commitHash);
    setSelectedCommitFile(null);
    setCommitFileState(null);
    setCommitState({ status: "loading" });
    client
      .fetchCommitDetails(gitTargetPath, commitHash)
      .then((details) => {
        if (commitSeqRef.current === requestSeq) {
          setCommitState({ status: "success", data: details });
        }
      })
      .catch((error: unknown) => {
        if (commitSeqRef.current === requestSeq) {
          const message =
            error instanceof Error ? error.message : "Failed to inspect commit";
          setCommitState({ status: "error", message });
        }
      });
  };

  const handleSelectCommitFile = (filePath: string | null): void => {
    if (!gitTargetPath || !selectedCommitHash) {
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
      .fetchCommitDetails(gitTargetPath, selectedCommitHash, filePath)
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
  };

  const primaryDocTabs = useMemo(() => {
    const slice = orderedFiles.slice(0, maxVisibleDocTabs);
    if (selectedFile && !slice.includes(selectedFile) && orderedFiles.includes(selectedFile)) {
      return [...slice.slice(0, maxVisibleDocTabs - 1), selectedFile];
    }
    return slice;
  }, [orderedFiles, selectedFile]);

  const prHref = ticket.matchedPr?.url ?? ticket.prUrl;
  const matchedPrState = ticket.matchedPr?.state?.toUpperCase();
  const isClosedOrMergedPr =
    matchedPrState === "CLOSED" || matchedPrState === "MERGED";
  const showStageStamp = !(isClosedOrMergedPr && ticket.stage === "pr-ready");
  const openPrLabel =
    matchedPrState === "MERGED"
      ? "View Merged PR"
      : matchedPrState === "CLOSED"
        ? "View Closed PR"
        : "Open PR";
  const stageTone = stageStampTone(ticket.stage);

  return (
    <section
      aria-label={ticket.title}
      className="ticket-workspace"
      style={embedded ? { marginTop: 0 } : undefined}
    >
      <div className="workspace-back-bar">
        <div className="ledger-row-main">
          <div className="ledger-row-meta">
            {!embedded ? (
              <button type="button" className="btn" onClick={onBack}>
                ← Back
              </button>
            ) : null}
            <span className="code-chip">{ticket.key}</span>
            {gitTargetPath && onOpenRepoPath ? (
              <Tooltip content="Open repository & diff in Repos & Worktrees">
                <button
                  type="button"
                  className="code-chip chip-btn"
                  onClick={() => onOpenRepoPath(gitTargetPath)}
                >
                  {ticket.repo} ↗
                </button>
              </Tooltip>
            ) : (
              <span className="code-chip">{ticket.repo}</span>
            )}
            {showStageStamp ? (
              <Tooltip content={ticketStageTooltip(ticket.stage)}>
                <span className={`stamp stamp-${stageTone}`}>{ticket.stageLabel}</span>
              </Tooltip>
            ) : null}
            {ticket.matchedPr && isClosedOrMergedPr ? (
              <span className={`stamp ${matchedPrState === "MERGED" ? "stamp-ok" : "stamp-other"}`}>
                PR #{ticket.matchedPr.number} {matchedPrState}
              </span>
            ) : null}
            {isTicketReadyToMerge(ticket, repos) ? (
              <span className="stamp stamp-ok">Ready to merge</span>
            ) : null}
            {ticket.branch ? <span className="code-chip">{ticket.branch}</span> : null}
          </div>
          <h2 className="ledger-row-title" style={{ fontSize: "1.32rem", marginTop: "6px" }}>
            {ticket.title}
          </h2>
        </div>

        <div className="ledger-row-actions">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onOpenEditor(gitTargetPath ?? ticket.relativeDir)}
          >
            Open in VS Code
          </button>
          {prHref ? (
            <a href={prHref} target="_blank" rel="noreferrer" className="btn">
              {openPrLabel}
            </a>
          ) : null}
          <ActionMenu
            label="Actions"
            ariaLabel="Ticket actions"
            items={[
              {
                id: "terminal",
                label: "Open Terminal",
                onSelect: () => onOpenTerminal({ path: gitTargetPath ?? ticket.relativeDir }),
              },
              {
                id: "copy-resume",
                label: "Copy resume prompt",
                onSelect: () => onCopyTicketPrompt(ticket),
              },
              ...(ticket.matchedPr?.checks === "fail" && onFixFailingCI
                ? [
                    {
                      id: "fix-ci",
                      label: "Fix failing CI with agent",
                      onSelect: () => onFixFailingCI(ticket),
                    },
                  ]
                : []),
              {
                id: "archive",
                label: "Archive ticket",
                tone: "danger",
                onSelect: () => onArchiveTicket(ticket.key),
              },
            ]}
          />
        </div>
      </div>

      <div className="nav-tabs" role="tablist" aria-label="Ticket workspace">
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "overview"}
          className="nav-tab"
          onClick={() => setSubTab("overview")}
        >
          Overview
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "diff"}
          className="nav-tab"
          onClick={() => setSubTab("diff")}
        >
          Diff &amp; Commits
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "pr"}
          className="nav-tab"
          onClick={() => setSubTab("pr")}
        >
          PR &amp; CI
          {ticket.matchedPr
            ? ` (#${ticket.matchedPr.number}${isClosedOrMergedPr && matchedPrState ? ` · ${matchedPrState}` : ""})`
            : ""}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "docs"}
          className="nav-tab"
          onClick={() => setSubTab("docs")}
        >
          Docs ({orderedFiles.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subTab === "sessions"}
          className="nav-tab"
          onClick={() => setSubTab("sessions")}
        >
          Sessions ({relatedSessions.length})
        </button>
      </div>

      <div style={{ marginTop: "18px" }}>
        {subTab === "overview" ? (
          <div>
            <div className="workspace-meta-grid">
              <div>
                <span className="situation-label">Folder</span>
                <span className="code-chip">{ticket.relativeDir}</span>
              </div>
              {gitTargetPath ? (
                <div>
                  <span className="situation-label">Working Tree</span>
                  <span className="code-chip">{gitTargetPath}</span>
                </div>
              ) : null}
              {ticket.reviewVerdict ? (
                <div>
                  <span className="situation-label">Review Verdict</span>
                  <span>{ticket.reviewVerdict}</span>
                </div>
              ) : null}
              {ticket.reviewHead ? (
                <div>
                  <span className="situation-label">Reviewed HEAD</span>
                  <span className="code-chip">{ticket.reviewHead}</span>
                </div>
              ) : null}
            </div>

            {ticket.leftSummary ? (
              <div style={{ marginTop: "16px" }}>
                <div className="section-heading" style={{ marginTop: 0 }}>
                  <span>Where it left off</span>
                </div>
                <p className="ledger-row-note" style={{ color: "var(--ink)" }}>
                  <InlineMarkdown text={ticket.leftSummary} />
                </p>
              </div>
            ) : null}

            {ticket.openBlockers.length > 0 ? (
              <div style={{ marginTop: "16px" }}>
                <div className="section-heading" style={{ marginTop: 0 }}>
                  <span>Open blockers</span>
                  <span>{ticket.openBlockers.length}</span>
                </div>
                <ul className="decision-list">
                  {ticket.openBlockers.map((blocker, index) => (
                    <li key={`${ticket.key}-ws-blk-${index}`}>
                      <InlineMarkdown text={blocker} />
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {decisionGroup ? (
              <div style={{ marginTop: "18px" }}>
                <div className="section-heading" style={{ marginTop: 0 }}>
                  <span>Linked decisions</span>
                </div>
                <DecisionGroupCard
                  group={decisionGroup}
                  onOpenSource={() => setSubTab("docs")}
                  onOpenEditor={onOpenEditor}
                  onCopyText={onCopyText}
                  onArchive={() => onArchiveTicket(ticket.key)}
                  onSaveDecision={onSaveDecision}
                />
              </div>
            ) : null}

            {ticket.matchedPr || prHref ? (
              <div style={{ marginTop: "18px" }}>
                <div className="section-heading" style={{ marginTop: 0 }}>
                  <span>Pull request &amp; CI</span>
                  {ticket.matchedPr ? (
                    <button
                      type="button"
                      className="decision-expand-btn"
                      onClick={() => setSubTab("pr")}
                    >
                      Inspect PR &amp; CI →
                    </button>
                  ) : null}
                </div>
                <div className="overview-summary-card">
                  <div className="ledger-row-main">
                    {ticket.matchedPr ? (
                      <>
                        <div className="ledger-row-meta">
                          <span className="code-chip">#{ticket.matchedPr.number}</span>
                          <span
                            className={`stamp ${
                              matchedPrState === "CLOSED" ? "stamp-other" : "stamp-ok"
                            }`}
                          >
                            {matchedPrState ?? ticket.matchedPr.state}
                          </span>
                          {ticket.matchedPr.draft ? (
                            <span className="stamp stamp-new">Draft</span>
                          ) : null}
                          {ticket.matchedPr.checks !== "none" ? (
                            <span
                              className={`stamp stamp-${checkConclusionTone(
                                ticket.matchedPr.checks,
                              )}`}
                            >
                              CI {ticket.matchedPr.checks}
                            </span>
                          ) : null}
                          {ticket.matchedPr.branch ? (
                            <span className="code-chip">{ticket.matchedPr.branch}</span>
                          ) : null}
                          {prState.status === "success" ? (
                            <span className="ledger-row-note" style={{ margin: 0 }}>
                              +{prState.data.additions} / -{prState.data.deletions} ·{" "}
                              {prState.data.changedFiles} files
                            </span>
                          ) : null}
                        </div>
                        <div className="ledger-row-title">{ticket.matchedPr.title}</div>
                      </>
                    ) : (
                      <div className="ledger-row-title">Linked pull request</div>
                    )}
                  </div>
                  <div className="ledger-row-actions">
                    {ticket.matchedPr?.checks === "fail" && onFixFailingCI ? (
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => onFixFailingCI(ticket)}
                      >
                        Fix CI
                      </button>
                    ) : null}
                    {prHref ? (
                      <a href={prHref} target="_blank" rel="noreferrer" className="btn">
                        Open on host ↗
                      </a>
                    ) : null}
                  </div>
                </div>
              </div>
            ) : null}

            {relatedSessions.length > 0 ? (
              <div style={{ marginTop: "18px" }}>
                <div className="section-heading" style={{ marginTop: 0 }}>
                  <span>Linked agent sessions ({relatedSessions.length})</span>
                  <button
                    type="button"
                    className="decision-expand-btn"
                    onClick={() => setSubTab("sessions")}
                  >
                    All sessions →
                  </button>
                </div>
                <div className="ledger-list">
                  {relatedSessions.slice(0, 3).map((session) => {
                    const badge = overviewSessionBadge(session);
                    return (
                      <div
                        key={`${session.harness}:${session.sessionId}`}
                        className="overview-session-row"
                      >
                        <div className="ledger-row-main">
                          <div className="ledger-row-meta" style={{ marginBottom: "2px" }}>
                            <span className="code-chip">{session.harness}</span>
                            <span className={`stamp ${badge.toneClass}`}>{badge.label}</span>
                            {session.branch ? (
                              <span className="code-chip">{session.branch}</span>
                            ) : null}
                          </div>
                          <div className="ledger-row-title" style={{ fontSize: "0.9rem" }}>
                            {session.title}
                          </div>
                          {session.lastSnippet ? (
                            <p className="fleet-card-snippet" style={{ marginTop: "2px" }}>
                              <InlineMarkdown text={session.lastSnippet} />
                            </p>
                          ) : null}
                        </div>
                        <div className="ledger-row-actions">
                          <button
                            type="button"
                            className="btn"
                            onClick={() =>
                              onInspectSession
                                ? onInspectSession(session.sessionId)
                                : setSubTab("sessions")
                            }
                          >
                            Inspect →
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {primaryDocFile ? (
              <div style={{ marginTop: "18px" }}>
                <div className="section-heading" style={{ marginTop: 0 }}>
                  <span>Latest document · {fileBasename(primaryDocFile)}</span>
                  <div className="ledger-row-actions">
                    <button
                      type="button"
                      className="decision-expand-btn"
                      onClick={() => {
                        setSelectedFile(primaryDocFile);
                        setSubTab("docs");
                      }}
                    >
                      Open in Docs ({orderedFiles.length}) →
                    </button>
                    <button
                      type="button"
                      className="btn"
                      style={{ padding: "3px 8px", fontSize: "0.74rem" }}
                      onClick={() => onOpenEditor(primaryDocFile)}
                    >
                      Edit
                    </button>
                  </div>
                </div>
                <div className="overview-doc-card">
                  {docState.status === "loading" ? (
                    <p className="ledger-row-note">
                      Loading {fileBasename(primaryDocFile)}...
                    </p>
                  ) : docState.status === "error" ? (
                    <p className="ledger-row-note" style={{ color: "var(--hold)" }}>
                      {docState.message}
                    </p>
                  ) : (
                    <div className="overview-doc-body">
                      {isMarkdownPath(primaryDocFile) ? (
                        <MarkdownPreview
                          content={docState.data.content}
                          stripLeadingHeading={ticket.title}
                        />
                      ) : (
                        <pre className="code-preview">
                          <code>{docState.data.content}</code>
                        </pre>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ) : null}
          </div>
        ) : subTab === "diff" ? (
          !gitTargetPath ? (
            <p className="ledger-row-note">
              No local repository or worktree path resolved for {ticket.repo}.
            </p>
          ) : (
            <div>
              <div className="filter-bar" style={{ justifyContent: "space-between", marginBottom: "10px" }}>
                <div className="ledger-row-meta" style={{ marginBottom: 0 }}>
                  <span className="code-chip">{gitTargetPath}</span>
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
                <div className="ledger-row-actions">
                  {inspectState.status === "success" ? (
                    <button
                      type="button"
                      className="btn"
                      onClick={() => setShowFilesSidebar((current) => !current)}
                    >
                      {showFilesSidebar
                        ? "Hide files"
                        : `Show files (${inspectState.data.files.length})`}
                    </button>
                  ) : null}
                  <button type="button" className="btn" onClick={loadGitDiff}>
                    Refresh diff
                  </button>
                </div>
              </div>

              {inspectState.status === "loading" ? (
                <p className="ledger-row-note">Loading git working tree &amp; commits...</p>
              ) : inspectState.status === "error" ? (
                <p className="ledger-row-note" style={{ color: "var(--hold)" }}>
                  {inspectState.message}
                </p>
              ) : (
                <div
                  className={showFilesSidebar ? "diff-split-grid" : "diff-split-grid diff-split-grid-hidden"}
                  style={{ "--diff-sidebar-width": `${diffSidebarResize.width}px` }}
                >
                  {showFilesSidebar ? (
                    <>
                      <div className="diff-sidebar">
                        <div className="section-heading" style={{ marginTop: 0 }}>
                          <span>Changed files</span>
                          <span>{inspectState.data.files.length}</span>
                        </div>
                        <div className="changed-file-list">
                          <button
                            type="button"
                            className={
                              selectedDiffFile === null && !selectedCommitHash
                                ? "changed-file-btn changed-file-btn-active"
                                : "changed-file-btn"
                            }
                            onClick={() => handleSelectDiffFile(null)}
                          >
                            All tracked changes
                          </button>
                          {inspectState.data.files.map((changedFile) => {
                            const badge = gitStatusBadge(changedFile.kind);
                            const split = splitFilePath(changedFile.path);
                            return (
                              <Tooltip key={changedFile.path} content={`${badge.label}: ${changedFile.path}`}>
                                <button
                                  type="button"
                                  className={
                                    !selectedCommitHash && selectedDiffFile === changedFile.path
                                      ? "changed-file-btn changed-file-btn-active"
                                      : "changed-file-btn"
                                  }
                                  onClick={() => handleSelectDiffFile(changedFile.path)}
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

                        {inspectState.data.commits.length > 0 ? (
                          <>
                            <div className="section-heading" style={{ marginTop: "16px" }}>
                              <span>Commits</span>
                              <span>{inspectState.data.commits.length}</span>
                            </div>
                            <div className="commit-list">
                              {inspectState.data.commits.map((commit) => {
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
                                    <span className="code-chip">{commit.shortHash}</span>
                                    <span className="commit-subject">{commit.subject}</span>
                                    <span className="ledger-row-note" style={{ margin: 0 }}>
                                      {commit.author} · {commit.relativeTime}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          </>
                        ) : null}
                      </div>

                      <ResizeHandle
                        label="Resize changed files pane"
                        width={diffSidebarResize.width}
                        minWidth={150}
                        maxWidth={420}
                        isDragging={diffSidebarResize.isDragging}
                        onPointerDown={diffSidebarResize.startResize}
                        onStep={diffSidebarResize.adjustBy}
                        onReset={diffSidebarResize.resetWidth}
                      />
                    </>
                  ) : null}

                  <div className="diff-main">
                    {selectedCommitHash && commitState ? (
                      <CommitInspectorPanel
                        commits={inspectState.data.commits}
                        selectedCommitHash={selectedCommitHash}
                        commitState={commitState}
                        selectedCommitFile={selectedCommitFile}
                        commitFileState={commitFileState}
                        onSelectCommit={handleSelectCommit}
                        onSelectCommitFile={handleSelectCommitFile}
                        onBackToWorkingTree={clearCommitSelection}
                        onCopyHash={(hash) => onCopyText(hash, `Copied commit ${hash.slice(0, 7)}`)}
                      />
                    ) : selectedDiffFile && fileDiffState ? (
                      fileDiffState.status === "loading" ? (
                        <p className="ledger-row-note">
                          Loading diff for {selectedDiffFile}...
                        </p>
                      ) : fileDiffState.status === "error" ? (
                        <p className="ledger-row-note" style={{ color: "var(--hold)" }}>
                          {fileDiffState.message}
                        </p>
                      ) : (
                        <DiffViewer
                          diff={fileDiffState.data.diff}
                          truncated={fileDiffState.data.truncated}
                          emptyMessage={`No tracked diff for ${selectedDiffFile}.`}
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
          )
        ) : subTab === "pr" ? (
          !ticket.matchedPr ? (
            <div>
              <p className="ledger-row-note">
                No GitHub/GitLab pull request matched automatically for {ticket.key}.
              </p>
              {prHref ? (
                <a href={prHref} target="_blank" rel="noreferrer" className="btn">
                  Open linked PR
                </a>
              ) : null}
            </div>
          ) : prState.status === "loading" ? (
            <p className="ledger-row-note">
              Loading live PR #{ticket.matchedPr.number} checks and comments...
            </p>
          ) : prState.status === "error" ? (
            <div>
              <p className="ledger-row-note" style={{ color: "var(--hold)" }}>
                {prState.message}
              </p>
              <button type="button" className="btn" onClick={loadPRDetails}>
                Retry PR lookup
              </button>
            </div>
          ) : (
            <div>
              {prState.data.notice ? (
                <div className="notice-banner" role="status" style={{ marginBottom: "14px" }}>
                  {prState.data.notice}
                </div>
              ) : null}
              <div className="ledger-row" style={{ paddingLeft: 0, paddingRight: 0 }}>
                <div className="ledger-row-main">
                  <div className="ledger-row-meta">
                    <span className="stamp stamp-ok">{prState.data.state}</span>
                    {prState.data.draft ? <span className="stamp stamp-new">Draft</span> : null}
                    {prState.data.reviewDecision ? (
                      <span className="code-chip">{prState.data.reviewDecision}</span>
                    ) : null}
                    {prState.data.mergeable ? (
                      <span className="code-chip">{prState.data.mergeable}</span>
                    ) : null}
                    <span className="code-chip">
                      {prState.data.baseBranch} ← {prState.data.headBranch}
                    </span>
                    <span className="ledger-row-note" style={{ margin: 0 }}>
                      +{prState.data.additions} / -{prState.data.deletions} ·{" "}
                      {prState.data.changedFiles} files
                    </span>
                  </div>
                  <h3 className="ledger-row-title">{prState.data.title}</h3>
                </div>
                <div className="ledger-row-actions">
                  <button type="button" className="btn" onClick={loadPRDetails}>
                    Refresh PR
                  </button>
                  {prState.data.url ? (
                    <a
                      href={prState.data.url}
                      target="_blank"
                      rel="noreferrer"
                      className="btn btn-primary"
                    >
                      Open on host
                    </a>
                  ) : null}
                </div>
              </div>

              <div className="section-heading">
                <span>CI Checks</span>
                <span>{prState.data.checks.length}</span>
              </div>
              {prState.data.checks.length === 0 ? (
                <p className="ledger-row-note">No CI checks reported.</p>
              ) : (
                <div className="ledger-list">
                  {prState.data.checks.map((check) => (
                    <div key={`${check.name}:${check.detailsUrl ?? ""}`} className="ledger-row">
                      <div className="ledger-row-main">
                        <strong>{check.name}</strong>
                      </div>
                      <div className="ledger-row-actions">
                        <span className={`stamp stamp-${checkConclusionTone(check.conclusion)}`}>
                          {check.conclusion}
                        </span>
                        {check.conclusion === "fail" && onFixFailingCI ? (
                          <button
                            type="button"
                            className="btn btn-primary"
                            onClick={() => onFixFailingCI(ticket, check.name, check.detailsUrl)}
                          >
                            Fix with Agent
                          </button>
                        ) : null}
                        {check.detailsUrl ? (
                          <a
                            href={check.detailsUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="btn"
                          >
                            Logs
                          </a>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="section-heading">
                <span>Review comments</span>
                <span>{prState.data.comments.length}</span>
              </div>
              {prState.data.comments.length === 0 ? (
                <p className="ledger-row-note">No review or PR comments recorded.</p>
              ) : (
                <div className="ledger-list">
                  {prState.data.comments.map((comment, index) => (
                    <div key={`prc-${index}`} className="ledger-row">
                      <div className="ledger-row-main">
                        <div className="ledger-row-meta">
                          <span className="code-chip">{comment.author}</span>
                          {comment.createdAt ? (
                            <span className="ledger-row-note" style={{ margin: 0 }}>
                              {comment.createdAt}
                            </span>
                          ) : null}
                        </div>
                        <p className="ledger-row-note" style={{ color: "var(--ink)" }}>
                          {comment.body}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )
        ) : subTab === "docs" ? (
          <div>
            {orderedFiles.length > 0 ? (
              <div className="drawer-file-bar" style={{ paddingLeft: 0, paddingRight: 0 }}>
                <div className="drawer-file-tabs" role="tablist" aria-label="Files">
                  {primaryDocTabs.map((filePath) => (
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
                {orderedFiles.length > maxVisibleDocTabs ? (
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

            <div style={{ paddingTop: "14px" }}>
              {!selectedFile ? (
                <p className="ledger-row-note">No readable files in this ticket folder.</p>
              ) : docState.status === "loading" ? (
                <p className="ledger-row-note">Loading document...</p>
              ) : docState.status === "error" ? (
                <p className="ledger-row-note" style={{ color: "var(--hold)" }}>
                  {docState.message}
                </p>
              ) : (
                <>
                  {isMarkdownPath(selectedFile) ? (
                    <MarkdownPreview content={docState.data.content} />
                  ) : (
                    <pre className="code-preview">
                      <code>{docState.data.content}</code>
                    </pre>
                  )}
                  {docState.data.truncated ? (
                    <p className="notice-banner">Preview truncated at 512 KiB.</p>
                  ) : null}
                </>
              )}
            </div>
          </div>
        ) : relatedSessions.length === 0 ? (
          <p className="ledger-row-note">
            No recent Claude Code, Codex, or Antigravity sessions matched {ticket.key} or {ticket.repo} in the last 24h.
          </p>
        ) : (
          <div className="ledger-list">
            {relatedSessions.map((session) => (
              <RadarSessionRow
                key={`${session.harness}:${session.sessionId}`}
                session={session}
                onCopyResume={(command) =>
                  onCopyText(command, `Copied ${command}`)
                }
                onOpenEditor={onOpenEditor}
                onOpenTerminal={onOpenTerminal}
                onInspectSession={onInspectSession}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
