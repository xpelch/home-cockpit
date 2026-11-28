import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { CockpitClient } from "../api/client";
import { splitFilePath } from "../domain/gitStatusBadge";
import { useResizableWidth } from "../domain/useResizableWidth";
import type {
  AgentSession,
  AsyncState,
  FileDiffPreview,
  OpenTerminalInput,
  RadarSnapshot,
  RepoStatus,
  WorkingTreeInspection,
  WorktreeStatus,
} from "../domain/types";
import { ActionMenu, type ActionMenuItem } from "./ActionMenu";
import type { DiffLineReference } from "./DiffViewer";
import { DiffWorkspace } from "./DiffWorkspace";
import { InlineMarkdown } from "./MarkdownPreview";
import { ResizeHandle } from "./ResizeHandle";
import { Tooltip } from "./Tooltip";

type RepoFilterMode = "all" | "attention";

function parseRepoFilterMode(value: string): RepoFilterMode {
  return value === "attention" ? "attention" : "all";
}

interface ReposViewProps {
  readonly repos: readonly RepoStatus[];
  readonly radar?: RadarSnapshot | null;
  readonly client: CockpitClient;
  readonly fetchingRepo: string | null;
  readonly selectedPath?: string | null;
  readonly onSelectPath?: (path: string) => void;
  readonly masterWidth?: number;
  readonly masterResizeHandle?: ReactNode;
  readonly masterCollapsed?: boolean;
  readonly onToggleMasterCollapsed?: () => void;
  readonly onOpenEditor: (targetPath: string) => void;
  readonly onOpenTerminal: (input: OpenTerminalInput) => void;
  readonly onGitFetch: (repoName: string) => void;
  readonly onRemoveWorktree: (repoName: string, worktreePath: string) => void;
  readonly onInspectSession?: (sessionId: string) => void;
  readonly onSteerSessionWithDraft?: (sessionId: string, prompt: string) => void;
  readonly onCopyText?: (text: string, message: string) => void;
}

