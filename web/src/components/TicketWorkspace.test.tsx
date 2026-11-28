import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { CockpitClient } from "../api/client";
import type { AgentSession, RadarSnapshot, Ticket } from "../domain/types";
import { TicketWorkspace } from "./TicketWorkspace";

function createStubClient(): CockpitClient {
  const unexpectedCall = async (): Promise<never> => {
    throw new Error("Unexpected client call");
  };
  return {
    fetchSnapshot: unexpectedCall,
    fetchRadar: unexpectedCall,
    fetchSessionTimeline: unexpectedCall,
    fetchTelemetry: unexpectedCall,
    fetchSweepSessions: unexpectedCall,
    fetchFilePreview: vi.fn().mockResolvedValue({
      path: "tickets/gen3-11/PLAN.md",
      content: "# Plan",
      truncated: false,
    }),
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

function buildTicket(overrides: Partial<Ticket> = {}): Ticket {
  return {
    key: "gen3-engine-enhanced-11",
    title: "Gen 4 Moves Slice 1",
    repo: "gen3-engine",
    relativeDir: "tickets/gen3-engine-enhanced-11",
    stage: "pr-ready",
    stageLabel: "PR Ready",
    artifacts: ["PLAN", "PR"],
    files: ["tickets/gen3-11/PLAN.md"],
    hasBlockers: false,
    openBlockers: [],
    updatedAt: new Date().toISOString(),
    ageDays: 2,
    isStale: false,
    resumePrompt: "Resume ticket",
    matchedPr: {
      number: 1060,
      title: "Closed PR",
      url: "https://github.com/xpelch/gen3-engine/pull/1060",
      state: "CLOSED",
      draft: false,
      branch: "feat/gen4-moves-1",
      checks: "none",
      provider: "github",
    },
    ...overrides,
  };
}

describe("TicketWorkspace", () => {
  it("shows explicit PR CLOSED state and View Closed PR instead of PR Ready", () => {
    render(
      <TicketWorkspace
        ticket={buildTicket()}
        repos={[]}
        radar={null}
        client={createStubClient()}
        onBack={vi.fn()}
        onOpenEditor={vi.fn()}
        onOpenTerminal={vi.fn()}
        onCopyText={vi.fn()}
        onCopyTicketPrompt={vi.fn()}
        onArchiveTicket={vi.fn()}
        onSaveDecision={vi.fn()}
      />,
    );

    expect(screen.getByText("PR #1060 CLOSED")).toBeVisible();
    expect(screen.getByRole("link", { name: "View Closed PR" })).toBeVisible();
    expect(screen.getByRole("tab", { name: "PR & CI (#1060 · CLOSED)" })).toBeVisible();
    expect(screen.queryByText("PR Ready")).not.toBeInTheDocument();
  });

  it("renders PR summary, linked agent sessions, and latest document preview directly in Overview", async () => {
    const user = userEvent.setup();
    const onInspectSession = vi.fn();
    const client = createStubClient();
    client.fetchFilePreview = vi.fn().mockResolvedValue({
      path: "tickets/glace-224/REVIEW.md",
      content: "# Fix injured filter\n\n## Findings\n- Zero blockers left.",
      truncated: false,
    });

    const ticket = buildTicket({
      key: "glace-224",
      title: "Fix injured filter",
      repo: "glace-vive",
      relativeDir: "tickets/glace-224",
      stage: "review",
      stageLabel: "Review",
      files: ["tickets/glace-224/REVIEW.md"],
      matchedPr: {
        number: 229,
        title: "Exclude injured skaters from team rating",
        url: "https://github.com/ririllz/glace-vive/pull/229",
        state: "OPEN",
        draft: false,
        branch: "fix/glace-224",
        checks: "pass",
        provider: "github",
      },
    });
    const session: AgentSession = {
      harness: "claude",
      surface: "cli",
      sessionId: "sess-glace-224",
      shortId: "sess-gla",
      title: "Review fixes glace-224",
      cwd: "c:/Programming/glace-vive",
      matchedRepo: "glace-vive",
      belongsToWorkspace: true,
      branch: "fix/glace-224",
      contextTokens: 32000,
      contextWindow: 1000000,
      totalTokens: 32000,
      cacheTtlMinutes: 60,
      lastActivityAt: "2026-11-28T15:00:00Z",
      cacheRemainingSec: 1200,
      state: "active",
      activityPhase: "waiting-input",
      lastSnippet: "Ready for merge check on `glace-224`",
      resumeCommand: "claude --resume sess-glace-224",
    };
    const radar: RadarSnapshot = {
      sessions: [session],
      activeCount: 1,
      expiringCount: 0,
      generatedAt: "2026-11-28T15:00:00Z",
    };

    render(
      <TicketWorkspace
        ticket={ticket}
        repos={[]}
        radar={radar}
        client={client}
        onBack={vi.fn()}
        onOpenEditor={vi.fn()}
        onOpenTerminal={vi.fn()}
        onCopyText={vi.fn()}
        onCopyTicketPrompt={vi.fn()}
        onArchiveTicket={vi.fn()}
        onSaveDecision={vi.fn()}
        onInspectSession={onInspectSession}
      />,
    );

    expect(screen.getByText("Exclude injured skaters from team rating")).toBeVisible();
    expect(screen.getByText("CI pass")).toBeVisible();
    expect(screen.getByText("Linked agent sessions (1)")).toBeVisible();
    expect(screen.getByText("Review fixes glace-224")).toBeVisible();
    expect(await screen.findByText("Zero blockers left.")).toBeVisible();
    const docBody = document.querySelector<HTMLElement>(".overview-doc-body");
    expect(docBody).not.toBeNull();
    if (docBody) {
      expect(within(docBody).queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
    }

    await user.click(screen.getByRole("button", { name: "Inspect →" }));
    expect(onInspectSession).toHaveBeenCalledWith("sess-glace-224");
  });
});
