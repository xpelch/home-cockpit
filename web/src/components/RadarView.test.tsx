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
    expect(await screen.findByText("server.go")).toBeVisible();
    expect(screen.getByText("Check SSE endpoint")).toBeVisible();
    expect(fetchSessionTimeline).toHaveBeenCalledWith("claude", session.sessionId);
  });

  it("supports quick steering prompts, working tree diff tab, and fleet board mode", async () => {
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
      diff: "diff --git a/server.go b/server.go\n+func steer() {}\n",
      diffTruncated: false,
    });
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
      />,
    );

    await user.selectOptions(screen.getByRole("combobox", { name: "Quick prompt" }), "Continue");
    await user.click(screen.getByRole("button", { name: "Send prompt" }));
    expect(onSteerSession).toHaveBeenCalledWith(session, "Continue");

    await user.click(screen.getByRole("button", { name: "Session actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Open in VS Code" }));
    expect(onOpenEditor).toHaveBeenCalledWith(session.cwd);

    await user.click(screen.getByRole("tab", { name: "Working Tree Diff" }));
    expect(await screen.findByText(/func/)).toBeVisible();
    expect(fetchGitInspect).toHaveBeenCalledWith(session.cwd);

    await user.selectOptions(screen.getByRole("combobox", { name: "Agent view mode" }), "fleet");
    expect(screen.getByRole("region", { name: "Agent fleet board" })).toBeVisible();
  });
});
