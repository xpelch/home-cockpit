import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { createCockpitClient, type CockpitClient } from "./api/client";
import { parseRadarSnapshot } from "./api/schema";
import { DetailDrawer, type DrawerSelection } from "./components/DetailDrawer";
import { Header, type ColorTheme } from "./components/Header";
import { NeedsYouView } from "./components/NeedsYouView";
import { NewLaneModal } from "./components/NewLaneModal";
import { NotesArchiveView } from "./components/NotesArchiveView";
import { RadarView } from "./components/RadarView";
import { ReposView } from "./components/ReposView";
import { ResizeHandle } from "./components/ResizeHandle";
import { SweepView } from "./components/SweepView";
import { TicketWorkspace } from "./components/TicketWorkspace";
import { TicketsView } from "./components/TicketsView";
import type { StageFilterValue } from "./domain/filters";
import { partitionSnapshot } from "./domain/triage";
import { useResizableWidth } from "./domain/useResizableWidth";
import type {
  ActiveTab,
  AgentSession,
  AsyncState,
  Handoff,
  OpenTerminalInput,
  RadarSnapshot,
  SaveDecisionInput,
  Snapshot,
  SpawnLaneInput,
  SweepItemInput,
  SweepResult,
  SweepSessionsResponse,
  Ticket,
} from "./domain/types";
import { parseUrlState, serializeUrlState } from "./domain/urlState";

interface AppProps {
  readonly client?: CockpitClient;
}

interface ToastState {
  readonly message: string;
  readonly undoAction?: () => void;
}

const themeStorageKey = "home-cockpit-theme";
const radarPollIntervalMs = 10000;

