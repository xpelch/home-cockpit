import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ContextBar } from "./ContextBar";

describe("ContextBar", () => {
  it("renders breadcrumbs and triggers jump actions for attention pills and command palette", async () => {
    const user = userEvent.setup();
    const onGoHome = vi.fn();
    const onClearDetail = vi.fn();
    const onJumpToWaitingAgents = vi.fn();
    const onJumpToActiveAgents = vi.fn();
    const onJumpToExpiringAgents = vi.fn();
    const onOpenCommandPalette = vi.fn();

    render(
      <ContextBar
        workspaceName="home-repo"
        sectionLabel="All Tickets"
        detailLabel="api-42"
        waitingAgentsCount={2}
        runningAgentsCount={1}
        expiringCacheCount={1}
        onGoHome={onGoHome}
        onClearDetail={onClearDetail}
        onJumpToWaitingAgents={onJumpToWaitingAgents}
        onJumpToActiveAgents={onJumpToActiveAgents}
        onJumpToExpiringAgents={onJumpToExpiringAgents}
        onOpenCommandPalette={onOpenCommandPalette}
      />,
    );

    expect(screen.getByRole("navigation", { name: "Breadcrumb" })).toHaveTextContent(
      "home-repoAll Ticketsapi-42",
    );

    await user.click(screen.getByRole("button", { name: "home-repo" }));
    expect(onGoHome).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "All Tickets" }));
    expect(onClearDetail).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "2 waiting on you" }));
    expect(onJumpToWaitingAgents).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "1 running" }));
    expect(onJumpToActiveAgents).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "1 cache expiring" }));
    expect(onJumpToExpiringAgents).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole("button", { name: "Open command palette" }));
    expect(onOpenCommandPalette).toHaveBeenCalledTimes(1);
  });

  it("opens breadcrumb switcher dropdown, selects targets, and renders muted stale-waiting pill", async () => {
    const user = userEvent.setup();
    const onSelectSecond = vi.fn();

    render(
      <ContextBar
        workspaceName="home-repo"
        sectionLabel="Repos & Worktrees"
        detailLabel="damier"
        detailSwitcherOptions={[
          {
            id: "damier",
            label: "damier",
            secondary: "main",
            active: true,
            onSelect: vi.fn(),
          },
          {
            id: "gen3-engine",
            label: "gen3-engine",
            secondary: "merge-train",
            badge: "Conflict",
            badgeTone: "hold",
            onSelect: onSelectSecond,
          },
        ]}
        waitingAgentsCount={3}
        freshWaitingAgentsCount={0}
        runningAgentsCount={0}
        expiringCacheCount={0}
        onGoHome={vi.fn()}
        onJumpToWaitingAgents={vi.fn()}
        onJumpToActiveAgents={vi.fn()}
        onJumpToExpiringAgents={vi.fn()}
        onOpenCommandPalette={vi.fn()}
      />,
    );

    const waitingPill = screen.getByRole("button", { name: "3 waiting on you" });
    expect(waitingPill).toHaveClass("context-pill-muted");
    expect(waitingPill.querySelector(".live-dot")).toBeNull();

    const switcherButton = screen.getByRole("button", { name: /damier/i });
    expect(switcherButton).toHaveAttribute("aria-expanded", "false");
    await user.click(switcherButton);
    expect(switcherButton).toHaveAttribute("aria-expanded", "true");

    const listbox = screen.getByRole("listbox", { name: "Switch Repos & Worktrees" });
    await user.click(within(listbox).getByRole("option", { name: /gen3-engine/i }));
    expect(onSelectSecond).toHaveBeenCalledTimes(1);
    expect(switcherButton).toHaveAttribute("aria-expanded", "false");
  });
});
