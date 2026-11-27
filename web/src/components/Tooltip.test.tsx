import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Tooltip } from "./Tooltip";

describe("Tooltip", () => {
  it("opens on hover after delay and closes on mouse leave", async () => {
    const user = userEvent.setup();
    render(
      <Tooltip content="Working tree is clean" delayMs={0}>
        <span className="stamp stamp-ok">Clean</span>
      </Tooltip>,
    );

    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();

    const badge = screen.getByText("Clean");
    await user.hover(badge);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      "Working tree is clean",
    );

    await user.unhover(badge);
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });

  it("opens immediately on focus and closes on Escape", () => {
    render(
      <Tooltip content="5 uncommitted changes" delayMs={250}>
        <button type="button">5 dirty</button>
      </Tooltip>,
    );

    const trigger = screen.getByRole("button", { name: "5 dirty" });
    fireEvent.focus(trigger);
    expect(screen.getByRole("tooltip")).toHaveTextContent("5 uncommitted changes");

    fireEvent.keyDown(window, { key: "Escape" });
    expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
  });
});
