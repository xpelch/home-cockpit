import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import { ticketStageTooltip } from "../domain/badgeTooltips";
import { stageStampTone } from "../domain/filters";
import { formatRelativeAge, isWaitingSessionStale } from "../domain/notifications";
import { isTicketMerged, isTicketReadyToMerge, type TriagePartition } from "../domain/triage";
import type {
  AgentSession,
  DecisionChoice,
  DecisionGroup,
  Handoff,
  OpenTerminalInput,
  PermissionMode,
  RadarSnapshot,
  RepoStatus,
  SaveDecisionInput,
  Ticket,
} from "../domain/types";
import { ActionMenu } from "./ActionMenu";
import { InlineMarkdown } from "./MarkdownPreview";
import { isRedundantTicketTitle } from "./TicketsView";
import { Tooltip } from "./Tooltip";

const DECISION_DETAIL_COLLAPSE_LENGTH = 180;
const INITIAL_ACTIONABLE_AGENTS_LIMIT = 6;
const STALE_FIXTURE_CLOCK_DELTA_MS = 60 * 60 * 1000;

interface NeedsYouViewProps {
  readonly partition: TriagePartition;
  readonly radar: RadarSnapshot | null;
  readonly handoffs: readonly Handoff[];
  readonly tickets: readonly Ticket[];
  readonly repos?: readonly RepoStatus[];
  readonly mutedSessionIds?: readonly string[];
  readonly selectedTicketKey?: string | null;
  readonly steeringSessionId?: string | null;
  readonly masterWidth?: number;
  readonly masterResizeHandle?: ReactNode;
  readonly onSelectTicket: (ticket: Ticket) => void;
  readonly onSelectHandoff: (handoff: Handoff) => void;
  readonly onOpenEditor: (targetPath: string) => void;
  readonly onOpenTerminal: (input: OpenTerminalInput) => void;
  readonly onCopyText: (text: string, message: string) => void;
  readonly onCopyHandoff: (handoff: Handoff) => void;
  readonly onCopyTicketPrompt: (ticket: Ticket) => void;
  readonly onArchiveItem: (kind: "ticket" | "handoff", itemId: string) => void;
  readonly onSaveDecision: (input: SaveDecisionInput) => void;
  readonly onFixFailingCI?: (ticket: Ticket) => void;
  readonly onSteerSession?: (
    session: AgentSession,
    prompt: string,
    permissionMode?: PermissionMode,
  ) => Promise<void> | void;
  readonly onToggleMuteSession?: (sessionId: string) => void;
  readonly onGoToSweep: () => void;
  readonly onGoToRadar: () => void;
  readonly onGoToTickets?: () => void;
  readonly onInspectSession?: (sessionId: string) => void;
  readonly onOpenFleetBoard?: () => void;
  readonly renderTicketDetail?: (ticket: Ticket) => ReactNode;
}

function formatRemaining(session: AgentSession, nowMs: number): string {
  if (!session.cacheExpiresAt) {
    return "no cache TTL";
  }
  const expiresMs = Date.parse(session.cacheExpiresAt);
  if (Number.isNaN(expiresMs)) {
    return "";
  }
  const remainingSec = Math.max(0, Math.floor((expiresMs - nowMs) / 1000));
  if (remainingSec === 0) {
    return "cache expired";
  }
  const minutes = Math.floor(remainingSec / 60);
  const seconds = remainingSec % 60;
  return `${minutes}m ${String(seconds).padStart(2, "0")}s cache left`;
}

function formatTokensCompact(tokens: number): string {
  if (tokens >= 1000) {
    return `${Math.round(tokens / 1000)}k`;
  }
  return String(tokens);
}

function choiceButtonLabel(choice: DecisionChoice): string {
  switch (choice) {
    case "approve":
      return "Approve";
    case "option-a":
      return "Option A";
    case "option-b":
      return "Option B";
    case "defer":
      return "Defer";
    case "drop":
      return "Drop";
    default:
      return "Clear";
  }
}

interface DecisionGroupCardProps {
  readonly group: DecisionGroup;
  readonly onOpenSource: () => void;
  readonly onOpenEditor: (targetPath: string) => void;
  readonly onCopyText: (text: string, message: string) => void;
  readonly onArchive: () => void;
  readonly onSaveDecision: (input: SaveDecisionInput) => void;
}

