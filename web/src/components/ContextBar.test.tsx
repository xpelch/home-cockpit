import { render, screen } from "@testing-library/react";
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
});
