import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import type { CockpitClient } from "../api/client";
import { filterNotes } from "../domain/filters";
import type { ArchivedItem, AsyncState, FilePreview, Note } from "../domain/types";
import { MarkdownPreview } from "./MarkdownPreview";
import { Tooltip } from "./Tooltip";

interface NotesArchiveViewProps {
  readonly notes: readonly Note[];
  readonly archive: readonly ArchivedItem[];
  readonly client: CockpitClient;
  readonly searchQuery: string;
  readonly masterWidth?: number;
  readonly masterResizeHandle?: ReactNode;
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
  onSearchChange,
  onOpenEditor,
  onRestoreItem,
}: NotesArchiveViewProps): ReactNode {
  const filteredNotes = filterNotes(notes, searchQuery);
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

  return (
    <div className="split-workspace" style={splitStyle}>
      <div className="master-pane">
        <div className="master-pane-header">
          <div className="master-pane-title-row">
            <h2 id="notes-heading" className="master-pane-title">
              Notes &amp; Archive
            </h2>
            <span className="ledger-row-note" style={{ margin: 0 }}>
              {filteredNotes.length} notes · {archive.length} archived
            </span>
          </div>

          <input
            type="search"
            data-cockpit-search="true"
            aria-label="Filter notes"
            className="input-control"
            placeholder="Filter notes..."
            value={searchQuery}
            onChange={(event) => onSearchChange(event.target.value)}
          />
        </div>

        <div className="master-pane-list">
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
                    <span className="code-chip">{note.filename}</span>
                    <span>{note.date}</span>
                  </div>
                  <div className="master-item-title">{note.title}</div>
                  {note.summary ? (
                    <p className="master-item-snippet">{note.summary}</p>
                  ) : null}
                </button>
              );
            })
          )}

          <div className="section-heading" style={{ margin: "16px 6px 6px" }}>
            <span>Archive (reversible)</span>
            <span>{archive.length}</span>
          </div>

          {archive.length === 0 ? (
            <p className="ledger-row-note" style={{ padding: "8px 10px" }}>
              No archived items yet.
            </p>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: "6px" }}>
              {archive.map((item) => (
                <div key={`${item.kind}:${item.id}`} className="ledger-row" style={{ padding: "8px 10px" }}>
                  <div style={{ minWidth: 0, flex: "1 1 160px" }}>
                    <div className="master-item-top">
                      <Tooltip content="Stored reversibly in archive/. Click Restore to move it back.">
                        <span className="stamp stamp-other">{item.kind}</span>
                      </Tooltip>
                      <span className="code-chip">{item.id}</span>
                    </div>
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
        </div>
      </div>

      {masterResizeHandle}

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
              <MarkdownPreview content={noteState.data.content} />
            )}
          </div>
        )}
      </div>
    </div>
  );
}
