import type { Note, StampTone, Ticket, TicketStage } from "./types";

export type StageFilterValue = TicketStage | "all" | "stale";

export interface TicketFilterCriteria {
  readonly query: string;
  readonly repo: string;
  readonly stage: StageFilterValue;
}

export function assertNever(unexpected: never): never {
  throw new Error(`Unhandled case: ${String(unexpected)}`);
}

export function stageStampTone(stage: TicketStage): StampTone {
  switch (stage) {
    case "pr-ready":
      return "ok";
    case "blocker":
      return "hold";
    case "review":
    case "plan":
    case "explain":
      return "new";
    case "in-progress":
      return "other";
    default:
      return assertNever(stage);
  }
}

export function filterTickets(
  tickets: readonly Ticket[],
  criteria: TicketFilterCriteria,
): readonly Ticket[] {
  const normalizedQuery = criteria.query.trim().toLowerCase();

  return tickets.filter((ticket) => {
    if (criteria.repo !== "all" && ticket.repo !== criteria.repo) {
      return false;
    }

    if (criteria.stage === "stale") {
      if (!ticket.isStale) {
        return false;
      }
    } else if (criteria.stage !== "all" && ticket.stage !== criteria.stage) {
      return false;
    }

    if (normalizedQuery !== "") {
      const searchable = [
        ticket.key,
        ticket.title,
        ticket.repo,
        ticket.reviewVerdict ?? "",
        ticket.leftSummary ?? "",
        ticket.branch ?? "",
        ticket.matchedPr ? `#${ticket.matchedPr.number} ${ticket.matchedPr.title}` : "",
      ]
        .join(" ")
        .toLowerCase();
      if (!searchable.includes(normalizedQuery)) {
        return false;
      }
    }

    return true;
  });
}

export function filterNotes(
  notes: readonly Note[],
  query: string,
): readonly Note[] {
  const normalizedQuery = query.trim().toLowerCase();
  if (normalizedQuery === "") {
    return notes;
  }

  return notes.filter((note) => {
    const searchable = `${note.filename} ${note.title} ${note.summary}`.toLowerCase();
    return searchable.includes(normalizedQuery);
  });
}

export function collectRepoNames(tickets: readonly Ticket[]): readonly string[] {
  const uniqueNames = new Set<string>();
  for (const ticket of tickets) {
    if (ticket.repo !== "") {
      uniqueNames.add(ticket.repo);
    }
  }
  return Array.from(uniqueNames).sort((left, right) => left.localeCompare(right));
}
