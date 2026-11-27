import { beforeEach, describe, expect, it } from "vitest";
import {
  readSessionPrefs,
  toggleMutedSession,
  togglePinnedSession,
  writeSessionPrefs,
} from "./sessionPrefs";

describe("sessionPrefs", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("toggles pin and mute mutually exclusively and persists to localStorage", () => {
    let prefs = readSessionPrefs();
    expect(prefs).toEqual({ pinnedIds: [], mutedIds: [] });

    prefs = togglePinnedSession(prefs, "sess-1");
    expect(prefs.pinnedIds).toEqual(["sess-1"]);
    expect(prefs.mutedIds).toEqual([]);

    prefs = toggleMutedSession(prefs, "sess-1");
    expect(prefs.pinnedIds).toEqual([]);
    expect(prefs.mutedIds).toEqual(["sess-1"]);

    writeSessionPrefs(prefs);
    expect(readSessionPrefs()).toEqual({ pinnedIds: [], mutedIds: ["sess-1"] });

    prefs = toggleMutedSession(prefs, "sess-1");
    expect(prefs.mutedIds).toEqual([]);
  });
});
