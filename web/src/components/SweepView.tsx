import { useEffect, useState, type ReactNode } from "react";
import type { TriagePartition } from "../domain/triage";
import type {
  SessionSweepMode,
  SweepItemInput,
  SweepResult,
  SweepSessionsResponse,
  SweepableSession,
} from "../domain/types";
import { Tooltip } from "./Tooltip";

interface SweepViewProps {
  readonly partition: TriagePartition;
  readonly sweepSessions: SweepSessionsResponse | null;
  readonly isSweeping: boolean;
  readonly lastSweepResult: SweepResult | null;
  readonly onDismissResult: () => void;
  readonly onRunSweep: (items: readonly SweepItemInput[]) => void;
  readonly onRefreshSessions: () => void;
}

interface SweepCandidate {
  readonly selectionKey: string;
  readonly item: SweepItemInput;
}

const remotePreviewLimit = 5;
const initialSessionLimit = 10;
const sessionPageStep = 25;

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  if (bytes >= 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${bytes} B`;
}

function collectDefaultKeys(partition: TriagePartition): string[] {
  const keys: string[] = [];
  for (const handoff of partition.sweepAutoResumes) {
    keys.push(`handoff:${handoff.filename}`);
  }
  for (const ticket of partition.sweepMergedTickets) {
    keys.push(`ticket:${ticket.key}`);
  }
  for (const target of partition.sweepWorktrees) {
    keys.push(`worktree:${target.worktree.path}`);
  }
  return keys;
}

function collectMergedKeys(partition: TriagePartition): string[] {
  const keys: string[] = [];
  for (const ticket of partition.sweepMergedTickets) {
    keys.push(`ticket:${ticket.key}`);
  }
  for (const target of partition.sweepWorktrees) {
    keys.push(`worktree:${target.worktree.path}`);
  }
  for (const remoteTarget of partition.sweepRemoteBranches) {
    keys.push(`remote:${remoteTarget.repoName}:${remoteTarget.branch}`);
  }
  return keys;
}

export function SweepView({
  partition,
  sweepSessions,
  isSweeping,
  lastSweepResult,
  onDismissResult,
  onRunSweep,
  onRefreshSessions,
}: SweepViewProps): ReactNode {
  const [selectedKeys, setSelectedKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [deleteRemoteWithWorktree, setDeleteRemoteWithWorktree] = useState<boolean>(false);
  const [sessionScope, setSessionScope] = useState<"workspace" | "all">("workspace");
  const [sessionMode, setSessionMode] = useState<SessionSweepMode>("archive");
  const [remoteQuery, setRemoteQuery] = useState<string>("");
  const [showAllRemote, setShowAllRemote] = useState<boolean>(false);
  const [sessionQuery, setSessionQuery] = useState<string>("");
  const [sessionVisibleLimit, setSessionVisibleLimit] = useState<number>(initialSessionLimit);
  const [confirmingIrreversible, setConfirmingIrreversible] = useState<boolean>(false);

  const allSessions = sweepSessions?.sessions ?? [];
  const scopedSessions: readonly SweepableSession[] =
    sessionScope === "workspace"
      ? allSessions.filter((session) => session.belongsToWorkspace)
      : allSessions;

  const normalizedSessionQuery = sessionQuery.trim().toLowerCase();
  const filteredSessions =
    normalizedSessionQuery === ""
      ? scopedSessions
      : scopedSessions.filter((session) =>
          [
            session.title,
            session.matchedRepo ?? "",
            session.cwd,
            session.shortId,
            session.harness,
          ]
            .join(" ")
            .toLowerCase()
            .includes(normalizedSessionQuery),
        );

  const normalizedRemoteQuery = remoteQuery.trim().toLowerCase();
  const filteredRemoteBranches =
    normalizedRemoteQuery === ""
      ? partition.sweepRemoteBranches
      : partition.sweepRemoteBranches.filter((remoteTarget) =>
          `${remoteTarget.repoName} ${remoteTarget.branch}`
            .toLowerCase()
            .includes(normalizedRemoteQuery),
        );

  const allCandidates: SweepCandidate[] = [
    ...partition.sweepAutoResumes.map((handoff) => ({
      selectionKey: `handoff:${handoff.filename}`,
      item: { kind: "handoff" as const, id: handoff.filename },
    })),
    ...partition.sweepMergedTickets.map((ticket) => ({
      selectionKey: `ticket:${ticket.key}`,
      item: { kind: "ticket" as const, id: ticket.key },
    })),
    ...partition.sweepWorktrees.map((target) => ({
      selectionKey: `worktree:${target.worktree.path}`,
      item: {
        kind: "worktree" as const,
        id: target.worktree.path,
        repoName: target.repoName,
        deleteRemote: deleteRemoteWithWorktree,
      },
    })),
    ...partition.sweepRemoteBranches.map((remoteTarget) => ({
      selectionKey: `remote:${remoteTarget.repoName}:${remoteTarget.branch}`,
      item: {
        kind: "remote-branch" as const,
        id: remoteTarget.branch,
        repoName: remoteTarget.repoName,
      },
    })),
    ...partition.sweepStaleHumanHandoffs.map((handoff) => ({
      selectionKey: `handoff:${handoff.filename}`,
      item: { kind: "handoff" as const, id: handoff.filename },
    })),
    ...allSessions.map((session) => ({
      selectionKey: `session:${session.filePath}`,
      item: {
        kind: "session" as const,
        id: session.filePath,
        harness: session.harness,
        mode: sessionMode,
      },
    })),
  ];

  const validKeySignature = allCandidates
    .map((candidate) => candidate.selectionKey)
    .join("\n");

  useEffect(() => {
    const validKeys = new Set(validKeySignature ? validKeySignature.split("\n") : []);
    setSelectedKeys((previous) => {
      let hasRemovedKey = false;
      for (const key of previous) {
        if (!validKeys.has(key)) {
          hasRemovedKey = true;
          break;
        }
      }
      if (!hasRemovedKey) {
        return previous;
      }
      const next = new Set<string>();
      for (const key of previous) {
        if (validKeys.has(key)) {
          next.add(key);
        }
      }
      return next;
    });
  }, [validKeySignature]);

  useEffect(() => {
    setConfirmingIrreversible(false);
  }, [selectedKeys, sessionMode, deleteRemoteWithWorktree]);

  const toggleKey = (key: string): void => {
    setSelectedKeys((previous) => {
      const next = new Set(previous);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const selectSessionsByReason = (reason: "stale" | "cache-expired"): void => {
    setSelectedKeys((previous) => {
      const next = new Set(previous);
      for (const session of filteredSessions) {
        if (session.reason === reason) {
          next.add(`session:${session.filePath}`);
        }
      }
      return next;
    });
  };

  const clearSessionSelection = (): void => {
    setSelectedKeys((previous) => {
      const next = new Set(previous);
      for (const session of allSessions) {
        next.delete(`session:${session.filePath}`);
      }
      return next;
    });
  };

  const selectAllRemoteBranches = (): void => {
    setSelectedKeys((previous) => {
      const next = new Set(previous);
      for (const remoteTarget of filteredRemoteBranches) {
        next.add(`remote:${remoteTarget.repoName}:${remoteTarget.branch}`);
      }
      return next;
    });
  };

  const clearRemoteBranchSelection = (): void => {
    setSelectedKeys((previous) => {
      const next = new Set(previous);
      for (const remoteTarget of partition.sweepRemoteBranches) {
        next.delete(`remote:${remoteTarget.repoName}:${remoteTarget.branch}`);
      }
      return next;
    });
  };

  const mergedKeys = collectMergedKeys(partition);
  const selectedItems: SweepItemInput[] = allCandidates
    .filter((candidate) => selectedKeys.has(candidate.selectionKey))
    .map((candidate) => candidate.item);

  const selectedSessionsCount = selectedItems.filter(
    (item) => item.kind === "session",
  ).length;
  const selectedRemoteCount = selectedItems.filter(
    (item) => item.kind === "remote-branch",
  ).length;
  const selectedWorktreeCount = selectedItems.filter(
    (item) => item.kind === "worktree",
  ).length;
  const selectedPermanentSessionCount =
    sessionMode === "delete" ? selectedSessionsCount : 0;
  const hasIrreversibleSelection =
    selectedRemoteCount > 0 ||
    selectedPermanentSessionCount > 0 ||
    (deleteRemoteWithWorktree && selectedWorktreeCount > 0);

  const visibleBytes = filteredSessions.reduce(
    (sum, session) => sum + session.sizeBytes,
    0,
  );
  const selectedSessionBytes = allSessions.reduce(
    (sum, session) =>
      selectedKeys.has(`session:${session.filePath}`) ? sum + session.sizeBytes : sum,
    0,
  );
  const isDangerAction = sessionMode === "delete" && selectedSessionsCount > 0;
  const staleDaysLabel = sweepSessions?.staleDays ?? 3;

  const visibleRemoteBranches =
    showAllRemote || normalizedRemoteQuery !== ""
      ? filteredRemoteBranches
      : filteredRemoteBranches.slice(0, remotePreviewLimit);
  const hiddenRemoteCount = Math.max(
    0,
    filteredRemoteBranches.length - visibleRemoteBranches.length,
  );

  const visibleSessions =
    filteredSessions.length <= 5
      ? filteredSessions
      : filteredSessions.slice(0, sessionVisibleLimit);
  const remainingSessionCount = Math.max(
    0,
    filteredSessions.length - visibleSessions.length,
  );

  const irreversibleParts: string[] = [];
  if (selectedRemoteCount > 0) {
    irreversibleParts.push(`${selectedRemoteCount} origin branch delete(s)`);
  }
  if (deleteRemoteWithWorktree && selectedWorktreeCount > 0) {
    irreversibleParts.push(`${selectedWorktreeCount} worktree origin branch delete(s)`);
  }
  if (selectedPermanentSessionCount > 0) {
    irreversibleParts.push(
      `${selectedPermanentSessionCount} permanent session delete(s) (${formatBytes(selectedSessionBytes)})`,
    );
  }

  return (
    <div>
      <div className="sweep-toolbar">
        <div>
          <strong>Sweep Queue</strong>
          <div className="ledger-row-note" style={{ margin: "2px 0 0" }}>
            Archives move reversibly to <code>archive/</code>. Worktrees prune only when clean &amp; merged.
            {selectedItems.length > 0 ? (
              <>
                {" "}
                · Selected: <strong>{selectedItems.length}</strong>
                {selectedSessionBytes > 0 ? ` (${formatBytes(selectedSessionBytes)})` : ""}
              </>
            ) : null}
          </div>
          <label
            className="filter-field"
            style={{ marginTop: "8px", cursor: "pointer", textTransform: "none" }}
          >
            <input
              type="checkbox"
              checked={deleteRemoteWithWorktree}
              onChange={(event) => setDeleteRemoteWithWorktree(event.target.checked)}
            />
            <span>Also delete merged remote branches on origin when sweeping worktrees</span>
          </label>
        </div>

        <div className="ledger-row-actions">
          <button
            type="button"
            className="btn"
            onClick={() => setSelectedKeys(new Set(collectDefaultKeys(partition)))}
          >
            Select safe defaults
          </button>
          <button
            type="button"
            className="btn"
            disabled={mergedKeys.length === 0}
            onClick={() => setSelectedKeys(new Set(mergedKeys))}
          >
            Select all merged
          </button>
          <button
            type="button"
            className="btn"
            disabled={selectedKeys.size === 0}
            onClick={() => setSelectedKeys(new Set())}
          >
            Clear
          </button>
          <button
            type="button"
            className={isDangerAction ? "btn btn-danger" : "btn btn-primary"}
            disabled={selectedItems.length === 0 || isSweeping}
            onClick={() => {
              if (hasIrreversibleSelection) {
                setConfirmingIrreversible(true);
                return;
              }
              onRunSweep(selectedItems);
            }}
          >
            {isSweeping
              ? "Sweeping..."
              : isDangerAction
                ? `Sweep & Delete Permanently (${selectedItems.length})`
                : `Sweep Selected (${selectedItems.length})`}
          </button>
        </div>

        {confirmingIrreversible && !isSweeping ? (
          <div className="sweep-confirm-bar" role="region" aria-label="Confirm irreversible sweep">
            <span>
              Irreversible actions queued: {irreversibleParts.join(" · ")}.
            </span>
            <div className="ledger-row-actions">
              <button
                type="button"
                className="btn btn-danger-solid"
                onClick={() => {
                  setConfirmingIrreversible(false);
                  onRunSweep(selectedItems);
                }}
              >
                Confirm &amp; Execute
              </button>
              <button
                type="button"
                className="btn"
                onClick={() => setConfirmingIrreversible(false)}
              >
                Cancel
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {isSweeping ? (
        <div className="notice-banner" role="status">
          Sweeping selected items...
        </div>
      ) : lastSweepResult ? (
        <div
          className={
            lastSweepResult.failed.length > 0
              ? "notice-banner notice-banner-error"
              : "notice-banner notice-banner-ok"
          }
          role="status"
        >
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: "12px",
            }}
          >
            <strong>
              Last sweep: {lastSweepResult.succeeded.length} succeeded
              {lastSweepResult.failed.length > 0
                ? `, ${lastSweepResult.failed.length} failed`
                : ""}
            </strong>
            <button type="button" className="btn" onClick={onDismissResult}>
              Dismiss
            </button>
          </div>
          {lastSweepResult.failed.length > 0 ? (
            <ul style={{ margin: "6px 0 0", paddingLeft: "18px" }}>
              {lastSweepResult.failed.slice(0, 5).map((failure) => (
                <li key={`${failure.id}:${failure.error}`}>
                  <code>{failure.id}</code>: {failure.error}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}

      {partition.sweepMergedTickets.length > 0 ? (
        <section aria-labelledby="sweep-tickets-heading">
          <div className="section-heading">
            <h2 id="sweep-tickets-heading" style={{ margin: 0, fontSize: "inherit" }}>
              Merged tickets · safe to archive
            </h2>
            <span>{partition.sweepMergedTickets.length}</span>
          </div>
          <div className="ledger-list">
            {partition.sweepMergedTickets.map((ticket) => {
              const key = `ticket:${ticket.key}`;
              return (
                <div key={key} className="ledger-row">
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={selectedKeys.has(key)}
                      onChange={() => toggleKey(key)}
                    />
                    <span className="ledger-row-main">
                      <span className="ledger-row-meta">
                        <span className="code-chip">{ticket.key}</span>
                        {ticket.matchedPr ? (
                          <Tooltip
                            content={`Pull request #${ticket.matchedPr.number} is merged — safe to archive reversibly.`}
                          >
                            <span className="stamp stamp-ok">
                              Merged PR #{ticket.matchedPr.number}
                            </span>
                          </Tooltip>
                        ) : null}
                        <span className="ledger-row-note" style={{ margin: 0 }}>
                          {ticket.repo}
                        </span>
                      </span>
                      <span className="ledger-row-title" style={{ display: "block" }}>
                        {ticket.title}
                      </span>
                    </span>
                  </label>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {partition.sweepAutoResumes.length > 0 ? (
        <section aria-labelledby="sweep-resumes-heading">
          <div className="section-heading">
            <h2 id="sweep-resumes-heading" style={{ margin: 0, fontSize: "inherit" }}>
              Auto-resume handoffs · session-budget noise
            </h2>
            <span>{partition.sweepAutoResumes.length}</span>
          </div>
          <div className="ledger-list">
            {partition.sweepAutoResumes.map((handoff) => {
              const key = `handoff:${handoff.filename}`;
              return (
                <div key={key} className="ledger-row">
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={selectedKeys.has(key)}
                      onChange={() => toggleKey(key)}
                    />
                    <span className="ledger-row-main">
                      <span className="ledger-row-meta">
                        <span className="code-chip">{handoff.filename}</span>
                        <Tooltip
                          content={`Auto-generated session-budget handoff (${handoff.ageDays}d old) — safe to archive reversibly.`}
                        >
                          <span className="stamp stamp-new">Auto-resume · {handoff.ageDays}d</span>
                        </Tooltip>
                      </span>
                      <span className="ledger-row-title" style={{ display: "block" }}>
                        {handoff.title}
                      </span>
                    </span>
                  </label>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {partition.sweepWorktrees.length > 0 ? (
        <section aria-labelledby="sweep-worktrees-heading">
          <div className="section-heading">
            <h2 id="sweep-worktrees-heading" style={{ margin: 0, fontSize: "inherit" }}>
              Clean merged worktrees · safe git worktree remove
            </h2>
            <span>{partition.sweepWorktrees.length}</span>
          </div>
          <div className="ledger-list">
            {partition.sweepWorktrees.map(({ repoName, worktree }) => {
              const key = `worktree:${worktree.path}`;
              return (
                <div key={key} className="ledger-row">
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={selectedKeys.has(key)}
                      onChange={() => toggleKey(key)}
                    />
                    <span className="ledger-row-main">
                      <span className="ledger-row-meta">
                        <span className="code-chip">{worktree.path}</span>
                        <span className="code-chip">{worktree.branch}</span>
                        <Tooltip content="Working tree is clean and branch is merged — safe for git worktree remove.">
                          <span className="stamp stamp-ok">
                            {worktree.mergedPr
                              ? `Clean · PR #${worktree.mergedPr.number} merged`
                              : "Clean · git merged"}
                          </span>
                        </Tooltip>
                      </span>
                      <span className="ledger-row-note" style={{ margin: 0 }}>
                        Repository: {repoName}
                        {deleteRemoteWithWorktree
                          ? ` · will also delete origin/${worktree.branch}`
                          : ""}
                      </span>
                    </span>
                  </label>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}

      {partition.sweepRemoteBranches.length > 0 ? (
        <section aria-labelledby="sweep-remote-heading">
          <div className="section-heading">
            <h2 id="sweep-remote-heading" style={{ margin: 0, fontSize: "inherit" }}>
              Merged remote branches · origin (opt-in)
            </h2>
            <span>{partition.sweepRemoteBranches.length}</span>
          </div>
          <div className="filter-bar">
            {partition.sweepRemoteBranches.length > remotePreviewLimit ? (
              <input
                type="search"
                aria-label="Filter remote branches"
                className="input-control"
                placeholder="Filter remote branches..."
                value={remoteQuery}
                onChange={(event) => setRemoteQuery(event.target.value)}
              />
            ) : null}
            <button type="button" className="btn" onClick={selectAllRemoteBranches}>
              Select all remote ({filteredRemoteBranches.length})
            </button>
            <button type="button" className="btn" onClick={clearRemoteBranchSelection}>
              Clear remote
            </button>
          </div>
          <div className="ledger-list">
            {visibleRemoteBranches.map((remoteTarget) => {
              const key = `remote:${remoteTarget.repoName}:${remoteTarget.branch}`;
              return (
                <div key={key} className="ledger-row">
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={selectedKeys.has(key)}
                      onChange={() => toggleKey(key)}
                    />
                    <span className="ledger-row-main">
                      <span className="ledger-row-meta">
                        <span className="code-chip">{remoteTarget.repoName}</span>
                        <span className="code-chip">origin/{remoteTarget.branch}</span>
                        <Tooltip
                          content={
                            remoteTarget.mergedPr
                              ? `PR #${remoteTarget.mergedPr.number} is merged — safe to delete on origin.`
                              : "All commits are merged into the default branch — safe to delete on origin."
                          }
                        >
                          <span className="stamp stamp-ok">
                            {remoteTarget.mergedPr
                              ? `Merged PR #${remoteTarget.mergedPr.number}`
                              : "Git merged"}
                          </span>
                        </Tooltip>
                      </span>
                    </span>
                  </label>
                </div>
              );
            })}
          </div>
          {normalizedRemoteQuery === "" &&
          filteredRemoteBranches.length > remotePreviewLimit ? (
            <div style={{ marginTop: "10px" }}>
              <button
                type="button"
                className="btn"
                onClick={() => setShowAllRemote((current) => !current)}
              >
                {showAllRemote
                  ? "Show fewer"
                  : `Show all ${filteredRemoteBranches.length} remote branches (+${hiddenRemoteCount})`}
              </button>
            </div>
          ) : null}
        </section>
      ) : null}

      <section aria-labelledby="sweep-sessions-heading">
        <div className="section-heading">
          <h2 id="sweep-sessions-heading" style={{ margin: 0, fontSize: "inherit" }}>
            Old &amp; expired sessions (Claude / Codex · opt-in)
          </h2>
          <span>
            {filteredSessions.length} shown · {formatBytes(visibleBytes)}
          </span>
        </div>

        <div className="sweep-controls-stack">
          <div className="filter-bar" style={{ marginBottom: 0 }}>
            <div className="segmented-group" role="group" aria-label="Session scope">
              <button
                type="button"
                aria-pressed={sessionScope === "workspace"}
                className={sessionScope === "workspace" ? "btn btn-choice-active" : "btn"}
                onClick={() => {
                  setSessionScope("workspace");
                  setSessionVisibleLimit(initialSessionLimit);
                }}
              >
                This workspace ({allSessions.filter((session) => session.belongsToWorkspace).length})
              </button>
              <button
                type="button"
                aria-pressed={sessionScope === "all"}
                className={sessionScope === "all" ? "btn btn-choice-active" : "btn"}
                onClick={() => {
                  setSessionScope("all");
                  setSessionVisibleLimit(initialSessionLimit);
                }}
              >
                All machine sessions ({allSessions.length})
              </button>
            </div>
            <input
              type="search"
              aria-label="Filter sweep sessions"
              className="input-control"
              placeholder="Filter repo, title, path..."
              value={sessionQuery}
              onChange={(event) => {
                setSessionQuery(event.target.value);
                setSessionVisibleLimit(initialSessionLimit);
              }}
            />
            <button type="button" className="btn" onClick={onRefreshSessions}>
              Scan sessions
            </button>
          </div>

          <div className="filter-bar" style={{ marginBottom: 0 }}>
            <div className="segmented-group" role="group" aria-label="Session sweep mode">
              <button
                type="button"
                aria-pressed={sessionMode === "archive"}
                className={sessionMode === "archive" ? "btn btn-choice-active" : "btn"}
                onClick={() => setSessionMode("archive")}
              >
                Archive (reversible)
              </button>
              <button
                type="button"
                aria-pressed={sessionMode === "delete"}
                className={sessionMode === "delete" ? "btn btn-danger-solid" : "btn btn-danger"}
                onClick={() => setSessionMode("delete")}
              >
                Delete permanently
              </button>
            </div>
            <button
              type="button"
              className="btn"
              onClick={() => selectSessionsByReason("stale")}
            >
              Select &gt;{staleDaysLabel}d old
            </button>
            <button
              type="button"
              className="btn"
              onClick={() => selectSessionsByReason("cache-expired")}
            >
              Select cache-expired
            </button>
            <button type="button" className="btn" onClick={clearSessionSelection}>
              Clear sessions
            </button>
          </div>
        </div>

        {!sweepSessions ? (
          <p className="ledger-row-note">Scanning agent sessions...</p>
        ) : filteredSessions.length === 0 ? (
          <p className="ledger-row-note">
            No stale (&gt;{staleDaysLabel}d) or cache-expired sessions for this filter.
          </p>
        ) : (
          <>
            <div className="ledger-list">
              {visibleSessions.map((session) => {
                const key = `session:${session.filePath}`;
                return (
                  <div key={key} className="ledger-row">
                    <label className="checkbox-row">
                      <input
                        type="checkbox"
                        checked={selectedKeys.has(key)}
                        onChange={() => toggleKey(key)}
                      />
                      <span className="ledger-row-main">
                        <span className="ledger-row-meta">
                          <span className="code-chip">{session.harness}</span>
                          <span className="code-chip">{session.shortId}</span>
                          {session.matchedRepo ? (
                            <span className="code-chip">{session.matchedRepo}</span>
                          ) : null}
                          <Tooltip
                            content={
                              session.reason === "stale"
                                ? `Inactive for ${session.ageDays} days (above stale threshold).`
                                : "Prompt cache expired and session has been idle for over 1 hour."
                            }
                          >
                            <span
                              className={
                                session.reason === "stale" ? "stamp stamp-new" : "stamp stamp-other"
                              }
                            >
                              {session.reason === "stale"
                                ? `Stale ${session.ageDays}d`
                                : "Cache expired"}
                            </span>
                          </Tooltip>
                          <span className="ledger-row-note" style={{ margin: 0 }}>
                            {formatBytes(session.sizeBytes)}
                          </span>
                        </span>
                        <span className="ledger-row-title" style={{ display: "block" }}>
                          {session.title}
                        </span>
                        {session.cwd ? (
                          <span className="ledger-row-note" style={{ margin: "2px 0 0", display: "block" }}>
                            {session.cwd}
                          </span>
                        ) : null}
                      </span>
                    </label>
                  </div>
                );
              })}
            </div>
            {filteredSessions.length > 5 &&
            (remainingSessionCount > 0 || sessionVisibleLimit > initialSessionLimit) ? (
              <div className="ledger-row-actions" style={{ marginTop: "10px" }}>
                {remainingSessionCount > 0 ? (
                  <button
                    type="button"
                    className="btn"
                    onClick={() =>
                      setSessionVisibleLimit((current) => current + sessionPageStep)
                    }
                  >
                    Show {Math.min(sessionPageStep, remainingSessionCount)} more (
                    {remainingSessionCount} left)
                  </button>
                ) : null}
                {sessionVisibleLimit > initialSessionLimit ? (
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setSessionVisibleLimit(initialSessionLimit)}
                  >
                    Show fewer
                  </button>
                ) : null}
              </div>
            ) : null}
          </>
        )}
      </section>

      {partition.sweepStaleHumanHandoffs.length > 0 ? (
        <section aria-labelledby="sweep-stale-human-heading">
          <div className="section-heading">
            <h2 id="sweep-stale-human-heading" style={{ margin: 0, fontSize: "inherit" }}>
              Stale human handoffs · opt-in archive
            </h2>
            <span>{partition.sweepStaleHumanHandoffs.length}</span>
          </div>
          <div className="ledger-list">
            {partition.sweepStaleHumanHandoffs.map((handoff) => {
              const key = `handoff:${handoff.filename}`;
              return (
                <div key={key} className="ledger-row">
                  <label className="checkbox-row">
                    <input
                      type="checkbox"
                      checked={selectedKeys.has(key)}
                      onChange={() => toggleKey(key)}
                    />
                    <span className="ledger-row-main">
                      <span className="ledger-row-meta">
                        <span className="code-chip">{handoff.filename}</span>
                        <Tooltip
                          content={`Human handoff untouched for ${handoff.ageDays} days — opt-in reversible archive.`}
                        >
                          <span className="stamp stamp-new">Stale {handoff.ageDays}d</span>
                        </Tooltip>
                      </span>
                      <span className="ledger-row-title" style={{ display: "block" }}>
                        {handoff.title}
                      </span>
                    </span>
                  </label>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}
    </div>
  );
}
