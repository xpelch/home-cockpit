import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Ticket } from "../domain/types";
import { TicketsView } from "./TicketsView";

function buildTicket(overrides: Partial<Ticket>): Ticket {
  return {
    key: "gen3-engine-enhanced-17",
    title: "gen3-engine-enhanced-17",
    repo: "gen3-engine",
    relativeDir: "tickets/gen3-engine-enhanced-17",
    stage: "in-progress",
    stageLabel: "In Progress",
    artifacts: ["state.md"],
    files: ["state.md"],
    hasBlockers: false,
    openBlockers: [],
    updatedAt: "2026-11-28T12:00:00Z",
    ageDays: 2,
    isStale: false,
    resumePrompt: "Resume ticket",
    ...overrides,
  };
}

describe("TicketsView", () => {
  it("avoids duplicating ticket key and title when identical while keeping distinct custom titles", () => {
    render(
      <TicketsView
        tickets={[
          buildTicket({ key: "gen3-engine-enhanced-17", title: "gen3-engine-enhanced-17" }),
          buildTicket({ key: "ABC-42", title: "Fix combat hook ordering" }),
        ]}
        searchQuery=""
        repoFilter="all"
        stageFilter="all"
        hideMerged={false}
        selectedTicketKey="gen3-engine-enhanced-17"
        onSearchChange={vi.fn()}
        onRepoFilterChange={vi.fn()}
        onStageFilterChange={vi.fn()}
        onHideMergedChange={vi.fn()}
        onSelectTicket={vi.fn()}
        renderDetail={() => <div>Detail pane</div>}
      />,
    );

    const sameTitleOption = screen.getByRole("option", { name: /gen3-engine-enhanced-17/i });
    expect(within(sameTitleOption).getAllByText("gen3-engine-enhanced-17")).toHaveLength(1);
    expect(within(sameTitleOption).getByText("In Progress")).toBeVisible();

    const customTitleOption = screen.getByRole("option", { name: /Fix combat hook ordering/i });
    expect(within(customTitleOption).getByText("ABC-42")).toBeVisible();
    expect(within(customTitleOption).getByText("Fix combat hook ordering")).toBeVisible();
  });
});
