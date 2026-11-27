import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { RepoStatus } from "../domain/types";
import { NewLaneModal } from "./NewLaneModal";

const demoRepo: RepoStatus = {
  name: "demo",
  rawPath: "../demo",
  path: "c:/Programming/demo",
  remote: "https://example.com/demo.git",
  scope: "Demo repo",
  missing: false,
  branch: "main",
  defaultBranch: "main",
  ahead: 0,
  behind: 0,
  dirtyCount: 0,
  worktrees: [],
  mergedRemoteBranches: [],
  openPrs: 0,
};

describe("NewLaneModal", () => {
  it("applies preset templates and initial values cleanly", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(
      <NewLaneModal
        isOpen
        repos={[demoRepo]}
        initialValues={{ repoName: "demo", ticketKey: "demo-99" }}
        isSubmitting={false}
        errorMessage={null}
        onClose={vi.fn()}
        onSubmit={onSubmit}
      />,
    );

    expect(screen.getByLabelText("Ticket key")).toHaveValue("demo-99");
    await user.selectOptions(screen.getByRole("combobox", { name: "Lane template" }), "review");
    await user.selectOptions(screen.getByRole("combobox", { name: "Permission mode" }), "bypass");

    await user.click(screen.getByRole("button", { name: "Spawn Lane" }));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        repoName: "demo",
        ticketKey: "demo-99",
        harness: "codex",
        permissionMode: "bypass",
        createWorktree: false,
        prompt: expect.stringContaining("Review all changes"),
      }),
    );
  });
});
