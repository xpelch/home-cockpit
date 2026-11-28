import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { CockpitClient } from "../api/client";
import { analyzeSessionHealth } from "../domain/sessionHealth";
import { findTicketForSession } from "../domain/sessionLink";
import {
  permissionModeOptions,
  parsePermissionMode,
  readSessionPrefs,
  readSteerPermissionMode,
  toggleMutedSession,
  togglePinnedSession,
  writeSessionPrefs,
  writeSteerPermissionMode,
  type SessionPreferences,
} from "../domain/sessionPrefs";
import type {
  AgentSession,
  AsyncState,
  FileDiffPreview,
  OpenTerminalInput,
  PermissionMode,
  RadarSnapshot,
  RepoStatus,
  SessionTimeline,
  Ticket,
  WorkingTreeInspection,
} from "../domain/types";
import { ActionMenu, type ActionMenuItem } from "./ActionMenu";
import { DiffViewer, type DiffLineReference } from "./DiffViewer";
import { FleetBoardView } from "./FleetBoardView";
import { InlineMarkdown } from "./MarkdownPreview";
import { Tooltip } from "./Tooltip";

export type RadarViewMode = "sessions" | "fleet";
export type RadarStatusFilter = "all" | "waiting" | "active" | "muted";
type RadarScopeFilter = "workspace" | "all";
type RadarHarnessFilter = "all" | "claude" | "codex" | "antigravity";
type RadarGroupBy = "priority" | "repo" | "harness";
type TimelineEventFilter = "all" | "tool" | "error" | "message";

function parseViewMode(value: string): RadarViewMode {
  return value === "fleet" ? "fleet" : "sessions";
}

function parseScope(value: string): RadarScopeFilter {
  return value === "all" ? "all" : "workspace";
}

function parseHarnessFilter(value: string): RadarHarnessFilter {
  switch (value) {
    case "claude":
    case "codex":
    case "antigravity":
      return value;
    default:
      return "all";
  }
}

function parseStatusFilter(value: string): RadarStatusFilter {
  switch (value) {
    case "waiting":
    case "active":
    case "muted":
      return value;
    default:
      return "all";
  }
}

function parseGroupBy(value: string): RadarGroupBy {
  switch (value) {
    case "repo":
    case "harness":
      return value;
    default:
      return "priority";
  }
}

function parseTimelineFilter(value: string): TimelineEventFilter {
  switch (value) {
    case "tool":
    case "error":
    case "message":
      return value;
    default:
      return "all";
  }
}

const quickSteerPrompts: readonly string[] = [
  "Continue",
  "Run tests and fix failures",
  "Summarize current status",
  "Check git diff",
];

interface RadarViewProps {
  readonly radar: RadarSnapshot | null;
  readonly client?: CockpitClient;
  readonly tickets?: readonly Ticket[];
  readonly repos?: readonly RepoStatus[];
  readonly masterWidth?: number;
  readonly masterResizeHandle?: ReactNode;
  readonly selectedSessionId?: string | null;
  readonly onSelectSessionId?: (sessionId: string) => void;
  readonly viewMode?: RadarViewMode;
  readonly onViewModeChange?: (mode: RadarViewMode) => void;
  readonly statusFilter?: RadarStatusFilter;
  readonly onStatusFilterChange?: (filter: RadarStatusFilter) => void;
  readonly draftSteerPrompt?: string | null;
  readonly onClearDraftSteerPrompt?: () => void;
  readonly compactingSessionId?: string | null;
  readonly steeringSessionId?: string | null;
  readonly isLiveConnected?: boolean;
  readonly onCopyResume: (command: string) => void;
  readonly onCopyText?: (text: string, message: string) => void;
  readonly onOpenEditor: (targetPath: string) => void;
  readonly onOpenTerminal?: (input: OpenTerminalInput) => void;
  readonly onOpenTicket?: (ticketKey: string) => void;
  readonly onOpenRepoPath?: (targetPath: string) => void;
  readonly onCompactSession?: (session: AgentSession) => void;
  readonly onSteerSession?: (
    session: AgentSession,
    prompt: string,
    permissionMode?: PermissionMode,
  ) => Promise<void> | void;
  readonly onBatchCompactSessions?: (sessions: readonly AgentSession[]) => Promise<void> | void;
  readonly onBatchSteerSessions?: (
    sessions: readonly AgentSession[],
    prompt: string,
    permissionMode?: PermissionMode,
  ) => Promise<void> | void;
  readonly onUpdateAutoCompact?: (session: AgentSession, percent: number) => void;
  readonly sessionPrefs?: SessionPreferences;
  readonly onTogglePinSession?: (sessionId: string) => void;
  readonly onToggleMuteSession?: (sessionId: string) => void;
}

const initialSessionLimit = 40;
const sessionPageStep = 40;

function formatTokens(tokens: number): string {
  if (tokens >= 1_000_000) {
    return `${(tokens / 1_000_000).toFixed(2)}M`;
  }
  if (tokens >= 1000) {
    return `${Math.round(tokens / 1000)}k`;
  }
  return String(tokens);
}

function computeCacheLabel(session: AgentSession, nowMs: number): {
  readonly text: string;
  readonly tone: "ok" | "new" | "hold" | "other";
  readonly tooltip: string;
} {
  if (session.state === "active") {
    if (session.cacheExpiresAt) {
      const expiresMs = Date.parse(session.cacheExpiresAt);
      const sec = Math.max(0, Math.floor((expiresMs - nowMs) / 1000));
      const mins = Math.floor(sec / 60);
      return {
        text: `Active · ${mins}m cache`,
        tone: "ok",
        tooltip: "Session ran recently (<5m) with an active warm prompt cache.",
      };
    }
    return {
      text: "Active",
      tone: "ok",
      tooltip: "Session has recent activity (<5m ago).",
    };
  }
  if (!session.cacheExpiresAt) {
    return {
      text: "Idle",
      tone: "other",
      tooltip: "Session is idle with no prompt cache expiry tracked.",
    };
  }
  const expiresMs = Date.parse(session.cacheExpiresAt);
  if (Number.isNaN(expiresMs)) {
    return {
      text: "Idle",
      tone: "other",
      tooltip: "Session is idle.",
    };
  }
  const sec = Math.max(0, Math.floor((expiresMs - nowMs) / 1000));
  if (sec === 0) {
    return {
      text: "Cache cold",
      tone: "other",
      tooltip: "Prompt cache TTL expired — resuming will rebuild cached context.",
    };
  }
  const mins = Math.floor(sec / 60);
  const remSec = sec % 60;
  const clockText = `${mins}m ${String(remSec).padStart(2, "0")}s left`;
  if (mins < 12) {
    return {
      text: `Expiring · ${clockText}`,
      tone: "new",
      tooltip: "Prompt cache expires in under 12 minutes — resume soon to keep it warm.",
    };
  }
  return {
    text: `Warm · ${clockText}`,
    tone: "ok",
    tooltip: "Prompt cache is still warm and ready for low-cost resume.",
  };
}

function CacheCountdown({ session }: { readonly session: AgentSession }): ReactNode {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const expiresMs = session.cacheExpiresAt ? Date.parse(session.cacheExpiresAt) : Number.NaN;
  const hasLiveTimer = !Number.isNaN(expiresMs) && expiresMs > nowMs;

  useEffect(() => {
    if (!hasLiveTimer) {
      return;
    }
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hasLiveTimer]);

  const cacheBadge = computeCacheLabel(session, nowMs);
  return (
    <Tooltip content={cacheBadge.tooltip}>
      <span className={`stamp stamp-${cacheBadge.tone}`}>{cacheBadge.text}</span>
    </Tooltip>
  );
}

function formatRelativeAge(isoTimestamp: string): string {
  if (!isoTimestamp) {
    return "";
  }
  const parsedMs = Date.parse(isoTimestamp);
  if (Number.isNaN(parsedMs) || parsedMs < Date.UTC(2000, 0, 1)) {
    return "";
  }
  const diffSec = Math.max(0, Math.floor((Date.now() - parsedMs) / 1000));
  if (diffSec < 60) {
    return "just now";
  }
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) {
    return `${diffMin}m ago`;
  }
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 48) {
    return `${diffHours}h ago`;
  }
  return `${Math.floor(diffHours / 24)}d ago`;
}

function activityPhaseBadge(session: AgentSession): {
  readonly text: string;
  readonly tone: "ok" | "new" | "other";
  readonly tooltip: string;
} | null {
  switch (session.activityPhase) {
    case "running-tool":
      return {
        text: session.activeTool ? `Running ${session.activeTool}` : "Running tool",
        tone: "new",
        tooltip: "Agent appears to be actively executing a tool call right now.",
      };
    case "waiting-input":
      return {
        text: "Waiting on you",
        tone: "ok",
        tooltip: "Agent finished its last response and may be waiting for your input.",
      };
    case "thinking":
      return {
        text: "Thinking",
        tone: "new",
        tooltip: "Turn is open — agent is processing the latest prompt or tool output.",
      };
    default:
      return null;
  }
}

