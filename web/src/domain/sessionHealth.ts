import type { AgentSession, SessionTimeline } from "./types";

export interface SessionHealthWarning {
  readonly kind: "looping" | "stuck" | "permission-blocked";
  readonly label: string;
  readonly detail: string;
}

const stuckThresholdMs = 10 * 60 * 1000;
const permissionBlockedPattern =
  /non-?interacti(?:ve|f)|exige une approb|requires? (?:human )?approval|permission(?:s)? denied|without approval|waiting for approval|refus[ée].*permission/i;

export function analyzeSessionHealth(
  session: AgentSession,
  timeline: SessionTimeline | null,
  nowMs: number,
): SessionHealthWarning | null {
  const events = timeline?.events ?? [];
  const latestTurnText = events.find(
    (entry) => entry.kind === "assistant" || entry.kind === "error",
  );
  const blockedCandidates = [
    session.lastSnippet ?? "",
    latestTurnText?.summary ?? "",
    latestTurnText?.detail ?? "",
  ];
  if (blockedCandidates.some((text) => text !== "" && permissionBlockedPattern.test(text))) {
    return {
      kind: "permission-blocked",
      label: "Permission blocked",
      detail:
        "Last turn hit a non-interactive permission block — steer with Auto or Bypass, or Resume in Terminal.",
    };
  }

  if (events.length >= 2 && events[0]?.kind === "error" && events[1]?.kind === "error") {
    return {
      kind: "looping",
      label: "Error loop",
      detail: "2+ consecutive errors detected in recent timeline",
    };
  }

  if (events.length >= 3) {
    const first = events[0];
    if (first && first.kind === "tool" && first.toolName) {
      let repeatCount = 1;
      for (let idx = 1; idx < events.length; idx++) {
        const nextEvent = events[idx];
        if (
          nextEvent &&
          nextEvent.kind === "tool" &&
          nextEvent.toolName === first.toolName &&
          (nextEvent.target ?? "") === (first.target ?? "")
        ) {
          repeatCount++;
        } else {
          break;
        }
      }
      if (repeatCount >= 3) {
        const targetNote = first.target ? ` on ${first.target}` : "";
        return {
          kind: "looping",
          label: "Looping",
          detail: `Repeated ${first.toolName}${targetNote} (${repeatCount}x)`,
        };
      }
    }
  }

  if (session.activityPhase === "running-tool" || session.activityPhase === "thinking") {
    const activityMs = Date.parse(session.lastActivityAt);
    if (!Number.isNaN(activityMs) && nowMs - activityMs >= stuckThresholdMs) {
      const stalledMinutes = Math.floor((nowMs - activityMs) / 60000);
      return {
        kind: "stuck",
        label: "Stuck >10m",
        detail: `No activity update for ${stalledMinutes}m while ${session.activityPhase}`,
      };
    }
  }

  return null;
}
