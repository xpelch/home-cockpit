import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { CommandPalette, type PaletteItem } from "./CommandPalette";

describe("CommandPalette", () => {
  it("filters across items and executes keyboard selection on Enter", async () => {
    const user = userEvent.setup();
    const onNewLane = vi.fn();
    const onOpenTicket = vi.fn();
    const onClose = vi.fn();
    const items: readonly PaletteItem[] = [
      { id: "act-lane", category: "Action", title: "Spawn New Lane", shortcut: "n", onSelect: onNewLane },
      { id: "tkt-42", category: "Ticket", title: "Fix auth token refresh", subtitle: "api · Review", onSelect: onOpenTicket },
    ];

    render(<CommandPalette isOpen items={items} onClose={onClose} />);

    const input = screen.getByRole("searchbox", { name: "Command search" });
    await user.type(input, "auth");

    expect(screen.queryByText("Spawn New Lane")).not.toBeInTheDocument();
    expect(screen.getByText("Fix auth token refresh")).toBeVisible();

    await user.keyboard("{Enter}");
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpenTicket).toHaveBeenCalledTimes(1);
  });
});
