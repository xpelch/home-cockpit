import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { AgentSession } from "../domain/types";
import { FleetBoardView } from "./FleetBoardView";

function buildSession(overrides: Partial<AgentSession>): AgentSession {
  return {
    harness: "claude",
    surface: "cli",
    sessionId: "sess-default",
    shortId: "sess-def",
    title: "Session",
    cwd: "c:/Programming/demo",
    matchedRepo: "demo",
    belongsToWorkspace: true,
    contextTokens: 50000,
    contextWindow: 1000000,
    totalTokens: 50000,
    cacheTtlMinutes: 60,
    lastActivityAt: new Date().toISOString(),
    cacheRemainingSec: 1200,
    state: "active",
    activityPhase: "idle",
    resumeCommand: "claude --resume sess-default",
    ...overrides,
  };
}

describe("FleetBoardView", () => {
  it("groups sessions into columns by phase and lets user inspect a session", async () => {
    const user = userEvent.setup();
    const onSelectSession = vi.fn();
    const sessions: readonly AgentSession[] = [
      buildSession({ sessionId: "s-wait", title: "Waiting task", activityPhase: "waiting-input" }),
      buildSession({ sessionId: "s-run", title: "Running task", activityPhase: "running-tool", activeTool: "Edit" }),
      buildSession({ sessionId: "s-warm", title: "Warm task", activityPhase: "idle", state: "expiring" }),
      buildSession({ sessionId: "s-idle", title: "Idle task", activityPhase: "idle", state: "idle" }),
    ];

    render(<FleetBoardView sessions={sessions} onSelectSession={onSelectSession} />);

    const waitingCol = screen.getByRole("region", { name: "Waiting on you" });
    const runningCol = screen.getByRole("region", { name: "Running" });
    const warmCol = screen.getByRole("region", { name: "Warm / Expiring" });
    const idleCol = screen.getByRole("region", { name: "Idle / Cold" });

    expect(within(waitingCol).getByText("Waiting task")).toBeVisible();
    expect(within(runningCol).getByText("Running task")).toBeVisible();
    expect(within(warmCol).getByText("Warm task")).toBeVisible();
    expect(within(idleCol).getByText("Idle task")).toBeVisible();

    await user.click(within(waitingCol).getByRole("button", { name: "Inspect" }));
    expect(onSelectSession).toHaveBeenCalledWith("s-wait");
  });

  it("moves secondary card actions into a compact menu when Resume is primary", async () => {
    const user = userEvent.setup();
    const onSelectSession = vi.fn();
    const onOpenTerminal = vi.fn();
    const onCompactSession = vi.fn();
    const session = buildSession({
      sessionId: "s-run",
      title: "Running task",
      activityPhase: "running-tool",
    });

    render(
      <FleetBoardView
        sessions={[session]}
        onSelectSession={onSelectSession}
        onOpenTerminal={onOpenTerminal}
        onCompactSession={onCompactSession}
      />,
    );

    expect(screen.getByRole("button", { name: "Resume" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Actions for Running task" }));
    await user.click(screen.getByRole("menuitem", { name: "Compact context" }));
    expect(onCompactSession).toHaveBeenCalledWith(session);

    await user.click(screen.getByRole("button", { name: "Actions for Running task" }));
    await user.click(screen.getByRole("menuitem", { name: "Inspect session" }));
    expect(onSelectSession).toHaveBeenCalledWith("s-run");
  });

  it("supports selecting CLI cards and excludes desktop app cards from selection", async () => {
    const user = userEvent.setup();
    const onToggleSelectSession = vi.fn();
    const cliSession = buildSession({ sessionId: "s-cli", title: "CLI Task" });
    const appSession = buildSession({
      sessionId: "s-app",
      title: "App Task",
      harness: "antigravity",
      surface: "app",
    });

    render(
      <FleetBoardView
        sessions={[cliSession, appSession]}
        selectedIds={new Set(["s-cli"])}
        onToggleSelectSession={onToggleSelectSession}
        onSelectSession={vi.fn()}
      />,
    );

    const cliCheckbox = screen.getByRole("checkbox", { name: "Select CLI Task" });
    expect(cliCheckbox).toBeChecked();
    expect(screen.queryByRole("checkbox", { name: "Select App Task" })).not.toBeInTheDocument();

    await user.click(cliCheckbox);
    expect(onToggleSelectSession).toHaveBeenCalledWith("s-cli");
  });
});
