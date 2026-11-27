import type { AgentSession, RadarSnapshot } from "./types";

export interface AttentionSummary {
  readonly waitingCount: number;
  readonly expiringSoonCount: number;
  readonly totalAlerts: number;
  readonly documentTitle: string;
}

export interface CockpitNotificationEvent {
  readonly tag: string;
  readonly title: string;
  readonly body: string;
}

const expiringAlertThresholdSec = 300;

export function isCacheExpiringSoon(session: AgentSession): boolean {
  return session.cacheRemainingSec > 0 && session.cacheRemainingSec <= expiringAlertThresholdSec;
}

export function computeAttentionSummary(
  radar: RadarSnapshot | null,
  workspaceName: string,
): AttentionSummary {
  const cleanWorkspace = workspaceName.trim() || "Workspace";
  if (!radar) {
    return {
      waitingCount: 0,
      expiringSoonCount: 0,
      totalAlerts: 0,
      documentTitle: `Home Cockpit · ${cleanWorkspace}`,
    };
  }

  let waitingCount = 0;
  let expiringSoonCount = 0;
  for (const session of radar.sessions) {
    if (!session.belongsToWorkspace) {
      continue;
    }
    if (session.activityPhase === "waiting-input") {
      waitingCount++;
    }
    if (isCacheExpiringSoon(session)) {
      expiringSoonCount++;
    }
  }

  const totalAlerts = waitingCount + expiringSoonCount;
  const documentTitle =
    totalAlerts > 0
      ? `(${totalAlerts}) Home Cockpit · ${cleanWorkspace}`
      : `Home Cockpit · ${cleanWorkspace}`;

  return {
    waitingCount,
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
