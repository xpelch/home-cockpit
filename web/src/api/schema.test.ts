import { describe, expect, it } from "vitest";
import {
  parseFileDiffPreview,
  parseFilePreview,
  parsePRDetails,
  parseRadarSnapshot,
  parseSnapshot,
  parseSweepResult,
  parseSweepSessionsResponse,
  parseWorkingTreeInspection,
} from "./schema";

describe("schema boundary parsers", () => {
  it("parses a valid snapshot payload", () => {
    const snapshot = parseSnapshot({
      workspace: {
        name: "home-repo",
        root: "c:/Programming/home-repo",
        generatedAt: "2026-11-26T12:00:00Z",
      },
      workspaces: [
        { name: "home-repo", root: "c:/Programming/home-repo" },
      ],
      handoffs: [],
      decisions: [],
      tickets: [
        {
          key: "demo-1",
          title: "Demo ticket",
          repo: "demo",
          relativeDir: "tickets/demo-1",
          stage: "explain",
          stageLabel: "Explain",
          artifacts: ["EXPLAIN"],
          files: ["tickets/demo-1/EXPLAIN.md"],
          hasBlockers: false,
          openBlockers: [],
          updatedAt: "2026-11-26T12:00:00Z",
          ageDays: 0,
          isStale: false,
          resumePrompt: "Resume demo-1",
        },
      ],
      repos: [],
      notes: [],
      archive: [
        {
          kind: "ticket",
          id: "old-1",
          title: "old-1",
          relativePath: "tickets/archive/old-1",
          updatedAt: "2026-11-20T12:00:00Z",
        },
      ],
    });

    expect(snapshot.workspace.name).toBe("home-repo");
    expect(snapshot.tickets[0]?.stage).toBe("explain");
    expect(snapshot.archive[0]?.kind).toBe("ticket");
  });

  it("rejects unknown ticket stage at the API boundary", () => {
    expect(() =>
      parseSnapshot({
        workspace: { name: "home", root: "/tmp", generatedAt: "2026-11-26T12:00:00Z" },
        tickets: [
          {
            key: "bad-1",
            title: "Bad",
            repo: "bad",
            relativeDir: "tickets/bad-1",
            stage: "invented-stage",
            stageLabel: "Bad",
            artifacts: [],
            files: [],
            hasBlockers: false,
            updatedAt: "2026-11-26T12:00:00Z",
            ageDays: 0,
            isStale: false,
            resumePrompt: "",
          },
        ],
      }),
    ).toThrow(/Unknown ticket stage/);
  });

  it("parses file preview, radar, and sweep result payloads", () => {
    const preview = parseFilePreview({
      path: "tickets/demo-1/EXPLAIN.md",
      content: "# Hello",
      truncated: false,
    });
    expect(preview.content).toBe("# Hello");

    const sweep = parseSweepResult({
      succeeded: ["demo-1"],
      failed: [],
    });
    expect(sweep.succeeded).toEqual(["demo-1"]);

    const radar = parseRadarSnapshot({
      sessions: [
        {
          harness: "claude",
          sessionId: "abc-123",
          shortId: "abc-123",
          title: "Gen 4 lane",
          cwd: "/tmp/repo",
          belongsToWorkspace: true,
          contextTokens: 200000,
          contextWindow: 1000000,
          compactionLimit: 400000,
          totalTokens: 200000,
          cacheTtlMinutes: 60,
          lastActivityAt: "2026-11-26T12:00:00Z",
          cacheRemainingSec: 900,
          state: "warm",
          lastSteer: {
            status: "done",
            prompt: "Merge PR #282",
            permissionMode: "bypass",
            output: "Merged PR #282.",
            startedAt: "2026-11-26T12:01:00Z",
            finishedAt: "2026-11-26T12:01:25Z",
          },
          resumeCommand: "claude --resume abc-123",
        },
      ],
      activeCount: 0,
      expiringCount: 0,
      generatedAt: "2026-11-26T12:00:00Z",
    });
    expect(radar.sessions).toHaveLength(1);
    expect(radar.sessions[0]?.compactionLimit).toBe(400000);
    expect(radar.sessions[0]?.lastSteer?.status).toBe("done");
    expect(radar.sessions[0]?.lastSteer?.output).toBe("Merged PR #282.");

    const sweepSessions = parseSweepSessionsResponse({
      sessions: [
        {
          harness: "claude",
          sessionId: "old-1111",
          shortId: "old-1111",
          title: "Old session",
          cwd: "/tmp/repo",
          belongsToWorkspace: true,
          filePath: "/home/.claude/projects/repo/old-1111.jsonl",
          sizeBytes: 4096,
          lastActivityAt: "2026-11-20T12:00:00Z",
          ageDays: 6,
          reason: "stale",
        },
      ],
      totalBytes: 4096,
      staleDays: 3,
    });
    expect(sweepSessions.sessions).toHaveLength(1);
    expect(sweepSessions.sessions[0]?.reason).toBe("stale");

    const inspection = parseWorkingTreeInspection({
      path: "c:/Programming/demo",
      branch: "feat/demo",
      baseBranch: "main",
      ahead: 2,
      behind: 0,
      files: [
        {
          path: "src/app.ts",
          indexStatus: " ",
          worktreeStatus: "M",
          kind: "modified",
          staged: false,
          unstaged: true,
        },
      ],
      commits: [
        {
          hash: "111122223333",
          shortHash: "1111222",
          subject: "feat: add workspace",
          author: "Xavier",
          relativeTime: "5 minutes ago",
        },
      ],
      diffStat: "1 file changed",
      diff: "+export const ready = true;\n",
      diffTruncated: false,
    });
    expect(inspection.files[0]?.path).toBe("src/app.ts");
    expect(inspection.commits[0]?.shortHash).toBe("1111222");

    const fileDiff = parseFileDiffPreview({
      path: "c:/Programming/demo",
      file: "src/app.ts",
      diff: "+export const ready = true;\n",
      truncated: false,
    });
    expect(fileDiff.file).toBe("src/app.ts");

    const prDetails = parsePRDetails({
      number: 229,
      title: "Fix ratings",
      state: "OPEN",
      draft: false,
      url: "https://github.com/ririllz/glace-vive/pull/229",
      baseBranch: "main",
      headBranch: "fix/ratings",
      additions: 15,
      deletions: 3,
      changedFiles: 2,
      checks: [
        {
          name: "vitest",
          status: "completed",
          conclusion: "pass",
        },
      ],
      comments: [],
    });
    expect(prDetails.checks[0]?.conclusion).toBe("pass");
  });
});
