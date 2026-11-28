import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "./App";
import type { CockpitClient } from "./api/client";
import type {
  AutoCompactResult,
  CompactSessionResult,
  DecisionGroup,
  FileDiffPreview,
  FilePreview,
  PRDetails,
  RadarSnapshot,
  SteerSessionResult,
  TelemetrySnapshot,
  SessionTimeline,
  Snapshot,
  SpawnLaneResult,
  SweepResult,
  WorkingTreeInspection,
} from "./domain/types";

function buildSnapshot(): Snapshot {
  return {
    workspace: {
      name: "home-repo",
      root: "c:/Programming/home-repo",
      generatedAt: "2026-11-26T12:00:00Z",
    },
    workspaces: [
      { name: "home-repo", root: "c:/Programming/home-repo" },
      { name: "work-home-repo", root: "c:/Programming/work-home-repo" },
    ],
    handoffs: [
      {
        filename: "2026-11-25-gen4-overnight.md",
        relativePath: "handoffs/2026-11-25-gen4-overnight.md",
        title: "Gen 4 overnight decisions",
        date: "2026-11-25",
        summary: "Decisions waiting.",
        kind: "human",
        hasDecisions: true,
        decisions: ["Fork ADR for Leaf Guard", "Gen 4 pack layout"],
        updatedAt: "2026-11-25T12:00:00Z",
        ageDays: 1,
        isStale: false,
      },
      {
        filename: "2026-11-22-resume-30269e29.md",
        relativePath: "handoffs/2026-11-22-resume-30269e29.md",
        title: "Resume session 30269e29",
        date: "2026-11-22",
        summary: "Written by the session-budget hook.",
        kind: "auto-resume",
        hasDecisions: false,
        decisions: [],
        updatedAt: "2026-11-22T12:00:00Z",
        ageDays: 4,
        isStale: true,
      },
    ],
    decisions: [
      {
        sourceKind: "handoff",
        sourceId: "2026-11-25-gen4-overnight.md",
        title: "Gen 4 overnight decisions",
        relativePath: "handoffs/2026-11-25-gen4-overnight.md",
        sidecarPath: "handoffs/2026-11-25-gen4-overnight.decisions.md",
        items: [
          { index: 1, title: "Fork ADR for Leaf Guard", options: [], choice: "", note: "" },
          {
            index: 2,
            title: "ABI storage limit",
            options: ["option-a", "option-b"],
            choice: "",
            note: "",
          },
        ],
        decidedCount: 0,
        dispatchPrompt: "Review handoffs/2026-11-25-gen4-overnight.md",
      },
    ],
    tickets: [
      {
        key: "glace-vive-224",
        title: "Team ratings exclude injured skaters",
        repo: "glace-vive",
        relativeDir: "tickets/glace-vive-224",
        stage: "review",
        stageLabel: "Review",
        artifacts: ["EXPLAIN", "REVIEW"],
        files: [
          "tickets/glace-vive-224/aaa.cs",
          "tickets/glace-vive-224/REVIEW.md",
          "tickets/glace-vive-224/b.log",
          "tickets/glace-vive-224/c.json",
          "tickets/glace-vive-224/d.ps1",
        ],
        reviewVerdict: "ready after should-fixes",
        hasBlockers: false,
        openBlockers: [],
        updatedAt: "2026-11-26T12:00:00Z",
        ageDays: 1,
        isStale: false,
        resumePrompt: "Resume glace-vive-224",
        matchedPr: {
          number: 229,
          title: "Fix ratings",
          state: "OPEN",
          draft: false,
          branch: "fix/ratings",
          url: "https://github.com/ririllz/glace-vive/pull/229",
          checks: "pass",
          provider: "github",
        },
      },
      {
        key: "glace-vive-portraits",
        title: "Player traced portraits",
        repo: "glace-vive",
        relativeDir: "tickets/glace-vive-portraits",
        stage: "pr-ready",
        stageLabel: "PR Ready",
        artifacts: ["REVIEW"],
        files: ["tickets/glace-vive-portraits/REVIEW.md"],
        hasBlockers: false,
        openBlockers: [],
        updatedAt: "2026-11-25T12:00:00Z",
        ageDays: 1,
        isStale: false,
        resumePrompt: "Resume glace-vive-portraits",
        matchedPr: {
          number: 275,
          title: "feat(portraits)",
          state: "MERGED",
          draft: false,
          branch: "feat/traced-portraits",
          url: "https://github.com/ririllz/glace-vive/pull/275",
          mergedAt: "2026-11-25T21:55:31Z",
          checks: "pass",
          provider: "github",
        },
      },
    ],
    repos: [
      {
        name: "glace-vive",
        rawPath: "../glace-vive",
        path: "c:/Programming/glace-vive",
        remote: "https://github.com/ririllz/glace-vive.git",
        scope: "Hockey simulation",
        missing: false,
        branch: "dev",
        ahead: 1,
        behind: 0,
        dirtyCount: 0,
        mergedRemoteBranches: [
          {
            branch: "feat/traced-portraits",
            mergedPr: {
              number: 275,
              title: "feat(portraits)",
              state: "MERGED",
              draft: false,
              branch: "feat/traced-portraits",
              url: "https://github.com/ririllz/glace-vive/pull/275",
              checks: "pass",
              provider: "github",
            },
          },
        ],
        worktrees: [
          {
            path: "c:/Programming/glace-vive-portraits",
            branch: "feat/traced-portraits",
            dirtyCount: 0,
            isClean: true,
            isMerged: false,
            isDetached: false,
            canSafelyRemove: true,
            mergedPr: {
              number: 275,
              title: "feat(portraits)",
              state: "MERGED",
              draft: false,
              branch: "feat/traced-portraits",
              url: "https://github.com/ririllz/glace-vive/pull/275",
              checks: "pass",
              provider: "github",
            },
          },
        ],
        openPrs: 1,
      },
    ],
    notes: [
      {
        filename: "2026-11-26-home-cockpit-spec.md",
        relativePath: "notes/2026-11-26-home-cockpit-spec.md",
        title: "Home Cockpit Spec",
        date: "2026-11-26",
        summary: "Portable cockpit architecture.",
        updatedAt: "2026-11-26T12:00:00Z",
      },
    ],
    prNotice: "glace-vive: gh auth token expired",
    archive: [
      {
        kind: "ticket",
        id: "old-archived-1",
        title: "old-archived-1",
        relativePath: "tickets/archive/old-archived-1",
        updatedAt: "2026-11-20T12:00:00Z",
      },
    ],
  };
}

