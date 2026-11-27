import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { Snapshot } from "../domain/types";
import { DailyDigestModal } from "./DailyDigestModal";

const snapshot: Snapshot = {
  workspace: {
    name: "home-repo",
    root: "c:/Programming/home-repo",
    generatedAt: "2026-11-27T12:00:00Z",
  },
  workspaces: [],
  handoffs: [],
  tickets: [],
  decisions: [],
  repos: [],
  notes: [],
  archive: [],
};

describe("DailyDigestModal", () => {
  it("renders markdown digest and triggers copy and save callbacks", async () => {
    const user = userEvent.setup();
    const onCopyMarkdown = vi.fn();
    const onSaveNote = vi.fn();

    render(
      <DailyDigestModal
        isOpen
        snapshot={snapshot}
        radar={null}
        telemetry={null}
        isSaving={false}
        onClose={vi.fn()}
        onCopyMarkdown={onCopyMarkdown}
        onSaveNote={onSaveNote}
      />,
    );

    expect(screen.getByRole("dialog", { name: "Daily Engineering Digest" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Copy Markdown" }));
    expect(onCopyMarkdown).toHaveBeenCalledWith(expect.stringContaining("# Daily Engineering Digest"));

    await user.click(screen.getByRole("button", { name: "Save to notes/" }));
    expect(onSaveNote).toHaveBeenCalledWith(
      expect.stringMatching(/^\d{4}-\d{2}-\d{2}-daily-digest\.md$/),
      expect.stringContaining("# Daily Engineering Digest"),
    );
  });
});
