import { describe, expect, it } from "vitest";
import { buildDailyDigest } from "./dailyDigest";
import type { RadarSnapshot, Snapshot, TelemetrySnapshot } from "./types";

describe("buildDailyDigest", () => {
  it("generates dated markdown filename and summary sections", () => {
    const snapshot: Snapshot = {
      workspace: { name: "home-repo", root: "c:/Programming/home-repo", generatedAt: "2026-11-27T12:00:00Z" },
      workspaces: [],
      handoffs: [],
      tickets: [
        {
          key: "glace-vive-1",
          title: "Fix goalie stats",
          repo: "glace-vive",
          relativeDir: "tickets/glace-vive-1",
          stage: "blocker",
          stageLabel: "Blocker",
          artifacts: [],
          files: [],
          hasBlockers: true,
          openBlockers: ["CI unit test failed"],
          updatedAt: "2026-11-27T10:00:00Z",
          ageDays: 0,
          isStale: false,
          resumePrompt: "Resume",
          matchedPr: {
            number: 42,
            title: "Goalie stats",
            state: "OPEN",
            draft: false,
            branch: "fix/goalie",
            url: "https://github.com/org/repo/pull/42",
            checks: "fail",
            provider: "github",
          },
        },
      ],
      decisions: [],
      repos: [],
      notes: [],
      archive: [],
    };
    const radar: RadarSnapshot = {
      sessions: [
        {
          harness: "claude",
          sessionId: "s-1",
          shortId: "s-1",
          title: "Goalie agent",
          cwd: "c:/Programming/glace-vive",
          matchedRepo: "glace-vive",
          belongsToWorkspace: true,
          contextTokens: 50000,
          contextWindow: 1000000,
          totalTokens: 50000,
          cacheTtlMinutes: 60,
          lastActivityAt: "2026-11-27T11:50:00Z",
          cacheRemainingSec: 3000,
          state: "active",
          activityPhase: "waiting-input",
          estimatedCostUsd: 1.25,
          resumeCommand: "claude --resume s-1",
        },
      ],
      activeCount: 1,
      expiringCount: 0,
      generatedAt: "2026-11-27T12:00:00Z",
    };
    const telemetry: TelemetrySnapshot = {
      days: 7,
      totalCostUsd: 14.0,
      dailyBurnRateUsd: 2.0,
      totalCacheSavingsUsd: 28.0,
      cacheHitRatio: 0.9,
      totalInputTokens: 1000,
      totalCacheReadTokens: 9000,
      totalCacheCreationTokens: 0,
      totalOutputTokens: 500,
      totalTokens: 10500,
      sessionsCount: 1,
      daily: [],
      byHarness: [],
      byModel: [],
      byRepo: [],
      topSessions: [],
      generatedAt: "2026-11-27T12:00:00Z",
    };

    const digest = buildDailyDigest({
      snapshot,
      radar,
      telemetry,
      nowIso: "2026-11-27T18:00:00Z",
    });

    expect(digest.filename).toBe("2026-11-27-daily-digest.md");
    expect(digest.markdown).toContain("Estimated spend (7d)**: $14.00 (~$2.00/day)");
    expect(digest.markdown).toContain("PR #42 (glace-vive-1 · glace-vive)");
    expect(digest.markdown).toContain("Goalie agent");
    expect(digest.markdown).toContain("~$1.25");
  });
});
