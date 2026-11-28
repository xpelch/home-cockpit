import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { CockpitClient } from "../api/client";
import type { AgentSession, RadarSnapshot, SessionTimeline } from "../domain/types";

function createTimelineStubClient(
  fetchSessionTimeline: CockpitClient["fetchSessionTimeline"],
): CockpitClient {
  const unexpectedCall = async (): Promise<never> => {
    throw new Error("Unexpected client call");
  };
  return {
    fetchSnapshot: unexpectedCall,
    fetchRadar: unexpectedCall,
    fetchSessionTimeline,
    fetchTelemetry: unexpectedCall,
    fetchSweepSessions: unexpectedCall,
    fetchFilePreview: unexpectedCall,
    fetchGitInspect: unexpectedCall,
    fetchFileDiff: unexpectedCall,
    fetchCommitDetails: unexpectedCall,
    fetchPRDetails: unexpectedCall,
    openInEditor: async () => undefined,
    openInTerminal: async () => undefined,
    compactSession: unexpectedCall,
    steerSession: unexpectedCall,
    setAutoCompact: unexpectedCall,
    gitFetch: async () => undefined,
    spawnLane: unexpectedCall,
    archiveItem: async () => undefined,
    restoreItem: async () => undefined,
    removeWorktree: async () => undefined,
    runSweep: unexpectedCall,
    saveDecision: unexpectedCall,
    saveNote: unexpectedCall,
    switchWorkspace: unexpectedCall,
    pickWorkspaceFolder: unexpectedCall,
  };
}
import { RadarView } from "./RadarView";

function buildSession(overrides: Partial<AgentSession> = {}): AgentSession {
  return {
    harness: "antigravity",
    surface: "cli",
    sessionId: "328df99f-ff86",
    shortId: "328df99f",
    title: "Home Cockpit Session",
    cwd: "c:/Programming/home-repo",
    matchedRepo: "home-repo",
    belongsToWorkspace: true,
    model: "gemini-4-neon-high",
    contextTokens: 507000,
    contextWindow: 1000000,
    compactionLimit: 750000,
    autoCompactPct: 75,
    totalTokens: 507000,
    cacheTtlMinutes: 0,
    lastActivityAt: new Date().toISOString(),
    cacheRemainingSec: 0,
    state: "active",
    activityPhase: "waiting-input",
    resumeCommand: "agy --resume 328df99f-ff86",
    ...overrides,
  };
}

function buildSnapshot(session: AgentSession): RadarSnapshot {
  return {
    sessions: [session],
    activeCount: 1,
    expiringCount: 0,
    generatedAt: new Date().toISOString(),
  };
}

