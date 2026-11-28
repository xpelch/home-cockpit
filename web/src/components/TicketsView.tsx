import type { CSSProperties, ReactNode } from "react";
import {
  collectRepoNames,
  filterTickets,
  stageStampTone,
  type StageFilterValue,
} from "../domain/filters";
import { isTicketMerged } from "../domain/triage";
import { findPrimarySessionForTicket } from "../domain/sessionLink";
import type { AgentSession, RadarSnapshot, RepoStatus, Ticket } from "../domain/types";

interface TicketsViewProps {
  readonly tickets: readonly Ticket[];
  readonly radar?: RadarSnapshot | null;
  readonly repos?: readonly RepoStatus[];
  readonly searchQuery: string;
  readonly repoFilter: string;
  readonly stageFilter: StageFilterValue;
  readonly hideMerged: boolean;
  readonly selectedTicketKey: string | null;
  readonly masterWidth?: number;
  readonly masterResizeHandle?: ReactNode;
  readonly masterCollapsed?: boolean;
  readonly onToggleMasterCollapsed?: () => void;
  readonly onSearchChange: (value: string) => void;
  readonly onRepoFilterChange: (value: string) => void;
  readonly onStageFilterChange: (value: StageFilterValue) => void;
  readonly onHideMergedChange: (value: boolean) => void;
  readonly onSelectTicket: (ticket: Ticket) => void;
  readonly renderDetail: (ticket: Ticket) => ReactNode;
}

export function isRedundantTicketTitle(ticket: Ticket): boolean {
  return ticket.title.trim().toLowerCase() === ticket.key.trim().toLowerCase();
}

function parseStageFilter(value: string): StageFilterValue {
  switch (value) {
    case "all":
    case "stale":
    case "explain":
    case "plan":
    case "in-progress":
    case "review":
    case "pr-ready":
    case "blocker":
      return value;
    default:
      return "all";
  }
}

function formatLiveAgentLabel(session: AgentSession): string {
  switch (session.activityPhase) {
    case "running-tool":
      return session.activeTool ? `${session.harness} · ${session.activeTool}` : `${session.harness} · running`;
    case "thinking":
      return `${session.harness} · thinking`;
    case "waiting-input":
      return `${session.harness} · waiting`;
    default:
      return `${session.harness} · ${session.state}`;
  }
}

