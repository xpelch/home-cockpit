import type { TicketStage } from "./types";

export function ticketStageTooltip(stage: TicketStage): string {
  switch (stage) {
    case "blocker":
      return "Review blocker or failing check needs human intervention before proceeding.";
    case "pr-ready":
      return "Ready for PR review or merge — review passed without open blockers.";
    case "review":
      return "Branch review artifacts are recorded; check review verdict or should-fixes.";
    case "in-progress":
      return "Active implementation or plan is currently underway.";
    case "plan":
      return "Design/implementation plan written; awaiting approval or coding start.";
    case "explain":
      return "Early investigation notes (EXPLAIN doc present, implementation not started).";
  }
}
