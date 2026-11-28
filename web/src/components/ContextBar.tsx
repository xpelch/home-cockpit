import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronRightIcon, SearchIcon } from "./Icons";

export interface BreadcrumbSwitchOption {
  readonly id: string;
  readonly label: string;
  readonly secondary?: string;
  readonly badge?: string;
  readonly badgeTone?: "ok" | "new" | "hold" | "other";
  readonly active?: boolean;
  readonly indented?: boolean;
  readonly onSelect: () => void;
}

interface ContextBarProps {
  readonly workspaceName: string;
  readonly sectionLabel: string;
  readonly detailLabel?: string | null;
  readonly detailSwitcherOptions?: readonly BreadcrumbSwitchOption[];
  readonly focusMode?: boolean;
  readonly masterCollapsed?: boolean;
  readonly masterLabel?: string;
  readonly fileConflictsCount?: number;
  readonly waitingAgentsCount: number;
  readonly freshWaitingAgentsCount?: number;
  readonly runningAgentsCount: number;
  readonly expiringCacheCount: number;
  readonly onGoHome: () => void;
  readonly onClearDetail?: () => void;
  readonly onToggleFocusMode?: () => void;
  readonly onToggleMasterCollapsed?: () => void;
  readonly onJumpToConflicts?: () => void;
  readonly onJumpToWaitingAgents: () => void;
  readonly onJumpToActiveAgents: () => void;
  readonly onJumpToExpiringAgents: () => void;
  readonly onOpenCommandPalette: () => void;
}

