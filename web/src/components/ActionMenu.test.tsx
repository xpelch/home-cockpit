import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ActionMenu } from "./ActionMenu";

describe("ActionMenu", () => {
  it("renders null when given no items", () => {
    const { container } = render(<ActionMenu items={[]} />);
    expect(container.firstChild).toBeNull();
  });

  it("opens menu, runs onSelect on item click, and closes on click outside or Escape", async () => {
    const user = userEvent.setup();
    const onRun = vi.fn();
    const onOutside = vi.fn();

    render(
      <div>
        <button type="button" onClick={onOutside}>
          Outside
        </button>
        <ActionMenu
          label="Actions"
          items={[
            { id: "run", label: "Open Terminal", onSelect: onRun },
            { id: "disabled", label: "Busy", disabled: true, onSelect: vi.fn() },
            { id: "link", label: "Open PR", href: "https://example.com/pr/1" },
          ]}
        />
      </div>,
    );

    const trigger = screen.getByRole("button", { name: "Actions" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    await user.click(trigger);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    const menu = screen.getByRole("menu", { name: "Actions" });
    expect(menu.parentElement).toBe(document.body);
    expect(screen.getByRole("menuitem", { name: "Busy" })).toBeDisabled();
    expect(screen.getByRole("menuitem", { name: "Open PR" })).toHaveAttribute(
      "href",
      "https://example.com/pr/1",
    );

    await user.click(screen.getByRole("menuitem", { name: "Open Terminal" }));
    expect(onRun).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    await user.click(trigger);
    expect(screen.getByRole("menu", { name: "Actions" })).toBeVisible();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    await user.click(trigger);
    fireEvent.pointerDown(screen.getByRole("button", { name: "Outside" }));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});
