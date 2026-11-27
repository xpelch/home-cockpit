import { describe, expect, it } from "vitest";
import { computeAttentionSummary, diffNotificationEvents } from "./notifications";
import type { AgentSession, RadarSnapshot } from "./types";

function buildSession(overrides: Partial<AgentSession> = {}): AgentSession {
  return {
    harness: "claude",
    surface: "cli",
    sessionId: "sess-1",
    shortId: "sess-1",
    title: "Fix tests",
    cwd: "c:/Programming/demo",
    matchedRepo: "demo",
    belongsToWorkspace: true,
    contextTokens: 120000,
    contextWindow: 1000000,
    totalTokens: 120000,
    cacheTtlMinutes: 60,
    lastActivityAt: "2026-11-27T12:00:00Z",
    cacheRemainingSec: 1800,
    state: "active",
    activityPhase: "running-tool",
    resumeCommand: "claude --resume sess-1",
    ...overrides,
  };
}

function buildRadar(sessions: readonly AgentSession[]): RadarSnapshot {
  return {
    sessions,
    activeCount: sessions.filter((item) => item.state === "active").length,
    expiringCount: sessions.filter((item) => item.state === "expiring").length,
    generatedAt: "2026-11-27T12:00:00Z",
  };
}

describe("notifications", () => {
  it("computes workspace attention counts and title badge while ignoring external sessions", () => {
    const radar = buildRadar([
      buildSession({ sessionId: "s1", activityPhase: "waiting-input", cacheRemainingSec: 1200 }),
      buildSession({ sessionId: "s2", activityPhase: "idle", cacheRemainingSec: 240 }),
      buildSession({
        sessionId: "external",
        belongsToWorkspace: false,
        activityPhase: "waiting-input",
        cacheRemainingSec: 120,
      }),
    ]);

    const summary = computeAttentionSummary(radar, "home-repo");

    expect(summary.waitingCount).toBe(1);
    expect(summary.expiringSoonCount).toBe(1);
    expect(summary.totalAlerts).toBe(2);
    expect(summary.documentTitle).toBe("(2) Home Cockpit · home-repo");
  });

  it("emits transition notifications only after initial load when waiting or cache <5m triggers", () => {
    const first = buildRadar([
      buildSession({ sessionId: "s1", activityPhase: "thinking", cacheRemainingSec: 900 }),
      buildSession({ sessionId: "s2", activityPhase: "waiting-input", cacheRemainingSec: 900 }),
    ]);

    expect(diffNotificationEvents(null, first)).toEqual([]);

    const next = buildRadar([
      buildSession({
        sessionId: "s1",
        activityPhase: "waiting-input",
        cacheRemainingSec: 240,
        lastSnippet: "Ready for review",
      }),
      buildSession({ sessionId: "s2", activityPhase: "waiting-input", cacheRemainingSec: 850 }),
    ]);

    const events = diffNotificationEvents(first, next);

    expect(events).toHaveLength(2);
    expect(events[0]?.tag).toBe("waiting-s1");
    expect(events[0]?.body).toBe("Ready for review");
    expect(events[1]?.tag).toBe("cache-s1");
  });
});
