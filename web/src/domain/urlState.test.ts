import { describe, expect, it } from "vitest";
import { defaultUrlState, parseUrlState, serializeUrlState, type CockpitUrlState } from "./urlState";

describe("urlState", () => {
  it("returns default state for empty search", () => {
    expect(parseUrlState("")).toEqual(defaultUrlState);
    expect(serializeUrlState(defaultUrlState)).toBe("");
  });

  it("round-trips non-default state", () => {
    const customState: CockpitUrlState = {
      activeTab: "tickets",
      selectedTicketKey: "glace-vive-224",
      ticketQuery: "ratings",
      repoFilter: "glace-vive",
      stageFilter: "review",
      hideMerged: false,
      notesQuery: "spec",
    };

    const encoded = serializeUrlState(customState);
    expect(encoded).toBe(
      "?tab=tickets&ticket=glace-vive-224&q=ratings&repo=glace-vive&stage=review&merged=0&notesQ=spec",
    );
    expect(parseUrlState(encoded)).toEqual(customState);
  });

  it("falls back safely on invalid tab and stage parameters", () => {
    const parsed = parseUrlState("?tab=unknown&stage=invalid&merged=1");
    expect(parsed.activeTab).toBe("needs-you");
    expect(parsed.stageFilter).toBe("all");
    expect(parsed.hideMerged).toBe(true);
    expect(parseUrlState("?tab=telemetry").activeTab).toBe("telemetry");
  });
});