describe("RadarView context bar controls", () => {
  it("triggers onCompactSession when Compact is clicked and disables while compacting", async () => {
    const user = userEvent.setup();
    const session = buildSession();
    const onCompactSession = vi.fn();

    const { rerender } = render(
      <RadarView
        radar={buildSnapshot(session)}
        onCopyResume={vi.fn()}
        onOpenEditor={vi.fn()}
        onCompactSession={onCompactSession}
      />,
    );

    const compactButton = screen.getByRole("button", { name: /^Compact$/i });
    await user.click(compactButton);

    expect(onCompactSession).toHaveBeenCalledTimes(1);
    expect(onCompactSession).toHaveBeenCalledWith(session);

    rerender(
      <RadarView
        radar={buildSnapshot(session)}
        compactingSessionId={session.sessionId}
        onCopyResume={vi.fn()}
        onOpenEditor={vi.fn()}
        onCompactSession={onCompactSession}
      />,
    );

    const busyButton = screen.getByRole("button", { name: /Compacting\.\.\./i });
    expect(busyButton).toBeDisabled();
  });

  it("updates readout and calls onUpdateAutoCompact when the slider changes", () => {
    const session = buildSession();
    const onUpdateAutoCompact = vi.fn();

    render(
      <RadarView
        radar={buildSnapshot(session)}
        onCopyResume={vi.fn()}
        onOpenEditor={vi.fn()}
        onUpdateAutoCompact={onUpdateAutoCompact}
      />,
    );

    const slider = screen.getByRole("slider", { name: "Auto-compact threshold" });
    fireEvent.change(slider, { target: { value: "60" } });

    expect(onUpdateAutoCompact).toHaveBeenCalledWith(session, 60);
    expect(screen.getByRole("button", { name: /Auto-compact: 60% \(600k\)/i })).toBeVisible();
  });

  it("toggles auto-compact off and back on cleanly", async () => {
    const user = userEvent.setup();
    const session = buildSession({ compactionLimit: 800000, autoCompactPct: 80 });
    const onUpdateAutoCompact = vi.fn();

    render(
      <RadarView
        radar={buildSnapshot(session)}
        onCopyResume={vi.fn()}
        onOpenEditor={vi.fn()}
        onUpdateAutoCompact={onUpdateAutoCompact}
      />,
    );

    await user.click(screen.getByRole("button", { name: /Auto-compact: 80% \(800k\)/i }));
    expect(onUpdateAutoCompact).toHaveBeenNthCalledWith(1, session, 0);

    const offButton = screen.getByRole("button", { name: /Auto-compact: Off/i });
    expect(offButton).toHaveAttribute("aria-pressed", "false");

    await user.click(offButton);
    expect(onUpdateAutoCompact).toHaveBeenNthCalledWith(2, session, 80);
    expect(screen.getByRole("button", { name: /Auto-compact: 80% \(800k\)/i })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("shows Copy /compact, alert banner, and Alert only source for Antigravity App sessions", async () => {
    const user = userEvent.setup();
    const session = buildSession({
      harness: "antigravity",
      surface: "app",
      contextTokens: 500000,
      contextWindow: 1000000,
      compactionLimit: 400000,
      autoCompactPct: 40,
      resumeCommand: "conversation://328df99f-ff86",
    });
    const onCopyText = vi.fn();

    render(
      <RadarView
        radar={buildSnapshot(session)}
        onCopyResume={vi.fn()}
        onCopyText={onCopyText}
        onOpenEditor={vi.fn()}
      />,
    );

    expect(screen.getByText("Alert only (App desktop)")).toBeVisible();
    const alert = screen.getByRole("status");
    expect(alert).toHaveTextContent(/Context reached 40% threshold/i);
    expect(screen.queryByRole("button", { name: /^Compact$/i })).not.toBeInTheDocument();

    const copyButton = within(alert).getByRole("button", { name: "Copy /compact" });
    await user.click(copyButton);
    expect(onCopyText).toHaveBeenCalledWith(
      "/compact",
      "Copied /compact — paste it in Antigravity App",
    );
  });

  it("renders auto-compact error banner for CLI sessions and fetches recent activity timeline", async () => {
    const user = userEvent.setup();
    const session = buildSession({
      harness: "claude",
      surface: "cli",
      compactError: "claude exit status 1",
    });
    const timeline: SessionTimeline = {
      harness: "claude",
      sessionId: session.sessionId,
      surface: "cli",
      events: [
        {
          kind: "tool",
          at: new Date().toISOString(),
          toolName: "Read",
          target: "server.go",
          detail: "internal/server/server.go (full path payload)",
          tokens: 12000,
        },
        {
          kind: "user",
          at: new Date().toISOString(),
          summary: "Check SSE endpoint",
        },
      ],
    };
    const fetchSessionTimeline = vi.fn().mockResolvedValue(timeline);
    const stubClient = createTimelineStubClient(fetchSessionTimeline);

    render(
      <RadarView
        radar={buildSnapshot(session)}
        client={stubClient}
        isLiveConnected
        onCopyResume={vi.fn()}
        onOpenEditor={vi.fn()}
      />,
    );

    expect(screen.getByRole("alert")).toHaveTextContent("Auto-compact error: claude exit status 1");
    expect(screen.getByText("Live")).toBeVisible();
    const timelineFilter = await screen.findByRole("combobox", { name: "Timeline filter" });
    await user.selectOptions(timelineFilter, "tool");
    expect(await screen.findByText("server.go")).toBeVisible();
    await user.click(screen.getByRole("button", { name: /Read/i }));
    expect(screen.getByText("internal/server/server.go (full path payload)")).toBeVisible();
    await user.selectOptions(timelineFilter, "error");
    expect(await screen.findByText(/No matching turns or tool calls recorded yet/i)).toBeVisible();
  });

  it("supports quick steering prompts, diff line-to-steer, and fleet batch actions", async () => {
    const user = userEvent.setup();
    const session = buildSession({ harness: "claude", surface: "cli" });
    const onSteerSession = vi.fn().mockResolvedValue(undefined);
    const fetchGitInspect = vi.fn().mockResolvedValue({
      path: session.cwd,
      branch: "feat/demo",
      ahead: 1,
      behind: 0,
      files: [
        {
          path: "server.go",
          indexStatus: " ",
          worktreeStatus: "M",
          kind: "modified",
          staged: false,
          unstaged: true,
        },
      ],
      commits: [],
      diffStat: "server.go | 2 +-",
      diff: "diff --git a/server.go b/server.go\n@@ -12,1 +12,1 @@\n+func steer() {}\n",
      diffTruncated: false,
    });
    const onBatchSteerSessions = vi.fn().mockResolvedValue(undefined);
    const stubClient: CockpitClient = {
      ...createTimelineStubClient(
        vi.fn().mockResolvedValue({
          harness: "claude",
          sessionId: session.sessionId,
          events: [],
        }),
      ),
      fetchGitInspect,
    };

    const onCopyResume = vi.fn();
    const onOpenEditor = vi.fn();

    render(
      <RadarView
        radar={buildSnapshot(session)}
        client={stubClient}
        onCopyResume={onCopyResume}
        onOpenEditor={onOpenEditor}
        onSteerSession={onSteerSession}
        onBatchSteerSessions={onBatchSteerSessions}
      />,
    );

    await user.selectOptions(screen.getByRole("combobox", { name: "Quick prompt" }), "Continue");
    await user.click(screen.getByRole("button", { name: "Send prompt" }));
    expect(onSteerSession).toHaveBeenCalledWith(session, "Continue", "auto");

    const permissionSelect = screen.getByRole("combobox", { name: "Steer permission mode" });
    await user.selectOptions(permissionSelect, "bypass");
    expect(permissionSelect).toHaveClass("steer-perm-bypass");
    await user.selectOptions(screen.getByRole("combobox", { name: "Quick prompt" }), "Check git diff");
    await user.click(screen.getByRole("button", { name: "Send prompt" }));
    expect(onSteerSession).toHaveBeenCalledWith(session, "Check git diff", "bypass");
    await user.selectOptions(permissionSelect, "auto");

    await user.click(screen.getByRole("button", { name: "Session actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Open in VS Code" }));
    expect(onOpenEditor).toHaveBeenCalledWith(session.cwd);

    await user.click(screen.getByRole("tab", { name: "Working Tree Diff" }));
    expect(await screen.findByText(/func/)).toBeVisible();
    expect(fetchGitInspect).toHaveBeenCalledWith(session.cwd);
    await user.click(screen.getByRole("button", { name: "Comment on server.go:12" }));
    expect(screen.getByRole("textbox", { name: "Follow-up prompt" })).toHaveValue(
      "Review `server.go:12`: ",
    );

    await user.selectOptions(screen.getByRole("combobox", { name: "Agent view mode" }), "fleet");
    expect(screen.getByRole("region", { name: "Agent fleet board" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Batch fleet actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Broadcast prompt..." }));
    await user.type(screen.getByRole("textbox", { name: "Broadcast prompt" }), "Run tests");
    await user.click(screen.getByRole("button", { name: /Send to 1/i }));
    expect(onBatchSteerSessions).toHaveBeenCalledWith([session], "Run tests", "auto");
  });

  it("displays live running/done/error steer feedback with Retry with Bypass and Dismiss", async () => {
    const user = userEvent.setup();
    const runningSession = buildSession({
      harness: "claude",
      surface: "cli",
      lastSteer: {
        status: "running",
        prompt: "Merge PR #282",
        permissionMode: "auto",
        startedAt: new Date().toISOString(),
      },
    });

    const { rerender } = render(
      <RadarView
        radar={buildSnapshot(runningSession)}
        onCopyResume={vi.fn()}
        onOpenEditor={vi.fn()}
        onSteerSession={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Steering..." })).toBeDisabled();
    expect(screen.getByText(/Running in background/)).toBeVisible();

    const errorSession = buildSession({
      harness: "claude",
      surface: "cli",
      lastSteer: {
        status: "error",
        prompt: "Merge PR #282",
        permissionMode: "auto",
        error: "gh pr view requires approval",
        startedAt: new Date().toISOString(),
        finishedAt: "2026-11-27T18:50:00.000Z",
      },
    });

    rerender(
      <RadarView
        radar={buildSnapshot(errorSession)}
        onCopyResume={vi.fn()}
        onOpenEditor={vi.fn()}
        onSteerSession={vi.fn()}
      />,
    );

    expect(screen.getByText("Steer failed")).toBeVisible();
    expect(screen.getByText("gh pr view requires approval")).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Retry with Bypass" }));
    expect(screen.getByRole("combobox", { name: "Steer permission mode" })).toHaveValue("bypass");
    expect(screen.getByRole("textbox", { name: "Follow-up prompt" })).toHaveValue("Merge PR #282");
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Steer permission mode" }),
      "auto",
    );

    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText("gh pr view requires approval")).not.toBeInTheDocument();

    const doneSession = buildSession({
      harness: "claude",
      surface: "cli",
      lastSteer: {
        status: "done",
        prompt: "Merge PR #282",
        permissionMode: "bypass",
        output: "Merged PR #282 cleanly.",
        startedAt: new Date().toISOString(),
        finishedAt: "2026-11-27T18:51:00.000Z",
      },
    });

    rerender(
      <RadarView
        radar={buildSnapshot(doneSession)}
        onCopyResume={vi.fn()}
        onOpenEditor={vi.fn()}
        onSteerSession={vi.fn()}
      />,
    );

    expect(screen.getByText("Steer done")).toBeVisible();
    expect(screen.getByText("Merged PR #282 cleanly.")).toBeVisible();
  });

  it("omits absurd ages for zero timestamps in Activity Timeline", async () => {
    const session = buildSession({ harness: "claude", surface: "cli" });
    const fetchSessionTimeline = vi.fn().mockResolvedValue({
      harness: "claude",
      sessionId: session.sessionId,
      surface: "cli",
      events: [
        {
          kind: "assistant",
          at: "0001-01-01T00:00:00Z",
          summary: "Coordinator update cleanly parsed",
        },
      ],
    });
    const stubClient = createTimelineStubClient(fetchSessionTimeline);

    render(
      <RadarView
        radar={buildSnapshot(session)}
        client={stubClient}
        onCopyResume={vi.fn()}
        onOpenEditor={vi.fn()}
      />,
    );

    expect(await screen.findByText("Coordinator update cleanly parsed")).toBeVisible();
    expect(screen.queryByText(/73\d+d ago/)).not.toBeInTheDocument();
  });
});
