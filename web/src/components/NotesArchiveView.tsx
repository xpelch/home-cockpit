import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import type { CockpitClient } from "../api/client";
import { filterNotes } from "../domain/filters";
import type { ArchivedItem, AsyncState, FilePreview, Note } from "../domain/types";
import { InlineMarkdown, MarkdownPreview } from "./MarkdownPreview";
import { Tooltip } from "./Tooltip";

type NotesArchiveFilter = "all" | "notes" | "archive";

function formatNoteSlug(filename: string, date: string): string {
  if (date && filename.startsWith(`${date}-`)) {
    return filename.slice(date.length + 1);
  }
  return filename.replace(/^\d{4}-\d{2}-\d{2}-/, "");
}

function matchesArchiveQuery(item: ArchivedItem, normalizedQuery: string): boolean {
  if (normalizedQuery === "") {
    return true;
  }
  return [item.id, item.title, item.kind, item.relativePath]
    .join(" ")
    .toLowerCase()
    .includes(normalizedQuery);
}

interface NotesArchiveViewProps {
  readonly notes: readonly Note[];
  readonly archive: readonly ArchivedItem[];
  readonly client: CockpitClient;
  readonly searchQuery: string;
  readonly masterWidth?: number;
  readonly masterResizeHandle?: ReactNode;
  readonly masterCollapsed?: boolean;
  readonly onToggleMasterCollapsed?: () => void;
  readonly onSearchChange: (value: string) => void;
  readonly onOpenEditor: (targetPath: string) => void;
  readonly onRestoreItem: (kind: "ticket" | "handoff", itemId: string) => void;
}

