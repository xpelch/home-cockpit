import { describe, expect, it } from "vitest";
import type { Handoff, RepoStatus, Snapshot, Ticket } from "./types";
import { isTicketReadyToMerge, partitionSnapshot } from "./triage";

function buildTicket(overrides: Partial<Ticket> = {}): Ticket {
  return {
    key: "demo-1",
    title: "Demo ticket",
    repo: "demo",
    relativeDir: "tickets/demo-1",
    stage: "review",
    stageLabel: "Review",
    artifacts: ["REVIEW"],
    files: ["tickets/demo-1/REVIEW.md"],
    hasBlockers: false,
    openBlockers: [],
    updatedAt: "2026-11-26T12:00:00Z",
    ageDays: 1,
    isStale: false,
    resumePrompt: "Resume demo-1",
    ...overrides,
  };
}

function buildHandoff(overrides: Partial<Handoff> = {}): Handoff {
  return {
    filename: "2026-11-25-notes.md",
    relativePath: "handoffs/2026-11-25-notes.md",
    title: "Human handoff",
    date: "2026-11-25",
    summary: "Summary",
    kind: "human",
    hasDecisions: false,
    decisions: [],
    updatedAt: "2026-11-25T12:00:00Z",
    ageDays: 1,
    isStale: false,
    ...overrides,
  };
}

describe("partitionSnapshot", () => {
  it("separates Needs You decisions/blockers/PRs from Sweep noise", () => {
    const snapshot: Snapshot = {
      workspace: { name: "home-repo", root: "/tmp/home", generatedAt: "2026-11-26T12:00:00Z" },
      workspaces: [],
      handoffs: [
        buildHandoff({
          filename: "2026-11-25-overnight.md",
          hasDecisions: true,
          decisions: ["Fork ADR for Leaf Guard"],
        }),
        buildHandoff({
          filename: "2026-11-22-resume-abc123.md",
          kind: "auto-resume",
          isStale: true,
        }),
      ],
      decisions: [
        {
          sourceKind: "handoff",
          sourceId: "2026-11-25-overnight.md",
          title: "Overnight decisions",
          relativePath: "handoffs/2026-11-25-overnight.md",
          sidecarPath: "handoffs/2026-11-25-overnight.decisions.md",
          items: [
            { index: 1, title: "Fork ADR", options: [], choice: "", note: "" },
          ],
          decidedCount: 0,
          dispatchPrompt: "Decisions...",
        },
      ],
      tickets: [
        buildTicket({ key: "t-blocked", hasBlockers: true, openBlockers: ["F1: broken"] }),
        buildTicket({
          key: "t-merged",
          matchedPr: {
            number: 28,
            title: "Merged PR",
            state: "MERGED",
            draft: false,
            branch: "feat/28",
            url: "https://example.com/28",
            checks: "pass",
            provider: "github",
          },
        }),
        buildTicket({
          key: "t-open",
          matchedPr: {
            number: 30,
            title: "Open PR",
            state: "OPEN",
            draft: false,
            branch: "feat/30",
            url: "https://example.com/30",
            checks: "pass",
            provider: "github",
          },
        }),
      ],
      repos: [
        {
          name: "demo",
          rawPath: "../demo",
          path: "/tmp/demo",
          remote: "",
          scope: "",
          missing: false,
          branch: "main",
          ahead: 0,
          behind: 0,
          dirtyCount: 0,
          openPrs: 1,
          mergedRemoteBranches: [],
          worktrees: [
            {
              path: "/tmp/demo-clean",
              branch: "feat/28",
              dirtyCount: 0,
              isClean: true,
              isMerged: false,
              isDetached: false,
              canSafelyRemove: true,
            },
            {
              path: "/tmp/demo-pool",
              branch: "HEAD (detached)",
              dirtyCount: 0,
              isClean: true,
              isMerged: false,
              isDetached: true,
              canSafelyRemove: false,
            },
          ],
        },
      ],
      notes: [],
      archive: [],
    };

    const result = partitionSnapshot(snapshot);

    expect(result.decisionGroups).toHaveLength(1);
    expect(result.humanHandoffs).toHaveLength(0);
    expect(result.blockerTickets).toHaveLength(1);
    expect(result.openPrTickets).toHaveLength(1);
    expect(result.sweepAutoResumes).toHaveLength(1);
    expect(result.sweepMergedTickets).toHaveLength(1);
    expect(result.sweepWorktrees).toHaveLength(1);
    expect(result.needsYouCount).toBe(3);
    expect(result.sweepCount).toBe(3);
    expect(result.inFlightCount).toBe(2);
  });

  it("identifies tickets whose PR and worktree are clean and ready to merge", () => {
    const repos: readonly RepoStatus[] = [
      {
        name: "demo",
        rawPath: "../demo",
        path: "/tmp/demo",
        remote: "",
        scope: "",
        missing: false,
        branch: "main",
        ahead: 0,
        behind: 0,
        dirtyCount: 0,
        openPrs: 1,
        mergedRemoteBranches: [],
        worktrees: [
          {
            path: "/tmp/demo-clean",
            branch: "feat/ready",
            dirtyCount: 0,
            isClean: true,
            isMerged: false,
            isDetached: false,
            canSafelyRemove: false,
          },
          {
            path: "/tmp/demo-dirty",
            branch: "feat/dirty",
            dirtyCount: 2,
            isClean: false,
            isMerged: false,
            isDetached: false,
            canSafelyRemove: false,
          },
        ],
      },
    ];

    const basePr = {
      number: 50,
      title: "Demo PR",
      state: "OPEN",
      draft: false,
      branch: "feat/ready",
      url: "https://example.com/50",
      checks: "pass" as const,
      provider: "github",
    };

    expect(
      isTicketReadyToMerge(buildTicket({ branch: "feat/ready", matchedPr: basePr }), repos),
    ).toBe(true);
    expect(
      isTicketReadyToMerge(
        buildTicket({ branch: "feat/ready", matchedPr: { ...basePr, draft: true } }),
        repos,
      ),
    ).toBe(false);
    expect(
      isTicketReadyToMerge(
        buildTicket({ branch: "feat/ready", matchedPr: { ...basePr, checks: "fail" } }),
        repos,
      ),
    ).toBe(false);
    expect(
      isTicketReadyToMerge(
        buildTicket({ hasBlockers: true, branch: "feat/ready", matchedPr: basePr }),
        repos,
      ),
    ).toBe(false);
    expect(
      isTicketReadyToMerge(
        buildTicket({
          branch: "feat/dirty",
          matchedPr: { ...basePr, branch: "feat/dirty" },
        }),
        repos,
      ),
    ).toBe(false);
  });
});
