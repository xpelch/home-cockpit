import { describe, expect, it } from "vitest";
import { analyzeSessionHealth } from "./sessionHealth";
import type { AgentSession, SessionTimeline } from "./types";

function buildSession(overrides: Partial<AgentSession> = {}): AgentSession {
  return {
    harness: "claude",
    sessionId: "sess-1",
    shortId: "sess-1",
    title: "Test Session",
    cwd: "c:/Programming/demo",
    belongsToWorkspace: true,
    contextTokens: 50000,
    contextWindow: 1000000,
    totalTokens: 50000,
    cacheTtlMinutes: 60,
    lastActivityAt: "2026-11-27T12:00:00.000Z",
    cacheRemainingSec: 3000,
    state: "active",
    activityPhase: "waiting-input",
    resumeCommand: "claude --resume sess-1",
    ...overrides,
  };
}

describe("analyzeSessionHealth", () => {
  it("detects consecutive errors and repeated tool loops", () => {
    const nowMs = Date.parse("2026-11-27T12:02:00.000Z");
    const session = buildSession();

    const errorTimeline: SessionTimeline = {
      harness: "claude",
      sessionId: "sess-1",
      events: [
        { kind: "error", at: "2026-11-27T12:01:00Z", summary: "API timeout" },
        { kind: "error", at: "2026-11-27T12:00:30Z", summary: "API timeout" },
      ],
    };
    expect(analyzeSessionHealth(session, errorTimeline, nowMs)?.label).toBe("Error loop");

    const loopTimeline: SessionTimeline = {
      harness: "claude",
      sessionId: "sess-1",
      events: [
        { kind: "tool", at: "2026-11-27T12:01:20Z", toolName: "Bash", target: "npm test" },
        { kind: "tool", at: "2026-11-27T12:01:10Z", toolName: "Bash", target: "npm test" },
        { kind: "tool", at: "2026-11-27T12:01:00Z", toolName: "Bash", target: "npm test" },
      ],
    };
    const loopWarning = analyzeSessionHealth(session, loopTimeline, nowMs);
    expect(loopWarning?.kind).toBe("looping");
    expect(loopWarning?.detail).toContain("Bash");
    expect(loopWarning?.detail).toContain("(3x)");
  });

  it("detects stuck active turns older than 10 minutes", () => {
    const nowMs = Date.parse("2026-11-27T12:15:00.000Z");
    const stuckSession = buildSession({ activityPhase: "running-tool" });

    const warning = analyzeSessionHealth(stuckSession, null, nowMs);
    expect(warning).toEqual({
      kind: "stuck",
      label: "Stuck >10m",
      detail: "No activity update for 15m while running-tool",
    });

    expect(analyzeSessionHealth(buildSession({ activityPhase: "waiting-input" }), null, nowMs)).toBeNull();
  });

  it("detects non-interactive permission/approval refusals from snippet or latest timeline turn", () => {
    const nowMs = Date.parse("2026-11-27T12:15:00.000Z");
    const frSnippet = buildSession({
      lastSnippet:
        "Je n'ai pas pu merger : cette session tourne maintenant en mode non interactif, et même un gh pr view en lecture seule exige une approb...",
    });
    const frWarning = analyzeSessionHealth(frSnippet, null, nowMs);
    expect(frWarning?.kind).toBe("permission-blocked");
    expect(frWarning?.label).toBe("Permission blocked");

    const timelineBlocked: SessionTimeline = {
      harness: "claude",
      sessionId: "sess-1",
      events: [
        {
          kind: "assistant",
          at: "2026-11-27T12:14:00Z",
          summary: "Tool call blocked because --permission-prompts requires human approval.",
        },
      ],
    };
    expect(analyzeSessionHealth(buildSession(), timelineBlocked, nowMs)?.kind).toBe(
      "permission-blocked",
    );

    const normalSession = buildSession({
      lastSnippet: "All tests pass and ready for review.",
    });
    expect(analyzeSessionHealth(normalSession, null, nowMs)).toBeNull();
  });
});
