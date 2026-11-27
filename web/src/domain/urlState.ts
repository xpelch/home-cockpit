import type { StageFilterValue } from "./filters";
import type { ActiveTab } from "./types";

export interface CockpitUrlState {
  readonly activeTab: ActiveTab;
  readonly selectedTicketKey: string | null;
  readonly ticketQuery: string;
  readonly repoFilter: string;
  readonly stageFilter: StageFilterValue;
  readonly hideMerged: boolean;
  readonly notesQuery: string;
}

export const defaultUrlState: CockpitUrlState = {
  activeTab: "needs-you",
  selectedTicketKey: null,
  ticketQuery: "",
  repoFilter: "all",
  stageFilter: "all",
  hideMerged: true,
  notesQuery: "",
};

function parseActiveTab(raw: string | null): ActiveTab {
  switch (raw) {
    case "needs-you":
    case "radar":
    case "sweep":
    case "tickets":
    case "repos":
    case "archive":
    case "telemetry":
      return raw;
    default:
      return defaultUrlState.activeTab;
  }
}

function parseStage(raw: string | null): StageFilterValue {
  switch (raw) {
    case "all":
    case "stale":
    case "explain":
    case "plan":
    case "in-progress":
    case "review":
    case "pr-ready":
    case "blocker":
      return raw;
    default:
      return defaultUrlState.stageFilter;
  }
}

export function parseUrlState(search: string): CockpitUrlState {
  const params = new URLSearchParams(search.startsWith("?") ? search.slice(1) : search);
  const ticketRaw = params.get("ticket")?.trim() ?? "";
  const repoRaw = params.get("repo")?.trim() ?? "";
  const mergedRaw = params.get("merged");

  return {
    activeTab: parseActiveTab(params.get("tab")),
    selectedTicketKey: ticketRaw !== "" ? ticketRaw : null,
    ticketQuery: params.get("q") ?? "",
    repoFilter: repoRaw !== "" ? repoRaw : defaultUrlState.repoFilter,
    stageFilter: parseStage(params.get("stage")),
    hideMerged: mergedRaw !== "0",
    notesQuery: params.get("notesQ") ?? "",
  };
}

export function serializeUrlState(state: CockpitUrlState): string {
  const params = new URLSearchParams();
  if (state.activeTab !== defaultUrlState.activeTab) {
    params.set("tab", state.activeTab);
  }
  if (state.selectedTicketKey) {
    params.set("ticket", state.selectedTicketKey);
  }
  if (state.ticketQuery !== "") {
    params.set("q", state.ticketQuery);
  }
  if (state.repoFilter !== "" && state.repoFilter !== defaultUrlState.repoFilter) {
    params.set("repo", state.repoFilter);
  }
  if (state.stageFilter !== defaultUrlState.stageFilter) {
    params.set("stage", state.stageFilter);
  }
  if (!state.hideMerged) {
    params.set("merged", "0");
  }
  if (state.notesQuery !== "") {
    params.set("notesQ", state.notesQuery);
  }

  const encoded = params.toString();
  return encoded === "" ? "" : `?${encoded}`;
}
