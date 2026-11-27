import { describe, expect, it } from "vitest";
import type { Ticket } from "./types";
import { collectRepoNames, filterTickets, stageStampTone } from "./filters";

function buildTicket(overrides: Partial<Ticket> = {}): Ticket {
  return {
    key: "glace-vive-224",
    title: "Team ratings exclude injured skaters",
    repo: "glace-vive",
    relativeDir: "tickets/glace-vive-224",
    stage: "review",
    stageLabel: "Review",
    artifacts: ["EXPLAIN", "REVIEW"],
    files: ["tickets/glace-vive-224/REVIEW.md"],
    hasBlockers: false,
    openBlockers: [],
    updatedAt: "2026-11-26T12:00:00Z",
    ageDays: 1,
    isStale: false,
    resumePrompt: "Resume ticket glace-vive-224",
    ...overrides,
  };
}

describe("filterTickets", () => {
  it("filters by repo, stage, stale, and search text", () => {
    const tickets: readonly Ticket[] = [
      buildTicket({ key: "glace-vive-224", repo: "glace-vive", stage: "review" }),
      buildTicket({
        key: "damier-48",
        title: "Obstacle mask",
        repo: "damier",
        stage: "in-progress",
        isStale: true,
        ageDays: 9,
      }),
      buildTicket({
        key: "gen3-engine-enhanced-11",
        title: "Gen 4 variable power",
        repo: "gen3-engine-enhanced",
        stage: "pr-ready",
      }),
    ];

    const byRepo = filterTickets(tickets, { query: "", repo: "damier", stage: "all" });
    expect(byRepo.map((ticket) => ticket.key)).toEqual(["damier-48"]);

    const staleOnly = filterTickets(tickets, { query: "", repo: "all", stage: "stale" });
    expect(staleOnly.map((ticket) => ticket.key)).toEqual(["damier-48"]);

    const byQuery = filterTickets(tickets, { query: "variable", repo: "all", stage: "all" });
    expect(byQuery.map((ticket) => ticket.key)).toEqual(["gen3-engine-enhanced-11"]);
  });

  it("collects unique sorted repository names", () => {
    const names = collectRepoNames([
      buildTicket({ repo: "glace-vive" }),
      buildTicket({ repo: "damier" }),
      buildTicket({ repo: "glace-vive" }),
    ]);
    expect(names).toEqual(["damier", "glace-vive"]);
  });

  it("maps ticket stages to semantic Ledger stamp tones", () => {
    expect(stageStampTone("pr-ready")).toBe("ok");
    expect(stageStampTone("blocker")).toBe("hold");
    expect(stageStampTone("review")).toBe("new");
    expect(stageStampTone("in-progress")).toBe("other");
  });
});
