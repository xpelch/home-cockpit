import type {
  DecisionGroup,
  Handoff,
  RepoStatus,
  Snapshot,
  SweepRemoteBranchTarget,
  SweepWorktreeTarget,
  Ticket,
} from "./types";

export interface TriagePartition {
  readonly decisionGroups: readonly DecisionGroup[];
  readonly humanHandoffs: readonly Handoff[];
  readonly blockerTickets: readonly Ticket[];
  readonly openPrTickets: readonly Ticket[];
  readonly sweepAutoResumes: readonly Handoff[];
  readonly sweepStaleHumanHandoffs: readonly Handoff[];
  readonly sweepMergedTickets: readonly Ticket[];
  readonly sweepWorktrees: readonly SweepWorktreeTarget[];
  readonly sweepRemoteBranches: readonly SweepRemoteBranchTarget[];
  readonly needsYouCount: number;
  readonly sweepCount: number;
  readonly inFlightCount: number;
}

export function isTicketMerged(ticket: Ticket): boolean {
  return ticket.matchedPr?.state.toUpperCase() === "MERGED";
}

export function isTicketOpenPr(ticket: Ticket): boolean {
  return ticket.matchedPr?.state.toUpperCase() === "OPEN";
}

export function isTicketReadyToMerge(
  ticket: Ticket,
  repos: readonly RepoStatus[],
): boolean {
  const matchedPr = ticket.matchedPr;
  if (!matchedPr || matchedPr.state.toUpperCase() !== "OPEN" || matchedPr.draft) {
    return false;
  }
  if (matchedPr.checks !== "pass" || ticket.hasBlockers || ticket.openBlockers.length > 0) {
    return false;
  }
  const repo = repos.find((candidate) => candidate.name === ticket.repo);
  if (!repo) {
    return true;
  }
  if (ticket.worktree) {
    const normWt = ticket.worktree.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
    const matchedWt = repo.worktrees.find(
      (wt) => wt.path.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase() === normWt,
    );
    if (matchedWt) {
      return matchedWt.isClean;
    }
  }
  const matchedBranch = ticket.branch ?? matchedPr.branch;
  if (matchedBranch) {
    const wtByBranch = repo.worktrees.find((wt) => wt.branch === matchedBranch);
    if (wtByBranch) {
      return wtByBranch.isClean;
    }
    if (repo.branch === matchedBranch) {
      return repo.dirtyCount === 0;
    }
  }
  return true;
}

export function partitionSnapshot(snapshot: Snapshot): TriagePartition {
  const decisionHandoffIds = new Set<string>(
    snapshot.decisions
      .filter((group) => group.sourceKind === "handoff")
      .map((group) => group.sourceId),
  );

  const humanHandoffs: Handoff[] = [];
  const sweepAutoResumes: Handoff[] = [];
  const sweepStaleHumanHandoffs: Handoff[] = [];

  for (const handoff of snapshot.handoffs) {
    if (handoff.kind === "auto-resume") {
      sweepAutoResumes.push(handoff);
      continue;
    }
    if (decisionHandoffIds.has(handoff.filename)) {
      continue;
    }
    if (handoff.isStale) {
      sweepStaleHumanHandoffs.push(handoff);
      continue;
    }
    humanHandoffs.push(handoff);
  }

  const blockerTickets: Ticket[] = [];
  const openPrTickets: Ticket[] = [];
  const sweepMergedTickets: Ticket[] = [];
  let inFlightCount = 0;

  for (const ticket of snapshot.tickets) {
    if (isTicketMerged(ticket)) {
      sweepMergedTickets.push(ticket);
      continue;
    }

    inFlightCount++;
    if (ticket.hasBlockers) {
      blockerTickets.push(ticket);
      continue;
    }
    if (isTicketOpenPr(ticket)) {
      openPrTickets.push(ticket);
    }
  }

  const sweepWorktrees: SweepWorktreeTarget[] = [];
  const sweepRemoteBranches: SweepRemoteBranchTarget[] = [];
  for (const repo of snapshot.repos) {
    for (const worktree of repo.worktrees) {
      if (worktree.canSafelyRemove) {
        sweepWorktrees.push({ repoName: repo.name, worktree });
      }
    }
    for (const remoteBranch of repo.mergedRemoteBranches) {
      sweepRemoteBranches.push({
        repoName: repo.name,
        branch: remoteBranch.branch,
        mergedPr: remoteBranch.mergedPr,
      });
    }
  }

  const needsYouCount =
    snapshot.decisions.length +
    humanHandoffs.length +
    blockerTickets.length +
    openPrTickets.length;

  const sweepCount =
    sweepAutoResumes.length +
    sweepMergedTickets.length +
    sweepWorktrees.length;

  return {
    decisionGroups: snapshot.decisions,
    humanHandoffs,
    blockerTickets,
    openPrTickets,
    sweepAutoResumes,
    sweepStaleHumanHandoffs,
    sweepMergedTickets,
    sweepWorktrees,
    sweepRemoteBranches,
    needsYouCount,
    sweepCount,
    inFlightCount,
  };
}