function readInitialTheme(): ColorTheme {
  try {
    const stored = window.localStorage.getItem(themeStorageKey);
    return stored === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  if (target.isContentEditable) {
    return true;
  }
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

const tabByShortcutKey: Readonly<Record<string, ActiveTab>> = {
  "1": "needs-you",
  "2": "radar",
  "3": "sweep",
  "4": "tickets",
  "5": "repos",
  "6": "archive",
};

export function App({ client: injectedClient }: AppProps): ReactNode {
  const [initialUrlState] = useState(() => parseUrlState(window.location.search));
  const [client] = useState<CockpitClient>(() => injectedClient ?? createCockpitClient());
  const [snapshotState, setSnapshotState] = useState<AsyncState<Snapshot>>({
    status: "loading",
  });
  const [radar, setRadar] = useState<RadarSnapshot | null>(null);
  const [sweepSessions, setSweepSessions] = useState<SweepSessionsResponse | null>(null);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [fetchingRepo, setFetchingRepo] = useState<string | null>(null);
  const [isSweeping, setIsSweeping] = useState<boolean>(false);
  const [lastSweepResult, setLastSweepResult] = useState<SweepResult | null>(null);
  const [activeTab, setActiveTab] = useState<ActiveTab>(initialUrlState.activeTab);
  const [theme, setTheme] = useState<ColorTheme>(readInitialTheme);
  const [ticketQuery, setTicketQuery] = useState<string>(initialUrlState.ticketQuery);
  const [repoFilter, setRepoFilter] = useState<string>(initialUrlState.repoFilter);
  const [stageFilter, setStageFilter] = useState<StageFilterValue>(initialUrlState.stageFilter);
  const [hideMerged, setHideMerged] = useState<boolean>(initialUrlState.hideMerged);
  const [notesQuery, setNotesQuery] = useState<string>(initialUrlState.notesQuery);
  const [drawerSelection, setDrawerSelection] = useState<DrawerSelection | null>(null);
  const [selectedTicketKey, setSelectedTicketKey] = useState<string | null>(
    initialUrlState.selectedTicketKey,
  );
  const [showNewLaneModal, setShowNewLaneModal] = useState<boolean>(false);
  const [isSpawningLane, setIsSpawningLane] = useState<boolean>(false);
  const [spawnLaneError, setSpawnLaneError] = useState<string | null>(null);
  const [compactingSessionId, setCompactingSessionId] = useState<string | null>(null);
  const [isLiveConnected, setIsLiveConnected] = useState<boolean>(false);
  const [showShortcutsHelp, setShowShortcutsHelp] = useState<boolean>(false);
  const [toast, setToast] = useState<ToastState | null>(null);
  const sidebarResize = useResizableWidth("home-cockpit-sidebar-width", 232, 180, 400);
  const masterResize = useResizableWidth("home-cockpit-master-width", 330, 220, 600);

  const showToast = useCallback((message: string, undoAction?: () => void): void => {
    setToast({ message, undoAction });
  }, []);

  useEffect(() => {
    if (!toast) {
      return;
    }
    const timer = window.setTimeout(() => setToast(null), 4500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
    try {
      window.localStorage.setItem(themeStorageKey, theme);
    } catch {
      // Ignore storage failures in restricted contexts.
    }
  }, [theme]);

  const loadRadar = useCallback(async (): Promise<void> => {
    try {
      const nextRadar = await client.fetchRadar();
      setRadar(nextRadar);
    } catch {
      // Keep prior radar snapshot if background poll fails transiently.
    }
  }, [client]);

  const loadSweepSessions = useCallback(async (): Promise<void> => {
    try {
      const nextSessions = await client.fetchSweepSessions();
      setSweepSessions(nextSessions);
    } catch {
      // Keep prior sweep sessions list on transient error.
    }
  }, [client]);

  const loadSnapshot = useCallback(
    async (refresh: boolean): Promise<void> => {
      if (refresh) {
        setIsRefreshing(true);
      }
      try {
        const snapshot = await client.fetchSnapshot(refresh);
        setSnapshotState({ status: "success", data: snapshot });
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : "Failed to load cockpit snapshot";
        setSnapshotState({ status: "error", message });
      } finally {
        setIsRefreshing(false);
      }
    },
    [client],
  );

  useEffect(() => {
    const serialized = serializeUrlState({
      activeTab,
      selectedTicketKey,
      ticketQuery,
      repoFilter,
      stageFilter,
      hideMerged,
      notesQuery,
    });
    const nextUrl = `${window.location.pathname}${serialized}${window.location.hash}`;
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextUrl !== currentUrl) {
      window.history.replaceState(null, "", nextUrl);
    }
  }, [activeTab, selectedTicketKey, ticketQuery, repoFilter, stageFilter, hideMerged, notesQuery]);

  useEffect(() => {
    const handlePopState = (): void => {
      const parsed = parseUrlState(window.location.search);
      setActiveTab(parsed.activeTab);
      setSelectedTicketKey(parsed.selectedTicketKey);
      setTicketQuery(parsed.ticketQuery);
      setRepoFilter(parsed.repoFilter);
      setStageFilter(parsed.stageFilter);
      setHideMerged(parsed.hideMerged);
      setNotesQuery(parsed.notesQuery);
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    void loadSnapshot(false).then(() => Promise.all([loadRadar(), loadSweepSessions()]));
  }, [loadSnapshot, loadRadar, loadSweepSessions]);

  useEffect(() => {
    if (injectedClient || typeof EventSource === "undefined") {
      return;
    }
    const eventSource = new EventSource("/api/events");
    const handleRadarEvent = (event: MessageEvent<string>): void => {
      try {
        const parsedRaw: unknown = JSON.parse(event.data);
        setRadar(parseRadarSnapshot(parsedRaw));
        setIsLiveConnected(true);
      } catch {
        // Ignore malformed SSE radar payload frames.
      }
    };
    eventSource.onopen = () => setIsLiveConnected(true);
    eventSource.addEventListener("radar", handleRadarEvent);
    eventSource.onerror = () => setIsLiveConnected(false);

    return () => {
      eventSource.removeEventListener("radar", handleRadarEvent);
      eventSource.close();
      setIsLiveConnected(false);
    };
  }, [injectedClient]);

  useEffect(() => {
    if (isLiveConnected) {
      return;
    }
    const timer = window.setInterval(() => {
      void loadRadar();
    }, radarPollIntervalMs);
    return () => window.clearInterval(timer);
  }, [isLiveConnected, loadRadar]);

  const handleRefreshAll = useCallback((): void => {
    void loadSnapshot(true);
    void loadRadar();
  }, [loadRadar, loadSnapshot]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape") {
        if (showShortcutsHelp) {
          event.stopPropagation();
          setShowShortcutsHelp(false);
          return;
        }
        if (showNewLaneModal) {
          event.stopPropagation();
          if (!isSpawningLane) {
            setShowNewLaneModal(false);
            setSpawnLaneError(null);
          }
          return;
        }
        if (drawerSelection) {
          event.stopPropagation();
          setDrawerSelection(null);
          return;
        }
        if (selectedTicketKey) {
          setSelectedTicketKey(null);
        }
        return;
      }

      if (event.ctrlKey || event.metaKey || event.altKey || isEditableElement(event.target)) {
        return;
      }

      const shortcutTab = tabByShortcutKey[event.key];
      if (shortcutTab) {
        event.preventDefault();
        setSelectedTicketKey(null);
        setActiveTab(shortcutTab);
        return;
      }

      if (event.key === "?") {
        event.preventDefault();
        setShowShortcutsHelp((current) => !current);
        return;
      }

      if (event.key === "n" || event.key === "N") {
        event.preventDefault();
        setSpawnLaneError(null);
        setShowNewLaneModal(true);
        return;
      }

      if (event.key === "r" || event.key === "R") {
        event.preventDefault();
        handleRefreshAll();
        return;
      }

      if (event.key === "/") {
        event.preventDefault();
        const focusSearchInput = (): boolean => {
          const input = document.querySelector<HTMLInputElement>('[data-cockpit-search="true"]');
          if (!input) {
            return false;
          }
          input.focus();
          input.select();
          return true;
        };
        if (!focusSearchInput()) {
          setSelectedTicketKey(null);
          setActiveTab("tickets");
          window.setTimeout(() => {
            focusSearchInput();
          }, 0);
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => window.removeEventListener("keydown", handleKeyDown, { capture: true });
  }, [
    drawerSelection,
    handleRefreshAll,
    isSpawningLane,
    selectedTicketKey,
    showNewLaneModal,
    showShortcutsHelp,
  ]);

  const handleSpawnLane = useCallback(
    async (input: SpawnLaneInput): Promise<void> => {
      setIsSpawningLane(true);
      setSpawnLaneError(null);
      try {
        const created = await client.spawnLane(input);
        setShowNewLaneModal(false);
        await Promise.all([loadSnapshot(false), loadRadar()]);
        setActiveTab("tickets");
        setSelectedTicketKey(created.ticketKey);
        showToast(`Spawned lane ${created.ticketKey} on ${created.branch}`);
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : "Failed to spawn lane";
        setSpawnLaneError(message);
      } finally {
        setIsSpawningLane(false);
      }
    },
    [client, loadRadar, loadSnapshot, showToast],
  );

  const handleOpenEditor = useCallback(
    async (targetPath: string): Promise<void> => {
      try {
        await client.openInEditor(targetPath);
        showToast(`Opened ${targetPath} in editor`);
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : "Editor open failed";
        showToast(message);
      }
    },
    [client, showToast],
  );

  const handleOpenTerminal = useCallback(
    async (input: OpenTerminalInput): Promise<void> => {
      try {
        await client.openInTerminal(input);
        showToast(
          input.harness && input.sessionId
            ? `Resumed ${input.harness} session in Terminal`
            : `Opened Terminal at ${input.path}`,
        );
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : "Terminal launch failed";
        showToast(message);
      }
    },
    [client, showToast],
  );

  const handleCompactSession = useCallback(
    async (session: AgentSession): Promise<void> => {
      setCompactingSessionId(session.sessionId);
      try {
        await client.compactSession({
          harness: session.harness,
          surface: session.surface,
          sessionId: session.sessionId,
          path: session.cwd || undefined,
        });
        await loadRadar();
        showToast(`Compacted ${session.harness} session ${session.shortId}`);
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : "Compact failed";
        showToast(message);
      } finally {
        setCompactingSessionId((current) =>
          current === session.sessionId ? null : current,
        );
      }
    },
    [client, loadRadar, showToast],
  );

  const handleUpdateAutoCompact = useCallback(
    async (session: AgentSession, percent: number): Promise<void> => {
      try {
        await client.setAutoCompact({
          harness: session.harness,
          percent,
          contextWindow: session.contextWindow,
          model: session.model,
        });
        await loadRadar();
        showToast(
          percent > 0
            ? `Auto-compact threshold set to ${percent}% for ${session.harness}`
            : `Auto-compact disabled for ${session.harness}`,
        );
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : "Failed to update auto-compact";
        showToast(message);
      }
    },
    [client, loadRadar, showToast],
  );

  const handleGitFetch = useCallback(
    async (repoName: string): Promise<void> => {
      setFetchingRepo(repoName);
      try {
        await client.gitFetch(repoName);
        await loadSnapshot(true);
        showToast(`Fetched ${repoName} from origin`);
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : "Git fetch failed";
        showToast(message);
      } finally {
        setFetchingRepo(null);
      }
    },
    [client, loadSnapshot, showToast],
  );

  const handleCopyText = useCallback(
    async (text: string, successLabel: string): Promise<void> => {
      try {
        await navigator.clipboard.writeText(text);
        showToast(successLabel);
      } catch {
        showToast("Clipboard unavailable");
      }
    },
    [showToast],
  );

  const handleCopyHandoff = useCallback(
    async (handoff: Handoff): Promise<void> => {
      try {
        const preview = await client.fetchFilePreview(handoff.relativePath);
        await handleCopyText(preview.content, `Copied ${handoff.filename}`);
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : "Failed to load handoff";
        showToast(message);
      }
    },
    [client, handleCopyText, showToast],
  );

  const handleCopyTicketPrompt = useCallback(
    (ticket: Ticket): void => {
      void handleCopyText(ticket.resumePrompt, `Copied resume prompt for ${ticket.key}`);
    },
    [handleCopyText],
  );

  const handleRestoreItem = useCallback(
    async (kind: "ticket" | "handoff", itemId: string): Promise<void> => {
      try {
        await client.restoreItem(kind, itemId);
        await loadSnapshot(false);
        showToast(`Restored ${itemId}`);
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : "Restore failed";
        showToast(message);
      }
    },
    [client, loadSnapshot, showToast],
  );

  const handleArchiveItem = useCallback(
    async (kind: "ticket" | "handoff", itemId: string): Promise<void> => {
      try {
        await client.archiveItem(kind, itemId);
        await loadSnapshot(false);
        showToast(`Archived ${itemId}`, () => {
          void handleRestoreItem(kind, itemId);
        });
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : "Archive failed";
        showToast(message);
      }
    },
    [client, handleRestoreItem, loadSnapshot, showToast],
  );

  const handleRemoveWorktree = useCallback(
    async (repoName: string, worktreePath: string): Promise<void> => {
      try {
        await client.removeWorktree(repoName, worktreePath);
        await loadSnapshot(false);
        showToast(`Removed clean worktree ${worktreePath}`);
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : "Remove worktree failed";
        showToast(message);
      }
    },
    [client, loadSnapshot, showToast],
  );

  const handleRunSweep = useCallback(
    async (items: readonly SweepItemInput[]): Promise<void> => {
      setIsSweeping(true);
      setLastSweepResult(null);
      try {
        const result = await client.runSweep(items);
        setLastSweepResult(result);
        await Promise.all([loadSnapshot(false), loadSweepSessions(), loadRadar()]);
        if (result.failed.length === 0) {
          showToast(`Swept ${result.succeeded.length} item(s) cleanly`);
        } else {
          showToast(
            `Swept ${result.succeeded.length} item(s), ${result.failed.length} skipped: ${result.failed[0]?.error ?? ""}`,
          );
        }
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : "Sweep failed";
        setLastSweepResult({
          succeeded: [],
          failed: [{ id: "sweep", error: message }],
        });
        showToast(message);
      } finally {
        setIsSweeping(false);
      }
    },
    [client, loadRadar, loadSnapshot, loadSweepSessions, showToast],
  );

  const handleSaveDecision = useCallback(
    async (input: SaveDecisionInput): Promise<void> => {
      try {
        const updatedGroup = await client.saveDecision(input);
        setSnapshotState((current) => {
          if (current.status !== "success") {
            return current;
          }
          const updatedDecisions = current.data.decisions.map((group) =>
            group.sourceKind === updatedGroup.sourceKind &&
            group.sourceId === updatedGroup.sourceId
              ? updatedGroup
              : group,
          );
          return {
            status: "success",
            data: { ...current.data, decisions: updatedDecisions },
          };
        });
        showToast(`Saved decision #${input.itemIndex} to ${updatedGroup.sidecarPath}`);
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : "Failed to save decision";
        showToast(message);
      }
    },
    [client, showToast],
  );

  const handleSwitchWorkspace = useCallback(
    async (path: string): Promise<void> => {
      try {
        setIsRefreshing(true);
        const switched = await client.switchWorkspace(path);
        setDrawerSelection(null);
        setSelectedTicketKey(null);
        setLastSweepResult(null);
        await Promise.all([loadSnapshot(false), loadRadar(), loadSweepSessions()]);
        showToast(`Switched to ${switched.name}`);
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : "Switch failed";
        showToast(message);
      } finally {
        setIsRefreshing(false);
      }
    },
    [client, loadRadar, loadSnapshot, loadSweepSessions, showToast],
  );

  const handlePickWorkspace = useCallback(async (): Promise<boolean> => {
    try {
      const picked = await client.pickWorkspaceFolder();
      if (!picked.cancelled && picked.path) {
        await handleSwitchWorkspace(picked.path);
      }
      return true;
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : "Folder picker unavailable";
      showToast(`${message} — enter path manually`);
      return false;
    }
  }, [client, handleSwitchWorkspace, showToast]);

  const partition = useMemo(
    () => (snapshotState.status === "success" ? partitionSnapshot(snapshotState.data) : null),
    [snapshotState],
  );

  const renderTicketWorkspace = (ticket: Ticket, embedded: boolean): ReactNode => {
    if (snapshotState.status !== "success") {
      return null;
    }
    const decisionGroup = snapshotState.data.decisions.find(
      (group) => group.sourceKind === "ticket" && group.sourceId === ticket.key,
    );
    return (
      <TicketWorkspace
        ticket={ticket}
        decisionGroup={decisionGroup}
        repos={snapshotState.data.repos}
        radar={radar}
        client={client}
        embedded={embedded}
        onBack={() => setSelectedTicketKey(null)}
        onOpenEditor={(path) => void handleOpenEditor(path)}
        onOpenTerminal={(input) => void handleOpenTerminal(input)}
        onCopyText={(text, label) => void handleCopyText(text, label)}
        onCopyTicketPrompt={handleCopyTicketPrompt}
        onArchiveTicket={(ticketKey) => {
          void handleArchiveItem("ticket", ticketKey);
          setSelectedTicketKey(null);
        }}
        onSaveDecision={(input) => void handleSaveDecision(input)}
      />
    );
  };

  if (snapshotState.status === "loading" || !partition) {
    return (
      <div className="single-pane">
        <p className="ledger-row-note">Scanning home-repo...</p>
      </div>
    );
  }

  if (snapshotState.status === "error") {
    return (
      <div className="single-pane">
        <h1 className="letterhead-title">Unable to load Home Cockpit</h1>
        <p className="ledger-row-note" style={{ color: "var(--hold)" }}>
          {snapshotState.message}
        </p>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => void loadSnapshot(false)}
        >
          Retry
        </button>
      </div>
    );
  }

  const masterResizeHandle = (
    <ResizeHandle
      label="Resize list pane"
      width={masterResize.width}
      minWidth={220}
      maxWidth={600}
      isDragging={masterResize.isDragging}
      onPointerDown={masterResize.startResize}
      onStep={masterResize.adjustBy}
      onReset={masterResize.resetWidth}
    />
  );

  return (
    <div
      className="workbench-shell"
      style={{ "--sidebar-width": `${sidebarResize.width}px` }}
    >
      <Header
        snapshot={snapshotState.data}
        partition={partition}
        radar={radar}
        activeTab={activeTab}
        theme={theme}
        isRefreshing={isRefreshing}
        isLiveConnected={isLiveConnected}
        onSelectTab={(tab) => {
          setSelectedTicketKey(null);
          setActiveTab(tab);
        }}
        onToggleTheme={() =>
          setTheme((current) => (current === "light" ? "dark" : "light"))
        }
        onRefresh={handleRefreshAll}
        onSwitchWorkspace={(path) => void handleSwitchWorkspace(path)}
        onPickWorkspace={handlePickWorkspace}
        onOpenNewLane={() => {
          setSpawnLaneError(null);
          setShowNewLaneModal(true);
        }}
        onToggleShortcutsHelp={() => setShowShortcutsHelp((current) => !current)}
      />

      <ResizeHandle
        label="Resize navigation sidebar"
        width={sidebarResize.width}
        minWidth={180}
        maxWidth={400}
        isDragging={sidebarResize.isDragging}
        onPointerDown={sidebarResize.startResize}
        onStep={sidebarResize.adjustBy}
        onReset={sidebarResize.resetWidth}
      />

      <main className="workbench-main">
        {snapshotState.data.prNotice ? (
          <div className="workbench-topbar-notice" role="status">
            PR status notice: {snapshotState.data.prNotice}
          </div>
        ) : null}

        <div className="workbench-content">
          {activeTab === "needs-you" ? (
            <NeedsYouView
              partition={partition}
              radar={radar}
              handoffs={snapshotState.data.handoffs}
              tickets={snapshotState.data.tickets}
              selectedTicketKey={selectedTicketKey}
              masterWidth={masterResize.width}
              masterResizeHandle={masterResizeHandle}
              onSelectTicket={(ticket) => setSelectedTicketKey(ticket.key)}
              onSelectHandoff={(handoff) =>
                setDrawerSelection({ kind: "handoff", handoff })
              }
              onOpenEditor={(path) => void handleOpenEditor(path)}
              onOpenTerminal={(input) => void handleOpenTerminal(input)}
              onCopyText={(text, label) => void handleCopyText(text, label)}
              onCopyHandoff={(handoff) => void handleCopyHandoff(handoff)}
              onCopyTicketPrompt={handleCopyTicketPrompt}
              onArchiveItem={(kind, itemId) => void handleArchiveItem(kind, itemId)}
              onSaveDecision={(input) => void handleSaveDecision(input)}
              onGoToSweep={() => {
                setSelectedTicketKey(null);
                setActiveTab("sweep");
              }}
              onGoToRadar={() => {
                setSelectedTicketKey(null);
                setActiveTab("radar");
              }}
              onGoToTickets={() => {
                setSelectedTicketKey(null);
                setActiveTab("tickets");
              }}
              renderTicketDetail={(ticket) => renderTicketWorkspace(ticket, false)}
            />
          ) : activeTab === "radar" ? (
            <RadarView
              radar={radar}
              client={client}
              tickets={snapshotState.data.tickets}
              repos={snapshotState.data.repos}
              masterWidth={masterResize.width}
              masterResizeHandle={masterResizeHandle}
              compactingSessionId={compactingSessionId}
              isLiveConnected={isLiveConnected}
              onCopyResume={(command) =>
                void handleCopyText(command, `Copied ${command}`)
              }
              onCopyText={(text, label) => void handleCopyText(text, label)}
              onOpenEditor={(path) => void handleOpenEditor(path)}
              onOpenTerminal={(input) => void handleOpenTerminal(input)}
              onOpenTicket={(ticketKey) => {
                setSelectedTicketKey(ticketKey);
                setActiveTab("tickets");
              }}
              onCompactSession={(session) => void handleCompactSession(session)}
              onUpdateAutoCompact={(session, percent) =>
                void handleUpdateAutoCompact(session, percent)
              }
            />
          ) : activeTab === "sweep" ? (
            <div className="single-pane">
              <SweepView
                key={snapshotState.data.workspace.root}
                partition={partition}
                sweepSessions={sweepSessions}
                isSweeping={isSweeping}
                lastSweepResult={lastSweepResult}
                onDismissResult={() => setLastSweepResult(null)}
                onRunSweep={(items) => void handleRunSweep(items)}
                onRefreshSessions={() => void loadSweepSessions()}
              />
            </div>
          ) : activeTab === "tickets" ? (
            <TicketsView
              tickets={snapshotState.data.tickets}
              radar={radar}
              repos={snapshotState.data.repos}
              searchQuery={ticketQuery}
              repoFilter={repoFilter}
              stageFilter={stageFilter}
              hideMerged={hideMerged}
              selectedTicketKey={selectedTicketKey}
              masterWidth={masterResize.width}
              masterResizeHandle={masterResizeHandle}
              onSearchChange={setTicketQuery}
              onRepoFilterChange={setRepoFilter}
              onStageFilterChange={setStageFilter}
              onHideMergedChange={setHideMerged}
              onSelectTicket={(ticket) => setSelectedTicketKey(ticket.key)}
              renderDetail={(ticket) => renderTicketWorkspace(ticket, true)}
            />
          ) : activeTab === "repos" ? (
            <ReposView
              repos={snapshotState.data.repos}
              client={client}
              fetchingRepo={fetchingRepo}
              masterWidth={masterResize.width}
              masterResizeHandle={masterResizeHandle}
              onOpenEditor={(path) => void handleOpenEditor(path)}
              onOpenTerminal={(input) => void handleOpenTerminal(input)}
              onGitFetch={(repoName) => void handleGitFetch(repoName)}
              onRemoveWorktree={(repoName, wtPath) =>
                void handleRemoveWorktree(repoName, wtPath)
              }
            />
          ) : (
            <NotesArchiveView
              notes={snapshotState.data.notes}
              archive={snapshotState.data.archive}
              client={client}
              searchQuery={notesQuery}
              masterWidth={masterResize.width}
              masterResizeHandle={masterResizeHandle}
              onSearchChange={setNotesQuery}
              onOpenEditor={(path) => void handleOpenEditor(path)}
              onRestoreItem={(kind, itemId) => void handleRestoreItem(kind, itemId)}
            />
          )}
        </div>
      </main>

      <DetailDrawer
        selection={drawerSelection}
        client={client}
        onClose={() => setDrawerSelection(null)}
        onOpenEditor={(path) => void handleOpenEditor(path)}
        onCopyText={(text, label) => void handleCopyText(text, label)}
        onArchiveItem={(kind, itemId) => void handleArchiveItem(kind, itemId)}
      />

      <NewLaneModal
        isOpen={showNewLaneModal}
        repos={snapshotState.data.repos}
        isSubmitting={isSpawningLane}
        errorMessage={spawnLaneError}
        onClose={() => {
          setShowNewLaneModal(false);
          setSpawnLaneError(null);
        }}
        onSubmit={(input) => void handleSpawnLane(input)}
      />

      {showShortcutsHelp ? (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setShowShortcutsHelp(false);
            }
          }}
        >
          <div
            className="modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="shortcuts-help-title"
          >
            <div className="modal-header">
              <div>
                <p className="section-heading" style={{ margin: 0 }}>
                  Quick reference
                </p>
                <h2 id="shortcuts-help-title" className="drawer-title">
                  Keyboard shortcuts
                </h2>
              </div>
              <button
                type="button"
                className="btn"
                onClick={() => setShowShortcutsHelp(false)}
              >
                Close
              </button>
            </div>
            <div className="shortcut-grid">
              <div><kbd>1</kbd> – <kbd>6</kbd></div>
              <div>Switch primary views</div>
              <div><kbd>/</kbd></div>
              <div>Focus search (or jump to All Tickets)</div>
              <div><kbd>r</kbd></div>
              <div>Refresh snapshot &amp; radar</div>
              <div><kbd>n</kbd></div>
              <div>Open New Lane dialog</div>
              <div><kbd>?</kbd></div>
              <div>Toggle this shortcuts reference</div>
              <div><kbd>Esc</kbd></div>
              <div>Close dialog / drawer / ticket view</div>
            </div>
          </div>
        </div>
      ) : null}

      {toast ? (
        <div className="toast-banner" role="status">
          <span>{toast.message}</span>
          {toast.undoAction ? (
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                toast.undoAction?.();
                setToast(null);
              }}
            >
              Undo
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
