import { useEffect, useState, type ReactNode } from "react";

export interface PaletteItem {
  readonly id: string;
  readonly category: "Action" | "Agent" | "Ticket" | "Repo" | "Note" | "Workspace";
  readonly title: string;
  readonly subtitle?: string;
  readonly keywords?: string;
  readonly shortcut?: string;
  readonly onSelect: () => void;
}

interface CommandPaletteProps {
  readonly isOpen: boolean;
  readonly items: readonly PaletteItem[];
  readonly onClose: () => void;
}

export function CommandPalette({
  isOpen,
  items,
  onClose,
}: CommandPaletteProps): ReactNode {
  const [query, setQuery] = useState<string>("");
  const [highlightedIndex, setHighlightedIndex] = useState<number>(0);

  useEffect(() => {
    if (isOpen) {
      setQuery("");
      setHighlightedIndex(0);
    }
  }, [isOpen]);

  if (!isOpen) {
    return null;
  }

  const trimmed = query.trim().toLowerCase();
  const terms = trimmed.split(/\s+/).filter((term) => term !== "");
  const matches =
    terms.length === 0
      ? items.slice(0, 24)
      : items
          .filter((item) => {
            const haystack = [
              item.category,
              item.title,
              item.subtitle ?? "",
              item.keywords ?? "",
            ]
              .join(" ")
              .toLowerCase();
            return terms.every((term) => haystack.includes(term));
          })
          .slice(0, 24);

  const safeIndex =
    matches.length === 0 ? 0 : Math.min(highlightedIndex, matches.length - 1);

  const runSelection = (item: PaletteItem | undefined): void => {
    if (!item) {
      return;
    }
    onClose();
    item.onSelect();
  };

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        className="modal-card palette-modal"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
      >
        <div className="palette-input-wrap">
          <input
            type="search"
            aria-label="Command search"
            className="input-control palette-input"
            placeholder="Jump to agent, ticket, repo, note, or action..."
            value={query}
            autoFocus
            onChange={(event) => {
              setQuery(event.target.value);
              setHighlightedIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                if (matches.length > 0) {
                  setHighlightedIndex((current) => (current + 1) % matches.length);
                }
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                if (matches.length > 0) {
                  setHighlightedIndex(
                    (current) => (current - 1 + matches.length) % matches.length,
                  );
                }
              } else if (event.key === "Enter") {
                event.preventDefault();
                runSelection(matches[safeIndex]);
              } else if (event.key === "Escape") {
                event.preventDefault();
                onClose();
              }
            }}
          />
          <kbd className="palette-esc">Esc</kbd>
        </div>

        <div className="palette-list" role="listbox" aria-label="Command results">
          {matches.length === 0 ? (
            <p className="ledger-row-note" style={{ padding: "12px 14px", margin: 0 }}>
              No matching commands, agents, or tickets.
            </p>
          ) : (
            matches.map((item, index) => {
              const isSelected = index === safeIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="option"
                  aria-selected={isSelected}
                  className={isSelected ? "palette-item palette-item-active" : "palette-item"}
                  onMouseEnter={() => setHighlightedIndex(index)}
                  onClick={() => runSelection(item)}
                >
                  <div className="palette-item-left">
                    <span className="code-chip">{item.category}</span>
                    <span className="palette-item-title">{item.title}</span>
                    {item.subtitle ? (
                      <span className="palette-item-sub">{item.subtitle}</span>
                    ) : null}
                  </div>
                  {item.shortcut ? <kbd className="palette-shortcut">{item.shortcut}</kbd> : null}
                </button>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}
