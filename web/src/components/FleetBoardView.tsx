import type { ReactNode } from "react";
import { findTicketForSession } from "../domain/sessionLink";
import type { AgentSession, OpenTerminalInput, RepoStatus, Ticket } from "../domain/types";
import { ActionMenu, type ActionMenuItem } from "./ActionMenu";
import { InlineMarkdown } from "./MarkdownPreview";

interface FleetBoardViewProps {
  readonly sessions: readonly AgentSession[];
  readonly tickets?: readonly Ticket[];
  readonly repos?: readonly RepoStatus[];
  readonly compactingSessionId?: string | null;
  readonly selectedIds?: ReadonlySet<string>;
  readonly onToggleSelectSession?: (sessionId: string) => void;
  readonly onSelectSession: (sessionId: string) => void;
  readonly onOpenTicket?: (ticketKey: string) => void;
  readonly onOpenTerminal?: (input: OpenTerminalInput) => void;
  readonly onCompactSession?: (session: AgentSession) => void;
}

type FleetColumnId = "waiting" | "running" | "warm" | "idle";

interface FleetColumn {
  readonly id: FleetColumnId;
  readonly title: string;
  readonly toneClass: string;
  readonly sessions: readonly AgentSession[];
}

function formatTokens(tokens: number): string {
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(2)}M`;
  }
  if (tokens >= 1000) {
    return `${Math.round(tokens / 1000)}k`;
  }
  return String(tokens);
}

function classifySessionColumn(session: AgentSession): FleetColumnId {
  if (session.lastSteer?.status === "running") {
    return "running";
  }
  if (session.activityPhase === "waiting-input") {
    return "waiting";
  }
  if (session.activityPhase === "running-tool" || session.activityPhase === "thinking") {
    return "running";
  }
  if (session.state === "active" || session.state === "expiring" || session.state === "warm") {
    return "warm";
  }
  return "idle";
}

function formatHarnessLabel(session: AgentSession): string {
  if (session.harness === "antigravity") {
    return session.surface === "cli" ? "agy cli" : "agy app";
  }
  return session.harness;
}

export function FleetBoardView({
  sessions,
  tickets = [],
  repos = [],
  compactingSessionId,
  selectedIds,
  onToggleSelectSession,
  onSelectSession,
  onOpenTicket,
  onOpenTerminal,
  onCompactSession,
}: FleetBoardViewProps): ReactNode {
  const waiting: AgentSession[] = [];
  const running: AgentSession[] = [];
  const warm: AgentSession[] = [];
  const idle: AgentSession[] = [];

  for (const session of sessions) {
    switch (classifySessionColumn(session)) {
      case "waiting":
        waiting.push(session);
        break;
      case "running":
        running.push(session);
        break;
      case "warm":
        warm.push(session);
        break;
      case "idle":
        idle.push(session);
        break;
    }
  }

  const columns: readonly FleetColumn[] = [
    { id: "waiting", title: "Waiting on you", toneClass: "stamp-ok", sessions: waiting },
    { id: "running", title: "Running", toneClass: "stamp-new", sessions: running },
    { id: "warm", title: "Warm / Expiring", toneClass: "stamp-other", sessions: warm },
    { id: "idle", title: "Idle / Cold", toneClass: "stamp-other", sessions: idle },
  ];

  return (
    <div className="fleet-board" role="region" aria-label="Agent fleet board">
      {columns.map((column) => (
        <section key={column.id} className="fleet-column" aria-label={column.title}>
          <header className="fleet-column-header">
            <span className={`stamp ${column.toneClass}`}>{column.title}</span>
            <span className="sidebar-count">{column.sessions.length}</span>
          </header>

          <div className="fleet-column-cards">
            {column.sessions.length === 0 ? (
              <p className="ledger-row-note" style={{ margin: "6px 4px" }}>
                No sessions
              </p>
            ) : (
              column.sessions.map((session) => {
                const pct =
                  session.contextWindow > 0
                    ? Math.min(
                        100,
                        Math.round((session.contextTokens / session.contextWindow) * 100),
                      )
                    : 0;
                const matchedTicket = findTicketForSession(session, tickets, repos);
                const isDesktopApp =
                  session.harness === "antigravity" && session.surface === "app";
                const canResumeTerminal = Boolean(
                  session.cwd && session.belongsToWorkspace && onOpenTerminal && !isDesktopApp,
                );
                const cardMenuItems: ActionMenuItem[] = [];
                if (canResumeTerminal) {
                  cardMenuItems.push({
                    id: "inspect",
                    label: "Inspect session",
                    onSelect: () => onSelectSession(session.sessionId),
                  });
                }
                if (matchedTicket && onOpenTicket) {
                  cardMenuItems.push({
                    id: "ticket",
                    label: `Open ticket ${matchedTicket.key}`,
                    onSelect: () => onOpenTicket(matchedTicket.key),
                  });
                }
                if (!isDesktopApp && onCompactSession && session.contextTokens > 0) {
                  cardMenuItems.push({
                    id: "compact",
                    label:
                      compactingSessionId === session.sessionId
                        ? "Compacting..."
                        : "Compact context",
                    disabled: compactingSessionId === session.sessionId,
                    onSelect: () => onCompactSession(session),
                  });
                }

                return (
                  <article key={session.sessionId} className="fleet-card">
                    <div className="fleet-card-top">
                      <div className="ledger-row-meta" style={{ marginBottom: 0 }}>
                        <span className="code-chip">{formatHarnessLabel(session)}</span>
                        {session.matchedRepo ? (
                          <span className="code-chip">{session.matchedRepo}</span>
                        ) : null}
                        {session.branch ? <span className="code-chip">{session.branch}</span> : null}
                      </div>
                      {onToggleSelectSession && !isDesktopApp ? (
                        <input
                          type="checkbox"
                          className="fleet-card-select"
                          aria-label={`Select ${session.title}`}
                          checked={selectedIds?.has(session.sessionId) ?? false}
                          onChange={() => onToggleSelectSession(session.sessionId)}
                        />
                      ) : null}
                    </div>

                    <button
                      type="button"
                      className="fleet-card-title-btn"
                      onClick={() => onSelectSession(session.sessionId)}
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
                            : `Done · ${(session.lastSteer.output?.split(/\r?\n/)[0]?.trim() || session.lastSteer.prompt)}`}
                      </div>
                    ) : null}

                    {session.activeTool ? (
                      <p className="ledger-row-note" style={{ margin: "2px 0" }}>
                        Running <code>{session.activeTool}</code>
                      </p>
                    ) : session.lastSnippet ? (
                      <p className="fleet-card-snippet">
                        <InlineMarkdown text={session.lastSnippet} />
                      </p>
                    ) : null}

                    {session.contextWindow > 0 ? (
                      <div className="fleet-card-meter">
                        <div className="context-bar-track" style={{ height: "5px" }}>
                          <span
                            className={
                              pct >= 85
                                ? "radar-meter-fill radar-meter-fill-high"
                                : pct >= 65
                                  ? "radar-meter-fill radar-meter-fill-warn"
                                  : "radar-meter-fill"
                            }
                            style={{ width: `${session.contextTokens > 0 ? Math.max(4, pct) : 0}%` }}
                          />
                        </div>
                        <span className="ledger-row-note" style={{ margin: 0, fontSize: "0.7rem" }}>
                          {formatTokens(session.contextTokens)} / {formatTokens(session.contextWindow)} ({pct}%)
                        </span>
                      </div>
                    ) : null}

                    <div className="fleet-card-actions">
                      {canResumeTerminal ? (
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() =>
                            onOpenTerminal?.({
                              path: session.cwd,
                              harness: session.harness,
                              sessionId: session.sessionId,
                            })
                          }
                        >
                          Resume
                        </button>
                      ) : (
                        <button
                          type="button"
                          className="btn btn-primary"
                          onClick={() => onSelectSession(session.sessionId)}
                        >
                          Inspect
                        </button>
                      )}
                      <ActionMenu
                        compact
                        align="left"
                        ariaLabel={`Actions for ${session.title}`}
                        items={cardMenuItems}
                      />
                    </div>
                  </article>
                );
              })
            )}
          </div>
        </section>
      ))}
    </div>
  );
}
