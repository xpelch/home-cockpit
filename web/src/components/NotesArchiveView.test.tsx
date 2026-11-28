import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { CockpitClient } from "../api/client";
import type { ArchivedItem, Note } from "../domain/types";
import { NotesArchiveView } from "./NotesArchiveView";

function createTestClient(): CockpitClient {
  const unexpectedCall = async (): Promise<never> => {
    throw new Error("Unexpected client call");
  };
  return {
    fetchSnapshot: unexpectedCall,
    fetchRadar: unexpectedCall,
    fetchSessionTimeline: unexpectedCall,
    fetchTelemetry: unexpectedCall,
    fetchSweepSessions: unexpectedCall,
    fetchFilePreview: vi.fn().mockResolvedValue({
      path: "notes/2026-11-27-home-cockpit-ui-ideas.md",
      content: "# Home Cockpit UI Ideas\n\n## Section A\n\nDetails with `inlineCode`.",
      truncated: false,
    }),
    fetchGitInspect: unexpectedCall,
    fetchFileDiff: unexpectedCall,
    fetchCommitDetails: unexpectedCall,
    fetchPRDetails: unexpectedCall,
    openInEditor: vi.fn(),
    openInTerminal: vi.fn(),
    compactSession: unexpectedCall,
    steerSession: unexpectedCall,
    setAutoCompact: unexpectedCall,
    gitFetch: unexpectedCall,
    spawnLane: unexpectedCall,
    archiveItem: unexpectedCall,
    restoreItem: unexpectedCall,
    removeWorktree: unexpectedCall,
    runSweep: unexpectedCall,
    saveDecision: unexpectedCall,
    saveNote: unexpectedCall,
    switchWorkspace: unexpectedCall,
    pickWorkspaceFolder: unexpectedCall,
  };
}

describe("NotesArchiveView", () => {
  it("supports All/Notes/Archive filter, compact note cards, and removes duplicate H1 in preview", async () => {
    const user = userEvent.setup();
    const notes: readonly Note[] = [
      {
        filename: "2026-11-27-home-cockpit-ui-ideas.md",
        relativePath: "notes/2026-11-27-home-cockpit-ui-ideas.md",
        title: "Home Cockpit UI Ideas",
        date: "2026-11-27",
        summary: "Explore `Option 2` bento view",
        updatedAt: "2026-11-27T12:00:00Z",
      },
    ];
    const archive: readonly ArchivedItem[] = [
      {
        kind: "ticket",
        id: "glace-vive-201",
        title: "Old ticket",
        relativePath: "tickets/archive/glace-vive-201",
        updatedAt: "2026-11-20T12:00:00Z",
      },
    ];

    render(
      <NotesArchiveView
        notes={notes}
        archive={archive}
        client={createTestClient()}
        searchQuery=""
        onSearchChange={vi.fn()}
        onOpenEditor={vi.fn()}
        onRestoreItem={vi.fn()}
      />,
    );

    const slugChip = screen.getByTitle("2026-11-27-home-cockpit-ui-ideas.md");
    expect(slugChip).toHaveTextContent("home-cockpit-ui-ideas.md");
    expect(screen.getByText("Option 2").tagName).toBe("CODE");

    expect(await screen.findByRole("heading", { level: 2, name: "Section A" })).toBeVisible();
    const markdownRoot = document.querySelector<HTMLElement>(".markdown-preview");
    expect(markdownRoot).not.toBeNull();
    if (markdownRoot) {
      expect(within(markdownRoot).queryByRole("heading", { level: 1 })).not.toBeInTheDocument();
    }

    const filterGroup = screen.getByRole("group", { name: "Notes and archive filter" });
    await user.click(within(filterGroup).getByRole("button", { name: "Archive (1)" }));
    expect(screen.queryByText("Notes · notes/")).not.toBeInTheDocument();
    expect(screen.getByText("glace-vive-201")).toBeVisible();

    await user.click(within(filterGroup).getByRole("button", { name: "Notes (1)" }));
    expect(screen.queryByText("Archive (reversible)")).not.toBeInTheDocument();
    expect(screen.getByText("Notes · notes/")).toBeVisible();

    await user.click(within(filterGroup).getByRole("button", { name: "All (2)" }));
    expect(screen.getByText("Notes · notes/")).toBeVisible();
    expect(screen.getByText("Archive (reversible)")).toBeVisible();
  });
});