function sessionDotTone(session: AgentSession): "ok" | "new" | "other" {
  if (session.activityPhase === "waiting-input" || session.state === "active") {
    return "ok";
  }
  if (
    session.activityPhase === "running-tool" ||
    session.activityPhase === "thinking" ||
    session.state === "expiring"
  ) {
    return "new";
  }
  return "other";
}

function sessionContextMetrics(session: AgentSession): {
  readonly effectiveLimit: number;
  readonly hasCompactionLimit: boolean;
  readonly pct: number;
  readonly fillPct: number;
  readonly fillToneClass: string;
  readonly tooltipText: string;
} {
  const compactionLimit = session.compactionLimit ?? 0;
  const hasCompactionLimit = compactionLimit > 0;
  const effectiveLimit = hasCompactionLimit ? compactionLimit : session.contextWindow;
  const pct =
    session.contextWindow > 0
      ? Math.min(100, Math.round((session.contextTokens / session.contextWindow) * 100))
      : 0;
  const fillPct = session.contextTokens > 0 ? Math.max(2, pct) : 0;
  const fillToneClass =
    pct >= 85
      ? "radar-meter-fill radar-meter-fill-high"
      : pct >= 65
        ? "radar-meter-fill radar-meter-fill-warn"
        : "radar-meter-fill";
  const tooltipText = hasCompactionLimit
    ? `Compaction limit: ${formatTokens(effectiveLimit)} · Model window: ${formatTokens(session.contextWindow)}`
    : `Model window: ${formatTokens(session.contextWindow)}`;
  return { effectiveLimit, hasCompactionLimit, pct, fillPct, fillToneClass, tooltipText };
}

function compareSessions(left: AgentSession, right: AgentSession): number {
  const rank = (session: AgentSession): number => {
    if (session.state === "active") return 0;
    if (session.state === "expiring") return 1;
    if (session.state === "warm") return 2;
    return 3;
  };
  const rankDiff = rank(left) - rank(right);
  if (rankDiff !== 0) {
    return rankDiff;
  }
  return Date.parse(right.lastActivityAt) - Date.parse(left.lastActivityAt);
}

function resolveSessionAutoCompactPct(session: AgentSession): number {
  if (session.autoCompactPct && session.autoCompactPct > 0) {
    return Math.min(95, Math.max(20, session.autoCompactPct));
  }
  if (session.compactionLimit && session.compactionLimit > 0 && session.contextWindow > 0) {
    const computed = Math.round((session.compactionLimit * 100) / session.contextWindow);
    return Math.min(95, Math.max(20, computed));
  }
  return 0;
}

function formatHarnessChip(session: AgentSession): string {
  if (session.harness === "antigravity") {
    return session.surface === "cli" ? "antigravity cli" : "antigravity app";
  }
  return session.harness;
}

function formatCompactHarnessChip(session: AgentSession): string {
  if (session.harness === "antigravity") {
    return session.surface === "cli" ? "agy cli" : "agy app";
  }
  return session.harness;
}

function autoCompactSourceLabel(session: AgentSession): string {
  switch (session.harness) {
    case "claude":
      return "~/.claude/settings.json";
    case "codex":
      return "~/.codex/config.toml";
    case "antigravity":
      return session.surface === "cli"
        ? "Cockpit via agy /compact"
        : "Alert only (App desktop)";
  }
}

interface ContextBarControlsProps {
  readonly session: AgentSession;
  readonly isCompacting: boolean;
  readonly onCompact?: (session: AgentSession) => void;
  readonly onCopyCommand?: (command: string, label: string) => void;
  readonly onUpdateAutoCompact?: (session: AgentSession, percent: number) => void;
}

function ContextBarControls({
  session,
  isCompacting,
  onCompact,
  onCopyCommand,
  onUpdateAutoCompact,
}: ContextBarControlsProps): ReactNode {
  const persistedPct = resolveSessionAutoCompactPct(session);
  const [draftEnabled, setDraftEnabled] = useState<boolean>(persistedPct > 0);
  const [draftPct, setDraftPct] = useState<number>(persistedPct > 0 ? persistedPct : 75);
  const [lastEnabledPct, setLastEnabledPct] = useState<number>(
    persistedPct > 0 ? persistedPct : 75,
  );
  const isSlidingRef = useRef<boolean>(false);
  const latestDraftPctRef = useRef<number>(draftPct);
  const lastCommittedRef = useRef<{ sessionId: string; pct: number }>({
    sessionId: session.sessionId,
    pct: persistedPct,
  });

  useEffect(() => {
    const nextEnabled = persistedPct > 0;
    setDraftEnabled(nextEnabled);
    if (nextEnabled) {
      setDraftPct(persistedPct);
      setLastEnabledPct(persistedPct);
      latestDraftPctRef.current = persistedPct;
    }
    lastCommittedRef.current = {
      sessionId: session.sessionId,
      pct: persistedPct,
    };
  }, [session.sessionId, persistedPct]);

  const commitThreshold = (nextPct: number): void => {
    if (
      lastCommittedRef.current.sessionId === session.sessionId &&
      lastCommittedRef.current.pct === nextPct
    ) {
      return;
    }
    lastCommittedRef.current = {
      sessionId: session.sessionId,
      pct: nextPct,
    };
    onUpdateAutoCompact?.(session, nextPct);
  };

  const rawUsagePct =
    session.contextWindow > 0
      ? Math.round((session.contextTokens / session.contextWindow) * 100)
      : 0;
  const usagePct = Math.min(100, Math.max(0, rawUsagePct));
  const fillPct = session.contextTokens > 0 ? Math.max(2, usagePct) : 0;
  const fillToneClass = draftEnabled
    ? usagePct >= draftPct
      ? "radar-meter-fill radar-meter-fill-high"
      : usagePct >= draftPct - 10
        ? "radar-meter-fill radar-meter-fill-warn"
        : "radar-meter-fill"
    : usagePct >= 85
      ? "radar-meter-fill radar-meter-fill-high"
      : usagePct >= 65
        ? "radar-meter-fill radar-meter-fill-warn"
        : "radar-meter-fill";

  const targetTokensLabel = formatTokens(Math.round((session.contextWindow * draftPct) / 100));
  const isDesktopApp = session.harness === "antigravity" && session.surface === "app";
  const handleCopySlashCompact = (): void => {
    onCopyCommand?.("/compact", "Copied /compact — paste it in Antigravity App");
  };

  return (
    <div className="context-bar-container">
      <div className="context-bar-row">
        <div className="context-bar-interactive">
          <div
            className="context-bar-track"
            role="progressbar"
            aria-label="Context usage"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={usagePct}
          >
            <span className={fillToneClass} style={{ width: `${fillPct}%` }} />
          </div>
          <input
            type="range"
            min={20}
            max={95}
            step={5}
            value={draftPct}
            aria-label="Auto-compact threshold"
            title={
              draftEnabled
                ? `Auto-compact threshold: ${draftPct}% (${targetTokensLabel})`
                : "Drag to enable and set auto-compact threshold"
            }
            className="context-bar-slider"
            onPointerDown={() => {
              isSlidingRef.current = true;
            }}
            onChange={(event) => {
              const nextPct = Number(event.target.value);
              setDraftEnabled(true);
              setDraftPct(nextPct);
              setLastEnabledPct(nextPct);
              latestDraftPctRef.current = nextPct;
              if (!isSlidingRef.current) {
                commitThreshold(nextPct);
              }
            }}
            onPointerUp={() => {
              if (isSlidingRef.current) {
                isSlidingRef.current = false;
                commitThreshold(latestDraftPctRef.current);
              }
            }}
            onPointerCancel={() => {
              isSlidingRef.current = false;
            }}
            onBlur={() => {
              if (isSlidingRef.current) {
                isSlidingRef.current = false;
                commitThreshold(latestDraftPctRef.current);
              }
            }}
          />
          <span
            className={
              draftEnabled
                ? "context-bar-marker"
                : "context-bar-marker context-bar-marker-off"
            }
            style={{ left: `${draftPct}%` }}
            aria-hidden="true"
          >
            {draftEnabled ? <span className="context-bar-threshold" /> : null}
            <span className="context-bar-thumb" />
          </span>
        </div>

        <span className="ledger-row-note context-bar-readout">
          {formatTokens(session.contextTokens)} / {formatTokens(session.contextWindow)} ({usagePct}
          %)
        </span>

        {isDesktopApp ? (
          <button type="button" className="btn" onClick={handleCopySlashCompact}>
            Copy /compact
          </button>
        ) : (
          <button
            type="button"
            className="btn"
            disabled={isCompacting || session.contextTokens === 0}
            onClick={() => onCompact?.(session)}
          >
            {isCompacting ? "Compacting..." : "Compact"}
          </button>
        )}
      </div>

      <div className="context-bar-meta">
        <button
          type="button"
          className={
            draftEnabled
              ? "btn context-bar-toggle context-bar-toggle-active"
              : "btn context-bar-toggle"
          }
          aria-pressed={draftEnabled}
          onClick={() => {
            if (draftEnabled) {
              setDraftEnabled(false);
              commitThreshold(0);
              return;
            }
            const nextPct = lastEnabledPct > 0 ? lastEnabledPct : 75;
            setDraftEnabled(true);
            setDraftPct(nextPct);
            latestDraftPctRef.current = nextPct;
            commitThreshold(nextPct);
          }}
        >
          {draftEnabled ? `Auto-compact: ${draftPct}% (${targetTokensLabel})` : "Auto-compact: Off"}
        </button>
        <span className="code-chip">{autoCompactSourceLabel(session)}</span>
      </div>

      {isDesktopApp && draftEnabled && usagePct >= draftPct ? (
        <div className="compact-alert-banner" role="status">
          <span>
            Context reached {draftPct}% threshold — paste <code>/compact</code> in Antigravity App
          </span>
          <button
            type="button"
            className="btn"
            style={{ padding: "2px 8px", fontSize: "0.75rem" }}
            onClick={handleCopySlashCompact}
          >
            Copy /compact
          </button>
        </div>
      ) : null}

      {!isDesktopApp && session.compactError ? (
        <div className="compact-error-banner" role="alert">
          <span>Auto-compact error: {session.compactError}</span>
        </div>
      ) : null}
    </div>
  );
}