export function NotesArchiveView({
  notes,
  archive,
  client,
  searchQuery,
  masterWidth,
  masterResizeHandle,
  masterCollapsed = false,
  onToggleMasterCollapsed,
  onSearchChange,
  onOpenEditor,
  onRestoreItem,
}: NotesArchiveViewProps): ReactNode {
  const [filterMode, setFilterMode] = useState<NotesArchiveFilter>("all");
  const filteredNotes = filterNotes(notes, searchQuery);
  const normalizedQuery = searchQuery.trim().toLowerCase();
  const filteredArchive = archive.filter((item) => matchesArchiveQuery(item, normalizedQuery));
  const [selectedNotePath, setSelectedNotePath] = useState<string | null>(null);
  const [noteState, setNoteState] = useState<AsyncState<FilePreview>>({
    status: "loading",
  });

  const activeNote =
    (selectedNotePath
      ? filteredNotes.find((note) => note.relativePath === selectedNotePath)
      : undefined) ??
    filteredNotes[0] ??
    null;

  const activeNoteRelativePath = activeNote?.relativePath ?? null;

  useEffect(() => {
    if (!activeNoteRelativePath) {
      return;
    }
    let cancelled = false;
    setNoteState({ status: "loading" });

    client
      .fetchFilePreview(activeNoteRelativePath)
      .then((preview) => {
        if (!cancelled) {
          setNoteState({ status: "success", data: preview });
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          const message = error instanceof Error ? error.message : "Failed to load note";
          setNoteState({ status: "error", message });
        }
      });

    return () => {
      cancelled = true;
    };
  }, [activeNoteRelativePath, client]);

  const splitStyle: CSSProperties | undefined = masterWidth
    ? { "--master-width": `${masterWidth}px` }
    : undefined;

  const showNotesSection = filterMode !== "archive";
  const showArchiveSection = filterMode !== "notes";

  return (
    <div
      className={
        masterCollapsed
          ? "split-workspace split-workspace-master-hidden"
          : "split-workspace"
      }
      style={masterCollapsed ? undefined : splitStyle}
    >
      {!masterCollapsed ? (
        <div className="master-pane">
          <div className="master-pane-header">
            <div className="master-pane-title-row">
              <h2 id="notes-heading" className="master-pane-title">
                Notes &amp; Archive
              </h2>
              <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                <span className="ledger-row-note" style={{ margin: 0 }}>
                  {filteredNotes.length} notes · {filteredArchive.length} archived
                </span>
                {onToggleMasterCollapsed ? (
                  <button
                    type="button"
                    aria-label="Hide notes list"
                    title="Hide list pane (])"
                    className="btn master-collapse-btn"
                    onClick={onToggleMasterCollapsed}
                  >
                    «
                  </button>
                ) : null}
              </span>
            </div>

          <input
            type="search"
            data-cockpit-search="true"
            aria-label="Filter notes and archive"
            className="input-control"
            placeholder="Filter notes and archive..."
            value={searchQuery}
            onChange={(event) => onSearchChange(event.target.value)}
          />

          <div
            className="segmented-group notes-filter-bar"
            role="group"
            aria-label="Notes and archive filter"
          >
            <button
              type="button"
              aria-pressed={filterMode === "all"}
              className={filterMode === "all" ? "btn btn-choice-active" : "btn"}
              onClick={() => setFilterMode("all")}
            >
              All ({filteredNotes.length + filteredArchive.length})
            </button>
            <button
              type="button"
              aria-pressed={filterMode === "notes"}
              className={filterMode === "notes" ? "btn btn-choice-active" : "btn"}
              onClick={() => setFilterMode("notes")}
            >
              Notes ({filteredNotes.length})
            </button>
            <button
              type="button"
              aria-pressed={filterMode === "archive"}
              className={filterMode === "archive" ? "btn btn-choice-active" : "btn"}
              onClick={() => setFilterMode("archive")}
            >
              Archive ({filteredArchive.length})
            </button>
          </div>
        </div>

        <div className="master-pane-list">
          {showNotesSection ? (
            <>
              <div className="section-heading" style={{ margin: "6px 6px 4px" }}>
                <span>Notes · notes/</span>
                <span>{filteredNotes.length}</span>
              </div>

              {filteredNotes.length === 0 ? (
                <p className="ledger-row-note" style={{ padding: "8px 10px" }}>
                  No matching notes.
                </p>
              ) : (
                filteredNotes.map((note) => {
                  const isSelected = activeNote?.relativePath === note.relativePath;
                  const slug = formatNoteSlug(note.filename, note.date);
                  return (
                    <button
                      key={note.filename}
                      type="button"
                      className={
                        isSelected ? "master-item master-item-active" : "master-item"
                      }
                      onClick={() => setSelectedNotePath(note.relativePath)}
                    >
                      <div className="master-item-top">
                        <div className="master-item-title" style={{ marginTop: 0, flex: "1 1 auto", minWidth: 0 }}>
                          {note.title}
                        </div>
                        {note.date ? <span className="note-card-date">{note.date}</span> : null}
                      </div>
                      <span className="code-chip note-slug-chip" title={note.filename}>
                        {slug}
                      </span>
                      {note.summary ? (
                        <p className="master-item-snippet">
                          <InlineMarkdown text={note.summary} />
                        </p>
                      ) : null}
                    </button>
                  );
                })
              )}
            </>
          ) : null}

          {showArchiveSection ? (
            <>
              <div
                className="section-heading"
                style={{ margin: showNotesSection ? "16px 6px 6px" : "6px 6px 6px" }}
              >
                <span>Archive (reversible)</span>
                <span>{filteredArchive.length}</span>
              </div>

              {filteredArchive.length === 0 ? (
                <p className="ledger-row-note" style={{ padding: "8px 10px" }}>
                  {archive.length === 0 ? "No archived items yet." : "No matching archived items."}
                </p>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
                  {filteredArchive.map((item) => (
                    <div key={`${item.kind}:${item.id}`} className="ledger-row archive-master-row">
                      <div style={{ minWidth: 0, flex: "1 1 140px", display: "flex", alignItems: "center", gap: "6px" }}>
                        <Tooltip content="Stored reversibly in archive/. Click Restore to move it back.">
                          <span className="stamp stamp-other">{item.kind}</span>
                        </Tooltip>
                        <span className="code-chip archive-id-chip" title={item.id}>
                          {item.id}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn btn-primary"
                        onClick={() => onRestoreItem(item.kind, item.id)}
                      >
                        Restore
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </>
          ) : null}
        </div>
        </div>
      ) : null}

      {!masterCollapsed ? masterResizeHandle : null}

      <div className="detail-pane">
        {!activeNote ? (
          <div className="detail-empty-state">
            <strong>No note selected</strong>
            <span>Select a note from notes/ on the left to read its contents here.</span>
          </div>
        ) : (
          <div>
            <div className="detail-header-card">
              <div className="detail-header-top">
                <div style={{ minWidth: 0 }}>
                  <div className="ledger-row-meta">
                    <span className="code-chip">{activeNote.relativePath}</span>
                    {activeNote.date ? (
                      <span className="ledger-row-note" style={{ margin: 0 }}>
                        {activeNote.date}
                      </span>
                    ) : null}
                  </div>
                  <h3 className="detail-title">{activeNote.title}</h3>
                </div>
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => onOpenEditor(activeNote.relativePath)}
                >
                  Open in VS Code
                </button>
              </div>
            </div>

            {noteState.status === "loading" ? (
              <p className="ledger-row-note">Loading note preview...</p>
            ) : noteState.status === "error" ? (
              <p className="ledger-row-note" style={{ color: "var(--hold)" }}>
                {noteState.message}
              </p>
            ) : (
              <MarkdownPreview
                content={noteState.data.content}
                stripLeadingHeading={activeNote.title}
              />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