export function TicketsView({
  tickets,
  radar,
  repos = [],
  searchQuery,
  repoFilter,
  stageFilter,
  hideMerged,
  selectedTicketKey,
  masterWidth,
  masterResizeHandle,
  masterCollapsed = false,
  onToggleMasterCollapsed,
  onSearchChange,
  onRepoFilterChange,
  onStageFilterChange,
  onHideMergedChange,
  onSelectTicket,
  renderDetail,
}: TicketsViewProps): ReactNode {
  const repoNames = collectRepoNames(tickets);
  const filteredTickets = filterTickets(tickets, {
    query: searchQuery,
    repo: repoFilter,
    stage: stageFilter,
  }).filter((ticket) => (hideMerged ? !isTicketMerged(ticket) : true));

  const activeTicket =
    (selectedTicketKey
      ? filteredTickets.find((ticket) => ticket.key === selectedTicketKey) ??
        tickets.find((ticket) => ticket.key === selectedTicketKey)
      : undefined) ??
    filteredTickets[0] ??
    null;

  const splitStyle: CSSProperties | undefined = masterWidth
    ? { "--master-width": `${masterWidth}px` }
    : undefined;

  return (
    <section
      aria-labelledby="tickets-heading"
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
              <h2 id="tickets-heading" className="master-pane-title">
                Tickets
              </h2>
              <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                <span className="ledger-row-note" style={{ margin: 0 }}>
                  {filteredTickets.length} / {tickets.length}
                </span>
                {onToggleMasterCollapsed ? (
                  <button
                    type="button"
                    aria-label="Hide tickets list"
                    title="Hide list pane (])"
                    className="btn master-collapse-btn"
                    onClick={onToggleMasterCollapsed}
                  >
                    «
                  </button>
                ) : null}
              </span>
            </div>

          <input
            type="search"
            data-cockpit-search="true"
            aria-label="Search tickets"
            className="input-control"
            placeholder="Search key, title, PR..."
            value={searchQuery}
            onChange={(event) => onSearchChange(event.target.value)}
          />

          <div className="filter-bar">
            <select
              aria-label="Repo"
              className="input-control"
              style={{ flex: "1 1 110px", minWidth: 0 }}
              value={repoFilter}
              onChange={(event) => onRepoFilterChange(event.target.value)}
            >
              <option value="all">All repos</option>
              {repoNames.map((repoName) => (
                <option key={repoName} value={repoName}>
                  {repoName}
                </option>
              ))}
            </select>

            <select
              aria-label="Stage"
              className="input-control"
              style={{ flex: "1 1 110px", minWidth: 0 }}
              value={stageFilter}
              onChange={(event) =>
                onStageFilterChange(parseStageFilter(event.target.value))
              }
            >
              <option value="all">All stages</option>
              <option value="blocker">Blocker</option>
              <option value="pr-ready">PR Ready</option>
              <option value="review">Review</option>
              <option value="in-progress">In Progress</option>
              <option value="plan">Plan</option>
              <option value="explain">Explain</option>
              <option value="stale">Stale only</option>
            </select>
          </div>

          <label className="filter-field" style={{ cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={hideMerged}
              onChange={(event) => onHideMergedChange(event.target.checked)}
            />
            <span>Hide merged PRs</span>
          </label>
        </div>

        <div className="master-pane-list" role="listbox" aria-label="Ticket list">
          {filteredTickets.length === 0 ? (
            <p className="ledger-row-note" style={{ padding: "12px" }}>
              No matching tickets.
            </p>
          ) : (
            filteredTickets.map((ticket) => {
              const tone = stageStampTone(ticket.stage);
              const isSelected = activeTicket?.key === ticket.key;
              const liveSession = radar
                ? findPrimarySessionForTicket(ticket, radar.sessions, repos)
                : null;
              const showLivePill =
                liveSession !== null &&
                (liveSession.state === "active" || liveSession.state === "expiring");
              const titleMatchesKey = isRedundantTicketTitle(ticket);
              return (
                <button
                  key={ticket.key}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={
                    isSelected ? "master-item master-item-active" : "master-item"
                  }
                  onClick={() => onSelectTicket(ticket)}
                >
                  <div className="master-item-top">
                    <span className="master-item-left-meta">
                      <span className={`status-dot status-dot-${tone}`} />
                      {titleMatchesKey ? (
                        <span className={`stamp stamp-${tone}`}>{ticket.stageLabel}</span>
                      ) : (
                        <span className="code-chip">{ticket.key}</span>
                      )}
                    </span>
                    <span>
                      {ticket.repo} · {ticket.ageDays}d
                    </span>
                  </div>
                  <div className="master-item-title">
                    {titleMatchesKey ? ticket.key : ticket.title}
                  </div>
                  {showLivePill && liveSession ? (
                    <div className="ticket-agent-pill-row">
                      <span
                        className={
                          liveSession.state === "active"
                            ? "ticket-agent-pill ticket-agent-pill-active"
                            : "ticket-agent-pill"
                        }
                      >
                        <span className="live-dot" aria-hidden="true" />
                        {formatLiveAgentLabel(liveSession)}
                      </span>
                    </div>
                  ) : null}
                  {ticket.leftSummary || ticket.matchedPr ? (
                    <p className="master-item-snippet">
                      {ticket.matchedPr
                        ? `PR #${ticket.matchedPr.number} (${ticket.matchedPr.state}) · `
                        : ""}
                      {ticket.leftSummary ?? ticket.stageLabel}
                    </p>
                  ) : null}
                </button>
              );
            })
          )}
        </div>
        </div>
      ) : (
        <h2 id="tickets-heading" className="sr-only">
          Tickets
        </h2>
      )}

      {!masterCollapsed ? masterResizeHandle : null}

      <div className="detail-pane">
        {activeTicket ? (
          renderDetail(activeTicket)
        ) : (
          <div className="detail-empty-state">
            <strong>No ticket selected</strong>
            <span>Select a ticket on the left to inspect docs, diffs, PR checks, and sessions.</span>
          </div>
        )}
      </div>
    </section>
  );
}
