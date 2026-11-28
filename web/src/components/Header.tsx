import { useState, type ReactNode } from "react";
import type { TriagePartition } from "../domain/triage";
import type { ActiveTab, RadarSnapshot, Snapshot } from "../domain/types";
import { ActionMenu, type ActionMenuItem } from "./ActionMenu";
import {
  ArchiveIcon,
  ChartIcon,
  GitBranchIcon,
  InboxIcon,
  PlusIcon,
  RadarIcon,
  RefreshIcon,
  SlidersIcon,
  SweepIcon,
  TicketIcon,
} from "./Icons";
import { Tooltip } from "./Tooltip";

export type { ActiveTab } from "../domain/types";
export type ColorTheme = "light" | "dark";

interface HeaderProps {
  readonly snapshot: Snapshot;
  readonly partition: TriagePartition;
  readonly radar: RadarSnapshot | null;
  readonly activeTab: ActiveTab;
  readonly theme: ColorTheme;
  readonly collapsed?: boolean;
  readonly alertsEnabled?: boolean;
  readonly waitingAgentsCount?: number;
  readonly freshWaitingAgentsCount?: number;
  readonly isRefreshing: boolean;
  readonly isLiveConnected?: boolean;
  readonly onSelectTab: (tab: ActiveTab) => void;
  readonly onToggleTheme: () => void;
  readonly onToggleCollapse?: () => void;
  readonly onToggleAlerts?: () => void;
  readonly onRefresh: () => void;
  readonly onSwitchWorkspace: (path: string) => void;
  readonly onPickWorkspace?: () => Promise<boolean>;
  readonly onOpenNewLane?: () => void;
  readonly onOpenDailyDigest?: () => void;
  readonly onToggleFocusMode?: () => void;
  readonly onToggleShortcutsHelp?: () => void;
}

