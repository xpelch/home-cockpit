import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { CockpitClient } from "../api/client";
import type {
  RadarSnapshot,
  RepoStatus,
  WorkingTreeInspection,
} from "../domain/types";
import { ReposView } from "./ReposView";

function createTestClient(
  inspectByPath: Record<string, WorkingTreeInspection>,
  diffByFile: Record<string, string>,
): {
  client: CockpitClient;
  fetchFileDiff: ReturnType<typeof vi.fn>;
} {
  const fetchGitInspect = vi.fn().mockImplementation(async (targetPath: string) => {
    return (
      inspectByPath[targetPath] ?? {
        path: targetPath,
        branch: "main",
        ahead: 0,
        behind: 0,
        files: [],
        commits: [],
        diffStat: "",
        diff: "",
        diffTruncated: false,
      }
    );
  });
  const fetchFileDiff = vi.fn().mockImplementation(async (_repoPath: string, file: string) => ({
    path: _repoPath,
    file,
    diff: diffByFile[file] ?? "",
    truncated: false,
  }));

  const client: CockpitClient = {
    fetchSnapshot: vi.fn(),
    fetchRadar: vi.fn(),
    fetchSessionTimeline: vi.fn(),
    fetchTelemetry: vi.fn(),
    fetchSweepSessions: vi.fn(),
    fetchFilePreview: vi.fn(),
    fetchGitInspect,
    fetchFileDiff,
    fetchPRDetails: vi.fn(),
    openInEditor: vi.fn(),
    openInTerminal: vi.fn(),
    compactSession: vi.fn(),
    steerSession: vi.fn(),
    setAutoCompact: vi.fn(),
    gitFetch: vi.fn(),
    spawnLane: vi.fn(),
    archiveItem: vi.fn(),
    restoreItem: vi.fn(),
    removeWorktree: vi.fn(),
    runSweep: vi.fn(),
    saveDecision: vi.fn(),
    saveNote: vi.fn(),
    switchWorkspace: vi.fn(),
    pickWorkspaceFolder: vi.fn(),
  };

  return { client, fetchFileDiff };
}

describe("ReposView", () => {
  it("marks conflicting worktrees, jumps via conflict links, links waiting sessions, and auto-previews untracked files", async () => {
    const user = userEvent.setup();
    const onInspectSession = vi.fn();
    const repos: readonly RepoStatus[] = [
      {
        name: "damier",
        rawPath: "../damier",
        path: "c:/Programming/damier",
        remote: "https://gitlab.com/xpelch/damier.git",
        scope: "Tactical MMO",
        missing: false,
        branch: "main",
        ahead: 0,
        behind: 0,
        dirtyCount: 1,
        mergedRemoteBranches: [],
        openPrs: 0,
        fileConflicts: [
          {
            file: "src/Combat.cs",
            branches: ["main", "feat/ai"],
            paths: ["c:/Programming/damier", "c:/Programming/damier-ai"],
          },
        ],
        worktrees: [
          {
            path: "c:/Programming/damier-ai",
            branch: "feat/ai",
            dirtyCount: 1,
            isClean: false,
            isMerged: false,
            isDetached: false,
            canSafelyRemove: false,
          },
        ],
      },
      {
        name: "gen3-engine",
        rawPath: "D:/Games/fire_red_project",
        path: "D:/Games/fire_red_project",
        remote: "https://github.com/xpelch/gen3-engine.git",
        scope: "Native FireRed engine",
        missing: false,
        branch: "main",
        ahead: 0,
        behind: 0,
        dirtyCount: 1,
        mergedRemoteBranches: [],
        openPrs: 0,
        worktrees: [],
      },
    ];

    const radar: RadarSnapshot = {
      sessions: [
        {
          harness: "claude",
          sessionId: "sess-damier-ai",
          shortId: "sess-dam",
          title: "AI turn planning",
          cwd: "c:/Programming/damier-ai",
          matchedRepo: "damier",
          belongsToWorkspace: true,
          contextTokens: 25000,
          contextWindow: 200000,
          totalTokens: 25000,
          cacheTtlMinutes: 60,
          lastActivityAt: "2026-11-28T14:00:00Z",
          cacheRemainingSec: 0,
          state: "warm",
          activityPhase: "waiting-input",
          resumeCommand: "claude --resume sess-damier-ai",
        },
      ],
      activeCount: 0,
      expiringCount: 0,
      generatedAt: "2026-11-28T14:00:00Z",
    };

    const { client, fetchFileDiff } = createTestClient(
      {
        "c:/Programming/damier": {
          path: "c:/Programming/damier",
          branch: "main",
          ahead: 0,
          behind: 0,
          files: [
            {
              path: "src/Combat.cs",
              indexStatus: " ",
              worktreeStatus: "M",
              kind: "modified",
              staged: false,
              unstaged: true,
            },
          ],
          commits: [],
          diffStat: "",
          diff: "+// main combat change\n",
          diffTruncated: false,
        },
        "c:/Programming/damier-ai": {
          path: "c:/Programming/damier-ai",
          branch: "feat/ai",
          ahead: 1,
          behind: 0,
          files: [
            {
              path: "src/Combat.cs",
              indexStatus: " ",
              worktreeStatus: "M",
              kind: "modified",
              staged: false,
              unstaged: true,
            },
          ],
          commits: [],
          diffStat: "",
          diff: "+// feat/ai combat change\n",
          diffTruncated: false,
        },
        "D:/Games/fire_red_project": {
          path: "D:/Games/fire_red_project",
          branch: "main",
          ahead: 0,
          behind: 0,
          files: [
            {
              path: "testResults.xml",
              indexStatus: "?",
              worktreeStatus: "?",
              kind: "untracked",
              staged: false,
              unstaged: true,
            },
          ],
          commits: [],
          diffStat: "",
          diff: "",
          diffTruncated: false,
        },
      },
      {
        "src/Combat.cs": "+// diff for Combat.cs\n",
        "testResults.xml": "+\"<testsuite tests=\\\"1\\\"/>\"\n",
      },
    );

    render(
      <ReposView
        repos={repos}
        radar={radar}
        client={client}
        fetchingRepo={null}
        onOpenEditor={vi.fn()}
        onOpenTerminal={vi.fn()}
        onGitFetch={vi.fn()}
        onRemoveWorktree={vi.fn()}
        onInspectSession={onInspectSession}
      />,
    );

    const worktreeOption = screen.getByRole("option", { name: /feat\/ai/i });
    expect(within(worktreeOption).getByText("Conflict")).toBeVisible();

    const conflictBanner = await screen.findByRole("alert");
    await user.click(within(conflictBanner).getByRole("button", { name: /feat\/ai/i }));

    expect(fetchFileDiff).toHaveBeenCalledWith("c:/Programming/damier-ai", "src/Combat.cs");
    const sessionPill = await screen.findByRole("button", {
      name: /Waiting · claude · AI turn planning/i,
    });
    await user.click(sessionPill);
    expect(onInspectSession).toHaveBeenCalledWith("sess-damier-ai");

    await user.click(screen.getByRole("option", { name: /gen3-engine/i }));
    expect(await screen.findByText(/<testsuite tests=/i)).toBeVisible();
    expect(fetchFileDiff).toHaveBeenCalledWith("D:/Games/fire_red_project", "testResults.xml");
  });
});
