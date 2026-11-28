import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DiffViewer } from "./DiffViewer";

const sampleDiff = [
  "diff --git a/src/demo.ts b/src/demo.ts",
  "--- a/src/demo.ts",
  "+++ b/src/demo.ts",
  "@@ -10,2 +10,2 @@",
  "-const oldVal = 1;",
  "+const newVal = 2;",
].join("\n");

const multiFileDiff = [
  "diff --git a/src/alpha.ts b/src/alpha.ts",
  "--- a/src/alpha.ts",
  "+++ b/src/alpha.ts",
  "@@ -1,2 +1,2 @@",
  "-const alphaOld = 1;",
  "+const alphaNew = 2;",
  "diff --git a/src/beta.ts b/src/beta.ts",
  "--- a/src/beta.ts",
  "+++ b/src/beta.ts",
  "@@ -5,1 +5,2 @@",
  "+const betaAdded = true;",
  " const betaKeep = false;",
].join("\n");

describe("DiffViewer", () => {
  it("switches between unified and split views and emits line comment references", async () => {
    const user = userEvent.setup();
    const onCommentLine = vi.fn();

    render(<DiffViewer diff={sampleDiff} onCommentLine={onCommentLine} />);

    await user.click(screen.getByRole("button", { name: "Comment on src/demo.ts:10" }));
    expect(onCommentLine).toHaveBeenCalledWith({
      file: "src/demo.ts",
      line: 10,
      content: "+const newVal = 2;",
    });

    await user.selectOptions(screen.getByRole("combobox", { name: "Diff layout" }), "split");
    expect(screen.getByRole("table", { name: "Side-by-side diff" })).toBeVisible();
  });

  it("renders collapsible per-file headers for multi-file diffs and toggles word wrap", async () => {
    window.localStorage.removeItem("home-cockpit-diff-wrap");
    const user = userEvent.setup();
    const { container } = render(<DiffViewer diff={multiFileDiff} />);

    const alphaHeader = screen.getByRole("button", { name: /src\/alpha\.ts/i });
    const betaHeader = screen.getByRole("button", { name: /src\/beta\.ts/i });
    expect(alphaHeader).toHaveAttribute("aria-expanded", "true");
    expect(betaHeader).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText(/alphaNew/)).toBeVisible();

    await user.click(alphaHeader);
    expect(alphaHeader).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText(/alphaNew/)).not.toBeInTheDocument();
    expect(screen.getByText(/betaAdded/)).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Collapse all (2)" }));
    expect(betaHeader).toHaveAttribute("aria-expanded", "false");
    await user.click(screen.getByRole("button", { name: "Expand all (2)" }));
    expect(alphaHeader).toHaveAttribute("aria-expanded", "true");
    expect(betaHeader).toHaveAttribute("aria-expanded", "true");

    const wrapButton = screen.getByRole("button", { name: "Wrap" });
    expect(wrapButton).toHaveAttribute("aria-pressed", "false");
    await user.click(wrapButton);
    expect(wrapButton).toHaveAttribute("aria-pressed", "true");
    expect(container.querySelector(".diff-viewer")).toHaveClass("diff-viewer-wrap");
  });
});
