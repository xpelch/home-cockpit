import type { AgentSession, RepoStatus, Ticket } from "./types";

export function normalizePathCompare(pathValue: string): string {
  return pathValue.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
}

export function resolveTicketWorktreePath(
  ticket: Ticket,
  repos: readonly RepoStatus[],
): string | undefined {
  const matchedRepo = repos.find((repo) => repo.name === ticket.repo);
  if (!matchedRepo) {
    return undefined;
  }

  let matchedWorktree = ticket.branch
    ? matchedRepo.worktrees.find((worktree) => worktree.branch === ticket.branch)
    : undefined;

  if (ticket.worktree) {
    const targetNorm = normalizePathCompare(ticket.worktree);
    const byPath = matchedRepo.worktrees.find(
      (worktree) => normalizePathCompare(worktree.path) === targetNorm,
    );
    if (byPath) {
      matchedWorktree = byPath;
    }
  }

  if (matchedWorktree) {
    return matchedWorktree.path;
  }
  if (!matchedRepo.missing) {
    return matchedRepo.path;
  }
  return undefined;
}

export function findSessionsForTicket(
  ticket: Ticket,
  sessions: readonly AgentSession[],
  repos: readonly RepoStatus[],
): readonly AgentSession[] {
  const targetPath = resolveTicketWorktreePath(ticket, repos);
  const targetWorktreeNorm = targetPath ? normalizePathCompare(targetPath) : "";
  const lowerKey = ticket.key.toLowerCase();

  return sessions.filter((session) => {
    if (targetWorktreeNorm && session.cwd) {
      if (normalizePathCompare(session.cwd) === targetWorktreeNorm) {
        return true;
      }
    }
    if (ticket.branch && session.branch && session.branch === ticket.branch) {
      return true;
    }
    if (session.matchedRepo === ticket.repo) {
      if (session.title.toLowerCase().includes(lowerKey)) {
        return true;
      }
      return session.state === "active" || session.state === "expiring";
    }
    return false;
  });
}

export function findPrimarySessionForTicket(
  ticket: Ticket,
  sessions: readonly AgentSession[],
  repos: readonly RepoStatus[],
): AgentSession | null {
  const matched = findSessionsForTicket(ticket, sessions, repos);
  if (matched.length === 0) {
    return null;
  }
  const liveSession =
    matched.find((session) => session.state === "active") ??
    matched.find((session) => session.state === "expiring") ??
    matched[0];
  return liveSession ?? null;
}

export function findTicketForSession(
  session: AgentSession,
  tickets: readonly Ticket[],
  repos: readonly RepoStatus[],
): Ticket | null {
  const cwdNorm = session.cwd ? normalizePathCompare(session.cwd) : "";
  if (cwdNorm) {
    const byPath = tickets.find((ticket) => {
      const ticketPath = resolveTicketWorktreePath(ticket, repos);
      return ticketPath !== undefined && normalizePathCompare(ticketPath) === cwdNorm;
    });
    if (byPath) {
      return byPath;
    }
  }

  if (session.branch) {
    const byBranch = tickets.find(
      (ticket) => ticket.branch !== undefined && ticket.branch === session.branch,
    );
    if (byBranch) {
      return byBranch;
    }
  }

  const lowerTitle = session.title.toLowerCase();
  const byTitle = tickets.find((ticket) => {
    if (session.matchedRepo && ticket.repo !== session.matchedRepo) {
      return false;
    }
    return lowerTitle.includes(ticket.key.toLowerCase());
  });
  return byTitle ?? null;
}
