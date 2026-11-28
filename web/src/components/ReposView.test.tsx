import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { CockpitClient } from "../api/client";
import type {
  CommitDetails,
  RadarSnapshot,
  RepoStatus,
  WorkingTreeInspection,
} from "../domain/types";
import { ReposView } from "./ReposView";

function createTestClient(
  inspectByPath: Record<string, WorkingTreeInspection>,
  diffByFile: Record<string, string>,
  commitsByHash: Record<string, CommitDetails> = {},
): {
  client: CockpitClient;
  fetchFileDiff: ReturnType<typeof vi.fn>;
  fetchCommitDetails: ReturnType<typeof vi.fn>;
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
  const fetchCommitDetails = vi
    .fn()
    .mockImplementation(async (repoPath: string, commitHash: string, file?: string) => {
      const key = file ? `${commitHash}:${file}` : commitHash;
      return (
        commitsByHash[key] ??
        commitsByHash[commitHash] ?? {
          path: repoPath,
          hash: commitHash,
          shortHash: commitHash.slice(0, 7),
          subject: "Sample commit",
          author: "Xavier",
          relativeTime: "1 hour ago",
          parents: [],
          files: [],
          diff: "",
          diffTruncated: false,
        }
      );
    });

  const client: CockpitClient = {
    fetchSnapshot: vi.fn(),
    fetchRadar: vi.fn(),
    fetchSessionTimeline: vi.fn(),
    fetchTelemetry: vi.fn(),
    fetchSweepSessions: vi.fn(),
    fetchFilePreview: vi.fn(),
    fetchGitInspect,
    fetchFileDiff,
    fetchCommitDetails,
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

  return { client, fetchFileDiff, fetchCommitDetails };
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

  it("navigates recent commits, inspects merge diffs, filters commit files, and returns to working tree", async () => {
    const user = userEvent.setup();
    const repos: readonly RepoStatus[] = [
      {
        name: "gen3-engine",
        rawPath: "D:/Games/fire_red_project",
        path: "D:/Games/fire_red_project",
        remote: "https://github.com/xpelch/gen3-engine.git",
        scope: "Native FireRed engine",
        missing: false,
        branch: "merge-train",
        ahead: 0,
        behind: 0,
        dirtyCount: 0,
        mergedRemoteBranches: [],
        openPrs: 0,
        worktrees: [],
      },
    ];
    const hash1 = "31d640f9c1234567890abcdef1234567890abcd";
    const hash2 = "74f6a0b041234567890abcdef1234567890abcd";

    const { client, fetchCommitDetails } = createTestClient(
      {
        "D:/Games/fire_red_project": {
          path: "D:/Games/fire_red_project",
          branch: "merge-train",
          ahead: 0,
          behind: 0,
          files: [],
          commits: [
            {
              hash: hash1,
              shortHash: "31d640f9c",
              subject: "Merge branch 'claude/qol-entrant-cure' into merge-train",
              author: "Claude",
              relativeTime: "24 hours ago",
            },
            {
              hash: hash2,
              shortHash: "74f6a0b04",
              subject: "test(session): repin real-session digests",
              author: "Claude",
              relativeTime: "2 days ago",
            },
          ],
          diffStat: "",
          diff: "",
          diffTruncated: false,
        },
      },
      {},
      {
        [hash1]: {
          path: "D:/Games/fire_red_project",
          hash: hash1,
          shortHash: "31d640f9c",
          subject: "Merge branch 'claude/qol-entrant-cure' into merge-train",
          author: "Claude",
          relativeTime: "24 hours ago",
          parents: ["11111111", "22222222"],
          files: [
            { path: "src/battle.c", kind: "modified", additions: 14, deletions: 3, binary: false },
            { path: "tests/cure_test.cpp", kind: "added", additions: 42, deletions: 0, binary: false },
          ],
          diff: "diff --git a/src/battle.c b/src/battle.c\n+entrant_cure();\n",
          diffTruncated: false,
        },
        [`${hash1}:tests/cure_test.cpp`]: {
          path: "D:/Games/fire_red_project",
          hash: hash1,
          shortHash: "31d640f9c",
          subject: "Merge branch 'claude/qol-entrant-cure' into merge-train",
          author: "Claude",
          relativeTime: "24 hours ago",
          parents: ["11111111", "22222222"],
          files: [
            { path: "src/battle.c", kind: "modified", additions: 14, deletions: 3, binary: false },
            { path: "tests/cure_test.cpp", kind: "added", additions: 42, deletions: 0, binary: false },
          ],
          diff: "diff --git a/tests/cure_test.cpp b/tests/cure_test.cpp\n+EXPECT_TRUE(cured);\n",
          diffTruncated: false,
        },
        [hash2]: {
          path: "D:/Games/fire_red_project",
          hash: hash2,
          shortHash: "74f6a0b04",
          subject: "test(session): repin real-session digests",
          author: "Claude",
          relativeTime: "2 days ago",
          parents: ["00000000"],
          files: [
            { path: "tests/digest.json", kind: "modified", additions: 2, deletions: 2, binary: false },
          ],
          diff: "diff --git a/tests/digest.json b/tests/digest.json\n+\"digest\": \"v2\"\n",
          diffTruncated: false,
        },
      },
    );

    const { container } = render(
      <ReposView
        repos={repos}
        radar={null}
        client={client}
        fetchingRepo={null}
        onOpenEditor={vi.fn()}
        onOpenTerminal={vi.fn()}
        onGitFetch={vi.fn()}
        onRemoveWorktree={vi.fn()}
      />,
    );

    const commitsTab = await screen.findByRole("tab", { name: "Commits (2)" });
    await user.click(commitsTab);

    const commitBtn = await screen.findByRole("button", {
      name: /31d640f9c.*Merge branch 'claude\/qol-entrant-cure'/i,
    });
    await user.click(commitBtn);

    expect(fetchCommitDetails).toHaveBeenCalledWith("D:/Games/fire_red_project", hash1);
    const filesTab = await screen.findByRole("tab", { name: "Files (2)" });
    expect(filesTab).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Merge")).toBeVisible();
    expect(screen.getByText("1 / 2")).toBeVisible();
    expect(container.querySelector(".diff-line-add")).toHaveTextContent("+entrant_cure();");

    await user.click(screen.getByRole("button", { name: /cure_test\.cpp/i }));
    expect(fetchCommitDetails).toHaveBeenCalledWith(
      "D:/Games/fire_red_project",
      hash1,
      "tests/cure_test.cpp",
    );
    expect(await screen.findByText(/EXPECT_TRUE/)).toBeVisible();
    expect(container.querySelector(".diff-line-add")).toHaveTextContent("+EXPECT_TRUE(cured);");

    await user.click(screen.getByRole("button", { name: "Older commit" }));
    expect(fetchCommitDetails).toHaveBeenCalledWith("D:/Games/fire_red_project", hash2);
    expect(await screen.findByText("2 / 2")).toBeVisible();
    expect(container.querySelector(".diff-line-add")).toHaveTextContent('+"digest": "v2"');

    await user.click(screen.getByRole("button", { name: /Details/i }));
    expect(screen.getByText(/Claude · 2 days ago · 1 changed file/i)).toBeVisible();

    const backButtons = screen.getAllByRole("button", { name: "← Working tree" });
    const firstBack = backButtons[0];
    expect(firstBack).toBeDefined();
    if (firstBack) {
      await user.click(firstBack);
    }
    expect(screen.getByText(/No diff lines to display for this working tree/i)).toBeVisible();
  });
});
