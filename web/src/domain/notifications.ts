import type { AgentSession, RadarSnapshot } from "./types";

export interface AttentionSummary {
  readonly waitingCount: number;
  readonly freshWaitingCount: number;
  readonly staleWaitingCount: number;
  readonly expiringSoonCount: number;
  readonly totalAlerts: number;
  readonly documentTitle: string;
}

export interface AttentionSummaryOptions {
  readonly mutedIds?: ReadonlySet<string>;
  readonly nowMs?: number;
}

export interface CockpitNotificationEvent {
  readonly tag: string;
  readonly title: string;
  readonly body: string;
}

const expiringAlertThresholdSec = 300;
export const STALE_WAITING_THRESHOLD_MS = 24 * 60 * 60 * 1000;

export function isCacheExpiringSoon(session: AgentSession): boolean {
  return session.cacheRemainingSec > 0 && session.cacheRemainingSec <= expiringAlertThresholdSec;
}

export function isWaitingSessionStale(
  session: AgentSession,
  nowMs: number = Date.now(),
): boolean {
  if (session.activityPhase !== "waiting-input" || session.lastSteer?.status === "running") {
    return false;
  }
  const parsedMs = Date.parse(session.lastActivityAt);
  if (Number.isNaN(parsedMs) || parsedMs < Date.UTC(2000, 0, 1)) {
    return false;
  }
  return nowMs - parsedMs >= STALE_WAITING_THRESHOLD_MS;
}

export function formatRelativeAge(isoTimestamp: string, nowMs: number = Date.now()): string {
  if (!isoTimestamp) {
    return "";
  }
  const parsedMs = Date.parse(isoTimestamp);
  if (Number.isNaN(parsedMs) || parsedMs < Date.UTC(2000, 0, 1)) {
    return "";
  }
  const diffSec = Math.max(0, Math.floor((nowMs - parsedMs) / 1000));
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

export function computeAttentionSummary(
  radar: RadarSnapshot | null,
  workspaceName: string,
  options?: AttentionSummaryOptions,
): AttentionSummary {
  const cleanWorkspace = workspaceName.trim() || "Workspace";
  if (!radar) {
    return {
      waitingCount: 0,
      freshWaitingCount: 0,
      staleWaitingCount: 0,
      expiringSoonCount: 0,
      totalAlerts: 0,
      documentTitle: `Home Cockpit · ${cleanWorkspace}`,
    };
  }

  const parsedGeneratedMs = Date.parse(radar.generatedAt);
  const referenceNowMs =
    options?.nowMs ?? (Number.isNaN(parsedGeneratedMs) ? Date.now() : parsedGeneratedMs);
  const mutedIds = options?.mutedIds;

  let waitingCount = 0;
  let freshWaitingCount = 0;
  let staleWaitingCount = 0;
  let expiringSoonCount = 0;
  for (const session of radar.sessions) {
    if (!session.belongsToWorkspace || mutedIds?.has(session.sessionId)) {
      continue;
    }
    if (session.activityPhase === "waiting-input") {
      waitingCount++;
      if (isWaitingSessionStale(session, referenceNowMs)) {
        staleWaitingCount++;
      } else {
        freshWaitingCount++;
      }
    }
    if (isCacheExpiringSoon(session)) {
      expiringSoonCount++;
    }
  }

  const totalAlerts = freshWaitingCount + expiringSoonCount;
  const documentTitle =
    totalAlerts > 0
      ? `(${totalAlerts}) Home Cockpit · ${cleanWorkspace}`
      : `Home Cockpit · ${cleanWorkspace}`;

  return {
    waitingCount,
    freshWaitingCount,
    staleWaitingCount,
    expiringSoonCount,
    totalAlerts,
    documentTitle,
  };
}

export function diffNotificationEvents(
  previousRadar: RadarSnapshot | null,
  nextRadar: RadarSnapshot,
): readonly CockpitNotificationEvent[] {
  if (!previousRadar) {
    return [];
  }

  const previousById = new Map<string, AgentSession>();
  for (const session of previousRadar.sessions) {
    previousById.set(session.sessionId, session);
  }

  const events: CockpitNotificationEvent[] = [];
  for (const session of nextRadar.sessions) {
    if (!session.belongsToWorkspace) {
      continue;
    }
    const prior = previousById.get(session.sessionId);
    const label = session.matchedRepo ? `${session.matchedRepo} (${session.title})` : session.title;

    if (
      session.activityPhase === "waiting-input" &&
      prior?.activityPhase !== "waiting-input"
    ) {
      events.push({
        tag: `waiting-${session.sessionId}`,
        title: `Agent waiting on you: ${label}`,
        body: session.lastSnippet || `${session.harness} session ${session.shortId} is ready for your input.`,
      });
    }

    if (isCacheExpiringSoon(session) && (!prior || !isCacheExpiringSoon(prior))) {
      const minutesLeft = Math.max(1, Math.ceil(session.cacheRemainingSec / 60));
      events.push({
        tag: `cache-${session.sessionId}`,
        title: `Prompt cache expiring (<${minutesLeft}m): ${label}`,
        body: `Resume ${session.harness} session ${session.shortId} soon to keep prompt cache warm.`,
      });
    }
  }

  return events;
}
