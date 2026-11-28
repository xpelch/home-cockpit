import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { TriagePartition } from "../domain/triage";
import type { AgentSession, DecisionGroup, RadarSnapshot } from "../domain/types";
import { NeedsYouView } from "./NeedsYouView";

function buildSession(overrides: Partial<AgentSession>): AgentSession {
  return {
    harness: "claude",
    surface: "cli",
    sessionId: "sess-1",
    shortId: "sess-1",
    title: "Session 1",
    cwd: "c:/Programming/demo",
    matchedRepo: "demo",
    belongsToWorkspace: true,
    contextTokens: 45000,
    contextWindow: 1000000,
    totalTokens: 45000,
    cacheTtlMinutes: 60,
    lastActivityAt: "2026-11-28T14:00:00Z",
    cacheRemainingSec: 0,
    state: "warm",
    activityPhase: "waiting-input",
    resumeCommand: "claude --resume sess-1",
    ...overrides,
  };
}

function buildEmptyPartition(decisionGroups: readonly DecisionGroup[] = []): TriagePartition {
  return {
    decisionGroups,
    humanHandoffs: [],
    blockerTickets: [],
    openPrTickets: [],
    sweepAutoResumes: [],
    sweepStaleHumanHandoffs: [],
    sweepMergedTickets: [],
    sweepWorktrees: [],
    sweepRemoteBranches: [],
    needsYouCount: decisionGroups.length,
    sweepCount: 0,
    inFlightCount: 0,
  };
}

describe("NeedsYouView", () => {
  it("reconciles warm waiting-input agents in Needs You and supports inline Quick-Steer", async () => {
    const user = userEvent.setup();
    const onSteerSession = vi.fn();
    const waitingSession = buildSession({
      sessionId: "sess-wait-warm",
      title: "Fix PR review comments",
      state: "warm",
      activityPhase: "waiting-input",
      lastSnippet: "Check `hp_power_bands` before merging",
    });
    const radar: RadarSnapshot = {
      sessions: [waitingSession],
      activeCount: 0,
      expiringCount: 0,
      generatedAt: "2026-11-28T14:05:00Z",
    };

    render(
      <NeedsYouView
        partition={buildEmptyPartition()}
        radar={radar}
        handoffs={[]}
        tickets={[]}
        onSelectTicket={vi.fn()}
        onSelectHandoff={vi.fn()}
        onOpenEditor={vi.fn()}
        onOpenTerminal={vi.fn()}
        onCopyText={vi.fn()}
        onCopyHandoff={vi.fn()}
        onCopyTicketPrompt={vi.fn()}
        onArchiveItem={vi.fn()}
        onSaveDecision={vi.fn()}
        onSteerSession={onSteerSession}
        onGoToSweep={vi.fn()}
        onGoToRadar={vi.fn()}
      />,
    );

    const liveStrip = screen.getByLabelText("Live workspace sessions");
    expect(within(liveStrip).getByText("1 waiting on you in this workspace")).toBeVisible();
    expect(within(liveStrip).getByText("hp_power_bands").tagName).toBe("CODE");
    expect(screen.queryByText(/Nothing is blocked on your call right now/i)).not.toBeInTheDocument();

    await user.click(within(liveStrip).getByRole("button", { name: "Steer" }));
    const steerInput = within(liveStrip).getByRole("textbox", {
      name: "Quick steer Fix PR review comments",
    });
    await user.type(steerInput, "Proceed with Option A");
    await user.click(within(liveStrip).getByRole("button", { name: "Send" }));

    expect(onSteerSession).toHaveBeenCalledWith(waitingSession, "Proceed with Option A", "auto");
  });

  it("renders inline code backticks and toggles Show more / Show less on long decision details", async () => {
    const user = userEvent.setup();
    const longDetail =
      "Compare `hp_power_bands` against the baseline threshold table across every generated save slot before proceeding so no regression escapes during milestone verification or replay serialization across desktop and handheld targets.";
    const decisionGroup: DecisionGroup = {
      sourceKind: "handoff",
      sourceId: "2026-11-28-long.md",
      title: "Long decision check",
      relativePath: "handoffs/2026-11-28-long.md",
      sidecarPath: "handoffs/2026-11-28-long.decisions.md",
      items: [
        {
          index: 1,
          title: "Pick table bounds for `hp_power_bands`",
          detail: longDetail,
          options: [],
          choice: "",
          note: "",
        },
      ],
      decidedCount: 0,
      dispatchPrompt: "Review handoffs/2026-11-28-long.md",
    };

    render(
      <NeedsYouView
        partition={buildEmptyPartition([decisionGroup])}
        radar={null}
        handoffs={[]}
        tickets={[]}
        onSelectTicket={vi.fn()}
        onSelectHandoff={vi.fn()}
        onOpenEditor={vi.fn()}
        onOpenTerminal={vi.fn()}
        onCopyText={vi.fn()}
        onCopyHandoff={vi.fn()}
        onCopyTicketPrompt={vi.fn()}
        onArchiveItem={vi.fn()}
        onSaveDecision={vi.fn()}
        onGoToSweep={vi.fn()}
        onGoToRadar={vi.fn()}
      />,
    );

    expect(screen.getAllByText("hp_power_bands")[0]?.tagName).toBe("CODE");
    const toggleBtn = screen.getByRole("button", { name: "Show more" });
    expect(toggleBtn).toHaveAttribute("aria-expanded", "false");

    await user.click(toggleBtn);
    expect(screen.getByRole("button", { name: "Show less" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
  });
});