export function ContextBar({
  workspaceName,
  sectionLabel,
  detailLabel,
  detailSwitcherOptions,
  focusMode = false,
  masterCollapsed = false,
  masterLabel,
  fileConflictsCount = 0,
  waitingAgentsCount,
  freshWaitingAgentsCount,
  runningAgentsCount,
  expiringCacheCount,
  onGoHome,
  onClearDetail,
  onToggleFocusMode,
  onToggleMasterCollapsed,
  onJumpToConflicts,
  onJumpToWaitingAgents,
  onJumpToActiveAgents,
  onJumpToExpiringAgents,
  onOpenCommandPalette,
}: ContextBarProps): ReactNode {
  const [switcherOpen, setSwitcherOpen] = useState<boolean>(false);
  const [switcherQuery, setSwitcherQuery] = useState<string>("");
  const switcherRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setSwitcherOpen(false);
    setSwitcherQuery("");
  }, [detailLabel, sectionLabel]);

  useEffect(() => {
    if (!switcherOpen) {
      return;
    }
    const handleOutsideMouseDown = (event: MouseEvent): void => {
      if (
        switcherRef.current &&
        event.target instanceof Node &&
        !switcherRef.current.contains(event.target)
      ) {
        setSwitcherOpen(false);
      }
    };
    const handleEscape = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        setSwitcherOpen(false);
      }
    };
    window.addEventListener("mousedown", handleOutsideMouseDown);
    window.addEventListener("keydown", handleEscape);
    return () => {
      window.removeEventListener("mousedown", handleOutsideMouseDown);
      window.removeEventListener("keydown", handleEscape);
    };
  }, [switcherOpen]);

  const canSwitchDetail = Boolean(
    detailLabel && detailSwitcherOptions && detailSwitcherOptions.length > 1,
  );
  const normalizedSwitcherQuery = switcherQuery.trim().toLowerCase();
  const visibleSwitcherOptions = (detailSwitcherOptions ?? []).filter((option) => {
    if (normalizedSwitcherQuery === "") {
      return true;
    }
    return (
      option.label.toLowerCase().includes(normalizedSwitcherQuery) ||
      (option.secondary?.toLowerCase().includes(normalizedSwitcherQuery) ?? false)
    );
  });

  const effectiveFreshWaiting = freshWaitingAgentsCount ?? waitingAgentsCount;
  const hasFreshWaiting = effectiveFreshWaiting > 0;

  return (
    <header className="context-bar">
      <nav className="context-breadcrumbs" aria-label="Breadcrumb">
        {focusMode && onToggleFocusMode ? (
          <button
            type="button"
            className="btn context-focus-btn"
            onClick={onToggleFocusMode}
            title="Show sidebar navigation (f)"
          >
            Show sidebar
          </button>
        ) : null}
        {masterCollapsed && onToggleMasterCollapsed ? (
          <button
            type="button"
            className="btn context-focus-btn"
            onClick={onToggleMasterCollapsed}
            title="Show list pane (])"
          >
            Show {masterLabel ?? "list"}
          </button>
        ) : null}
        <button
          type="button"
          className="context-crumb-btn"
          onClick={onGoHome}
          title="Return to Needs You inbox"
        >
          {workspaceName}
        </button>

        <ChevronRightIcon />

        {detailLabel && onClearDetail ? (
          <button
            type="button"
            className="context-crumb-btn"
            onClick={onClearDetail}
          >
            {sectionLabel}
          </button>
        ) : (
          <span className="context-crumb-current">{sectionLabel}</span>
        )}

        {detailLabel ? (
          <>
            <ChevronRightIcon />
            {canSwitchDetail ? (
              <div className="context-switcher-wrap" ref={switcherRef}>
                <button
                  type="button"
                  className="context-crumb-switcher"
                  aria-haspopup="listbox"
                  aria-expanded={switcherOpen}
                  title={`Switch ${sectionLabel.toLowerCase()} target`}
                  onClick={() => setSwitcherOpen((current) => !current)}
                >
                  <span className="context-crumb-current">{detailLabel}</span>
                  <span className="context-crumb-caret" aria-hidden="true">
                    ▾
                  </span>
                </button>
                {switcherOpen ? (
                  <div
                    className="context-switcher-menu"
                    role="listbox"
                    aria-label={`Switch ${sectionLabel}`}
                  >
                    {(detailSwitcherOptions?.length ?? 0) > 8 ? (
                      <input
                        type="search"
                        autoFocus
                        aria-label={`Filter ${sectionLabel}`}
                        className="input-control context-switcher-filter"
                        placeholder="Filter..."
                        value={switcherQuery}
                        onChange={(event) => setSwitcherQuery(event.target.value)}
                      />
                    ) : null}
                    <div className="context-switcher-list">
                      {visibleSwitcherOptions.length === 0 ? (
                        <p className="ledger-row-note" style={{ padding: "8px 10px", margin: 0 }}>
                          No matches.
                        </p>
                      ) : (
                        visibleSwitcherOptions.map((option) => (
                          <button
                            key={option.id}
                            type="button"
                            role="option"
                            aria-selected={Boolean(option.active)}
                            className={[
                              "context-switcher-option",
                              option.active ? "context-switcher-option-active" : "",
                              option.indented ? "context-switcher-option-indented" : "",
                            ]
                              .filter(Boolean)
                              .join(" ")}
                            onClick={() => {
                              setSwitcherOpen(false);
                              setSwitcherQuery("");
                              option.onSelect();
                            }}
                          >
                            <span className="context-switcher-option-text">
                              <span className="context-switcher-option-label">{option.label}</span>
                              {option.secondary ? (
                                <span className="context-switcher-option-sub">
                                  {option.secondary}
                                </span>
                              ) : null}
                            </span>
                            {option.badge ? (
                              <span
                                className={`stamp stamp-${option.badgeTone ?? "other"}`}
                                style={{ flexShrink: 0 }}
                              >
                                {option.badge}
                              </span>
                            ) : null}
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                ) : null}
              </div>
            ) : (
              <span className="context-crumb-current">{detailLabel}</span>
            )}
          </>
        ) : null}
      </nav>

      <div className="context-bar-right">
        {fileConflictsCount > 0 && onJumpToConflicts ? (
          <button
            type="button"
            className="context-pill context-pill-danger"
            onClick={onJumpToConflicts}
            title="Same file modified across multiple worktrees"
          >
            {fileConflictsCount} conflict{fileConflictsCount === 1 ? "" : "s"}
          </button>
        ) : null}

        {waitingAgentsCount > 0 ? (
          <button
            type="button"
            className={
              hasFreshWaiting ? "context-pill context-pill-ok" : "context-pill context-pill-muted"
            }
            onClick={onJumpToWaitingAgents}
            title={
              hasFreshWaiting
                ? "Jump to agents waiting on your input"
                : "All waiting sessions have been idle for over 24h — click to review or mute"
            }
          >
            {hasFreshWaiting ? <span className="live-dot" aria-hidden="true" /> : null}
            {waitingAgentsCount} waiting on you
          </button>
        ) : null}

        {runningAgentsCount > 0 ? (
          <button
            type="button"
            className="context-pill context-pill-warn"
            onClick={onJumpToActiveAgents}
            title="Jump to actively running agents"
          >
            <span className="live-dot" aria-hidden="true" />
            {runningAgentsCount} running
          </button>
        ) : null}

        {expiringCacheCount > 0 ? (
          <button
            type="button"
            className="context-pill context-pill-warn"
            onClick={onJumpToExpiringAgents}
            title="Prompt cache expiring in under 5 minutes"
          >
            {expiringCacheCount} cache expiring
          </button>
        ) : null}

        <button
          type="button"
          className="btn context-search-trigger"
          onClick={onOpenCommandPalette}
          aria-label="Open command palette"
        >
          <SearchIcon />
          <span>Search</span>
          <kbd className="palette-shortcut">Ctrl+K</kbd>
        </button>
      </div>
    </header>
  );
}