export function RadarSessionRow({
  session,
  onCopyResume,
  onOpenEditor,
  onOpenTerminal,
  onInspectSession,
}: {
  readonly session: AgentSession;
  readonly onCopyResume: (command: string) => void;
  readonly onOpenEditor: (targetPath: string) => void;
  readonly onOpenTerminal?: (input: OpenTerminalInput) => void;
  readonly onInspectSession?: (sessionId: string) => void;
}): ReactNode {
  const metrics = sessionContextMetrics(session);
  const phaseBadge = activityPhaseBadge(session);
  const relativeAge = formatRelativeAge(session.lastActivityAt);

  const canOpenTerminal = Boolean(
    session.cwd && session.belongsToWorkspace && onOpenTerminal,
  );
  const hasWorkspaceEditor = Boolean(session.cwd && session.belongsToWorkspace);
  const rowMenuItems: ActionMenuItem[] = [];
  if (onInspectSession && canOpenTerminal) {
    rowMenuItems.push({
      id: "terminal",
      label: "Resume in Terminal",
      onSelect: () =>
        onOpenTerminal?.({
          path: session.cwd,
          harness: session.harness,
          sessionId: session.sessionId,
        }),
    });
  }
  if (onInspectSession || canOpenTerminal) {
    rowMenuItems.push({
      id: "copy",
      label: "Copy resume",
      onSelect: () => onCopyResume(session.resumeCommand),
    });
  }
  if (hasWorkspaceEditor) {
    rowMenuItems.push({
      id: "vscode",
      label: "Open in VS Code",
      onSelect: () => onOpenEditor(session.cwd),
    });
  }

  return (
    <div className="ledger-row">
      <div className="ledger-row-main">
        <div className="ledger-row-meta">
          <span className={`status-dot status-dot-${sessionDotTone(session)}`} />
          <span className="code-chip">{session.harness}</span>
          <span className="code-chip">{session.shortId}</span>
          {session.matchedRepo ? (
            <span className="code-chip">{session.matchedRepo}</span>
          ) : null}
          {session.branch ? <span className="code-chip">{session.branch}</span> : null}
          {session.model ? (
            <span className="ledger-row-note" style={{ margin: 0 }}>
              {session.model}
            </span>
          ) : null}
          {relativeAge ? (
            <span className="ledger-row-note" style={{ margin: 0 }}>
              · {relativeAge}
            </span>
          ) : null}
        </div>

        <h3 className="ledger-row-title">{session.title}</h3>
        {session.lastSnippet ? (
          <p className="ledger-row-note" style={{ margin: "4px 0 0" }}>
            <InlineMarkdown text={session.lastSnippet} />
          </p>
        ) : null}

        <div className="ledger-row-meta" style={{ marginTop: "6px", marginBottom: 0 }}>
          {metrics.effectiveLimit > 0 ? (
            <Tooltip content={metrics.tooltipText}>
              <span style={{ display: "inline-flex", alignItems: "center", gap: "8px" }}>
                <span
                  className="radar-meter"
                  role="progressbar"
                  aria-label="Context usage"
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={metrics.pct}
                >
                  <span
                    className={metrics.fillToneClass}
                    style={{ width: `${metrics.fillPct}%` }}
                  />
                </span>
                <span className="ledger-row-note" style={{ margin: 0 }}>
                  {formatTokens(session.contextTokens)} /{" "}
                  {formatTokens(metrics.effectiveLimit)}
                  {metrics.hasCompactionLimit ? " compact" : ""} ({metrics.pct}%)
                </span>
              </span>
            </Tooltip>
          ) : (
            <span className="ledger-row-note" style={{ margin: 0 }}>
              {formatTokens(session.totalTokens)} tokens
            </span>
          )}
        </div>
      </div>

      <div className="ledger-row-actions">
        {phaseBadge ? (
          <Tooltip content={phaseBadge.tooltip}>
            <span className={`stamp stamp-${phaseBadge.tone}`}>{phaseBadge.text}</span>
          </Tooltip>
        ) : null}
        <CacheCountdown session={session} />
        {onInspectSession ? (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => onInspectSession(session.sessionId)}
          >
            Inspect in Agents →
          </button>
        ) : canOpenTerminal ? (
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
            Resume in Terminal
          </button>
        ) : (
          <button
            type="button"
            className="btn"
            onClick={() => onCopyResume(session.resumeCommand)}
          >
            Copy resume
          </button>
        )}
        <ActionMenu
          compact
          ariaLabel={`Actions for ${session.title}`}
          items={rowMenuItems}
        />
      </div>
    </div>
  );
}

