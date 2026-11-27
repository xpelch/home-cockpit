import { describe, expect, it } from "vitest";
import {
  findPrimarySessionForTicket,
  findSessionsForTicket,
  findTicketForSession,
} from "./sessionLink";
import type { AgentSession, RepoStatus, Ticket } from "./types";

function buildRepo(overrides: Partial<RepoStatus> = {}): RepoStatus {
  return {
    name: "glace-vive",
    rawPath: "../glace-vive",
    path: "c:/Programming/glace-vive",
    remote: "https://github.com/ririllz/glace-vive.git",
    scope: "Hockey simulation",
    missing: false,
    branch: "dev",
    ahead: 0,
    behind: 0,
    dirtyCount: 0,
    worktrees: [
      {
        path: "c:/Programming/glace-vive-224",
        branch: "feat/glace-vive-224",
        dirtyCount: 1,
        isClean: false,
        isMerged: false,
        isDetached: false,
        canSafelyRemove: false,
      },
    ],
    mergedRemoteBranches: [],
    openPrs: 0,
    ...overrides,
  };
}

function buildTicket(overrides: Partial<Ticket> = {}): Ticket {
  return {
    key: "glace-vive-224",
    title: "Fix ratings",
    repo: "glace-vive",
    relativeDir: "tickets/glace-vive-224",
    stage: "in-progress",
    stageLabel: "In Progress",
    artifacts: ["EXPLAIN"],
    files: ["tickets/glace-vive-224/EXPLAIN.md"],
    hasBlockers: false,
    openBlockers: [],
    branch: "feat/glace-vive-224",
    worktree: "c:/Programming/glace-vive-224",
    updatedAt: "2026-11-27T12:00:00Z",
    ageDays: 0,
    isStale: false,
    resumePrompt: "Resume glace-vive-224",
    ...overrides,
  };
}

function buildSession(overrides: Partial<AgentSession> = {}): AgentSession {
  return {
    harness: "claude",
    surface: "cli",
    sessionId: "sess-1",
    shortId: "sess-1",
    title: "glace-vive-224",
    cwd: "c:/Programming/glace-vive-224",
    matchedRepo: "glace-vive",
    belongsToWorkspace: true,
    branch: "feat/glace-vive-224",
    contextTokens: 50000,
    contextWindow: 1000000,
    totalTokens: 50000,
    cacheTtlMinutes: 60,
    lastActivityAt: "2026-11-27T12:00:00Z",
    cacheRemainingSec: 1200,
    state: "active",
    resumeCommand: "claude --resume sess-1",
    ...overrides,
  };
}

describe("sessionLink", () => {
  it("links sessions to tickets by worktree path and picks the active primary session", () => {
    const repo = buildRepo();
    const ticket = buildTicket();
    const idleSession = buildSession({ sessionId: "sess-idle", state: "idle" });
    const activeSession = buildSession({ sessionId: "sess-active", state: "active" });

    const matched = findSessionsForTicket(ticket, [idleSession, activeSession], [repo]);
    expect(matched).toHaveLength(2);
    expect(findPrimarySessionForTicket(ticket, [idleSession, activeSession], [repo])?.sessionId).toBe(
      "sess-active",
    );
  });

  it("finds linked ticket from a session via worktree, branch, or title key", () => {
    const repo = buildRepo();
    const ticket = buildTicket();
    const unrelatedTicket = buildTicket({
      key: "glace-vive-999",
      branch: "feat/other",
      worktree: "c:/Programming/glace-vive-999",
    });

    const byWorktree = buildSession({ title: "Unrelated title", branch: "" });
    expect(findTicketForSession(byWorktree, [unrelatedTicket, ticket], [repo])?.key).toBe(
      "glace-vive-224",
    );

    const byTitle = buildSession({
      cwd: "c:/Programming/elsewhere",
      branch: "",
      title: "Fix glace-vive-999 quickly",
    });
    expect(findTicketForSession(byTitle, [ticket, unrelatedTicket], [repo])?.key).toBe(
      "glace-vive-999",
    );
  });
});
