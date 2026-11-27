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
});