function normalizePathKey(rawPath: string): string {
  return rawPath.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

function isActionableRepoSession(session: AgentSession): boolean {
  return (
    session.state === "active" ||
    session.state === "expiring" ||
    session.activityPhase === "waiting-input" ||
    session.lastSteer?.status === "running"
  );
}

function sessionPriorityRank(session: AgentSession): number {
  if (session.activityPhase === "waiting-input") return 0;
  if (session.lastSteer?.status === "running") return 1;
  if (session.state === "active") return 2;
  return 3;
}

function findPathSessions(
  targetPath: string,
  repoName: string,
  isPrimaryRepo: boolean,
  radar: RadarSnapshot | null | undefined,
  repoWorktrees: readonly WorktreeStatus[] = [],
): readonly AgentSession[] {
  if (!radar) {
    return [];
  }
  const normTarget = normalizePathKey(targetPath);
  const worktreePaths = repoWorktrees.map((worktree) => normalizePathKey(worktree.path));

  return radar.sessions
    .filter((session) => {
      if (!isActionableRepoSession(session)) {
        return false;
      }
      const normCwd = session.cwd ? normalizePathKey(session.cwd) : "";
      if (
        normCwd !== "" &&
        (normCwd === normTarget || normCwd.startsWith(`${normTarget}/`))
      ) {
        return true;
      }
      if (isPrimaryRepo && session.belongsToWorkspace && session.matchedRepo === repoName) {
        if (normCwd === "") {
          return true;
        }
        const belongsToOtherWorktree = worktreePaths.some(
          (wtPath) =>
            wtPath !== normTarget &&
            (normCwd === wtPath || normCwd.startsWith(`${wtPath}/`)),
        );
        return !belongsToOtherWorktree;
      }
      return false;
    })
    .sort((left, right) => sessionPriorityRank(left) - sessionPriorityRank(right));
}

interface RepoTargetSelection {
  readonly kind: "repo" | "worktree";
  readonly repo: RepoStatus;
  readonly worktree?: WorktreeStatus;
  readonly path: string;
  readonly label: string;
}

function repoNeedsAttention(repo: RepoStatus): boolean {
  if (repo.missing || repo.dirtyCount > 0 || repo.openPrs > 0 || Boolean(repo.error)) {
    return true;
  }
  return repo.worktrees.some(
    (worktree) => !worktree.isDetached || !worktree.isClean || worktree.canSafelyRemove,
  );
}

function compareRepos(left: RepoStatus, right: RepoStatus): number {
  const rank = (repo: RepoStatus): number => {
    if (repo.dirtyCount > 0) return 0;
    if (repoNeedsAttention(repo)) return 1;
    if (!repo.missing) return 2;
    return 3;
  };
  const rankDiff = rank(left) - rank(right);
  if (rankDiff !== 0) {
    return rankDiff;
  }
  return left.name.localeCompare(right.name);
}

export function resolveDefaultRepoTargetPath(repos: readonly RepoStatus[]): string | null {
  const sorted = [...repos].sort(compareRepos);
  const firstDirty = sorted.find((repo) => !repo.missing && repo.dirtyCount > 0);
  if (firstDirty) {
    return firstDirty.path;
  }
  const firstPresent = sorted.find((repo) => !repo.missing);
  if (firstPresent) {
    return firstPresent.path;
  }
  return sorted[0]?.path ?? null;
}

function worktreeSafetyLabel(worktree: WorktreeStatus): string {
  if (worktree.isDetached) {
    return "Protected pool slot";
  }
  if (!worktree.isClean) {
    return `${worktree.dirtyCount} dirty`;
  }
  if (worktree.mergedPr) {
    return `Clean · PR #${worktree.mergedPr.number} merged`;
  }
  if (worktree.isMerged) {
    return "Clean · merged";
  }
  return "Unmerged";
}

export function ReposView({
  repos,
  radar,
  client,
  fetchingRepo,
  selectedPath: controlledSelectedPath,
  onSelectPath,
  masterWidth,
  masterResizeHandle,
  masterCollapsed = false,
  onToggleMasterCollapsed,
  onOpenEditor,
  onOpenTerminal,
  onGitFetch,
  onRemoveWorktree,
  onInspectSession,
  onSteerSessionWithDraft,
  onCopyText,
}: ReposViewProps): ReactNode {
  const [filterMode, setFilterMode] = useState<RepoFilterMode>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [expandedPoolRepos, setExpandedPoolRepos] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [internalSelectedPath, setInternalSelectedPath] = useState<string | null>(null);
  const [pendingRemovePath, setPendingRemovePath] = useState<string | null>(null);
  const [conflictBannerCollapsed, setConflictBannerCollapsed] = useState<boolean>(false);
  const [showFilesSidebar, setShowFilesSidebar] = useState<boolean>(true);
  const diffSidebarResize = useResizableWidth("home-cockpit-diff-sidebar-width", 235, 170, 440);

  const selectedPath =
    controlledSelectedPath !== undefined ? controlledSelectedPath : internalSelectedPath;
  const selectTargetPath = (nextPath: string): void => {
    setInternalSelectedPath(nextPath);
    onSelectPath?.(nextPath);
  };

  const [inspectState, setInspectState] = useState<AsyncState<WorkingTreeInspection>>({
    status: "loading",
  });
  const [selectedFile, setSelectedFile] = useState<string | null>(null);
  const [fileDiffState, setFileDiffState] = useState<AsyncState<FileDiffPreview> | null>(
    null,
  );
  const pendingFileSelectRef = useRef<string | null>(null);
  const inspectSeqRef = useRef<number>(0);

  const sortedRepos = useMemo(() => [...repos].sort(compareRepos), [repos]);
  const attentionRepos = sortedRepos.filter(repoNeedsAttention);
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const baseRepos = filterMode === "attention" ? attentionRepos : sortedRepos;
  const visibleRepos =
    normalizedQuery === ""
      ? baseRepos
      : baseRepos.filter((repo) => {
          if (
            repo.name.toLowerCase().includes(normalizedQuery) ||
            repo.scope.toLowerCase().includes(normalizedQuery) ||
            repo.branch.toLowerCase().includes(normalizedQuery)
          ) {
            return true;
          }
          return repo.worktrees.some(
            (wt) =>
              wt.branch.toLowerCase().includes(normalizedQuery) ||
              wt.path.toLowerCase().includes(normalizedQuery),
          );
        });

  const allTargets = useMemo(() => {
    const targets: RepoTargetSelection[] = [];
    for (const repo of visibleRepos) {
      targets.push({
        kind: "repo",
        repo,
        path: repo.path,
        label: `${repo.name} · ${repo.branch || repo.defaultBranch || "repo"}`,
      });
      for (const worktree of repo.worktrees) {
        targets.push({
          kind: "worktree",
          repo,
          worktree,
          path: worktree.path,
          label: `${repo.name} · ${worktree.branch}`,
        });
      }
    }
    return targets;
  }, [visibleRepos]);

  const activeTarget = useMemo(() => {
    if (selectedPath) {
      const explicit = allTargets.find((target) => target.path === selectedPath);
      if (explicit) {
        return explicit;
      }
    }
    return (
      allTargets.find((target) => !target.repo.missing && target.repo.dirtyCount > 0) ??
      allTargets.find((target) => !target.repo.missing) ??
      allTargets[0] ??
      null
    );
  }, [allTargets, selectedPath]);

  const activeInspectPath =
    activeTarget && !activeTarget.repo.missing ? activeTarget.path : null;
  const activeBaseBranch = activeTarget?.repo.defaultBranch;

  const loadFileDiff = useCallback(
    (inspectPath: string | null, filePath: string | null): void => {
      setSelectedFile(filePath);
      if (!inspectPath || !filePath) {
        setFileDiffState(null);
        return;
      }
      setFileDiffState({ status: "loading" });
      client
        .fetchFileDiff(inspectPath, filePath)
        .then((preview) => {
          setFileDiffState({ status: "success", data: preview });
        })
        .catch((error: unknown) => {
          const message =
            error instanceof Error ? error.message : "Failed to load file diff";
          setFileDiffState({ status: "error", message });
        });
    },
    [client],
  );

  const loadInspection = useCallback((): void => {
    if (!activeInspectPath) {
      return;
    }
    const requestSeq = ++inspectSeqRef.current;
    setInspectState({ status: "loading" });
    setSelectedFile(null);
    setFileDiffState(null);
    client
      .fetchGitInspect(activeInspectPath, activeBaseBranch)
      .then((inspection) => {
        if (inspectSeqRef.current !== requestSeq) {
          return;
        }
        setInspectState({ status: "success", data: inspection });

        const pendingFile = pendingFileSelectRef.current;
        if (pendingFile) {
          pendingFileSelectRef.current = null;
          const normPending = normalizePathKey(pendingFile);
          const matchedFile = inspection.files.find(
            (item) => normalizePathKey(item.path) === normPending,
          );
          if (matchedFile) {
            loadFileDiff(activeInspectPath, matchedFile.path);
            return;
          }
        }

        const firstFile = inspection.files[0];
        if (inspection.diff.trim() === "" && firstFile) {
          loadFileDiff(activeInspectPath, firstFile.path);
        }
      })
      .catch((error: unknown) => {
        if (inspectSeqRef.current !== requestSeq) {
          return;
        }
        const message =
          error instanceof Error ? error.message : "Failed to inspect working tree";
        setInspectState({ status: "error", message });
      });
  }, [activeBaseBranch, activeInspectPath, client, loadFileDiff]);

  useEffect(() => {
    setConflictBannerCollapsed(false);
    loadInspection();
  }, [loadInspection]);

  const handleSelectFile = (filePath: string | null): void => {
    loadFileDiff(activeInspectPath, filePath);
  };

  const handleJumpToConflict = (targetPath: string, filePath: string): void => {
    const normTargetPath = normalizePathKey(targetPath);
    const matchingRepo = repos.find((repo) =>
      repo.worktrees.some((wt) => normalizePathKey(wt.path) === normTargetPath),
    );
    const matchingWorktree = matchingRepo?.worktrees.find(
      (wt) => normalizePathKey(wt.path) === normTargetPath,
    );
    if (matchingRepo && matchingWorktree?.isDetached) {
      setExpandedPoolRepos((previous) => {
        const next = new Set(previous);
        next.add(matchingRepo.name);
        return next;
      });
    }

    if (activeInspectPath && normTargetPath === normalizePathKey(activeInspectPath)) {
      if (inspectState.status === "success") {
        const normFile = normalizePathKey(filePath);
        const matched = inspectState.data.files.find(
          (item) => normalizePathKey(item.path) === normFile,
        );
        if (matched) {
          loadFileDiff(activeInspectPath, matched.path);
        }
      }
      return;
    }

    pendingFileSelectRef.current = filePath;
    setPendingRemovePath(null);
    selectTargetPath(targetPath);
  };

  const togglePool = (repoName: string): void => {
    setExpandedPoolRepos((previous) => {
      const next = new Set(previous);
      if (next.has(repoName)) {
        next.delete(repoName);
      } else {
        next.add(repoName);
      }
      return next;
    });
  };

  const splitStyle: CSSProperties | undefined = masterWidth
    ? { "--master-width": `${masterWidth}px` }
    : undefined;

  return (
    <section
      aria-labelledby="repos-heading"
      className={
        masterCollapsed
          ? "split-workspace split-workspace-master-hidden"
          : "split-workspace"
      }
      style={masterCollapsed ? undefined : splitStyle}
    >
      {!masterCollapsed ? (
        <div className="master-pane">
          <div className="master-pane-header">
            <div className="master-pane-title-row">
              <h2 id="repos-heading" className="master-pane-title">
                Repositories &amp; Worktrees
              </h2>
              <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                <span className="ledger-row-note" style={{ margin: 0 }}>
                  {visibleRepos.length} / {repos.length}
                </span>
                {onToggleMasterCollapsed ? (
                  <button
                    type="button"
                    aria-label="Hide repositories list"
                    title="Hide list pane (])"
                    className="btn master-collapse-btn"
                    onClick={onToggleMasterCollapsed}
                  >
                    «
                  </button>
                ) : null}
              </span>
            </div>

          {repos.length > 0 ? (
            <>
              <input
                type="search"
                data-cockpit-search="true"
                aria-label="Filter repositories"
                className="input-control"
                placeholder="Filter repo, branch, worktree..."
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
              />
              <select
                aria-label="Repository filter"
                className="input-control select-control-compact"
                value={filterMode}
                onChange={(event) => setFilterMode(parseRepoFilterMode(event.target.value))}
              >
                <option value="all">All repos ({repos.length})</option>
                <option value="attention">Needs attention ({attentionRepos.length})</option>
              </select>
            </>
          ) : null}
        </div>

        <div className="master-pane-list" role="listbox" aria-label="Repositories and worktrees">
          {repos.length === 0 ? (
            <p className="ledger-row-note" style={{ padding: "12px" }}>
              No repositories declared in AGENTS.md.
            </p>
          ) : visibleRepos.length === 0 ? (
            <p className="ledger-row-note" style={{ padding: "12px" }}>
              All repositories are clean.
            </p>
          ) : (
            visibleRepos.map((repo) => {
              const dotTone = repo.missing
                ? "hold"
                : repo.dirtyCount > 0
                  ? "new"
                  : "ok";
              const statusLabel = repo.missing
                ? "Not cloned"
                : repo.dirtyCount > 0
                  ? `${repo.dirtyCount} dirty`
                  : "Clean";
              const isRepoSelected =
                activeTarget?.kind === "repo" && activeTarget.repo.name === repo.name;
              const attachedWorktrees = repo.worktrees.filter(
                (worktree) => !worktree.isDetached,
              );
              const detachedWorktrees = repo.worktrees.filter(
                (worktree) => worktree.isDetached,
              );
              const poolExpanded = expandedPoolRepos.has(repo.name);
              const shownWorktrees = poolExpanded
                ? [...attachedWorktrees, ...detachedWorktrees]
                : attachedWorktrees;
              const conflictPaths = new Set<string>();
              for (const conflict of repo.fileConflicts ?? []) {
                for (const conflictPath of conflict.paths) {
                  conflictPaths.add(normalizePathKey(conflictPath));
                }
              }
              const repoSessions = findPathSessions(
                repo.path,
                repo.name,
                true,
                radar,
                repo.worktrees,
              );

              return (
                <div key={repo.name} style={{ display: "flex", flexDirection: "column", gap: "2px" }}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={isRepoSelected}
                    className={
                      isRepoSelected ? "master-item master-item-active" : "master-item"
                    }
                    onClick={() => {
                      setPendingRemovePath(null);
                      selectTargetPath(repo.path);
                    }}
                  >
                    <div className="master-item-top">
                      <span className="master-item-left-meta">
                        <span className={`status-dot status-dot-${dotTone}`} />
                        <strong style={{ color: "var(--ink)" }}>{repo.name}</strong>
                      </span>
                      <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
                        {(repo.fileConflicts?.length ?? 0) > 0 ? (
                          <span className="stamp stamp-hold">Conflict</span>
                        ) : null}
                        <span className={`stamp stamp-${dotTone}`}>{statusLabel}</span>
                      </span>
                    </div>
                    <div className="master-item-top" style={{ marginTop: "2px" }}>
                      <span>{repo.branch || repo.rawPath}</span>
                      <span>
                        {repo.ahead > 0 || repo.behind > 0
                          ? `+${repo.ahead}/-${repo.behind} `
                          : ""}
                        {repo.openPrs > 0 ? `· ${repo.openPrs} PR` : ""}
                      </span>
                    </div>
                    {repoSessions.length > 0 ? (
                      <div className="ticket-agent-pill-row">
                        {repoSessions.slice(0, 1).map((session) => (
                          <span
                            key={session.sessionId}
                            className={
                              session.state === "active" ||
                              session.activityPhase === "waiting-input"
                                ? "ticket-agent-pill ticket-agent-pill-active"
                                : "ticket-agent-pill"
                            }
                          >
                            <span className="live-dot" aria-hidden="true" />
                            {session.harness} ·{" "}
                            {session.activityPhase === "waiting-input"
                              ? "waiting"
                              : session.activityPhase || session.state}
                            {repoSessions.length > 1 ? ` (+${repoSessions.length - 1})` : ""}
                          </span>
                        ))}
                      </div>
                    ) : null}
                    {repo.scope ? (
                      <p className="master-item-snippet">
                        <InlineMarkdown text={repo.scope} />
                      </p>
                    ) : null}
                  </button>

                  {shownWorktrees.map((worktree) => {
                    const isWtSelected =
                      activeTarget?.kind === "worktree" &&
                      activeTarget.path === worktree.path;
                    const wtTone = worktree.isClean ? "ok" : "new";
                    const hasWorktreeConflict = conflictPaths.has(normalizePathKey(worktree.path));
                    const worktreeSessions = findPathSessions(
                      worktree.path,
                      repo.name,
                      false,
                      radar,
                    );
                    return (
                      <button
                        key={worktree.path}
                        type="button"
                        role="option"
                        aria-selected={isWtSelected}
                        className={
                          isWtSelected
                            ? "master-item master-item-nested master-item-active"
                            : "master-item master-item-nested"
                        }
                        onClick={() => {
                          setPendingRemovePath(null);
                          selectTargetPath(worktree.path);
                        }}
                      >
                        <div className="master-item-top">
                          <span className="master-item-left-meta" style={{ flex: "1 1 auto" }}>
                            <span className={`status-dot status-dot-${wtTone}`} />
                            <span
                              className="code-chip"
                              title={worktree.branch}
                              style={{ minWidth: 0, flex: "0 1 auto" }}
                            >
                              {worktree.branch}
                            </span>
                          </span>
                          <span style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
                            {hasWorktreeConflict ? (
                              <span className="stamp stamp-hold">Conflict</span>
                            ) : null}
                            <span>{worktreeSafetyLabel(worktree)}</span>
                          </span>
                        </div>
                        {worktreeSessions.length > 0 ? (
                          <div className="ticket-agent-pill-row">
                            {worktreeSessions
                              .slice(0, 1)
                              .map((session) => (
                                <span
                                  key={session.sessionId}
                                  className={
                                    session.state === "active" ||
                                    session.activityPhase === "waiting-input"
                                      ? "ticket-agent-pill ticket-agent-pill-active"
                                      : "ticket-agent-pill"
                                  }
                                >
                                  <span className="live-dot" aria-hidden="true" />
                                  {session.harness} ·{" "}
                                  {session.activityPhase === "waiting-input"
                                    ? "waiting"
                                    : session.activityPhase || session.state}
                                </span>
                              ))}
                          </div>
                        ) : null}
                        <p className="master-item-snippet">{worktree.path}</p>
                      </button>
                    );
                  })}

                  {detachedWorktrees.length > 0 ? (
                    <button
                      type="button"
                      className="btn"
                      style={{
                        marginLeft: "16px",
                        alignSelf: "flex-start",
                        padding: "3px 8px",
                        fontSize: "0.74rem",
                      }}
                      aria-expanded={poolExpanded}
                      onClick={() => togglePool(repo.name)}
                    >
                      {detachedWorktrees.length} pool slot(s) {poolExpanded ? "▾" : "▸"}
                    </button>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
        </div>
      ) : (
        <h2 id="repos-heading" className="sr-only">
          Repositories &amp; Worktrees
        </h2>
      )}

      {!masterCollapsed ? masterResizeHandle : null}

      <div className="detail-pane">
        {!activeTarget ? (
          <div className="detail-empty-state">
            <strong>No repository selected</strong>
            <span>Select a repository or worktree on the left to inspect its diff and commits.</span>
          </div>
        ) : activeTarget.repo.missing ? (
          <div className="detail-header-card">
            <div className="ledger-row-meta">
              <span className="stamp stamp-hold">Not cloned locally</span>
              <span className="code-chip">{activeTarget.repo.rawPath}</span>
            </div>
            <h3 className="detail-title">{activeTarget.repo.name}</h3>
            {activeTarget.repo.scope ? (
              <p className="ledger-row-note">{activeTarget.repo.scope}</p>
            ) : null}
            <p className="ledger-row-note">
              Expected local path: <span className="code-chip">{activeTarget.repo.path}</span>
            </p>
          </div>
        ) : (
          <div>
            <div className="repo-compact-bar">
              <div className="repo-compact-main">
                <h3 className="repo-compact-title">{activeTarget.label}</h3>
                {inspectState.status === "success" ? (
                  <>
                    <span className="code-chip">{inspectState.data.branch}</span>
                    {inspectState.data.baseBranch &&
                    (inspectState.data.ahead > 0 || inspectState.data.behind > 0) ? (
                      <span className="stamp stamp-new">
                        +{inspectState.data.ahead}/-{inspectState.data.behind} vs{" "}
                        {inspectState.data.baseBranch}
                      </span>
                    ) : null}
                    <span className="stamp stamp-other">
                      {inspectState.data.files.length} changed
                    </span>
                  </>
                ) : activeTarget.worktree ? (
                  <span className="code-chip">{activeTarget.worktree.branch}</span>
                ) : activeTarget.repo.branch ? (
                  <span className="code-chip">{activeTarget.repo.branch}</span>
                ) : null}
                {fetchingRepo === activeTarget.repo.name ? (
                  <span className="stamp stamp-new" role="status">
                    <span className="live-dot" aria-hidden="true" />
                    Fetching…
                  </span>
                ) : null}
                <Tooltip
                  content={
                    activeTarget.repo.scope
                      ? `${activeTarget.path} — ${activeTarget.repo.scope}`
                      : activeTarget.path
                  }
                >
                  <button
                    type="button"
                    className="code-chip chip-btn"
                    onClick={() => onCopyText?.(activeTarget.path, "Copied path")}
                  >
                    {splitFilePath(activeTarget.path).basename || activeTarget.path}
                  </button>
                </Tooltip>
                {onInspectSession
                  ? findPathSessions(
                      activeTarget.path,
                      activeTarget.repo.name,
                      activeTarget.kind === "repo",
                      radar,
                      activeTarget.kind === "repo" ? activeTarget.repo.worktrees : [],
                    ).map((session) => (
                      <button
                        key={session.sessionId}
                        type="button"
                        className={
                          session.state === "active" ||
                          session.activityPhase === "waiting-input"
                            ? "ticket-agent-pill ticket-agent-pill-active chip-btn"
                            : "ticket-agent-pill chip-btn"
                        }
                        onClick={() => onInspectSession(session.sessionId)}
                      >
                        <span className="live-dot" aria-hidden="true" />
                        {session.activityPhase === "waiting-input" ? "Waiting · " : ""}
                        {session.harness} · {session.title} →
                      </button>
                    ))
                  : null}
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
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => onOpenEditor(activeTarget.path)}
                >
                  VS Code
                </button>
                {activeTarget.worktree?.canSafelyRemove &&
                pendingRemovePath === activeTarget.path ? (
                  <>
                    <button
                      type="button"
                      className="btn btn-danger-solid"
                      onClick={() => {
                        const targetRepoName = activeTarget.repo.name;
                        const targetPath = activeTarget.path;
                        setPendingRemovePath(null);
                        selectTargetPath(activeTarget.repo.path);
                        onRemoveWorktree(targetRepoName, targetPath);
                      }}
                    >
                      Confirm remove
                    </button>
                    <button
                      type="button"
                      className="btn"
                      onClick={() => setPendingRemovePath(null)}
                    >
                      Cancel
                    </button>
                  </>
                ) : null}
                <ActionMenu
                  label="Actions"
                  ariaLabel="Repository actions"
                  items={(() => {
                    const menuItems: ActionMenuItem[] = [
                      {
                        id: "terminal",
                        label: "Open Terminal",
                        onSelect: () => onOpenTerminal({ path: activeTarget.path }),
                      },
                      {
                        id: "fetch",
                        label:
                          fetchingRepo === activeTarget.repo.name
                            ? "Fetching..."
                            : "Git Fetch",
                        disabled: fetchingRepo === activeTarget.repo.name,
                        onSelect: () => onGitFetch(activeTarget.repo.name),
                      },
                      {
                        id: "refresh-diff",
                        label: "Refresh diff",
                        onSelect: loadInspection,
                      },
                    ];
                    if (onCopyText) {
                      menuItems.push({
                        id: "copy-path",
                        label: "Copy path",
                        onSelect: () => onCopyText(activeTarget.path, "Copied path"),
                      });
                    }
                    if (
                      activeTarget.worktree?.canSafelyRemove &&
                      pendingRemovePath !== activeTarget.path
                    ) {
                      menuItems.push({
                        id: "remove-worktree",
                        label: "Remove worktree",
                        tone: "danger",
                        onSelect: () => setPendingRemovePath(activeTarget.path),
                      });
                    }
                    return menuItems;
                  })()}
                />
              </div>
            </div>

            {(activeTarget.repo.fileConflicts?.length ?? 0) > 0 ? (
              <div className="conflict-compact-banner" role="alert">
                <div className="conflict-compact-content">
                  <strong>
                    Parallel edit conflict ({activeTarget.repo.fileConflicts?.length ?? 0})
                  </strong>
                  {!conflictBannerCollapsed
                    ? activeTarget.repo.fileConflicts?.map((conflict, conflictIndex) => {
                        const preferredPath =
                          conflict.paths.find(
                            (candidate) =>
                              normalizePathKey(candidate) === normalizePathKey(activeTarget.path),
                          ) ??
                          conflict.paths[0] ??
                          activeTarget.path;
                        return (
                          <span key={conflict.file} className="conflict-item">
                            {conflictIndex > 0 ? "; " : "— "}
                            <button
                              type="button"
                              className="conflict-link-btn"
                              title={`Inspect ${conflict.file} diff`}
                              onClick={() => handleJumpToConflict(preferredPath, conflict.file)}
                            >
                              <code>{conflict.file}</code>
                            </button>{" "}
                            (
                            {conflict.branches.map((branchName, branchIdx) => {
                              const branchPath = conflict.paths[branchIdx] ?? preferredPath;
                              return (
                                <span key={`${conflict.file}-${branchName}-${branchIdx}`}>
                                  {branchIdx > 0 ? " vs " : ""}
                                  <button
                                    type="button"
                                    className="conflict-branch-btn"
                                    title={`Jump to ${branchPath}`}
                                    onClick={() => handleJumpToConflict(branchPath, conflict.file)}
                                  >
                                    {branchName} →
                                  </button>
                                </span>
                              );
                            })}
                            )
                          </span>
                        );
                      })
                    : null}
                </div>
                <button
                  type="button"
                  className="btn conflict-toggle-btn"
                  aria-expanded={!conflictBannerCollapsed}
                  onClick={() => setConflictBannerCollapsed((current) => !current)}
                >
                  {conflictBannerCollapsed ? "Show conflicts ▾" : "Hide conflicts ▴"}
                </button>
              </div>
            ) : null}

            {inspectState.status === "loading" ? (
              <p className="ledger-row-note">Inspecting git status and diff...</p>
            ) : inspectState.status === "error" ? (
              <div className="notice-banner notice-banner-error">
                {inspectState.message}
              </div>
            ) : (
              <DiffWorkspace
                inspectPath={activeTarget.path}
                inspection={inspectState.data}
                client={client}
                showSidebar={showFilesSidebar}
                sidebarWidth={diffSidebarResize.width}
                sidebarResizeHandle={
                  <ResizeHandle
                    label="Resize changed files pane"
                    width={diffSidebarResize.width}
                    minWidth={170}
                    maxWidth={440}
                    isDragging={diffSidebarResize.isDragging}
                    onPointerDown={diffSidebarResize.startResize}
                    onStep={diffSidebarResize.adjustBy}
                    onReset={diffSidebarResize.resetWidth}
                  />
                }
                selectedFile={selectedFile}
                fileDiffState={fileDiffState}
                allChangesLabel="All uncommitted diff"
                emptyWorkingTreeMessage="No diff lines to display for this working tree."
                onSelectFile={handleSelectFile}
                onCopyText={onCopyText}
                onCommentLine={(lineRef: DiffLineReference, commitHash?: string) => {
                  const targetSessions = findPathSessions(
                    activeTarget.path,
                    activeTarget.repo.name,
                    activeTarget.kind === "repo",
                    radar,
                  );
                  const primary = targetSessions[0];
                  const draftText = commitHash
                    ? `Review \`${lineRef.file}:${lineRef.line}\` (commit ${commitHash.slice(0, 7)}): `
                    : `Review \`${lineRef.file}:${lineRef.line}\`: `;
                  if (primary && onSteerSessionWithDraft) {
                    onSteerSessionWithDraft(primary.sessionId, draftText);
                    return;
                  }
                  onCopyText?.(
                    `${lineRef.file}:${lineRef.line}`,
                    `Copied ${lineRef.file}:${lineRef.line}`,
                  );
                }}
              />
            )}
          </div>
        )}
      </div>
    </section>
  );
}