export function Header({
  snapshot,
  partition,
  radar,
  activeTab,
  theme,
  collapsed = false,
  alertsEnabled = false,
  waitingAgentsCount = 0,
  freshWaitingAgentsCount = 0,
  isRefreshing,
  isLiveConnected = false,
  onSelectTab,
  onToggleTheme,
  onToggleCollapse,
  onToggleAlerts,
  onRefresh,
  onSwitchWorkspace,
  onPickWorkspace,
  onOpenNewLane,
  onOpenDailyDigest,
  onToggleFocusMode,
  onToggleShortcutsHelp,
}: HeaderProps): ReactNode {
  const [showCustomPath, setShowCustomPath] = useState<boolean>(false);
  const [customPath, setCustomPath] = useState<string>("");
  const [isPickingFolder, setIsPickingFolder] = useState<boolean>(false);

  const handleOpenClick = async (): Promise<void> => {
    if (showCustomPath) {
      setShowCustomPath(false);
      return;
    }
    if (!onPickWorkspace) {
      setShowCustomPath(true);
      return;
    }
    setIsPickingFolder(true);
    try {
      const handled = await onPickWorkspace();
      if (!handled) {
        setShowCustomPath(true);
      }
    } finally {
      setIsPickingFolder(false);
    }
  };

  const worktreeCount = snapshot.repos.reduce(
    (sum, repo) => sum + repo.worktrees.length,
    0,
  );
  const openPrCount = snapshot.repos.reduce(
    (sum, repo) => sum + repo.openPrs,
    0,
  );
  const needsYouBadgeCount = partition.needsYouCount + freshWaitingAgentsCount;
  const workspaceSessions = radar
    ? radar.sessions.filter((session) => session.belongsToWorkspace)
    : [];

  const settingsMenuItems: ActionMenuItem[] = [
    {
      id: "theme",
      label: theme === "light" ? "Dark theme" : "Light theme",
      onSelect: onToggleTheme,
    },
  ];
  if (onToggleAlerts) {
    settingsMenuItems.push({
      id: "alerts",
      label: alertsEnabled ? "Desktop alerts: On" : "Desktop alerts: Off",
      active: alertsEnabled,
      onSelect: onToggleAlerts,
    });
  }
  if (onOpenDailyDigest) {
    settingsMenuItems.push({
      id: "digest",
      label: "Daily digest (d)",
      onSelect: onOpenDailyDigest,
    });
  }
  if (onToggleFocusMode) {
    settingsMenuItems.push({
      id: "focus",
      label: "Focus mode (f)",
      onSelect: onToggleFocusMode,
    });
  }
  if (onToggleShortcutsHelp) {
    settingsMenuItems.push({
      id: "shortcuts",
      label: "Keyboard shortcuts (?)",
      onSelect: onToggleShortcutsHelp,
    });
  }

  if (collapsed) {
    const railItems: readonly {
      readonly tab: ActiveTab;
      readonly label: string;
      readonly shortcut: string;
      readonly icon: ReactNode;
      readonly badgeCount?: number;
      readonly badgeTone?: "alert" | "ok" | "neutral";
    }[] = [
      {
        tab: "needs-you",
        label: "Needs You",
        shortcut: "1",
        icon: <InboxIcon />,
        badgeCount: needsYouBadgeCount,
        badgeTone: needsYouBadgeCount > 0 ? "alert" : "neutral",
      },
      {
        tab: "radar",
        label: "Agents",
        shortcut: "2",
        icon: <RadarIcon />,
        badgeCount: workspaceSessions.length,
        badgeTone: waitingAgentsCount > 0 ? "ok" : "neutral",
      },
      {
        tab: "tickets",
        label: "All Tickets",
        shortcut: "3",
        icon: <TicketIcon />,
        badgeCount: snapshot.tickets.length,
      },
      {
        tab: "repos",
        label: "Repos & Worktrees",
        shortcut: "4",
        icon: <GitBranchIcon />,
        badgeCount: snapshot.repos.length,
      },
      {
        tab: "telemetry",
        label: "Telemetry & Cost",
        shortcut: "5",
        icon: <ChartIcon />,
      },
      {
        tab: "sweep",
        label: "Sweep",
        shortcut: "6",
        icon: <SweepIcon />,
        badgeCount: partition.sweepCount,
      },
      {
        tab: "archive",
        label: "Notes & Archive",
        shortcut: "7",
        icon: <ArchiveIcon />,
        badgeCount: snapshot.notes.length + snapshot.archive.length,
      },
    ];

    return (
      <aside className="sidebar-rail sidebar-rail-collapsed" aria-label="Cockpit navigation">
        {onToggleCollapse ? (
          <Tooltip content="Expand sidebar ([)">
            <button
              type="button"
              aria-label="Expand sidebar"
              className="btn sidebar-icon-btn"
              onClick={onToggleCollapse}
            >
              »
            </button>
          </Tooltip>
        ) : null}

        {onOpenNewLane ? (
          <Tooltip content="New Lane (n)">
            <button
              type="button"
              aria-label="+ New Lane"
              className="btn btn-primary sidebar-icon-btn"
              onClick={onOpenNewLane}
            >
              <PlusIcon />
            </button>
          </Tooltip>
        ) : null}

        <nav className="sidebar-rail-nav" role="tablist" aria-label="Cockpit views">
          {railItems.map((item) => (
            <Tooltip
              key={item.tab}
              content={`${item.label}${item.badgeCount ? ` (${item.badgeCount})` : ""} · ${item.shortcut}`}
            >
              <button
                type="button"
                role="tab"
                aria-label={item.label}
                aria-selected={activeTab === item.tab}
                className="sidebar-rail-item"
                onClick={() => onSelectTab(item.tab)}
              >
                {item.icon}
                {item.badgeCount && item.badgeCount > 0 ? (
                  <span
                    className={
                      item.badgeTone === "alert"
                        ? "sidebar-rail-badge sidebar-rail-badge-alert"
                        : item.badgeTone === "ok"
                          ? "sidebar-rail-badge sidebar-rail-badge-ok"
                          : "sidebar-rail-badge"
                    }
                  >
                    {item.badgeCount > 99 ? "99+" : item.badgeCount}
                  </span>
                ) : null}
              </button>
            </Tooltip>
          ))}
        </nav>

        <div className="sidebar-rail-footer">
          <Tooltip content="Refresh snapshot (r)">
            <button
              type="button"
              aria-label="Refresh"
              className="btn sidebar-icon-btn"
              onClick={onRefresh}
              disabled={isRefreshing}
            >
              <RefreshIcon />
            </button>
          </Tooltip>
          <ActionMenu
            compact
            ariaLabel="Cockpit settings"
            icon={<SlidersIcon />}
            direction="up"
            align="left"
            triggerClassName="btn sidebar-icon-btn"
            items={settingsMenuItems}
          />
        </div>
      </aside>
    );
  }

  return (
    <aside className="sidebar-rail" aria-label="Cockpit navigation">
      <div className="sidebar-brand">
        <div className="sidebar-title-row">
          <h1 className="letterhead-title">{snapshot.workspace.name}</h1>
          <div style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
            <Tooltip content="Open a home-repo folder in system explorer">
              <button
                type="button"
                className="btn"
                style={{ padding: "3px 8px", fontSize: "0.74rem" }}
                disabled={isPickingFolder}
                onClick={() => void handleOpenClick()}
              >
                {isPickingFolder ? "Picking..." : showCustomPath ? "Cancel" : "Open..."}
              </button>
            </Tooltip>
            {onToggleCollapse ? (
              <Tooltip content="Collapse sidebar to icon rail ([)">
                <button
                  type="button"
                  aria-label="Collapse sidebar"
                  className="btn sidebar-collapse-btn"
                  onClick={onToggleCollapse}
                >
                  «
                </button>
              </Tooltip>
            ) : null}
          </div>
        </div>

        <div className="workspace-switcher">
          {snapshot.workspaces.length > 0 ? (
            <select
              aria-label="Workspace"
              className="input-control"
              style={{ width: "100%" }}
              value={snapshot.workspace.root}
              onChange={(event) => onSwitchWorkspace(event.target.value)}
            >
              {snapshot.workspaces.map((entry) => (
                <option key={entry.root} value={entry.root}>
                  {entry.name} ({entry.root})
                </option>
              ))}
            </select>
          ) : (
            <span className="code-chip">{snapshot.workspace.root}</span>
          )}

          {showCustomPath ? (
            <form
              style={{ display: "flex", flexDirection: "column", gap: "6px" }}
              onSubmit={(event) => {
                event.preventDefault();
                if (customPath.trim() !== "") {
                  onSwitchWorkspace(customPath.trim());
                  setShowCustomPath(false);
                  setCustomPath("");
                }
              }}
            >
              <input
                type="text"
                aria-label="Home-repo path"
                className="input-control"
                placeholder="Path to another home-repo..."
                value={customPath}
                onChange={(event) => setCustomPath(event.target.value)}
              />
              <button type="submit" className="btn btn-primary">
                Switch workspace
              </button>
            </form>
          ) : null}
        </div>
      </div>

      {onOpenNewLane ? (
        <Tooltip content="Create a ticket + isolated worktree and launch an agent (n)">
          <button
            type="button"
            aria-label="+ New Lane"
            className="btn btn-primary sidebar-cta"
            onClick={onOpenNewLane}
          >
            <PlusIcon />
            <span>New Lane</span>
          </button>
        </Tooltip>
      ) : null}

      <nav className="sidebar-nav" role="tablist" aria-label="Cockpit views">
        <div className="sidebar-group">
          <div className="sidebar-group-label">Work</div>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "needs-you"}
            className="sidebar-nav-item"
            onClick={() => onSelectTab("needs-you")}
          >
            <span className="sidebar-nav-label">
              <InboxIcon />
              <span>Needs You</span>
            </span>
            <span className="sidebar-nav-meta">
              <span
                className={
                  needsYouBadgeCount > 0
                    ? "sidebar-count sidebar-count-alert"
                    : "sidebar-count"
                }
              >
                {needsYouBadgeCount}
              </span>
              <span className="sidebar-shortcut">1</span>
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "radar"}
            className="sidebar-nav-item"
            onClick={() => onSelectTab("radar")}
          >
            <span className="sidebar-nav-label">
              <RadarIcon />
              <span>Agents</span>
            </span>
            <span className="sidebar-nav-meta">
              <span
                className={
                  waitingAgentsCount > 0
                    ? "sidebar-count sidebar-count-ok"
                    : "sidebar-count"
                }
              >
                {workspaceSessions.length}
              </span>
              <span className="sidebar-shortcut">2</span>
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "tickets"}
            className="sidebar-nav-item"
            onClick={() => onSelectTab("tickets")}
          >
            <span className="sidebar-nav-label">
              <TicketIcon />
              <span>All Tickets</span>
            </span>
            <span className="sidebar-nav-meta">
              <span className="sidebar-count">{snapshot.tickets.length}</span>
              <span className="sidebar-shortcut">3</span>
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "repos"}
            className="sidebar-nav-item"
            onClick={() => onSelectTab("repos")}
          >
            <span className="sidebar-nav-label">
              <GitBranchIcon />
              <span>Repos &amp; Worktrees</span>
            </span>
            <span className="sidebar-nav-meta">
              <span className="sidebar-count">{snapshot.repos.length}</span>
              <span className="sidebar-shortcut">4</span>
            </span>
          </button>
        </div>

        <div className="sidebar-group">
          <div className="sidebar-group-label">Insights</div>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "telemetry"}
            className="sidebar-nav-item"
            onClick={() => onSelectTab("telemetry")}
          >
            <span className="sidebar-nav-label">
              <ChartIcon />
              <span>Telemetry &amp; Cost</span>
            </span>
            <span className="sidebar-nav-meta">
              <span className="sidebar-shortcut">5</span>
            </span>
          </button>
        </div>

        <div className="sidebar-group">
          <div className="sidebar-group-label">Cleanup</div>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "sweep"}
            className="sidebar-nav-item"
            onClick={() => onSelectTab("sweep")}
          >
            <span className="sidebar-nav-label">
              <SweepIcon />
              <span>Sweep</span>
            </span>
            <span className="sidebar-nav-meta">
              <span className="sidebar-count">{partition.sweepCount}</span>
              <span className="sidebar-shortcut">6</span>
            </span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "archive"}
            className="sidebar-nav-item"
            onClick={() => onSelectTab("archive")}
          >
            <span className="sidebar-nav-label">
              <ArchiveIcon />
              <span>Notes &amp; Archive</span>
            </span>
            <span className="sidebar-nav-meta">
              <span className="sidebar-count">
                {snapshot.notes.length + snapshot.archive.length}
              </span>
              <span className="sidebar-shortcut">7</span>
            </span>
          </button>
        </div>
      </nav>

      <div className="sidebar-footer">
        <div className="sidebar-footer-summary">
          <span>
            <strong>{snapshot.repos.length}</strong> repos ·{" "}
            <strong>{worktreeCount}</strong> worktrees ·{" "}
            <strong>{openPrCount}</strong> PRs
          </span>
          {isLiveConnected ? (
            <Tooltip content="Streaming live agent updates via Server-Sent Events">
              <span className="live-pill">
                <span className="live-dot" aria-hidden="true" />
                Live
              </span>
            </Tooltip>
          ) : null}
        </div>
        <div className="sidebar-footer-grid">
          <button
            type="button"
            className="btn sidebar-footer-btn"
            onClick={onRefresh}
            disabled={isRefreshing}
          >
            <RefreshIcon />
            <span>{isRefreshing ? "Refreshing" : "Refresh"}</span>
          </button>
          <ActionMenu
            label="Settings"
            ariaLabel="Cockpit settings"
            icon={<SlidersIcon />}
            direction="up"
            align="right"
            triggerClassName="btn sidebar-footer-btn"
            items={settingsMenuItems}
          />
        </div>
      </div>
    </aside>
  );
}