export function RadarView({
  radar,
  client,
  tickets = [],
  repos = [],
  masterWidth,
  masterResizeHandle,
  selectedSessionId: controlledSelectedSessionId,
  onSelectSessionId,
  viewMode: controlledViewMode,
  onViewModeChange,
  statusFilter: controlledStatusFilter,
  onStatusFilterChange,
  draftSteerPrompt,
  onClearDraftSteerPrompt,
  compactingSessionId,
  steeringSessionId,
  isLiveConnected = false,
  onCopyResume,
  onCopyText,
  onOpenEditor,
  onOpenTerminal,
  onOpenTicket,
  onOpenRepoPath,
  onCompactSession,
  onSteerSession,
  onBatchCompactSessions,
  onBatchSteerSessions,
  onUpdateAutoCompact,
  sessionPrefs: controlledSessionPrefs,
  onTogglePinSession,
  onToggleMuteSession,
}: RadarViewProps): ReactNode {
  const [scope, setScope] = useState<RadarScopeFilter>("workspace");
  const [harnessFilter, setHarnessFilter] = useState<RadarHarnessFilter>("all");
  const [internalStatusFilter, setInternalStatusFilter] =
    useState<RadarStatusFilter>("all");
  const [groupBy, setGroupBy] = useState<RadarGroupBy>("priority");
  const [timelineFilter, setTimelineFilter] = useState<TimelineEventFilter>("all");
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [visibleLimit, setVisibleLimit] = useState<number>(initialSessionLimit);
  const [internalSelectedSessionId, setInternalSelectedSessionId] = useState<string | null>(null);
  const [internalViewMode, setInternalViewMode] = useState<RadarViewMode>("sessions");
  const [detailSubtab, setDetailSubtab] = useState<"timeline" | "diff">("timeline");
  const [timelineState, setTimelineState] = useState<AsyncState<SessionTimeline> | null>(
    null,
  );
  const [inspectState, setInspectState] = useState<AsyncState<WorkingTreeInspection> | null>(
    null,
  );
  const [selectedDiffFile, setSelectedDiffFile] = useState<string | null>(null);
  const [fileDiffState, setFileDiffState] = useState<AsyncState<FileDiffPreview> | null>(
    null,
  );
  const [diffRefreshCounter, setDiffRefreshCounter] = useState<number>(0);
  const [expandedTimelineKeys, setExpandedTimelineKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [dismissedSteerKeys, setDismissedSteerKeys] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [steerPrompt, setSteerPrompt] = useState<string>("");
  const [steerPermissionMode, setSteerPermissionMode] = useState<PermissionMode>(() =>
    readSteerPermissionMode(),
  );
  const [internalSessionPrefs, setInternalSessionPrefs] = useState<SessionPreferences>(() =>
    readSessionPrefs(),
  );
  const sessionPrefs = controlledSessionPrefs ?? internalSessionPrefs;
  const [selectedFleetIds, setSelectedFleetIds] = useState<ReadonlySet<string>>(() => new Set());
  const [showBroadcastBar, setShowBroadcastBar] = useState<boolean>(false);
  const [broadcastPrompt, setBroadcastPrompt] = useState<string>("");
  const [isBatchBusy, setIsBatchBusy] = useState<boolean>(false);
  const steerInputRef = useRef<HTMLInputElement | null>(null);

  const updateSteerPermissionMode = (nextMode: PermissionMode): void => {
    setSteerPermissionMode(nextMode);
    writeSteerPermissionMode(nextMode);
  };

  const handleTogglePin = (sessionId: string): void => {
    if (onTogglePinSession) {
      onTogglePinSession(sessionId);
      return;
    }
    const nextPrefs = togglePinnedSession(sessionPrefs, sessionId);
    setInternalSessionPrefs(nextPrefs);
    writeSessionPrefs(nextPrefs);
  };

  const handleToggleMute = (sessionId: string): void => {
    if (onToggleMuteSession) {
      onToggleMuteSession(sessionId);
      return;
    }
    const nextPrefs = toggleMutedSession(sessionPrefs, sessionId);
    setInternalSessionPrefs(nextPrefs);
    writeSessionPrefs(nextPrefs);
  };

  const selectedSessionId =
    controlledSelectedSessionId !== undefined
      ? controlledSelectedSessionId
      : internalSelectedSessionId;
  const selectSession = (nextId: string): void => {
    setInternalSelectedSessionId(nextId);
    onSelectSessionId?.(nextId);
  };
  const viewMode = controlledViewMode ?? internalViewMode;
  const setViewMode = (nextMode: RadarViewMode): void => {
    setInternalViewMode(nextMode);
    onViewModeChange?.(nextMode);
  };
  const statusFilter = controlledStatusFilter ?? internalStatusFilter;
  const setStatusFilter = (nextFilter: RadarStatusFilter): void => {
    setInternalStatusFilter(nextFilter);
    onStatusFilterChange?.(nextFilter);
  };

  if (!radar) {
    return (
      <div className="single-pane">
        <p className="ledger-row-note">Loading agent radar...</p>
      </div>
    );
  }

  const pinnedSet = new Set(sessionPrefs.pinnedIds);
  const mutedSet = new Set(sessionPrefs.mutedIds);

  const workspaceCount = radar.sessions.filter((session) => session.belongsToWorkspace).length;
  const scopedSessions =
    scope === "workspace"
      ? radar.sessions.filter((session) => session.belongsToWorkspace)
      : radar.sessions;

  const mutedCount = scopedSessions.filter((session) => mutedSet.has(session.sessionId)).length;
  const unmutedScopedSessions = scopedSessions.filter(
    (session) => !mutedSet.has(session.sessionId),
  );
  const waitingCount = unmutedScopedSessions.filter(
    (session) => session.activityPhase === "waiting-input",
  ).length;
  const activePhaseCount = unmutedScopedSessions.filter(
    (session) =>
      session.activityPhase === "running-tool" ||
      session.activityPhase === "thinking" ||
      session.state === "active",
  ).length;

  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredSessions = [...scopedSessions]
    .filter((session) => {
      const isMuted = mutedSet.has(session.sessionId);
      if (statusFilter === "muted") {
        if (!isMuted) {
          return false;
        }
      } else if (isMuted) {
        return false;
      }
      if (harnessFilter !== "all" && session.harness !== harnessFilter) {
        return false;
      }
      if (statusFilter === "waiting" && session.activityPhase !== "waiting-input") {
        return false;
      }
      if (
        statusFilter === "active" &&
        session.activityPhase !== "running-tool" &&
        session.activityPhase !== "thinking" &&
        session.state !== "active"
      ) {
        return false;
      }
      if (normalizedQuery === "") {
        return true;
      }
      const haystack = [
        session.title,
        session.matchedRepo ?? "",
        session.branch,
        session.shortId,
        session.lastSnippet ?? "",
        session.cwd,
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(normalizedQuery);
    })
    .sort((left, right) => {
      const leftPinned = pinnedSet.has(left.sessionId) ? 0 : 1;
      const rightPinned = pinnedSet.has(right.sessionId) ? 0 : 1;
      if (leftPinned !== rightPinned) {
        return leftPinned - rightPinned;
      }
      return compareSessions(left, right);
    });

  const visibleSessions = filteredSessions.slice(0, visibleLimit);
  const remainingCount = Math.max(0, filteredSessions.length - visibleSessions.length);
  const activeSession =
    (selectedSessionId
      ? filteredSessions.find((session) => session.sessionId === selectedSessionId)
      : undefined) ??
    filteredSessions[0] ??
    null;

  const activeSessionHarness = activeSession?.harness;
  const activeSessionID = activeSession?.sessionId;
  const activeSessionActivity = activeSession?.lastActivityAt;
  const activeSessionSteerFinishedAt = activeSession?.lastSteer?.finishedAt;

  useEffect(() => {
    if (!client || !activeSessionHarness || !activeSessionID) {
      setTimelineState(null);
      return;
    }
    let cancelled = false;
    setTimelineState((current) =>
      current && current.status === "success" && current.data.sessionId === activeSessionID
        ? current
        : { status: "loading" },
    );

    client
      .fetchSessionTimeline(activeSessionHarness, activeSessionID)
      .then((timeline) => {
        if (!cancelled) {
          setTimelineState({ status: "success", data: timeline });
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          const message = error instanceof Error ? error.message : "Failed to load activity";
          setTimelineState({ status: "error", message });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [
    activeSessionActivity,
    activeSessionHarness,
    activeSessionID,
    activeSessionSteerFinishedAt,
    client,
  ]);

  const activeSessionCwd = activeSession?.cwd;
  const activeSessionBelongs = activeSession?.belongsToWorkspace ?? false;

  useEffect(() => {
    setExpandedTimelineKeys(new Set());
  }, [activeSessionID]);

  useEffect(() => {
    setSelectedDiffFile(null);
    setFileDiffState(null);
    setDetailSubtab("timeline");
    if (!draftSteerPrompt) {
      setSteerPrompt("");
    }
  }, [activeSessionID, draftSteerPrompt]);

  useEffect(() => {
    if (draftSteerPrompt && draftSteerPrompt !== "") {
      setSteerPrompt(draftSteerPrompt);
      onClearDraftSteerPrompt?.();
      window.setTimeout(() => {
        steerInputRef.current?.focus();
      }, 0);
    }
  }, [draftSteerPrompt, onClearDraftSteerPrompt]);

  useEffect(() => {
    if (
      !client ||
      detailSubtab !== "diff" ||
      !activeSessionCwd ||
      !activeSessionBelongs
    ) {
      return;
    }
    let cancelled = false;
    setInspectState({ status: "loading" });

    client
      .fetchGitInspect(activeSessionCwd)
      .then((inspection) => {
        if (!cancelled) {
          setInspectState({ status: "success", data: inspection });
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          const message = error instanceof Error ? error.message : "Failed to inspect git diff";
          setInspectState({ status: "error", message });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeSessionBelongs, activeSessionCwd, client, detailSubtab, diffRefreshCounter]);

  const activeMetrics = activeSession ? sessionContextMetrics(activeSession) : null;
  const activePhase = activeSession ? activityPhaseBadge(activeSession) : null;
  const activeHealth = activeSession
    ? analyzeSessionHealth(
        activeSession,
        timelineState?.status === "success" ? timelineState.data : null,
        Date.now(),
      )
    : null;
  const matchedTicket = activeSession
    ? findTicketForSession(activeSession, tickets, repos)
    : null;
  const isActiveDesktopApp =
    activeSession !== null &&
    activeSession.harness === "antigravity" &&
    activeSession.surface === "app";
  const activeSteer = activeSession?.lastSteer;
  const isSteeringNow =
    (activeSession !== null && steeringSessionId === activeSession.sessionId) ||
    activeSteer?.status === "running";
  const activeSteerDismissKey =
    activeSession && activeSteer
      ? `${activeSession.sessionId}:${activeSteer.finishedAt ?? activeSteer.startedAt}`
      : "";
  const showSteerFeedback =
    activeSession !== null &&
    !isActiveDesktopApp &&
    (isSteeringNow ||
      (activeSteer !== undefined && !dismissedSteerKeys.has(activeSteerDismissKey)));

  const loadSingleFileDiff = (filePath: string): void => {
    if (!client || !activeSessionCwd) {
      return;
    }
    setSelectedDiffFile(filePath);
    setFileDiffState({ status: "loading" });
    client
      .fetchFileDiff(activeSessionCwd, filePath)
      .then((preview) => setFileDiffState({ status: "success", data: preview }))
      .catch((error: unknown) => {
        const message = error instanceof Error ? error.message : "Failed to load file diff";
        setFileDiffState({ status: "error", message });
      });
  };

  const splitStyle: CSSProperties | undefined = masterWidth
    ? { "--master-width": `${masterWidth}px` }
    : undefined;

  const cliFleetSessions = filteredSessions.filter(
    (session) => !(session.harness === "antigravity" && session.surface === "app"),
  );
  const selectedFleetTargets = cliFleetSessions.filter((session) =>
    selectedFleetIds.has(session.sessionId),
  );
  const waitingCliSessions = cliFleetSessions.filter(
    (session) => session.activityPhase === "waiting-input",
  );
  const highContextCliSessions = cliFleetSessions.filter(
    (session) =>
      session.contextWindow > 0 &&
      session.contextTokens / session.contextWindow >= 0.75,
  );
  const broadcastTargets =
    selectedFleetTargets.length > 0 ? selectedFleetTargets : waitingCliSessions;

  const toggleFleetSelect = (sessionId: string): void => {
    setSelectedFleetIds((previous) => {
      const next = new Set(previous);
      if (next.has(sessionId)) {
        next.delete(sessionId);
      } else {
        next.add(sessionId);
      }
      return next;
    });
  };

  if (viewMode === "fleet") {
    const batchMenuItems: ActionMenuItem[] = [
      {
        id: "select-waiting",
        label: `Select waiting (${waitingCliSessions.length})`,
        disabled: waitingCliSessions.length === 0,
        onSelect: () =>
          setSelectedFleetIds(new Set(waitingCliSessions.map((session) => session.sessionId))),
      },
      {
        id: "select-high-ctx",
        label: `Select >75% context (${highContextCliSessions.length})`,
        disabled: highContextCliSessions.length === 0,
        onSelect: () =>
          setSelectedFleetIds(
            new Set(highContextCliSessions.map((session) => session.sessionId)),
          ),
      },
    ];
    if (onBatchSteerSessions || onSteerSession) {
      batchMenuItems.push({
        id: "broadcast",
        label: "Broadcast prompt...",
        disabled: broadcastTargets.length === 0,
        onSelect: () => setShowBroadcastBar(true),
      });
    }
    const compactTargets =
      selectedFleetTargets.length > 0 ? selectedFleetTargets : highContextCliSessions;
    if ((onBatchCompactSessions || onCompactSession) && compactTargets.length > 0) {
      batchMenuItems.push({
        id: "compact-batch",
        label:
          selectedFleetTargets.length > 0
            ? `Compact selected (${selectedFleetTargets.length})`
            : `Compact >75% (${highContextCliSessions.length})`,
        disabled: isBatchBusy,
        onSelect: () => {
          setIsBatchBusy(true);
          const runner = onBatchCompactSessions
            ? Promise.resolve(onBatchCompactSessions(compactTargets))
            : Promise.all(compactTargets.map((session) => onCompactSession?.(session)));
          void runner.finally(() => setIsBatchBusy(false));
        },
      });
    }
    if (selectedFleetIds.size > 0) {
      batchMenuItems.push({
        id: "clear-fleet-selection",
        label: "Clear selection",
        onSelect: () => setSelectedFleetIds(new Set()),
      });
    }

    return (
      <section aria-labelledby="radar-heading" className="fleet-workspace">
        <div className="fleet-topbar">
          <div className="fleet-topbar-left">
            <h2 id="radar-heading" className="master-pane-title">
              Agents Fleet Board
            </h2>
            <span className="ledger-row-note" style={{ margin: 0, display: "inline-flex", alignItems: "center", gap: "8px" }}>
              {isLiveConnected ? (
                <span className="live-pill">
                  <span className="live-dot" aria-hidden="true" />
                  Live
                </span>
              ) : null}
              {filteredSessions.length} shown · {radar.sessions.length} on machine
            </span>
          </div>
          <div className="filter-bar" style={{ margin: 0 }}>
            <ActionMenu
              label={selectedFleetIds.size > 0 ? `Batch (${selectedFleetIds.size})` : "Batch"}
              ariaLabel="Batch fleet actions"
              items={batchMenuItems}
            />
            <select
              aria-label="Session scope"
              className="input-control select-control-compact"
              value={scope}
              onChange={(event) => {
                setScope(parseScope(event.target.value));
                setVisibleLimit(initialSessionLimit);
              }}
            >
              <option value="workspace">This workspace ({workspaceCount})</option>
              <option value="all">All machine sessions ({radar.sessions.length})</option>
            </select>
            <select
              aria-label="Agent view mode"
              className="input-control select-control-compact"
              value={viewMode}
              onChange={(event) => setViewMode(parseViewMode(event.target.value))}
            >
              <option value="sessions">View: Sessions</option>
              <option value="fleet">View: Fleet Board</option>
            </select>
          </div>
        </div>

        {showBroadcastBar ? (
          <form
            className="fleet-broadcast-bar"
            onSubmit={(event) => {
              event.preventDefault();
              const trimmed = broadcastPrompt.trim();
              if (trimmed === "" || broadcastTargets.length === 0 || isBatchBusy) {
                return;
              }
              setIsBatchBusy(true);
              const runner = onBatchSteerSessions
                ? Promise.resolve(onBatchSteerSessions(broadcastTargets, trimmed, steerPermissionMode))
                : Promise.all(
                    broadcastTargets.map((session) =>
                      onSteerSession?.(session, trimmed, steerPermissionMode),
                    ),
                  );
              void runner.finally(() => {
                setIsBatchBusy(false);
                setBroadcastPrompt("");
                setShowBroadcastBar(false);
              });
            }}
          >
            <select
              aria-label="Broadcast preset"
              className="input-control steer-preset-select"
              value=""
              disabled={isBatchBusy}
              onChange={(event) => {
                if (event.target.value !== "") {
                  setBroadcastPrompt(event.target.value);
                }
              }}
            >
              <option value="">Quick prompt...</option>
              {quickSteerPrompts.map((preset) => (
                <option key={preset} value={preset}>
                  {preset}
                </option>
              ))}
            </select>
            <select
              aria-label="Broadcast permission mode"
              className={
                steerPermissionMode === "bypass"
                  ? "input-control steer-perm-select steer-perm-bypass"
                  : "input-control steer-perm-select"
              }
              value={steerPermissionMode}
              disabled={isBatchBusy}
              onChange={(event) =>
                updateSteerPermissionMode(parsePermissionMode(event.target.value))
              }
            >
              {permissionModeOptions.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
            <input
              type="text"
              aria-label="Broadcast prompt"
              className="input-control"
              style={{ flex: "1 1 220px", minWidth: 0 }}
              placeholder={`Broadcast prompt to ${broadcastTargets.length} CLI session(s)...`}
              value={broadcastPrompt}
              disabled={isBatchBusy}
              onChange={(event) => setBroadcastPrompt(event.target.value)}
            />
            <button
              type="submit"
              className="btn btn-primary"
              disabled={broadcastPrompt.trim() === "" || broadcastTargets.length === 0 || isBatchBusy}
            >
              {isBatchBusy ? "Sending..." : `Send to ${broadcastTargets.length}`}
            </button>
            <button
              type="button"
              className="btn"
              disabled={isBatchBusy}
              onClick={() => setShowBroadcastBar(false)}
            >
              Cancel
            </button>
          </form>
        ) : null}

        <FleetBoardView
          sessions={filteredSessions}
          tickets={tickets}
          repos={repos}
          compactingSessionId={compactingSessionId}
          steeringSessionId={steeringSessionId}
          steerPermissionMode={steerPermissionMode}
          selectedIds={selectedFleetIds}
          onToggleSelectSession={toggleFleetSelect}
          onSelectSession={(sessionId) => {
            selectSession(sessionId);
            setViewMode("sessions");
          }}
          onOpenTicket={onOpenTicket}
          onOpenTerminal={onOpenTerminal}
          onCompactSession={onCompactSession}
          onSteerSession={onSteerSession}
        />
      </section>
    );
  }

  const groupedSessions: readonly { readonly heading: string | null; readonly sessions: readonly AgentSession[] }[] =
    (() => {
      if (visibleSessions.length === 0) {
        return [];
      }
      if (groupBy === "priority") {
        const pinnedItems = visibleSessions.filter((session) => pinnedSet.has(session.sessionId));
        const restItems = visibleSessions.filter((session) => !pinnedSet.has(session.sessionId));
        if (pinnedItems.length === 0) {
          return [{ heading: null, sessions: restItems }];
        }
        const groups: { readonly heading: string | null; readonly sessions: readonly AgentSession[] }[] = [
          { heading: `Pinned (${pinnedItems.length})`, sessions: pinnedItems },
        ];
        if (restItems.length > 0) {
          groups.push({ heading: `Recent (${restItems.length})`, sessions: restItems });
        }
        return groups;
      }
      const bucketMap = new Map<string, AgentSession[]>();
      for (const session of visibleSessions) {
        const key =
          groupBy === "repo"
            ? session.matchedRepo || "External"
            : formatHarnessChip(session);
        const list = bucketMap.get(key) ?? [];
        list.push(session);
        bucketMap.set(key, list);
      }
      return Array.from(bucketMap.entries()).map(([heading, items]) => ({
        heading: `${heading} (${items.length})`,
        sessions: items,
      }));
    })();

  const renderSessionOption = (session: AgentSession): ReactNode => {
    const isSelected = activeSession?.sessionId === session.sessionId;
    const isPinned = pinnedSet.has(session.sessionId);
    const age = formatRelativeAge(session.lastActivityAt);
    const metrics = sessionContextMetrics(session);
    const costLabel =
      session.estimatedCostUsd && session.estimatedCostUsd >= 0.01
        ? `$${session.estimatedCostUsd.toFixed(2)}`
        : "";
    const ctxLabel = metrics.effectiveLimit > 0 ? `${metrics.pct}% ctx` : "";
    const steerLabel =
      session.lastSteer?.status === "running"
        ? "Steering…"
        : session.lastSteer?.status === "error"
          ? "Steer err"
          : "";
    return (
      <button
        key={session.sessionId}
        type="button"
        role="option"
        aria-selected={isSelected}
        className={isSelected ? "master-item master-item-active" : "master-item"}
        onClick={() => selectSession(session.sessionId)}
      >
        <div className="master-item-top">
          <span className="master-item-left-meta">
            <span className={`status-dot status-dot-${sessionDotTone(session)}`} />
            <span className="code-chip">{formatCompactHarnessChip(session)}</span>
            {session.matchedRepo ? (
              <span className="master-item-repo-label" title={session.matchedRepo}>
                {session.matchedRepo}
              </span>
            ) : (
              <span>{session.shortId}</span>
            )}
          </span>
          <span>
            {isPinned ? "★ " : ""}
            {age}
          </span>
        </div>
        <div className="master-item-title">{session.title}</div>
        {session.lastSnippet ? (
          <p className="master-item-snippet">
            <InlineMarkdown text={session.lastSnippet} />
          </p>
        ) : session.branch ? (
          <p className="master-item-snippet">{session.branch}</p>
        ) : null}
        {steerLabel || costLabel || ctxLabel ? (
          <div className="master-item-foot">
            {steerLabel ? (
              <span
                className={
                  session.lastSteer?.status === "error"
                    ? "master-foot-warn"
                    : "master-foot-active"
                }
              >
                {steerLabel}
              </span>
            ) : null}
            {costLabel ? <span>{costLabel}</span> : null}
            {ctxLabel ? <span>{ctxLabel}</span> : null}
          </div>
        ) : null}
      </button>
    );
  };

  return (
    <section aria-labelledby="radar-heading" className="split-workspace" style={splitStyle}>
      <div className="master-pane">
        <div className="master-pane-header">
          <div className="master-pane-title-row">
            <h2 id="radar-heading" className="master-pane-title">
              Agents (last 24h)
            </h2>
            <select
              aria-label="Agent view mode"
              className="input-control select-control-compact"
              value={viewMode}
              onChange={(event) => setViewMode(parseViewMode(event.target.value))}
            >
              <option value="sessions">Sessions</option>
              <option value="fleet">Fleet Board</option>
            </select>
          </div>

          <div className="ledger-row-note" style={{ margin: "2px 0 6px", display: "flex", alignItems: "center", gap: "8px" }}>
            {isLiveConnected ? (
              <span className="live-pill">
                <span className="live-dot" aria-hidden="true" />
                Live
              </span>
            ) : null}
            <span>{filteredSessions.length} shown · {radar.sessions.length} on machine</span>
          </div>

          <input
            type="search"
            data-cockpit-search="true"
            aria-label="Filter sessions"
            className="input-control"
            placeholder="Filter repo, title, id..."
            value={searchQuery}
            onChange={(event) => {
              setSearchQuery(event.target.value);
              setVisibleLimit(initialSessionLimit);
            }}
          />

          <div className="compact-select-grid">
            <select
              aria-label="Session scope"
              className="input-control select-control-compact"
              value={scope}
              onChange={(event) => {
                setScope(parseScope(event.target.value));
                setVisibleLimit(initialSessionLimit);
              }}
            >
              <option value="workspace">Workspace ({workspaceCount})</option>
              <option value="all">All machine ({radar.sessions.length})</option>
            </select>

            <select
              aria-label="Group sessions"
              className="input-control select-control-compact"
              value={groupBy}
              onChange={(event) => setGroupBy(parseGroupBy(event.target.value))}
            >
              <option value="priority">Group: Priority</option>
              <option value="repo">Group: Repo</option>
              <option value="harness">Group: Harness</option>
            </select>

            <select
              aria-label="Harness filter"
              className="input-control select-control-compact"
              value={harnessFilter}
              onChange={(event) => {
                setHarnessFilter(parseHarnessFilter(event.target.value));
                setVisibleLimit(initialSessionLimit);
              }}
            >
              <option value="all">All harnesses</option>
              <option value="claude">Claude</option>
              <option value="codex">Codex</option>
              <option value="antigravity">Antigravity</option>
            </select>

            <select
              aria-label="Phase filter"
              className="input-control select-control-compact"
              value={statusFilter}
              onChange={(event) => {
                setStatusFilter(parseStatusFilter(event.target.value));
                setVisibleLimit(initialSessionLimit);
              }}
            >
              <option value="all">All phases</option>
              <option value="waiting">Waiting ({waitingCount})</option>
              <option value="active">Running / Active ({activePhaseCount})</option>
              <option value="muted">Muted ({mutedCount})</option>
            </select>
          </div>
        </div>

        <div className="master-pane-list" role="listbox" aria-label="Agent sessions">
          {visibleSessions.length === 0 ? (
            <p className="ledger-row-note" style={{ padding: "12px" }}>
              No matching sessions in this scope.
            </p>
          ) : (
            groupedSessions.map((group, groupIdx) => (
              <div key={group.heading ?? `grp-${groupIdx}`} style={{ display: "flex", flexDirection: "column", gap: "4px" }}>
                {group.heading ? (
                  <div className="master-group-heading">{group.heading}</div>
                ) : null}
                {group.sessions.map(renderSessionOption)}
              </div>
            ))
          )}

          {remainingCount > 0 ? (
            <button
              type="button"
              className="btn"
              style={{ marginTop: "6px" }}
              onClick={() => setVisibleLimit((current) => current + sessionPageStep)}
            >
              Show {Math.min(sessionPageStep, remainingCount)} more ({remainingCount} left)
            </button>
          ) : null}
        </div>
      </div>

      {masterResizeHandle}

      <div className="detail-pane">
        {!activeSession || !activeMetrics ? (
          <div className="detail-empty-state">
            <strong>No agent session selected</strong>
            <span>Select a session on the left to inspect its context and resume actions.</span>
          </div>
        ) : (
          <div>
            <div className="detail-header-card">
              <div className="detail-header-top">
                <div style={{ minWidth: 0, flex: "1 1 320px" }}>
                  <div className="ledger-row-meta">
                    <span className="code-chip">{formatHarnessChip(activeSession)}</span>
                    <span className="code-chip">{activeSession.shortId}</span>
                    {activeSession.matchedRepo ? (
                      activeSession.cwd && activeSession.belongsToWorkspace && onOpenRepoPath ? (
                        <Tooltip content="Open repository diff in Repos & Worktrees">
                          <button
                            type="button"
                            className="code-chip chip-btn"
                            onClick={() => onOpenRepoPath(activeSession.cwd)}
                          >
                            {activeSession.matchedRepo} ↗
                          </button>
                        </Tooltip>
                      ) : (
                        <span className="code-chip">{activeSession.matchedRepo}</span>
                      )
                    ) : null}
                    {activePhase ? (
                      <Tooltip content={activePhase.tooltip}>
                        <span className={`stamp stamp-${activePhase.tone}`}>
                          {activePhase.text}
                        </span>
                      </Tooltip>
                    ) : null}
                    {activeHealth ? (
                      <Tooltip content={activeHealth.detail}>
                        <span className="stamp stamp-hold">{activeHealth.label}</span>
                      </Tooltip>
                    ) : null}
                    <CacheCountdown session={activeSession} />
                    {activeSession.estimatedCostUsd && activeSession.estimatedCostUsd > 0 ? (
                      <span className="code-chip">~${activeSession.estimatedCostUsd.toFixed(2)}</span>
                    ) : null}
                  </div>
                  <h3 className="detail-title">{activeSession.title}</h3>
                </div>

                <div className="ledger-row-actions">
                  {activeSession.cwd && activeSession.belongsToWorkspace && onOpenTerminal ? (
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() =>
                        isActiveDesktopApp
                          ? onOpenTerminal({ path: activeSession.cwd })
                          : onOpenTerminal({
                              path: activeSession.cwd,
                              harness: activeSession.harness,
                              sessionId: activeSession.sessionId,
                              permissionMode:
                                steerPermissionMode !== "default" ? steerPermissionMode : undefined,
                            })
                      }
                    >
                      {isActiveDesktopApp ? "Open Terminal" : "Resume in Terminal"}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => onCopyResume(activeSession.resumeCommand)}
                    >
                      {isActiveDesktopApp ? "Copy link" : "Copy resume"}
                    </button>
                  )}
                  <ActionMenu
                    label="Actions"
                    ariaLabel="Session actions"
                    items={[
                      ...(activeSession.cwd && activeSession.belongsToWorkspace
                        ? [
                            {
                              id: "vscode",
                              label: "Open in VS Code",
                              onSelect: () => onOpenEditor(activeSession.cwd),
                            },
                          ]
                        : []),
                      ...(activeSession.cwd && activeSession.belongsToWorkspace && onOpenTerminal
                        ? [
                            {
                              id: "copy-resume",
                              label: isActiveDesktopApp ? "Copy link" : "Copy resume",
                              onSelect: () => onCopyResume(activeSession.resumeCommand),
                            },
                          ]
                        : []),
                      ...(matchedTicket && onOpenTicket
                        ? [
                            {
                              id: "open-ticket",
                              label: `Open Ticket (${matchedTicket.key})`,
                              onSelect: () => onOpenTicket(matchedTicket.key),
                            },
                          ]
                        : []),
                      {
                        id: "pin-session",
                        label: pinnedSet.has(activeSession.sessionId)
                          ? "Unpin session"
                          : "Pin session",
                        active: pinnedSet.has(activeSession.sessionId),
                        onSelect: () => handleTogglePin(activeSession.sessionId),
                      },
                      {
                        id: "mute-session",
                        label: mutedSet.has(activeSession.sessionId)
                          ? "Unmute session"
                          : "Mute session",
                        onSelect: () => handleToggleMute(activeSession.sessionId),
                      },
                    ]}
                  />
                </div>
              </div>

              {activeSession.lastSnippet ? (
                <div className="snippet-callout">
                  <InlineMarkdown text={activeSession.lastSnippet} />
                </div>
              ) : null}

              <div style={{ marginTop: "12px" }}>
                {activeMetrics.effectiveLimit > 0 && activeSession.contextWindow > 0 ? (
                  <ContextBarControls
                    session={activeSession}
                    isCompacting={compactingSessionId === activeSession.sessionId}
                    onCompact={onCompactSession}
                    onCopyCommand={
                      onCopyText ??
                      ((text) => onCopyResume(text))
                    }
                    onUpdateAutoCompact={onUpdateAutoCompact}
                  />
                ) : (
                  <span className="ledger-row-note" style={{ margin: 0 }}>
                    {formatTokens(activeSession.totalTokens)} tokens
                  </span>
                )}
              </div>
            </div>

            <div className="workspace-meta-grid">
              <div>
                <span className="situation-label">Model</span>
                <span className="code-chip">{activeSession.model || "unknown"}</span>
              </div>
              <div>
                <span className="situation-label">Last Activity</span>
                <span>
                  {formatRelativeAge(activeSession.lastActivityAt) ||
                    activeSession.lastActivityAt}
                </span>
              </div>
              {activeSession.branch ? (
                <div>
                  <span className="situation-label">Branch</span>
                  <span className="code-chip">{activeSession.branch}</span>
                </div>
              ) : null}
              <div>
                <span className="situation-label">Session ID</span>
                <span className="code-chip">{activeSession.sessionId}</span>
              </div>
              {activeSession.cwd ? (
                <div style={{ gridColumn: "1 / -1" }}>
                  <span className="situation-label">Working Directory</span>
                  <span className="code-chip">{activeSession.cwd}</span>
                </div>
              ) : null}
            </div>

            {onSteerSession || onCopyText ? (
              <div className="steer-card" aria-label="Steer agent session">
                <form
                  className="steer-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const trimmed = steerPrompt.trim();
                    if (trimmed === "" || isSteeringNow) {
                      return;
                    }
                    if (isActiveDesktopApp) {
                      onCopyText?.(
                        trimmed,
                        "Copied follow-up prompt — paste into Antigravity App",
                      );
                      return;
                    }
                    if (onSteerSession) {
                      void Promise.resolve(
                        onSteerSession(activeSession, trimmed, steerPermissionMode),
                      ).then(() => {
                        setSteerPrompt("");
                      });
                    }
                  }}
                >
                  <div className="steer-form-row">
                    <input
                      ref={steerInputRef}
                      type="text"
                      aria-label="Follow-up prompt"
                      className="input-control"
                      style={{ flex: "1 1 auto", minWidth: 0 }}
                      placeholder={
                        isActiveDesktopApp
                          ? "Type follow-up prompt to copy for Antigravity App..."
                          : `Send follow-up prompt to ${activeSession.harness} (${activeSession.shortId})...`
                      }
                      value={steerPrompt}
                      disabled={isSteeringNow}
                      onChange={(event) => setSteerPrompt(event.target.value)}
                      onKeyDown={(event) => {
                        if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
                          event.preventDefault();
                          event.currentTarget.form?.requestSubmit();
                        }
                      }}
                    />
                    {isActiveDesktopApp ? (
                      <button
                        type="submit"
                        className="btn btn-primary"
                        disabled={steerPrompt.trim() === ""}
                      >
                        Copy prompt
                      </button>
                    ) : (
                      <button
                        type="submit"
                        className="btn btn-primary"
                        disabled={!onSteerSession || steerPrompt.trim() === "" || isSteeringNow}
                      >
                        {isSteeringNow ? "Steering..." : "Send prompt"}
                      </button>
                    )}
                  </div>
                  <div className="steer-form-controls">
                    <select
                      aria-label="Quick prompt"
                      className="input-control steer-preset-select"
                      value=""
                      disabled={isSteeringNow}
                      onChange={(event) => {
                        if (event.target.value !== "") {
                          setSteerPrompt(event.target.value);
                        }
                      }}
                    >
                      <option value="">Quick prompt...</option>
                      {quickSteerPrompts.map((preset) => (
                        <option key={preset} value={preset}>
                          {preset}
                        </option>
                      ))}
                    </select>
                    {!isActiveDesktopApp ? (
                      <select
                        aria-label="Steer permission mode"
                        title="CLI permission mode used for Steer and Resume in Terminal"
                        className={
                          steerPermissionMode === "bypass"
                            ? "input-control steer-perm-select steer-perm-bypass"
                            : "input-control steer-perm-select"
                        }
                        value={steerPermissionMode}
                        disabled={isSteeringNow}
                        onChange={(event) =>
                          updateSteerPermissionMode(parsePermissionMode(event.target.value))
                        }
                      >
                        {permissionModeOptions.map((option) => (
                          <option key={option.value} value={option.value}>
                            {option.label}
                          </option>
                        ))}
                      </select>
                    ) : null}
                    <span className="steer-shortcut-hint">Ctrl+Enter to send</span>
                  </div>
                </form>

                {showSteerFeedback ? (
                  <div
                    className={`steer-feedback steer-feedback-${
                      isSteeringNow ? "running" : activeSteer?.status ?? "done"
                    }`}
                    role="status"
                  >
                    <div className="steer-feedback-header">
                      <div className="steer-feedback-meta">
                        <span
                          className={`stamp ${
                            isSteeringNow
                              ? "stamp-new"
                              : activeSteer?.status === "error"
                                ? "stamp-hold"
                                : "stamp-ok"
                          }`}
                        >
                          {isSteeringNow
                            ? "Steering..."
                            : activeSteer?.status === "error"
                              ? "Steer failed"
                              : "Steer done"}
                        </span>
                        {(activeSteer?.permissionMode ?? (isSteeringNow ? steerPermissionMode : undefined)) ? (
                          <span className="code-chip">
                            mode: {activeSteer?.permissionMode ?? steerPermissionMode}
                          </span>
                        ) : null}
                        {activeSteer?.prompt ? (
                          <span className="ledger-row-note" style={{ margin: 0 }}>
                            “{activeSteer.prompt}”
                          </span>
                        ) : null}
                        {!isSteeringNow && activeSteer?.finishedAt ? (
                          <span className="ledger-row-note" style={{ margin: 0 }}>
                            · {formatRelativeAge(activeSteer.finishedAt)}
                          </span>
                        ) : null}
                      </div>
                      {!isSteeringNow && activeSteer ? (
                        <div className="steer-feedback-actions">
                          {activeSteer.status === "error" &&
                          activeSteer.permissionMode !== "bypass" ? (
                            <button
                              type="button"
                              className="btn"
                              onClick={() => {
                                updateSteerPermissionMode("bypass");
                                if (activeSteer.prompt) {
                                  setSteerPrompt(activeSteer.prompt);
                                }
                                window.setTimeout(() => steerInputRef.current?.focus(), 0);
                              }}
                            >
                              Retry with Bypass
                            </button>
                          ) : null}
                          <button
                            type="button"
                            className="btn"
                            onClick={() =>
                              setDismissedSteerKeys((previous) => {
                                const next = new Set(previous);
                                next.add(activeSteerDismissKey);
                                return next;
                              })
                            }
                          >
                            Dismiss
                          </button>
                        </div>
                      ) : null}
                    </div>
                    {isSteeringNow ? (
                      <p className="ledger-row-note" style={{ margin: 0 }}>
                        Running in background — safe to switch tabs or watch progress on Fleet Board.
                      </p>
                    ) : activeSteer?.status === "error" ? (
                      <pre className="steer-feedback-output">
                        {activeSteer.error || "Steer command failed."}
                      </pre>
                    ) : (
                      <pre className="steer-feedback-output">
                        {activeSteer?.output || "Turn completed (see Activity Timeline)."}
                      </pre>
                    )}
                  </div>
                ) : null}
              </div>
            ) : null}

            {client ? (
              <div className="timeline-card" aria-label="Recent activity">
                <div className="timeline-card-header">
                  <div className="segmented-group" role="tablist" aria-label="Session telemetry panels">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={detailSubtab === "timeline"}
                      className={detailSubtab === "timeline" ? "btn btn-choice-active" : "btn"}
                      onClick={() => setDetailSubtab("timeline")}
                    >
                      Activity Timeline
                    </button>
                    {activeSession.cwd && activeSession.belongsToWorkspace ? (
                      <button
                        type="button"
                        role="tab"
                        aria-selected={detailSubtab === "diff"}
                        className={detailSubtab === "diff" ? "btn btn-choice-active" : "btn"}
                        onClick={() => setDetailSubtab("diff")}
                      >
                        Working Tree Diff
                      </button>
                    ) : null}
                  </div>
                  {detailSubtab === "timeline" && timelineState?.status === "success" ? (
                    <div className="filter-bar" style={{ margin: 0 }}>
                      <select
                        aria-label="Timeline filter"
                        className="input-control select-control-compact"
                        value={timelineFilter}
                        onChange={(event) =>
                          setTimelineFilter(parseTimelineFilter(event.target.value))
                        }
                      >
                        <option value="all">All events ({timelineState.data.events.length})</option>
                        <option value="tool">Tools only</option>
                        <option value="error">Errors only</option>
                        <option value="message">Messages</option>
                      </select>
                    </div>
                  ) : detailSubtab === "diff" ? (
                    <button
                      type="button"
                      className="btn"
                      onClick={() => setDiffRefreshCounter((count) => count + 1)}
                    >
                      Refresh diff
                    </button>
                  ) : null}
                </div>

                {detailSubtab === "timeline" && activeHealth ? (
                  <div className="compact-error-banner" role="status" style={{ marginBottom: "10px" }}>
                    <span>
                      <strong>{activeHealth.label}:</strong> {activeHealth.detail}
                    </span>
                  </div>
                ) : null}

                {detailSubtab === "diff" ? (
                  !inspectState || inspectState.status === "loading" ? (
                    <p className="ledger-row-note" style={{ margin: 0 }}>
                      Inspecting working tree...
                    </p>
                  ) : inspectState.status === "error" ? (
                    <p className="ledger-row-note" style={{ margin: 0, color: "var(--hold)" }}>
                      {inspectState.message}
                    </p>
                  ) : (
                    <div className="agent-diff-panel">
                      <div className="agent-diff-meta">
                        <span className="code-chip">{inspectState.data.branch}</span>
                        <span className="ledger-row-note" style={{ margin: 0 }}>
                          {inspectState.data.files.length} changed file(s)
                        </span>
                        {inspectState.data.files.length > 0 ? (
                          <select
                            aria-label="Changed file"
                            className="input-control select-control-compact"
                            value={selectedDiffFile ?? ""}
                            onChange={(event) => {
                              const nextFile = event.target.value;
                              if (nextFile === "") {
                                setSelectedDiffFile(null);
                                setFileDiffState(null);
                              } else {
                                loadSingleFileDiff(nextFile);
                              }
                            }}
                          >
                            <option value="">
                              All files diff ({inspectState.data.files.length})
                            </option>
                            {inspectState.data.files.map((fileItem) => (
                              <option key={fileItem.path} value={fileItem.path}>
                                {fileItem.worktreeStatus || fileItem.indexStatus} · {fileItem.path}
                              </option>
                            ))}
                          </select>
                        ) : null}
                      </div>
                      {selectedDiffFile && fileDiffState ? (
                        fileDiffState.status === "loading" ? (
                          <p className="ledger-row-note">Loading {selectedDiffFile}...</p>
                        ) : fileDiffState.status === "error" ? (
                          <p className="ledger-row-note" style={{ color: "var(--hold)" }}>
                            {fileDiffState.message}
                          </p>
                        ) : (
                          <DiffViewer
                            diff={fileDiffState.data.diff}
                            filePath={fileDiffState.data.file}
                            truncated={fileDiffState.data.truncated}
                            onCommentLine={(lineRef: DiffLineReference) => {
                              setSteerPrompt(`Review \`${lineRef.file}:${lineRef.line}\`: `);
                              steerInputRef.current?.focus();
                            }}
                          />
                        )
                      ) : (
                        <DiffViewer
                          diff={inspectState.data.diff}
                          truncated={inspectState.data.diffTruncated}
                          onCommentLine={(lineRef: DiffLineReference) => {
                            setSteerPrompt(`Review \`${lineRef.file}:${lineRef.line}\`: `);
                            steerInputRef.current?.focus();
                          }}
                        />
                      )}
                    </div>
                  )
                ) : !timelineState || timelineState.status === "loading" ? (
                  <p className="ledger-row-note" style={{ margin: 0 }}>
                    Loading recent turns...
                  </p>
                ) : timelineState.status === "error" ? (
                  <p className="ledger-row-note" style={{ margin: 0, color: "var(--hold)" }}>
                    {timelineState.message}
                  </p>
                ) : (() => {
                    const filteredEvents = timelineState.data.events.filter((eventItem) => {
                      if (timelineFilter === "all") return true;
                      if (timelineFilter === "message") {
                        return eventItem.kind === "user" || eventItem.kind === "assistant";
                      }
                      return eventItem.kind === timelineFilter;
                    });
                    if (filteredEvents.length === 0) {
                      return (
                        <p className="ledger-row-note" style={{ margin: 0 }}>
                          No matching turns or tool calls recorded yet.
                        </p>
                      );
                    }
                    return (
                      <div className="timeline-list">
                        {filteredEvents.map((eventItem, index) => {
                          const eventKey = `${eventItem.kind}-${eventItem.at}-${index}`;
                          const hasDetail = Boolean(eventItem.detail);
                          const isExpanded = hasDetail && expandedTimelineKeys.has(eventKey);
                          const innerContent = (
                            <>
                              <div className="timeline-item-main">
                                <div className="timeline-item-top">
                                  <span className={`timeline-kind timeline-kind-${eventItem.kind}`}>
                                    {eventItem.kind.toUpperCase()}
                                  </span>
                                  {eventItem.toolName ? (
                                    <span className="code-chip">{eventItem.toolName}</span>
                                  ) : null}
                                  {eventItem.target ? (
                                    <span className="code-chip">{eventItem.target}</span>
                                  ) : null}
                                  {eventItem.tokens && eventItem.tokens > 0 ? (
                                    <span className="ledger-row-note" style={{ margin: 0 }}>
                                      {formatTokens(eventItem.tokens)} ctx
                                    </span>
                                  ) : null}
                                  {hasDetail ? (
                                    <span className="timeline-expand-cue">
                                      {isExpanded ? "▾" : "▸"}
                                    </span>
                                  ) : null}
                                </div>
                                {eventItem.summary ? (
                                  <p className="timeline-summary">
                                    <InlineMarkdown text={eventItem.summary} />
                                  </p>
                                ) : null}
                                {isExpanded && eventItem.detail ? (
                                  <pre className="timeline-detail">{eventItem.detail}</pre>
                                ) : null}
                              </div>
                              {eventItem.at ? (
                                <span className="timeline-item-age">
                                  {formatRelativeAge(eventItem.at)}
                                </span>
                              ) : null}
                            </>
                          );

                          if (hasDetail) {
                            return (
                              <button
                                key={eventKey}
                                type="button"
                                aria-expanded={isExpanded}
                                className="timeline-item timeline-item-expandable"
                                onClick={() =>
                                  setExpandedTimelineKeys((previous) => {
                                    const next = new Set(previous);
                                    if (next.has(eventKey)) {
                                      next.delete(eventKey);
                                    } else {
                                      next.add(eventKey);
                                    }
                                    return next;
                                  })
                                }
                              >
                                {innerContent}
                              </button>
                            );
                          }

                          return (
                            <div key={eventKey} className="timeline-item">
                              {innerContent}
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}
              </div>
            ) : null}
          </div>
        )}
      </div>
    </section>
  );
}