function buildRadar(): RadarSnapshot {
  return {
    sessions: [
      {
        harness: "claude",
        sessionId: "404431b3-0000",
        shortId: "404431b3",
        title: "Gen 4 Lane 1",
        cwd: "D:/Games/fire_red_project",
        matchedRepo: "gen3-engine",
        belongsToWorkspace: true,
        branch: "HEAD",
        model: "claude-opus-5-5",
        contextTokens: 360000,
        contextWindow: 1000000,
        compactionLimit: 400000,
        totalTokens: 360000,
        cacheTtlMinutes: 60,
        lastActivityAt: new Date().toISOString(),
        cacheExpiresAt: new Date(Date.now() + 50 * 60 * 1000).toISOString(),
        cacheRemainingSec: 3000,
        state: "active",
        activityPhase: "waiting-input",
        lastSnippet: "Ready for your decision on **ABI storage** in `state.md`",
        resumeCommand: "claude --resume 404431b3-0000",
      },
      {
        harness: "codex",
        sessionId: "01a1faac-9999",
        shortId: "01a1faac",
        title: "work-home-repo · 01a1faac",
        cwd: "C:/Programming/work-home-repo",
        belongsToWorkspace: false,
        branch: "main",
        model: "codex",
        contextTokens: 102000,
        contextWindow: 475000,
        totalTokens: 859000,
        cacheTtlMinutes: 0,
        lastActivityAt: new Date(Date.now() - 15 * 60 * 1000).toISOString(),
        cacheRemainingSec: 0,
        state: "idle",
        resumeCommand: "codex resume 01a1faac-9999",
      },
    ],
    activeCount: 1,
    expiringCount: 0,
    generatedAt: new Date().toISOString(),
  };
}

