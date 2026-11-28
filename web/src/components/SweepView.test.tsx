import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { TriagePartition } from "../domain/triage";
import type { SweepSessionsResponse } from "../domain/types";
import { SweepView } from "./SweepView";

function buildPartition(): TriagePartition {
  return {
    decisionGroups: [],
    humanHandoffs: [],
    blockerTickets: [],
    openPrTickets: [],
    sweepAutoResumes: [
      {
        filename: "2026-11-22-resume-abc.md",
        relativePath: "handoffs/2026-11-22-resume-abc.md",
        title: "Resume abc",
        date: "2026-11-22",
        summary: "Budget hook handoff",
        kind: "auto-resume",
        hasDecisions: false,
        decisions: [],
        updatedAt: "2026-11-22T12:00:00Z",
        ageDays: 5,
        isStale: true,
      },
    ],
    sweepStaleHumanHandoffs: [],
    sweepMergedTickets: [
      {
        key: "demo-10",
        title: "Merged demo ticket",
        repo: "demo",
        relativeDir: "tickets/demo-10",
        stage: "pr-ready",
        stageLabel: "PR Ready",
        artifacts: [],
        files: [],
        hasBlockers: false,
        openBlockers: [],
        updatedAt: "2026-11-24T12:00:00Z",
        ageDays: 4,
        isStale: false,
        resumePrompt: "Resume demo-10",
      },
    ],
    sweepWorktrees: [],
    sweepRemoteBranches: [],
    needsYouCount: 0,
    sweepCount: 2,
    inFlightCount: 0,
  };
}

describe("SweepView", () => {
  it("pre-selects zero items on open and uses unified active styles on toggles", async () => {
    const user = userEvent.setup();
    const sessionsResponse: SweepSessionsResponse = {
      sessions: [
        {
          harness: "claude",
          sessionId: "old-1",
          shortId: "old-1",
          title: "Stale session",
          cwd: "c:/Programming/demo",
          belongsToWorkspace: true,
          filePath: "c:/Users/test/.claude/projects/demo/old-1.jsonl",
          sizeBytes: 1024,
          lastActivityAt: "2026-11-20T12:00:00Z",
          ageDays: 6,
          reason: "stale",
        },
      ],
      totalBytes: 1024,
      staleDays: 3,
    };

    render(
      <SweepView
        partition={buildPartition()}
        sweepSessions={sessionsResponse}
        isSweeping={false}
        lastSweepResult={null}
        onDismissResult={vi.fn()}
        onRunSweep={vi.fn()}
        onRefreshSessions={vi.fn()}
      />,
    );

    const sweepButton = screen.getByRole("button", { name: "Sweep Selected (0)" });
    expect(sweepButton).toBeDisabled();
    for (const checkbox of screen.getAllByRole("checkbox")) {
      expect(checkbox).not.toBeChecked();
    }

    const scopeGroup = screen.getByRole("group", { name: "Session scope" });
    const workspaceScopeBtn = within(scopeGroup).getByRole("button", {
      name: /This workspace \(1\)/i,
    });
    expect(workspaceScopeBtn).toHaveClass("btn-choice-active");
    expect(workspaceScopeBtn).not.toHaveClass("btn-primary");

    const modeGroup = screen.getByRole("group", { name: "Session sweep mode" });
    const archiveModeBtn = within(modeGroup).getByRole("button", {
      name: /Archive \(reversible\)/i,
    });
    expect(archiveModeBtn).toHaveClass("btn-choice-active");

    await user.click(screen.getByRole("button", { name: "Select safe defaults" }));
    expect(screen.getByRole("button", { name: "Sweep Selected (2)" })).toBeEnabled();
  });
});
