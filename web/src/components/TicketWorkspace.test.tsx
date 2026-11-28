import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { CockpitClient } from "../api/client";
import type { Ticket } from "../domain/types";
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
});