function createFakeClient(): {
  client: CockpitClient;
  openInEditor: ReturnType<typeof vi.fn>;
  openInTerminal: ReturnType<typeof vi.fn>;
  compactSession: ReturnType<typeof vi.fn>;
  steerSession: ReturnType<typeof vi.fn>;
  setAutoCompact: ReturnType<typeof vi.fn>;
  gitFetch: ReturnType<typeof vi.fn>;
  spawnLane: ReturnType<typeof vi.fn>;
  fetchFilePreview: ReturnType<typeof vi.fn>;
  runSweep: ReturnType<typeof vi.fn>;
  saveDecision: ReturnType<typeof vi.fn>;
  switchWorkspace: ReturnType<typeof vi.fn>;
  pickWorkspaceFolder: ReturnType<typeof vi.fn>;
} {
  const snapshot = buildSnapshot();
  const openInEditor = vi.fn().mockResolvedValue(undefined);
  const openInTerminal = vi.fn().mockResolvedValue(undefined);
  const compactSession = vi.fn().mockResolvedValue({
    compacted: true,
    sessionId: "404431b3-0000",
    output: "Compacted",
  } satisfies CompactSessionResult);
  const steerSession = vi.fn().mockResolvedValue({
    sent: true,
    sessionId: "404431b3-0000",
    output: "Steered cleanly",
  } satisfies SteerSessionResult);
  const setAutoCompact = vi.fn().mockResolvedValue({
    harness: "claude",
    percent: 60,
    compactionLimit: 600000,
  } satisfies AutoCompactResult);
  const gitFetch = vi.fn().mockResolvedValue(undefined);
  const spawnLane = vi.fn().mockResolvedValue({
    ticketKey: "glace-vive-250",
    ticketDir: "tickets/glace-vive-250",
    stateFile: "tickets/glace-vive-250/state.md",
    repoName: "glace-vive",
    branch: "feat/glace-vive-250",
    worktreePath: "c:/Programming/glace-vive-glace-vive-250",
    harness: "claude",
    terminalLaunched: true,
  } satisfies SpawnLaneResult);
  const fetchFilePreview = vi.fn().mockResolvedValue({
    path: "tickets/glace-vive-224/REVIEW.md",
    content: "# Review Report\n\n- Verdict: ready",
    truncated: false,
  } satisfies FilePreview);
  const fetchGitInspect = vi.fn().mockResolvedValue({
    path: "c:/Programming/glace-vive",
    branch: "fix/ratings",
    baseBranch: "main",
    ahead: 1,
    behind: 0,
    files: [
      {
        path: "src/ratings.ts",
        indexStatus: " ",
        worktreeStatus: "M",
        kind: "modified",
        staged: false,
        unstaged: true,
      },
    ],
    commits: [
      {
        hash: "aaaa1111bbbb",
        shortHash: "aaaa111",
        subject: "fix: exclude injured skaters",
        author: "Xavier",
        relativeTime: "10 minutes ago",
      },
    ],
    diffStat: "src/ratings.ts | 4 ++--",
    diff: "diff --git a/src/ratings.ts b/src/ratings.ts\n@@ -1,2 +1,2 @@\n+return activeSkaters;\n",
    diffTruncated: false,
  } satisfies WorkingTreeInspection);
  const fetchFileDiff = vi.fn().mockResolvedValue({
    path: "c:/Programming/glace-vive",
    file: "src/ratings.ts",
    diff: "+return activeSkaters;\n",
    truncated: false,
  } satisfies FileDiffPreview);
  const fetchPRDetails = vi.fn().mockResolvedValue({
    number: 229,
    title: "Fix ratings",
    state: "OPEN",
    draft: false,
    url: "https://github.com/ririllz/glace-vive/pull/229",
    baseBranch: "main",
    headBranch: "fix/ratings",
    reviewDecision: "APPROVED",
    mergeable: "MERGEABLE",
    additions: 12,
    deletions: 4,
    changedFiles: 2,
    checks: [
      {
        name: "vitest-ci",
        status: "completed",
        conclusion: "pass",
        detailsUrl: "https://ci.example/vitest",
      },
    ],
    comments: [],
  } satisfies PRDetails);
  const runSweep = vi.fn().mockResolvedValue({
    succeeded: ["2026-11-22-resume-30269e29.md"],
    failed: [],
  } satisfies SweepResult);
  const updatedDecision: DecisionGroup = {
    sourceKind: "handoff",
    sourceId: "2026-11-25-gen4-overnight.md",
    title: "Gen 4 overnight decisions",
    relativePath: "handoffs/2026-11-25-gen4-overnight.md",
    sidecarPath: "handoffs/2026-11-25-gen4-overnight.decisions.md",
    items: [
      { index: 1, title: "Fork ADR for Leaf Guard", options: [], choice: "", note: "" },
      {
        index: 2,
        title: "ABI storage limit",
        options: ["option-a", "option-b"],
        choice: "option-a",
        note: "",
      },
    ],
    decidedCount: 1,
    dispatchPrompt: "Decisions for 2026-11-25-gen4-overnight.md:\n- #2 ABI storage limit -> [OPTION A]",
  };
  const saveDecision = vi.fn().mockResolvedValue(updatedDecision);
  const switchWorkspace = vi.fn().mockResolvedValue({
    name: "work-home-repo",
    root: "c:/Programming/work-home-repo",
  });
  const pickWorkspaceFolder = vi.fn().mockResolvedValue({
    path: "c:/Programming/work-home-repo",
    cancelled: false,
  });

  const client: CockpitClient = {
    fetchSnapshot: vi.fn().mockResolvedValue(snapshot),
    fetchRadar: vi.fn().mockResolvedValue(buildRadar()),
    fetchSessionTimeline: vi.fn().mockResolvedValue({
      harness: "claude",
      sessionId: "404431b3-0000",
      surface: "cli",
      events: [
        {
          kind: "tool",
          at: new Date().toISOString(),
          toolName: "Read",
          target: "state.md",
        },
      ],
    } satisfies SessionTimeline),
    fetchTelemetry: vi.fn().mockResolvedValue({
      days: 7,
      totalCostUsd: 4.5,
      dailyBurnRateUsd: 0.64,
      totalCacheSavingsUsd: 7.2,
      cacheHitRatio: 0.82,
      totalInputTokens: 100000,
      totalCacheReadTokens: 800000,
      totalCacheCreationTokens: 50000,
      totalOutputTokens: 25000,
      totalTokens: 975000,
      sessionsCount: 2,
      daily: [],
      byHarness: [],
      byModel: [],
      byRepo: [],
      topSessions: [],
      generatedAt: "2026-11-27T15:00:00Z",
    } satisfies TelemetrySnapshot),
    fetchSweepSessions: vi.fn().mockResolvedValue({
      sessions: [
        {
          harness: "claude",
          sessionId: "old-1111",
          shortId: "old-1111",
          title: "Old stale lane",
          cwd: "c:/Programming/glace-vive",
          matchedRepo: "glace-vive",
          belongsToWorkspace: true,
          filePath: "c:/Users/test/.claude/projects/glace/old-1111.jsonl",
          sizeBytes: 2 * 1024 * 1024,
          lastActivityAt: "2026-11-20T12:00:00Z",
          ageDays: 6,
          reason: "stale",
        },
      ],
      totalBytes: 2 * 1024 * 1024,
      staleDays: 3,
    }),
    fetchFilePreview,
    fetchGitInspect,
    fetchFileDiff,
    fetchCommitDetails: vi.fn().mockResolvedValue({
      path: "c:/Programming/glace-vive",
      hash: "aaaa1111bbbb",
      shortHash: "aaaa111",
      subject: "fix: exclude injured skaters",
      author: "Xavier",
      relativeTime: "10 minutes ago",
      parents: ["000011112222"],
      files: [{ path: "src/ratings.ts", kind: "modified", additions: 2, deletions: 1, binary: false }],
      diff: "diff --git a/src/ratings.ts b/src/ratings.ts\n+return activeSkaters;\n",
      diffTruncated: false,
    }),
    fetchPRDetails,
    openInEditor,
    openInTerminal,
    compactSession,
    steerSession,
    setAutoCompact,
    gitFetch,
    spawnLane,
    archiveItem: vi.fn().mockResolvedValue(undefined),
    restoreItem: vi.fn().mockResolvedValue(undefined),
    removeWorktree: vi.fn().mockResolvedValue(undefined),
    runSweep,
    saveDecision,
    saveNote: vi.fn().mockResolvedValue({ path: "notes/2026-11-27-daily-digest.md" }),
    switchWorkspace,
    pickWorkspaceFolder,
  };

  return { client, openInEditor, openInTerminal, compactSession, steerSession, setAutoCompact, gitFetch, spawnLane, fetchFilePreview, runSweep, saveDecision, switchWorkspace, pickWorkspaceFolder };
}

