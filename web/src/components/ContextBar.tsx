import type { ReactNode } from "react";
import { ChevronRightIcon, SearchIcon } from "./Icons";

interface ContextBarProps {
  readonly workspaceName: string;
  readonly sectionLabel: string;
  readonly detailLabel?: string | null;
  readonly focusMode?: boolean;
  readonly masterCollapsed?: boolean;
  readonly masterLabel?: string;
  readonly fileConflictsCount?: number;
  readonly waitingAgentsCount: number;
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
  focusMode = false,
  masterCollapsed = false,
  masterLabel,
  fileConflictsCount = 0,
  waitingAgentsCount,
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
            <span className="context-crumb-current">{detailLabel}</span>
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
            className="context-pill context-pill-ok"
            onClick={onJumpToWaitingAgents}
            title="Jump to agents waiting on your input"
          >
            <span className="live-dot" aria-hidden="true" />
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