export function DecisionGroupCard({
  group,
  onOpenSource,
  onOpenEditor,
  onCopyText,
  onArchive,
  onSaveDecision,
}: DecisionGroupCardProps): ReactNode {
  const [expandedItems, setExpandedItems] = useState<ReadonlySet<number>>(() => new Set());
  const [noteDrafts, setNoteDrafts] = useState<Record<number, string>>(() => {
    const initial: Record<number, string> = {};
    for (const item of group.items) {
      initial[item.index] = item.note;
    }
    return initial;
  });

  useEffect(() => {
    const updated: Record<number, string> = {};
    for (const item of group.items) {
      updated[item.index] = item.note;
    }
    setNoteDrafts(updated);
  }, [group]);

  const toggleItemExpanded = (itemIndex: number): void => {
    setExpandedItems((previous) => {
      const next = new Set(previous);
      if (next.has(itemIndex)) {
        next.delete(itemIndex);
      } else {
        next.add(itemIndex);
      }
      return next;
    });
  };

  return (
    <div className="precedent-field" style={{ marginBottom: "14px" }}>
      <div className="ledger-row" style={{ paddingTop: 0, marginBottom: "6px" }}>
        <div
          role="button"
          tabIndex={0}
          className="ledger-row-main ledger-row-clickable"
          onClick={onOpenSource}
          onKeyDown={(event) => {
            if (
              event.target === event.currentTarget &&
              (event.key === "Enter" || event.key === " ")
            ) {
              event.preventDefault();
              onOpenSource();
            }
          }}
        >
          <div className="ledger-row-meta">
            <Tooltip content="Decisions recorded in the sidecar file for this source.">
              <span className="stamp stamp-hold">
                {group.decidedCount}/{group.items.length} decided
              </span>
            </Tooltip>
            <span className="code-chip">{group.sourceId}</span>
            <span className="ledger-row-note" style={{ margin: 0 }}>
              {group.sidecarPath}
            </span>
          </div>
          <h3 className="ledger-row-title">{group.title}</h3>
        </div>
        <div className="ledger-row-actions">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() =>
              onCopyText(
                group.dispatchPrompt,
                `Copied dispatch prompt for ${group.sourceId}`,
              )
            }
          >
            Copy Dispatch Prompt
          </button>
          <ActionMenu
            compact
            ariaLabel={`Actions for ${group.title}`}
            items={[
              {
                id: "vscode",
                label: "Open in VS Code",
                onSelect: () => onOpenEditor(group.relativePath),
              },
              {
                id: "archive",
                label: "Archive",
                tone: "danger",
                onSelect: onArchive,
              },
            ]}
          />
        </div>
      </div>

      <div>
        {group.items.map((item) => {
          const choices: DecisionChoice[] =
            item.options.length === 2
              ? ["option-a", "option-b", "approve", "defer", "drop"]
              : ["approve", "defer", "drop"];
          const draftNote = noteDrafts[item.index] ?? item.note;

          const isLongDetail =
            Boolean(item.detail) && item.detail!.length > DECISION_DETAIL_COLLAPSE_LENGTH;
          const isExpanded = expandedItems.has(item.index);

          return (
            <div key={`${group.sourceId}-${item.index}`} className="decision-card">
              <div>
                <strong>
                  {item.index}. <InlineMarkdown text={item.title} />
                </strong>
                {item.detail ? (
                  <div>
                    <p
                      className={
                        isLongDetail && !isExpanded
                          ? "ledger-row-note decision-detail-clamped"
                          : "ledger-row-note"
                      }
                      style={{ margin: "2px 0 0" }}
                    >
                      <InlineMarkdown text={item.detail} />
                    </p>
                    {isLongDetail ? (
                      <button
                        type="button"
                        className="decision-expand-btn"
                        aria-expanded={isExpanded}
                        onClick={() => toggleItemExpanded(item.index)}
                      >
                        {isExpanded ? "Show less" : "Show more"}
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>

              <div className="decision-controls">
                {choices.map((choiceValue) => {
                  const isSelected = item.choice === choiceValue;
                  return (
                    <button
                      key={choiceValue}
                      type="button"
                      aria-pressed={isSelected}
                      className={isSelected ? "btn btn-choice-active" : "btn"}
                      onClick={() =>
                        onSaveDecision({
                          sourceKind: group.sourceKind,
                          sourceId: group.sourceId,
                          itemIndex: item.index,
                          choice: isSelected ? "" : choiceValue,
                          note: draftNote,
                        })
                      }
                    >
                      {choiceButtonLabel(choiceValue)}
                    </button>
                  );
                })}

                <form
                  style={{ display: "inline-flex", gap: "6px", flex: "1 1 200px" }}
                  onSubmit={(event) => {
                    event.preventDefault();
                    onSaveDecision({
                      sourceKind: group.sourceKind,
                      sourceId: group.sourceId,
                      itemIndex: item.index,
                      choice: item.choice,
                      note: draftNote,
                    });
                  }}
                >
                  <input
                    type="text"
                    aria-label={`Note for decision ${item.index}`}
                    className="input-control"
                    style={{ width: "100%", minWidth: "150px" }}
                    placeholder="Optional note (Enter to save)..."
                    value={draftNote}
                    onChange={(event) =>
                      setNoteDrafts((previous) => ({
                        ...previous,
                        [item.index]: event.target.value,
                      }))
                    }
                  />
                  {draftNote !== item.note ? (
                    <button type="submit" className="btn btn-primary">
                      Save
                    </button>
                  ) : null}
                </form>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function NeedsYouView({
  partition,
  radar,
  handoffs,
  tickets,
  repos = [],
  mutedSessionIds = [],
  selectedTicketKey,
  steeringSessionId,
  masterWidth,
  masterResizeHandle,
  onSelectTicket,
  onSelectHandoff,
  onOpenEditor,
  onOpenTerminal,
  onCopyText,
  onCopyHandoff,
  onCopyTicketPrompt,
  onArchiveItem,
  onSaveDecision,
  onFixFailingCI,
  onSteerSession,
  onToggleMuteSession,
  onGoToSweep,
  onGoToRadar,
  onGoToTickets,
  onInspectSession,
  onOpenFleetBoard,
  renderTicketDetail,
}: NeedsYouViewProps): ReactNode {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [quickSteerId, setQuickSteerId] = useState<string | null>(null);
  const [quickSteerDraft, setQuickSteerDraft] = useState<string>("");
  const [showAllActionableAgents, setShowAllActionableAgents] = useState<boolean>(false);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const parsedGeneratedMs = radar ? Date.parse(radar.generatedAt) : Number.NaN;
  const effectiveNowMs =
    !Number.isNaN(parsedGeneratedMs) &&
    Math.abs(nowMs - parsedGeneratedMs) > STALE_FIXTURE_CLOCK_DELTA_MS
      ? parsedGeneratedMs
      : nowMs;

  const mutedSet = new Set(mutedSessionIds);
  const workspaceSessionsAll = (radar?.sessions ?? []).filter(
    (session) => session.belongsToWorkspace,
  );
  const mutedWaitingCount = workspaceSessionsAll.filter(
    (session) => mutedSet.has(session.sessionId) && session.activityPhase === "waiting-input",
  ).length;

  const sessionUrgencyRank = (session: AgentSession): number => {
    if (session.activityPhase === "waiting-input") {
      return isWaitingSessionStale(session, effectiveNowMs) ? 3 : 0;
    }
    if (session.lastSteer?.status === "running") return 1;
    if (session.state === "active") return 2;
    return 4;
  };

  const actionableSessions = workspaceSessionsAll
    .filter(
      (session) =>
        !mutedSet.has(session.sessionId) &&
        (session.activityPhase === "waiting-input" ||
          session.state === "active" ||
          session.state === "expiring" ||
          session.lastSteer?.status === "running"),
    )
    .sort((left, right) => {
      const rankDiff = sessionUrgencyRank(left) - sessionUrgencyRank(right);
      if (rankDiff !== 0) {
        return rankDiff;
      }
      return right.lastActivityAt.localeCompare(left.lastActivityAt);
    });
  const waitingSessions = actionableSessions.filter(
    (session) => session.activityPhase === "waiting-input",
  );
  const freshWaitingCount = waitingSessions.filter(
    (session) => !isWaitingSessionStale(session, effectiveNowMs),
  ).length;
  const staleWaitingCount = waitingSessions.length - freshWaitingCount;
  const waitingWorkspaceCount = waitingSessions.length;
  const liveWorkspaceCount = actionableSessions.filter(
    (session) => session.state === "active" || session.state === "expiring",
  ).length;
  const workspaceSessionsCount = workspaceSessionsAll.length;
  const activeCount = radar?.activeCount ?? 0;
  const expiringCount = radar?.expiringCount ?? 0;
  const totalNeedsYouCount = partition.needsYouCount + freshWaitingCount;

  const actionTickets = [...partition.blockerTickets, ...partition.openPrTickets];
  const actionKeys = new Set(actionTickets.map((ticket) => ticket.key));
  const inFlightTickets = tickets
    .filter((ticket) => !isTicketMerged(ticket) && !actionKeys.has(ticket.key))
    .slice(0, 6);

  const selectedTicket =
    selectedTicketKey && renderTicketDetail
      ? tickets.find((ticket) => ticket.key === selectedTicketKey) ?? null
      : null;

  const nothingWaiting =
    waitingWorkspaceCount === 0 &&
    partition.decisionGroups.length === 0 &&
    partition.humanHandoffs.length === 0 &&
    actionTickets.length === 0;

  const renderTicketCard = (ticket: Ticket): ReactNode => {
    const tone = stageStampTone(ticket.stage);
    const prHref = ticket.matchedPr?.url ?? ticket.prUrl;
    const isSelected = selectedTicket?.key === ticket.key;
    const titleMatchesKey = isRedundantTicketTitle(ticket);

    return (
      <div
        key={ticket.key}
        role="button"
        tabIndex={0}
        className={
          isSelected
            ? "ledger-row ledger-row-clickable master-item-active"
            : "ledger-row ledger-row-clickable"
        }
        onClick={() => onSelectTicket(ticket)}
        onKeyDown={(event) => {
          if (
            event.target === event.currentTarget &&
            (event.key === "Enter" || event.key === " ")
          ) {
            event.preventDefault();
            onSelectTicket(ticket);
          }
        }}
      >
        <div className="ledger-row-main">
          <div className="ledger-row-meta">
            <span className={`status-dot status-dot-${tone}`} />
            {!titleMatchesKey ? <span className="code-chip">{ticket.key}</span> : null}
            <span className="ledger-row-note" style={{ margin: 0 }}>
              {ticket.repo} · {ticket.ageDays}d ago
            </span>
            {ticket.matchedPr ? (
              <Tooltip content="Open linked pull request in a new tab.">
                <a
                  href={ticket.matchedPr.url}
                  target="_blank"
                  rel="noreferrer"
                  className="pr-link"
                  onClick={(event) => event.stopPropagation()}
                >
                  PR #{ticket.matchedPr.number} · {ticket.matchedPr.state}
                  {ticket.matchedPr.checks !== "none"
                    ? ` · CI ${ticket.matchedPr.checks}`
                    : ""}
                </a>
              </Tooltip>
            ) : prHref ? (
              <Tooltip content="Open linked pull request in a new tab.">
                <a
                  href={prHref}
                  target="_blank"
                  rel="noreferrer"
                  className="pr-link"
                  onClick={(event) => event.stopPropagation()}
                >
                  PR link
                </a>
              </Tooltip>
            ) : null}
          </div>
          <h3 className="ledger-row-title">{titleMatchesKey ? ticket.key : ticket.title}</h3>
          {ticket.openBlockers.length > 0 ? (
            <ul className="decision-list">
              {ticket.openBlockers.map((blocker, index) => (
                <li key={`${ticket.key}-blk-${index}`}>
                  <InlineMarkdown text={blocker} />
                </li>
              ))}
            </ul>
          ) : ticket.leftSummary ? (
            <p className="ledger-row-note">{ticket.leftSummary}</p>
          ) : null}
        </div>

        <div
          className="ledger-row-actions"
          onClick={(event) => event.stopPropagation()}
        >
          <Tooltip content={ticketStageTooltip(ticket.stage)}>
            <span className={`stamp stamp-${tone}`}>{ticket.stageLabel}</span>
          </Tooltip>
          {isTicketReadyToMerge(ticket, repos) ? (
            <span className="stamp stamp-ok">Ready to merge</span>
          ) : null}
          <ActionMenu
            compact
            ariaLabel={`Actions for ${ticket.key}`}
            items={[
              {
                id: "copy-prompt",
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
                id: "vscode",
                label: "Open in VS Code",
                onSelect: () => onOpenEditor(ticket.relativeDir),
              },
            ]}
          />
        </div>
      </div>
    );
  };

  const isSplitMode = Boolean(selectedTicket && renderTicketDetail);

  const inboxBody = (
    <div>
      {!isSplitMode ? (
        <div className="situation-strip" aria-label="Workspace situation">
          <div className="situation-cell">
            <span className="situation-label">Needs You</span>
            <span
              className="situation-value"
              style={{ color: totalNeedsYouCount > 0 ? "var(--hold)" : "var(--ok)" }}
            >
              {totalNeedsYouCount}
            </span>
            <span className="situation-hint">
              {freshWaitingCount > 0 ? `${freshWaitingCount} fresh waiting · ` : ""}
              {staleWaitingCount > 0 ? `${staleWaitingCount} stale · ` : ""}
              {partition.decisionGroups.length} decisions · {partition.blockerTickets.length} blockers ·{" "}
              {partition.openPrTickets.length} PRs
            </span>
          </div>

          <button
            type="button"
            className="situation-cell"
            onClick={onGoToRadar}
          >
            <span className="situation-label">Agent Radar</span>
            <span
              className="situation-value"
              style={{
                color:
                  expiringCount > 0
                    ? "var(--new)"
                    : activeCount > 0
                      ? "var(--ok)"
                      : "var(--ink)",
              }}
            >
              {activeCount} active
            </span>
            <span className="situation-hint">
              {expiringCount} expiring cache · {workspaceSessionsCount} in workspace
            </span>
          </button>

          <button
            type="button"
            className="situation-cell"
            onClick={onGoToSweep}
          >
            <span className="situation-label">Ready to Sweep</span>
            <span
              className="situation-value"
              style={{ color: partition.sweepCount > 0 ? "var(--new)" : "var(--muted)" }}
            >
              {partition.sweepCount}
            </span>
            <span className="situation-hint">
              {partition.sweepAutoResumes.length} resumes · {partition.sweepMergedTickets.length} merged ·{" "}
              {partition.sweepWorktrees.length} worktrees
            </span>
          </button>

          <button
            type="button"
            className="situation-cell"
            onClick={onGoToTickets}
          >
            <span className="situation-label">In Flight</span>
            <span className="situation-value">{partition.inFlightCount}</span>
            <span className="situation-hint">active unmerged tickets</span>
          </button>
        </div>
      ) : null}

      {actionableSessions.length > 0 ? (
        <div className="live-agents-strip" aria-label="Live workspace sessions">
          <div className="live-agents-strip-header">
            <strong>
              {waitingWorkspaceCount > 0
                ? `${waitingWorkspaceCount} waiting on you${liveWorkspaceCount > 0 ? ` · ${liveWorkspaceCount} live` : ""} in this workspace`
                : `${actionableSessions.length} live session(s) in this workspace`}
              {mutedWaitingCount > 0 ? (
                <span className="ledger-row-note" style={{ margin: "0 0 0 8px", fontWeight: 400 }}>
                  · {mutedWaitingCount} muted
                </span>
              ) : null}
            </strong>
            <div className="ledger-row-actions">
              {actionableSessions.length > INITIAL_ACTIONABLE_AGENTS_LIMIT ? (
                <button
                  type="button"
                  className="btn"
                  onClick={() => setShowAllActionableAgents((current) => !current)}
                >
                  {showAllActionableAgents
                    ? "Show fewer"
                    : `Show all (${actionableSessions.length})`}
                </button>
              ) : null}
              {onOpenFleetBoard ? (
                <button type="button" className="btn" onClick={onOpenFleetBoard}>
                  Fleet Board →
                </button>
              ) : (
                <button type="button" className="btn" onClick={onGoToRadar}>
                  Open Agents →
                </button>
              )}
            </div>
          </div>
          <div className="live-agents-mini-grid">
            {(showAllActionableAgents
              ? actionableSessions
              : actionableSessions.slice(0, INITIAL_ACTIONABLE_AGENTS_LIMIT)
            ).map((session) => {
              const isDesktopApp =
                session.harness === "antigravity" && session.surface === "app";
              const contextPct =
                session.contextWindow > 0
                  ? Math.min(100, Math.round((session.contextTokens / session.contextWindow) * 100))
                  : 0;
              const isSteeringCard =
                steeringSessionId === session.sessionId ||
                session.lastSteer?.status === "running";
              const isQuickSteerOpen = quickSteerId === session.sessionId;
              const canInlineSteer = Boolean(onSteerSession && !isDesktopApp);
              const isStaleWaiting = isWaitingSessionStale(session, effectiveNowMs);
              const relativeAge = formatRelativeAge(session.lastActivityAt, effectiveNowMs);

              return (
                <div key={session.sessionId} className="live-agent-mini-card">
                  <div className="ledger-row-meta" style={{ marginBottom: "2px" }}>
                    <span className="code-chip">{session.harness}</span>
                    {session.matchedRepo ? (
                      <span className="code-chip">{session.matchedRepo}</span>
                    ) : null}
                    {session.activityPhase === "waiting-input" ? (
                      <span className={isStaleWaiting ? "stamp stamp-other" : "stamp stamp-ok"}>
                        {isStaleWaiting ? "Stale" : "Waiting"}
                        {relativeAge ? ` · ${relativeAge}` : ""}
                      </span>
                    ) : session.activityPhase === "running-tool" ? (
                      <span className="stamp stamp-new">{session.activeTool || "Running"}</span>
                    ) : null}
                  </div>
                  <button
                    type="button"
                    className="fleet-card-title-btn"
                    onClick={() =>
                      onInspectSession
                        ? onInspectSession(session.sessionId)
                        : onGoToRadar()
                    }
                  >
                    {session.title}
                  </button>
                  {session.lastSteer ? (
                    <div
                      className={`fleet-steer-pill fleet-steer-pill-${session.lastSteer.status}`}
                      title={
                        session.lastSteer.status === "error"
                          ? session.lastSteer.error || session.lastSteer.prompt
                          : session.lastSteer.output || session.lastSteer.prompt
                      }
                    >
                      {session.lastSteer.status === "running"
                        ? `Steering: ${session.lastSteer.prompt}`
                        : session.lastSteer.status === "error"
                          ? `Steer failed · ${session.lastSteer.error || session.lastSteer.prompt}`
                          : `Done · ${session.lastSteer.output?.split(/\r?\n/)[0]?.trim() || session.lastSteer.prompt}`}
                    </div>
                  ) : session.lastSnippet ? (
                    <p className="fleet-card-snippet">
                      <InlineMarkdown text={session.lastSnippet} />
                    </p>
                  ) : null}
                  <div className="ledger-row-note" style={{ margin: 0, fontSize: "0.74rem" }}>
                    {formatTokensCompact(session.contextTokens)} ({contextPct}%) ·{" "}
                    {formatRemaining(session, nowMs)}
                  </div>
                  <div className="fleet-card-actions" style={{ marginTop: "4px" }}>
                    {canInlineSteer ? (
                      <button
                        type="button"
                        className={isQuickSteerOpen ? "btn btn-choice-active" : "btn btn-primary"}
                        aria-expanded={isQuickSteerOpen}
                        disabled={isSteeringCard}
                        onClick={() => {
                          if (isQuickSteerOpen) {
                            setQuickSteerId(null);
                            setQuickSteerDraft("");
                          } else {
                            setQuickSteerId(session.sessionId);
                            setQuickSteerDraft("");
                          }
                        }}
                      >
                        {isSteeringCard ? "Steering..." : "Steer"}
                      </button>
                    ) : null}
                    {session.cwd ? (
                      <button
                        type="button"
                        className={canInlineSteer ? "btn" : "btn btn-primary"}
                        onClick={() =>
                          isDesktopApp
                            ? onOpenTerminal({ path: session.cwd })
                            : onOpenTerminal({
                                path: session.cwd,
                                harness: session.harness,
                                sessionId: session.sessionId,
                              })
                        }
                      >
                        {isDesktopApp ? "Open Terminal" : "Resume"}
                      </button>
                    ) : null}
                    {onInspectSession ? (
                      <button
                        type="button"
                        className="btn"
                        onClick={() => onInspectSession(session.sessionId)}
                      >
                        Inspect
                      </button>
                    ) : null}
                    {session.activityPhase === "waiting-input" && onToggleMuteSession ? (
                      <button
                        type="button"
                        className="btn"
                        title="Mute this waiting session from Needs You & attention alerts"
                        onClick={() => onToggleMuteSession(session.sessionId)}
                      >
                        Mute
                      </button>
                    ) : null}
                  </div>

                  {isQuickSteerOpen && canInlineSteer ? (
                    <form
                      className="fleet-quick-steer"
                      onSubmit={(event) => {
                        event.preventDefault();
                        const trimmed = quickSteerDraft.trim();
                        if (trimmed === "" || isSteeringCard) {
                          return;
                        }
                        void Promise.resolve(onSteerSession?.(session, trimmed, "auto"));
                        setQuickSteerDraft("");
                        setQuickSteerId(null);
                      }}
                    >
                      <input
                        type="text"
                        autoFocus
                        aria-label={`Quick steer ${session.title}`}
                        className="input-control fleet-quick-steer-input"
                        placeholder="Send reply (Enter)..."
                        value={quickSteerDraft}
                        onChange={(event) => setQuickSteerDraft(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Escape") {
                            setQuickSteerId(null);
                            setQuickSteerDraft("");
                          }
                        }}
                      />
                      <button
                        type="submit"
                        className="btn btn-primary"
                        disabled={quickSteerDraft.trim() === "" || isSteeringCard}
                      >
                        Send
                      </button>
                      <button
                        type="button"
                        className="btn"
                        aria-label="Close quick steer"
                        onClick={() => {
                          setQuickSteerId(null);
                          setQuickSteerDraft("");
                        }}
                      >
                        ×
                      </button>
                    </form>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}

      {nothingWaiting ? (
        <div className="ledger-row" style={{ marginTop: "14px" }}>
          <div className="ledger-row-main">
            <div className="ledger-row-meta">
              <Tooltip content="No pending decisions, review blockers, or open PRs waiting on you.">
                <span className="stamp stamp-ok">All clear</span>
              </Tooltip>
            </div>
            <h2 className="ledger-row-title">Nothing is blocked on your call right now.</h2>
            <p className="ledger-row-note">
              No pending decisions or blockers — jump into active in-flight work below.
            </p>
          </div>
        </div>
      ) : null}

      {partition.decisionGroups.length > 0 ? (
        <section aria-labelledby="decisions-heading">
          <div className="section-heading">
            <h2 id="decisions-heading" style={{ margin: 0, fontSize: "inherit" }}>
              Decisions waiting · decide &amp; dispatch
            </h2>
            <span>{partition.decisionGroups.length} source(s)</span>
          </div>

          {partition.decisionGroups.map((group) => (
            <DecisionGroupCard
              key={`${group.sourceKind}:${group.sourceId}`}
              group={group}
              onOpenSource={() => {
                if (group.sourceKind === "handoff") {
                  const found = handoffs.find((handoff) => handoff.filename === group.sourceId);
                  if (found) onSelectHandoff(found);
                } else {
                  const found = tickets.find((ticket) => ticket.key === group.sourceId);
                  if (found) onSelectTicket(found);
                }
              }}
              onOpenEditor={onOpenEditor}
              onCopyText={onCopyText}
              onArchive={() => onArchiveItem(group.sourceKind, group.sourceId)}
              onSaveDecision={onSaveDecision}
            />
          ))}
        </section>
      ) : null}

      {actionTickets.length > 0 ? (
        <section aria-labelledby="action-tickets-heading">
          <div className="section-heading">
            <h2 id="action-tickets-heading" style={{ margin: 0, fontSize: "inherit" }}>
              Blockers &amp; open PRs · needs review or merge
            </h2>
            <span>{actionTickets.length} ticket(s)</span>
          </div>
          <div className="ledger-list">{actionTickets.map(renderTicketCard)}</div>
        </section>
      ) : null}

      {inFlightTickets.length > 0 ? (
        <section aria-labelledby="inflight-tickets-heading">
          <div className="section-heading">
            <h2 id="inflight-tickets-heading" style={{ margin: 0, fontSize: "inherit" }}>
              Active tickets in flight
            </h2>
            <span>{inFlightTickets.length} recent</span>
          </div>
          <div className="ledger-list">{inFlightTickets.map(renderTicketCard)}</div>
        </section>
      ) : null}

      {partition.humanHandoffs.length > 0 ? (
        <section aria-labelledby="human-handoffs-heading">
          <div className="section-heading">
            <h2 id="human-handoffs-heading" style={{ margin: 0, fontSize: "inherit" }}>
              Active handoffs
            </h2>
            <span>{partition.humanHandoffs.length}</span>
          </div>

          <div className="ledger-list">
            {partition.humanHandoffs.map((handoff) => (
              <div
                key={handoff.filename}
                role="button"
                tabIndex={0}
                className="ledger-row ledger-row-clickable"
                onClick={() => onSelectHandoff(handoff)}
                onKeyDown={(event) => {
                  if (
                    event.target === event.currentTarget &&
                    (event.key === "Enter" || event.key === " ")
                  ) {
                    event.preventDefault();
                    onSelectHandoff(handoff);
                  }
                }}
              >
                <div className="ledger-row-main">
                  <div className="ledger-row-meta">
                    <Tooltip content="Active human handoff ready to resume in a new agent session.">
                      <span className="stamp stamp-ok">Ready</span>
                    </Tooltip>
                    <span className="code-chip">{handoff.filename}</span>
                    <span className="ledger-row-note" style={{ margin: 0 }}>
                      {handoff.date}
                    </span>
                  </div>
                  <h3 className="ledger-row-title">{handoff.title}</h3>
                  {handoff.summary ? (
                    <p className="ledger-row-note">{handoff.summary}</p>
                  ) : null}
                </div>
                <div
                  className="ledger-row-actions"
                  onClick={(event) => event.stopPropagation()}
                >
                  <button
                    type="button"
                    className="btn btn-primary"
                    onClick={() => onCopyHandoff(handoff)}
                  >
                    Copy resume
                  </button>
                  <ActionMenu
                    compact
                    ariaLabel={`Actions for ${handoff.title}`}
                    items={[
                      {
                        id: "archive",
                        label: "Archive",
                        tone: "danger",
                        onSelect: () => onArchiveItem("handoff", handoff.filename),
                      },
                    ]}
                  />
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      {partition.sweepCount > 0 ? (
        <div className="sweep-callout">
          <div>
            <strong>{partition.sweepCount} item(s) ready to sweep</strong>
            <div className="ledger-row-note" style={{ margin: "2px 0 0" }}>
              {partition.sweepAutoResumes.length} auto-resume handoffs ·{" "}
              {partition.sweepMergedTickets.length} merged tickets ·{" "}
              {partition.sweepWorktrees.length} clean merged worktrees (detached pool slots protected)
            </div>
          </div>
          <button type="button" className="btn btn-primary" onClick={onGoToSweep}>
            Review &amp; Sweep →
          </button>
        </div>
      ) : null}
    </div>
  );

  if (selectedTicket && renderTicketDetail) {
    const splitStyle: CSSProperties | undefined = masterWidth
      ? { "--master-width": `${masterWidth}px` }
      : undefined;
    return (
      <div className="split-workspace" style={splitStyle}>
        <div className="master-pane" style={{ padding: "14px 16px", overflowY: "auto" }}>
          {inboxBody}
        </div>
        {masterResizeHandle}
        <div className="detail-pane">{renderTicketDetail(selectedTicket)}</div>
      </div>
    );
  }

  return <div className="single-pane">{inboxBody}</div>;
}