describe("App", () => {
  beforeEach(() => {
    window.history.replaceState(null, "", "/");
  });

  it("renders interactive Decision Inbox and saves choices", async () => {
    const user = userEvent.setup();
    const { client, saveDecision } = createFakeClient();

    render(<App client={client} />);

    expect(await screen.findByText("Gen 4 overnight decisions")).toBeVisible();
    expect(screen.getByText(/1\. Fork ADR for Leaf Guard/)).toBeVisible();
    expect(screen.queryByText("Resume session 30269e29")).not.toBeInTheDocument();

    const prNotice = screen.getByRole("status");
    expect(prNotice).toHaveTextContent("PR status notice: glace-vive: gh auth token expired");
    await user.click(screen.getByRole("button", { name: "Dismiss PR status notice" }));
    expect(screen.queryByText(/PR status notice:/i)).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Option A" }));

    expect(saveDecision).toHaveBeenCalledWith({
      sourceKind: "handoff",
      sourceId: "2026-11-25-gen4-overnight.md",
      itemIndex: 2,
      choice: "option-a",
      note: "",
    });
  });

  it("shows live Radar with workspace vs all-machine toggle and switches workspace", async () => {
    const user = userEvent.setup();
    const { client, openInTerminal, steerSession, switchWorkspace } = createFakeClient();

    render(<App client={client} />);
    await screen.findByText("Gen 4 overnight decisions");
    expect(screen.getByLabelText("Workspace situation")).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: /^Agents/i }));
    expect(await screen.findByText("Waiting on you")).toBeVisible();
    expect(screen.getAllByText("ABI storage")[0]?.tagName).toBe("STRONG");
    expect(screen.getAllByText("state.md")[0]?.tagName).toBe("CODE");
    await user.click(screen.getByRole("button", { name: /Resume in Terminal/i }));
    expect(openInTerminal).toHaveBeenCalledWith({
      path: "D:/Games/fire_red_project",
      harness: "claude",
      sessionId: "404431b3-0000",
      permissionMode: "auto",
    });
    expect(screen.queryByLabelText("Workspace situation")).not.toBeInTheDocument();
    const steerModeSelect = screen.getByRole("combobox", { name: "Steer permission mode" });
    await user.selectOptions(steerModeSelect, "bypass");
    await user.type(screen.getByRole("textbox", { name: "Follow-up prompt" }), "Merge PR #12");
    await user.click(screen.getByRole("button", { name: "Send prompt" }));
    expect(steerSession).toHaveBeenCalledWith({
      harness: "claude",
      surface: undefined,
      sessionId: "404431b3-0000",
      path: "D:/Games/fire_red_project",
      prompt: "Merge PR #12",
      permissionMode: "bypass",
    });
    expect(await screen.findByText(/claude 404431b3 done: Steered cleanly/i)).toBeVisible();
    await user.selectOptions(steerModeSelect, "auto");
    const progressbar = screen.getByRole("progressbar", { name: "Context usage" });
    expect(progressbar).toHaveAttribute("aria-valuenow", "36");
    const fillElement = progressbar.querySelector(".radar-meter-fill");
    expect(fillElement).toHaveStyle({ width: "36%" });
    expect(fillElement).toHaveClass("radar-meter-fill-warn");
    expect(screen.getByText(/360k \/ 1\.00M \(36%\)/)).toBeVisible();
    expect(screen.getByRole("button", { name: /^Compact$/i })).toBeVisible();
    expect(screen.getByRole("slider", { name: "Auto-compact threshold" })).toBeVisible();
    expect(screen.getByRole("button", { name: /Auto-compact: 40% \(400k\)/i })).toBeVisible();
    expect(screen.queryByText(/work-home-repo · 01a1faac/)).not.toBeInTheDocument();

    await user.selectOptions(
      screen.getByRole("combobox", { name: "Session scope" }),
      "all",
    );
    expect(await screen.findByText(/work-home-repo · 01a1faac/)).toBeVisible();

    await user.selectOptions(
      screen.getByRole("combobox", { name: "Workspace" }),
      "c:/Programming/work-home-repo",
    );
    expect(switchWorkspace).toHaveBeenCalledWith("c:/Programming/work-home-repo");
  });

  it("opens ticket workspace tabs and runs Sweep", async () => {
    const user = userEvent.setup();
    const { client, fetchFilePreview, runSweep } = createFakeClient();

    render(<App client={client} />);
    await screen.findByText("Team ratings exclude injured skaters");

    await user.click(screen.getByText("Team ratings exclude injured skaters"));
    const workspace = await screen.findByRole("region", {
      name: "Team ratings exclude injured skaters",
    });
    expect(within(workspace).getByRole("tab", { name: /^Overview$/i })).toBeVisible();

    await user.click(within(workspace).getByRole("tab", { name: /^Docs \(5\)$/i }));
    expect(await within(workspace).findByText("Review Report")).toBeVisible();
    expect(fetchFilePreview).toHaveBeenCalledWith("tickets/glace-vive-224/REVIEW.md");
    expect(within(workspace).getByRole("combobox", { name: "All ticket files" })).toBeVisible();

    await user.click(within(workspace).getByRole("tab", { name: /^Diff & Commits$/i }));
    expect(await within(workspace).findByText("ratings.ts")).toBeVisible();
    expect(workspace.querySelector(".diff-line-add")).toHaveTextContent("+return activeSkaters;");

    await user.click(within(workspace).getByRole("tab", { name: /PR & CI \(#229\)/i }));
    expect(await within(workspace).findByText("vitest-ci")).toBeVisible();

    await user.click(within(workspace).getByRole("button", { name: /Back/i }));

    await user.click(screen.getByRole("tab", { name: /^Sweep/i }));
    expect(await screen.findByText("Old stale lane")).toBeVisible();
    expect(screen.getByText("origin/feat/traced-portraits")).toBeVisible();

    expect(screen.getByRole("button", { name: /Sweep Selected \(0\)/i })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: /^Select safe defaults$/i }));
    expect(screen.getByRole("button", { name: /Sweep Selected \(3\)/i })).toBeVisible();

    await user.click(screen.getByRole("button", { name: /Select all remote \(1\)/i }));
    expect(screen.getByRole("button", { name: /Sweep Selected \(4\)/i })).toBeVisible();

    await user.click(screen.getByRole("button", { name: /^Refresh$/i }));
    expect(await screen.findByRole("button", { name: /Sweep Selected \(4\)/i })).toBeVisible();
    const persistedRemoteCheckbox = screen
      .getByText("origin/feat/traced-portraits")
      .closest("label")
      ?.querySelector('input[type="checkbox"]');
    expect(persistedRemoteCheckbox).toBeChecked();

    await user.click(screen.getByRole("button", { name: /Sweep Selected \(4\)/i }));
    expect(
      screen.getByRole("region", { name: "Confirm irreversible sweep" }),
    ).toBeVisible();
    expect(runSweep).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: /^Cancel$/i }));
    expect(runSweep).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: /^Clear remote$/i }));
    expect(screen.getByRole("button", { name: /Sweep Selected \(3\)/i })).toBeVisible();

    await user.click(screen.getByRole("button", { name: /^Select all merged$/i }));
    const remoteCheckbox = screen
      .getByText("origin/feat/traced-portraits")
      .closest("label")
      ?.querySelector('input[type="checkbox"]');
    const handoffCheckbox = screen
      .getByText("2026-11-22-resume-30269e29.md")
      .closest("label")
      ?.querySelector('input[type="checkbox"]');
    expect(remoteCheckbox).toBeChecked();
    expect(handoffCheckbox).not.toBeChecked();

    await user.click(screen.getByRole("button", { name: /^Select safe defaults$/i }));
    await user.click(screen.getByRole("button", { name: /Select >3d old/i }));
    await user.click(screen.getByRole("button", { name: /Sweep Selected \(4\)/i }));
    expect(runSweep).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/Last sweep: 1 succeeded/i)).toBeVisible();
    await user.click(screen.getByRole("button", { name: /^Dismiss$/i }));
    expect(screen.queryByText(/Last sweep: 1 succeeded/i)).not.toBeInTheDocument();
  });

  it("spawns a new lane from modal, syncs URL state, and handles keyboard shortcuts", async () => {
    window.history.replaceState(null, "", "/?tab=repos");
    const user = userEvent.setup();
    const { client, spawnLane, pickWorkspaceFolder, switchWorkspace } = createFakeClient();

    render(<App client={client} />);

    expect((await screen.findAllByText("Hockey simulation"))[0]).toBeVisible();
    expect(screen.getByRole("tab", { name: /^Repos & Worktrees/i })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(await screen.findByText("ratings.ts")).toBeVisible();

    expect(screen.getByRole("separator", { name: "Resize navigation sidebar" })).toBeVisible();
    expect(screen.getByRole("separator", { name: "Resize list pane" })).toBeVisible();
    expect(screen.getByRole("separator", { name: "Resize changed files pane" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Hide files" }));
    expect(screen.queryByRole("separator", { name: "Resize changed files pane" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Show files/i }));

    await user.click(screen.getByRole("button", { name: "Open..." }));
    expect(pickWorkspaceFolder).toHaveBeenCalledTimes(1);
    expect(switchWorkspace).toHaveBeenCalledWith("c:/Programming/work-home-repo");

    await user.keyboard("2");
    expect(await screen.findByText("Waiting on you")).toBeVisible();
    expect(window.location.search).toBe("?tab=radar");

    await user.keyboard("?");
    expect(screen.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog", { name: "Keyboard shortcuts" })).not.toBeInTheDocument();

    await user.keyboard("n");
    const dialog = screen.getByRole("dialog", { name: "Spawn Ticket & Worktree" });
    await user.type(within(dialog).getByLabelText("Ticket key"), "glace-vive-250");
    await user.type(within(dialog).getByLabelText("Initial prompt"), "Build Slice 3");
    await user.click(within(dialog).getByRole("button", { name: "Spawn Lane" }));

    expect(spawnLane).toHaveBeenCalledWith({
      repoName: "glace-vive",
      ticketKey: "glace-vive-250",
      branch: undefined,
      harness: "claude",
      permissionMode: "auto",
      prompt: "Build Slice 3",
      createWorktree: true,
      launchTerminal: true,
    });
    expect(await screen.findByText(/Spawned lane glace-vive-250 on feat\/glace-vive-250/i)).toBeVisible();
  });

  it("spawns an Antigravity lane when Antigravity harness is chosen in New Lane modal", async () => {
    const user = userEvent.setup();
    const { client, spawnLane } = createFakeClient();

    render(<App client={client} />);
    await screen.findByText("Gen 4 overnight decisions");

    await user.click(screen.getByRole("button", { name: "+ New Lane" }));
    const dialog = screen.getByRole("dialog", { name: "Spawn Ticket & Worktree" });
    const harnessGroup = within(dialog).getByRole("group", { name: "Agent harness" });
    await user.click(within(harnessGroup).getByRole("button", { name: "Antigravity" }));
    await user.type(within(dialog).getByLabelText("Ticket key"), "glace-vive-agy");
    await user.click(within(dialog).getByRole("button", { name: "Spawn Lane" }));

    expect(spawnLane).toHaveBeenCalledWith({
      repoName: "glace-vive",
      ticketKey: "glace-vive-agy",
      branch: undefined,
      harness: "antigravity",
      permissionMode: "auto",
      prompt: undefined,
      createWorktree: true,
      launchTerminal: true,
    });

    await user.keyboard("{Control>}k{/Control}");
    const palette = await screen.findByRole("dialog", { name: "Command palette" });
    await user.type(within(palette).getByRole("searchbox", { name: "Command search" }), "Telemetry");
    await user.keyboard("{Enter}");
    expect(await screen.findByText("$4.50")).toBeVisible();

    await user.click(screen.getByRole("button", { name: /1 waiting on you/i }));
    expect(await screen.findByRole("combobox", { name: "Phase filter" })).toHaveValue("waiting");
    await user.click(screen.getByRole("button", { name: /gen3-engine ↗/i }));
    expect(screen.getByRole("tab", { name: /^Repos & Worktrees/i })).toHaveAttribute(
      "aria-selected",
      "true",
    );
  });

  it("collapses main sidebar to icon rail and master pane for code-first layout", async () => {
    window.history.replaceState(null, "", "/?tab=repos");
    window.localStorage.removeItem("home-cockpit-sidebar-collapsed");
    const user = userEvent.setup();
    const { client } = createFakeClient();

    render(<App client={client} />);
    await screen.findByText("ratings.ts");

    expect(screen.getByRole("separator", { name: "Resize navigation sidebar" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Collapse sidebar" }));
    expect(
      screen.queryByRole("separator", { name: "Resize navigation sidebar" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Repos & Worktrees" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Hide repositories list" }));
    expect(screen.queryByRole("separator", { name: "Resize list pane" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Show repos" }));
    expect(screen.getByRole("separator", { name: "Resize list pane" })).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Expand sidebar" }));
    expect(screen.getByRole("separator", { name: "Resize navigation sidebar" })).toBeVisible();
  });
});
