import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createCockpitClient, type CockpitClient } from "./api/client";
import { parseRadarSnapshot } from "./api/schema";
import { CommandPalette, type PaletteItem } from "./components/CommandPalette";
import { ContextBar, type BreadcrumbSwitchOption } from "./components/ContextBar";
import { DailyDigestModal } from "./components/DailyDigestModal";
import { DetailDrawer, type DrawerSelection } from "./components/DetailDrawer";
import { Header, type ColorTheme } from "./components/Header";
import { NeedsYouView } from "./components/NeedsYouView";
import { NewLaneModal, type NewLaneInitialValues } from "./components/NewLaneModal";
import { NotesArchiveView } from "./components/NotesArchiveView";
import { RadarView, type RadarStatusFilter, type RadarViewMode } from "./components/RadarView";
import { ReposView, resolveDefaultRepoTargetPath } from "./components/ReposView";
import { ResizeHandle } from "./components/ResizeHandle";
import { SweepView } from "./components/SweepView";
import { TelemetryView } from "./components/TelemetryView";
import { TicketWorkspace } from "./components/TicketWorkspace";
import { TicketsView } from "./components/TicketsView";
import { stageStampTone, type StageFilterValue } from "./domain/filters";
import { computeAttentionSummary, diffNotificationEvents } from "./domain/notifications";
import { findPrimarySessionForTicket, resolveTicketWorktreePath } from "./domain/sessionLink";
import {
  readSessionPrefs,
  toggleMutedSession,
  togglePinnedSession,
  writeSessionPrefs,
  type SessionPreferences,
} from "./domain/sessionPrefs";
import { isTicketMerged, partitionSnapshot } from "./domain/triage";
import { useResizableWidth } from "./domain/useResizableWidth";
import type {
  ActiveTab,
  AgentSession,
  AsyncState,
  Handoff,
  OpenTerminalInput,
  PermissionMode,
  RadarSnapshot,
  SaveDecisionInput,
  Snapshot,
  SpawnLaneInput,
  SweepItemInput,
  SweepResult,
  SweepSessionsResponse,
  TelemetrySnapshot,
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
const alertsStorageKey = "home-cockpit-alerts";
const sidebarCollapsedStorageKey = "home-cockpit-sidebar-collapsed";
const radarPollIntervalMs = 10000;

function readInitialTheme(): ColorTheme {
  try {
    const stored = window.localStorage.getItem(themeStorageKey);
    return stored === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}

function readInitialSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(sidebarCollapsedStorageKey) === "1";
  } catch {
    return false;
  }
}

function readInitialAlerts(): boolean {
  try {
    return window.localStorage.getItem(alertsStorageKey) === "1";
  } catch {
    return false;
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
  "3": "tickets",
  "4": "repos",
  "5": "telemetry",
  "6": "sweep",
  "7": "archive",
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
  const [newLaneInitialValues, setNewLaneInitialValues] = useState<NewLaneInitialValues | null>(
    null,
  );
  const [isSpawningLane, setIsSpawningLane] = useState<boolean>(false);
  const [spawnLaneError, setSpawnLaneError] = useState<string | null>(null);
  const [compactingSessionId, setCompactingSessionId] = useState<string | null>(null);
  const [steeringSessionId, setSteeringSessionId] = useState<string | null>(null);
  const [draftSteerPrompt, setDraftSteerPrompt] = useState<string | null>(null);
  const [selectedRadarSessionId, setSelectedRadarSessionId] = useState<string | null>(null);
  const [radarViewMode, setRadarViewMode] = useState<RadarViewMode>("sessions");
  const [radarStatusFilter, setRadarStatusFilter] = useState<RadarStatusFilter>("all");
  const [selectedRepoPath, setSelectedRepoPath] = useState<string | null>(null);
  const [telemetryDays, setTelemetryDays] = useState<number>(7);
  const [telemetryState, setTelemetryState] = useState<AsyncState<TelemetrySnapshot> | null>(
    null,
  );
  const [alertsEnabled, setAlertsEnabled] = useState<boolean>(readInitialAlerts);
  const previousRadarRef = useRef<RadarSnapshot | null>(null);
  const [showCommandPalette, setShowCommandPalette] = useState<boolean>(false);
  const [showDailyDigest, setShowDailyDigest] = useState<boolean>(false);
  const [focusMode, setFocusMode] = useState<boolean>(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(readInitialSidebarCollapsed);
  const [masterCollapsed, setMasterCollapsed] = useState<boolean>(false);
  const [isSavingDigest, setIsSavingDigest] = useState<boolean>(false);
  const [isLiveConnected, setIsLiveConnected] = useState<boolean>(false);
  const [showShortcutsHelp, setShowShortcutsHelp] = useState<boolean>(false);
  const [dismissedPrNotice, setDismissedPrNotice] = useState<string | null>(null);
  const [sessionPrefs, setSessionPrefs] = useState<SessionPreferences>(() => readSessionPrefs());
  const [toast, setToast] = useState<ToastState | null>(null);
  const sidebarResize = useResizableWidth("home-cockpit-sidebar-width", 232, 180, 400);
  const masterResize = useResizableWidth("home-cockpit-master-width", 310, 265, 600);
  const mutedSessionSet = useMemo(() => new Set(sessionPrefs.mutedIds), [sessionPrefs.mutedIds]);

  const showToast = useCallback((message: string, undoAction?: () => void): void => {
    setToast({ message, undoAction });
  }, []);

  const handleTogglePinSession = useCallback((sessionId: string): void => {
    setSessionPrefs((current) => {
      const next = togglePinnedSession(current, sessionId);
      writeSessionPrefs(next);
      return next;
    });
  }, []);

  const handleToggleMuteSession = useCallback(
    (sessionId: string): void => {
      setSessionPrefs((current) => {
        const wasMuted = current.mutedIds.includes(sessionId);
        const next = toggleMutedSession(current, sessionId);
        writeSessionPrefs(next);
        showToast(
          wasMuted ? "Unmuted agent session" : "Muted session from Needs You & alerts",
          () => {
            setSessionPrefs((latest) => {
              const reverted = toggleMutedSession(latest, sessionId);
              writeSessionPrefs(reverted);
              return reverted;
            });
          },
        );
        return next;
      });
    },
    [showToast],
  );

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

  useEffect(() => {
    try {
      window.localStorage.setItem(sidebarCollapsedStorageKey, sidebarCollapsed ? "1" : "0");
    } catch {
      // Ignore storage failures in restricted contexts.
    }
  }, [sidebarCollapsed]);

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

  const loadTelemetry = useCallback(
    async (days: number, refresh: boolean): Promise<void> => {
      setTelemetryState((current) =>
        current && current.status === "success" && current.data.days === days && !refresh
          ? current
          : { status: "loading" },
      );
      try {
        const snapshot = await client.fetchTelemetry(days, refresh);
        setTelemetryState({ status: "success", data: snapshot });
      } catch (error: unknown) {
        const message =
          error instanceof Error ? error.message : "Failed to load telemetry";
        setTelemetryState({ status: "error", message });
      }
    },
    [client],
  );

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

  useEffect(() => {
    if (activeTab === "telemetry") {
      void loadTelemetry(telemetryDays, false);
    }
  }, [activeTab, loadTelemetry, telemetryDays]);

  useEffect(() => {
    const workspaceName =
      snapshotState.status === "success" ? snapshotState.data.workspace.name : "Home Cockpit";
    const summary = computeAttentionSummary(radar, workspaceName, {
      mutedIds: mutedSessionSet,
    });
    document.title = summary.documentTitle;

    if (!radar) {
      return;
    }
    const previous = previousRadarRef.current;
    previousRadarRef.current = radar;

    if (
      alertsEnabled &&
      typeof Notification !== "undefined" &&
      Notification.permission === "granted"
    ) {
      for (const notice of diffNotificationEvents(previous, radar)) {
        new Notification(notice.title, {
          body: notice.body,
          tag: notice.tag,
        });
      }
    }
  }, [alertsEnabled, mutedSessionSet, radar, snapshotState]);

  const handleRefreshAll = useCallback((): void => {
    void loadSnapshot(true);
    void loadRadar();
    if (activeTab === "telemetry") {
      void loadTelemetry(telemetryDays, true);
    }
  }, [activeTab, loadRadar, loadSnapshot, loadTelemetry, telemetryDays]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent): void => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setShowCommandPalette((current) => !current);
        return;
      }

      if (event.key === "Escape") {
        if (showCommandPalette) {
          event.stopPropagation();
          setShowCommandPalette(false);
          return;
        }
        if (showDailyDigest) {
          event.stopPropagation();
          if (!isSavingDigest) {
            setShowDailyDigest(false);
          }
          return;
        }
        if (showShortcutsHelp) {
          event.stopPropagation();
          setShowShortcutsHelp(false);
          return;
        }
        if (showNewLaneModal) {
          event.stopPropagation();
          if (!isSpawningLane) {
            setShowNewLaneModal(false);
            setNewLaneInitialValues(null);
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
        setNewLaneInitialValues(null);
        setSpawnLaneError(null);
        setShowNewLaneModal(true);
        return;
      }

      if (event.key === "d" || event.key === "D") {
        event.preventDefault();
        setShowDailyDigest((current) => !current);
        return;
      }

      if (event.key === "f" || event.key === "F") {
        event.preventDefault();
        setFocusMode((current) => !current);
        return;
      }

      if (event.key === "[") {
        event.preventDefault();
        setSidebarCollapsed((current) => !current);
        return;
      }

      if (
        event.key === "]" &&
        (activeTab === "tickets" || activeTab === "repos" || activeTab === "archive")
      ) {
        event.preventDefault();
        setMasterCollapsed((current) => !current);
        return;
      }

      if (event.key === "r" || event.key === "R") {
        event.preventDefault();
        handleRefreshAll();
        return;
      }

      if (
        !showCommandPalette &&
        !showDailyDigest &&
        !showShortcutsHelp &&
        !showNewLaneModal &&
        !drawerSelection
      ) {
        const lowerKey = event.key.toLowerCase();
        if (lowerKey === "e" || lowerKey === "t" || lowerKey === "c") {
          const snapshot = snapshotState.status === "success" ? snapshotState.data : null;
          const activeTicket =
            selectedTicketKey && snapshot
              ? snapshot.tickets.find((ticket) => ticket.key === selectedTicketKey) ?? null
              : null;
          const activeSession =
            (selectedRadarSessionId
              ? radar?.sessions.find((session) => session.sessionId === selectedRadarSessionId)
              : undefined) ??
            radar?.sessions.find((session) => session.belongsToWorkspace) ??
            radar?.sessions[0] ??
            null;

          if (lowerKey === "e") {
            const editorPath = activeTicket
              ? (snapshot ? resolveTicketWorktreePath(activeTicket, snapshot.repos) : null) ??
                activeTicket.relativeDir
              : activeTab === "radar" && activeSession?.cwd
                ? activeSession.cwd
                : activeTab === "repos"
                  ? selectedRepoPath ?? snapshot?.repos[0]?.path
                  : undefined;
            if (editorPath) {
              event.preventDefault();
              void client.openInEditor(editorPath).then(() => showToast(`Opened ${editorPath} in editor`));
              return;
            }
          }

          if (lowerKey === "t") {
            if (activeTab === "radar" && activeSession?.cwd && activeSession.belongsToWorkspace) {
              event.preventDefault();
              const isApp =
                activeSession.harness === "antigravity" && activeSession.surface === "app";
              void client
                .openInTerminal(
                  isApp
                    ? { path: activeSession.cwd }
                    : {
                        path: activeSession.cwd,
                        harness: activeSession.harness,
                        sessionId: activeSession.sessionId,
                      },
                )
                .then(() => showToast(`Opened Terminal for ${activeSession.shortId}`));
              return;
            }
            const termPath = activeTicket
              ? (snapshot ? resolveTicketWorktreePath(activeTicket, snapshot.repos) : null) ??
                activeTicket.relativeDir
              : activeTab === "repos"
                ? selectedRepoPath ?? snapshot?.repos[0]?.path
                : undefined;
            if (termPath) {
              event.preventDefault();
              void client
                .openInTerminal({ path: termPath })
                .then(() => showToast(`Opened Terminal at ${termPath}`));
              return;
            }
          }

          if (
            lowerKey === "c" &&
            activeTab === "radar" &&
            activeSession &&
            !(activeSession.harness === "antigravity" && activeSession.surface === "app") &&
            activeSession.contextTokens > 0
          ) {
            event.preventDefault();
            void client
              .compactSession({
                harness: activeSession.harness,
                surface: activeSession.surface,
                sessionId: activeSession.sessionId,
                path: activeSession.cwd || undefined,
              })
              .then(() => showToast(`Compacted ${activeSession.harness} session ${activeSession.shortId}`));
            return;
          }
        }
      }

      if (
        !showCommandPalette &&
        !showShortcutsHelp &&
        !showNewLaneModal &&
        !drawerSelection &&
        (event.key === "j" || event.key === "J" || event.key === "k" || event.key === "K")
      ) {
        const options = Array.from(
          document.querySelectorAll<HTMLButtonElement>('[role="listbox"] [role="option"]'),
        );
        if (options.length > 0) {
          event.preventDefault();
          const currentIndex = options.findIndex(
            (element) => element.getAttribute("aria-selected") === "true",
          );
          const delta = event.key === "j" || event.key === "J" ? 1 : -1;
          const nextIndex =
            currentIndex < 0
              ? 0
              : (currentIndex + delta + options.length) % options.length;
          const nextOption = options[nextIndex];
          if (nextOption) {
            nextOption.click();
            if (typeof nextOption.scrollIntoView === "function") {
              nextOption.scrollIntoView({ block: "nearest" });
            }
          }
          return;
        }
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
    activeTab,
    client,
    drawerSelection,
    handleRefreshAll,
    isSavingDigest,
    isSpawningLane,
    radar,
    selectedRadarSessionId,
    selectedRepoPath,
    selectedTicketKey,
    showCommandPalette,
    showDailyDigest,
    showNewLaneModal,
    showShortcutsHelp,
    showToast,
    snapshotState,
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

  const handleSteerSession = useCallback(
    async (
      session: AgentSession,
      prompt: string,
      permissionMode?: PermissionMode,
    ): Promise<void> => {
      setSteeringSessionId(session.sessionId);
      try {
        const result = await client.steerSession({
          harness: session.harness,
          surface: session.surface,
          sessionId: session.sessionId,
          path: session.cwd || undefined,
          prompt,
          permissionMode,
        });
        await Promise.all([loadRadar(), loadSnapshot(false)]);
        const replyLine = result.output.trim().split(/\r?\n/)[0]?.trim() ?? "";
        const replyPreview =
          replyLine.length > 90 ? `${replyLine.slice(0, 87)}...` : replyLine;
        showToast(
          replyPreview
            ? `${session.harness} ${session.shortId} done: ${replyPreview}`
            : `Steer completed on ${session.harness} session ${session.shortId}`,
        );
      } catch (error: unknown) {
        await loadRadar();
        const message = error instanceof Error ? error.message : "Steer failed";
        showToast(`Steer failed (${session.shortId}): ${message}`);
      } finally {
        setSteeringSessionId((current) =>
          current === session.sessionId ? null : current,
        );
      }
    },
    [client, loadRadar, loadSnapshot, showToast],
  );

  const handleBatchCompactSessions = useCallback(
    async (sessions: readonly AgentSession[]): Promise<void> => {
      let okCount = 0;
      for (const session of sessions) {
        try {
          await client.compactSession({
            harness: session.harness,
            surface: session.surface,
            sessionId: session.sessionId,
            path: session.cwd || undefined,
          });
          okCount++;
        } catch {
          // Continue remaining batch targets.
        }
      }
      await loadRadar();
      showToast(`Compacted ${okCount}/${sessions.length} session(s)`);
    },
    [client, loadRadar, showToast],
  );

  const handleBatchSteerSessions = useCallback(
    async (
      sessions: readonly AgentSession[],
      prompt: string,
      permissionMode?: PermissionMode,
    ): Promise<void> => {
      let okCount = 0;
      let failedCount = 0;
      for (const session of sessions) {
        try {
          await client.steerSession({
            harness: session.harness,
            surface: session.surface,
            sessionId: session.sessionId,
            path: session.cwd || undefined,
            prompt,
            permissionMode,
          });
          okCount++;
        } catch {
          failedCount++;
        }
      }
      await Promise.all([loadRadar(), loadSnapshot(false)]);
      showToast(
        failedCount > 0
          ? `Broadcast: ${okCount}/${sessions.length} done, ${failedCount} failed`
          : `Broadcast: ${okCount}/${sessions.length} done`,
      );
    },
    [client, loadRadar, loadSnapshot, showToast],
  );

  const handleSaveDigestNote = useCallback(
    async (filename: string, content: string): Promise<void> => {
      setIsSavingDigest(true);
      try {
        const result = await client.saveNote(filename, content);
        setShowDailyDigest(false);
        await loadSnapshot(false);
        showToast(`Saved ${result.path}`);
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : "Failed to save digest";
        showToast(message);
      } finally {
        setIsSavingDigest(false);
      }
    },
    [client, loadSnapshot, showToast],
  );

  const handleFixFailingCI = useCallback(
    (ticket: Ticket, checkName?: string, detailsUrl?: string): void => {
      const prLabel = ticket.matchedPr ? `PR #${ticket.matchedPr.number}` : ticket.key;
      const checkPart = checkName ? ` failing check "${checkName}"` : " failing CI checks";
      const urlPart = detailsUrl ? ` (${detailsUrl})` : "";
      const ciPrompt = `Inspect and fix${checkPart} on ${prLabel} for ${ticket.repo}${urlPart}, then re-run local verification.`;
      const repos = snapshotState.status === "success" ? snapshotState.data.repos : [];
      const linked = findPrimarySessionForTicket(ticket, radar?.sessions ?? [], repos);
      if (linked && !(linked.harness === "antigravity" && linked.surface === "app")) {
        setSelectedTicketKey(null);
        setSelectedRadarSessionId(linked.sessionId);
        setRadarViewMode("sessions");
        setDraftSteerPrompt(ciPrompt);
        setActiveTab("radar");
        return;
      }
      setNewLaneInitialValues({
        repoName: ticket.repo,
        ticketKey: ticket.key,
        branch: ticket.branch,
        prompt: ciPrompt,
      });
      setSpawnLaneError(null);
      setShowNewLaneModal(true);
    },
    [radar, snapshotState],
  );

  const handleToggleAlerts = useCallback(async (): Promise<void> => {
    if (alertsEnabled) {
      setAlertsEnabled(false);
      try {
        window.localStorage.setItem(alertsStorageKey, "0");
      } catch {
        // Ignore storage errors.
      }
      showToast("Desktop alerts disabled");
      return;
    }

    if (typeof Notification === "undefined") {
      showToast("Browser notifications are not supported here");
      return;
    }

    let permission = Notification.permission;
    if (permission === "default") {
      permission = await Notification.requestPermission();
    }
    if (permission !== "granted") {
      showToast("Notification permission was not granted by browser");
      return;
    }

    setAlertsEnabled(true);
    try {
      window.localStorage.setItem(alertsStorageKey, "1");
    } catch {
      // Ignore storage errors.
    }
    showToast("Desktop alerts enabled for Waiting & Expiring Cache");
  }, [alertsEnabled, showToast]);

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
        onFixFailingCI={handleFixFailingCI}
        onSubTabChange={
          embedded
            ? (nextSubTab) => {
                if (nextSubTab === "diff") {
                  setMasterCollapsed(true);
                }
              }
            : undefined
        }
        onInspectSession={(sessionId) => {
          setSelectedRadarSessionId(sessionId);
          setRadarViewMode("sessions");
          setRadarStatusFilter("all");
          setActiveTab("radar");
        }}
        onOpenRepoPath={(targetPath) => {
          setSelectedTicketKey(null);
          setSelectedRepoPath(targetPath);
          setActiveTab("repos");
        }}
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

  const snapshotData = snapshotState.data;
  const paletteItems: PaletteItem[] = [
    {
      id: "act-new-lane",
      category: "Action",
      title: "Spawn New Lane",
      subtitle: "Create ticket state.md + worktree and launch agent",
      shortcut: "n",
      onSelect: () => {
        setSpawnLaneError(null);
        setShowNewLaneModal(true);
      },
    },
    {
      id: "act-fleet",
      category: "Action",
      title: "Open Agents Fleet Board",
      subtitle: "Kanban view grouped by Waiting, Running, Warm, Idle",
      onSelect: () => {
        setSelectedTicketKey(null);
        setRadarViewMode("fleet");
        setActiveTab("radar");
      },
    },
    {
      id: "act-telemetry",
      category: "Action",
      title: "Open Telemetry & Cost",
      subtitle: "Daily spend, token counts, and prompt-cache savings",
      shortcut: "5",
      onSelect: () => {
        setSelectedTicketKey(null);
        setActiveTab("telemetry");
      },
    },
    {
      id: "act-digest",
      category: "Action",
      title: "Daily Engineering Digest",
      subtitle: "Generate 24h summary of PRs, blockers, agents, and cost",
      shortcut: "d",
      onSelect: () => setShowDailyDigest(true),
    },
    {
      id: "act-focus",
      category: "Action",
      title: focusMode ? "Exit Focus Mode" : "Toggle Focus Mode",
      subtitle: "Hide or show the sidebar navigation for full-width diffs & boards",
      shortcut: "f",
      onSelect: () => setFocusMode((current) => !current),
    },
    {
      id: "act-rail",
      category: "Action",
      title: sidebarCollapsed ? "Expand Navigation Sidebar" : "Collapse Sidebar to Icon Rail",
      subtitle: "Compact the main sidebar down to a narrow 54px icon rail",
      shortcut: "[",
      onSelect: () => setSidebarCollapsed((current) => !current),
    },
    {
      id: "act-master-pane",
      category: "Action",
      title: masterCollapsed ? "Show Master List Pane" : "Hide Master List Pane",
      subtitle: "Expand the detail/diff pane to full width on Tickets, Repos & Notes",
      shortcut: "]",
      onSelect: () => setMasterCollapsed((current) => !current),
    },
    {
      id: "act-refresh",
      category: "Action",
      title: "Refresh Snapshot & Radar",
      shortcut: "r",
      onSelect: handleRefreshAll,
    },
    {
      id: "act-theme",
      category: "Action",
      title: theme === "light" ? "Switch to Dark Theme" : "Switch to Light Theme",
      onSelect: () => setTheme((current) => (current === "light" ? "dark" : "light")),
    },
    {
      id: "act-alerts",
      category: "Action",
      title: alertsEnabled ? "Disable Desktop Alerts" : "Enable Desktop Alerts",
      onSelect: () => void handleToggleAlerts(),
    },
    {
      id: "act-open-workspace",
      category: "Action",
      title: "Open Home-Repo Folder...",
      onSelect: () => void handlePickWorkspace(),
    },
  ];

  for (const session of radar?.sessions ?? []) {
    paletteItems.push({
      id: `agent-${session.sessionId}`,
      category: "Agent",
      title: session.title,
      subtitle: [session.harness, session.matchedRepo ?? session.shortId, session.activityPhase]
        .filter(Boolean)
        .join(" · "),
      keywords: `${session.cwd} ${session.branch ?? ""} ${session.model ?? ""}`,
      onSelect: () => {
        setSelectedTicketKey(null);
        setSelectedRadarSessionId(session.sessionId);
        setRadarViewMode("sessions");
        setActiveTab("radar");
      },
    });
  }

  for (const ticket of snapshotData.tickets) {
    paletteItems.push({
      id: `ticket-${ticket.key}`,
      category: "Ticket",
      title: `${ticket.key}: ${ticket.title}`,
      subtitle: `${ticket.repo} · ${ticket.stageLabel}`,
      keywords: `${ticket.branch ?? ""} ${ticket.files.join(" ")}`,
      onSelect: () => {
        setActiveTab("tickets");
        setSelectedTicketKey(ticket.key);
      },
    });
  }

  for (const repo of snapshotData.repos) {
    paletteItems.push({
      id: `repo-${repo.name}`,
      category: "Repo",
      title: repo.name,
      subtitle: `${repo.branch} · ${repo.dirtyCount} dirty`,
      keywords: repo.scope,
      onSelect: () => {
        setSelectedTicketKey(null);
        setSelectedRepoPath(repo.path);
        setActiveTab("repos");
      },
    });
  }

  for (const note of snapshotData.notes) {
    paletteItems.push({
      id: `note-${note.filename}`,
      category: "Note",
      title: note.title,
      subtitle: note.date,
      keywords: note.summary,
      onSelect: () => setDrawerSelection({ kind: "note", note }),
    });
  }

  for (const entry of snapshotData.workspaces) {
    if (entry.root !== snapshotData.workspace.root) {
      paletteItems.push({
        id: `ws-${entry.root}`,
        category: "Workspace",
        title: `Switch to ${entry.name}`,
        subtitle: entry.root,
        onSelect: () => void handleSwitchWorkspace(entry.root),
      });
    }
  }

  const workspaceSessions = (radar?.sessions ?? []).filter(
    (session) => session.belongsToWorkspace,
  );
  const runningAgentsCount = workspaceSessions.filter(
    (session) =>
      session.activityPhase === "running-tool" ||
      session.activityPhase === "thinking",
  ).length;
  const attentionSummary = computeAttentionSummary(radar, snapshotData.workspace.name, {
    mutedIds: mutedSessionSet,
  });
  const waitingAgentsCount = attentionSummary.waitingCount;
  const freshWaitingAgentsCount = attentionSummary.freshWaitingCount;
  const conflictRepos = snapshotData.repos.filter(
    (repo) => (repo.fileConflicts?.length ?? 0) > 0,
  );
  const totalFileConflicts = conflictRepos.reduce(
    (sum, repo) => sum + (repo.fileConflicts?.length ?? 0),
    0,
  );

  const sectionLabels: Readonly<Record<ActiveTab, string>> = {
    "needs-you": "Needs You",
    radar: "Agents",
    tickets: "All Tickets",
    repos: "Repos & Worktrees",
    telemetry: "Telemetry & Cost",
    sweep: "Sweep",
    archive: "Notes & Archive",
  };

  let breadcrumbDetail: string | null = null;
  let clearBreadcrumbDetail: (() => void) | undefined;
  let detailSwitcherOptions: BreadcrumbSwitchOption[] | undefined;

  if (activeTab === "needs-you" && selectedTicketKey) {
    breadcrumbDetail = selectedTicketKey;
    clearBreadcrumbDetail = () => setSelectedTicketKey(null);
  } else if (activeTab === "tickets") {
    const switcherTickets = snapshotData.tickets.filter((ticket) =>
      hideMerged ? !isTicketMerged(ticket) : true,
    );
    const activeTicketKey = selectedTicketKey ?? switcherTickets[0]?.key ?? null;
    if (activeTicketKey) {
      breadcrumbDetail = activeTicketKey;
      clearBreadcrumbDetail = selectedTicketKey ? () => setSelectedTicketKey(null) : undefined;
      detailSwitcherOptions = switcherTickets.map((ticket) => ({
        id: ticket.key,
        label: ticket.key,
        secondary:
          ticket.title.trim().toLowerCase() !== ticket.key.trim().toLowerCase()
            ? ticket.title
            : ticket.repo,
        badge: ticket.stageLabel,
        badgeTone: stageStampTone(ticket.stage),
        active: ticket.key === activeTicketKey,
        onSelect: () => setSelectedTicketKey(ticket.key),
      }));
    }
  } else if (activeTab === "radar") {
    if (radarViewMode === "fleet") {
      breadcrumbDetail = "Fleet Board";
      clearBreadcrumbDetail = () => setRadarViewMode("sessions");
    } else if (selectedRadarSessionId) {
      const foundSession = radar?.sessions.find(
        (session) => session.sessionId === selectedRadarSessionId,
      );
      if (foundSession) {
        breadcrumbDetail = foundSession.title;
        clearBreadcrumbDetail = () => setSelectedRadarSessionId(null);
      }
    }
  } else if (activeTab === "repos") {
    const activeRepoTargetPath =
      selectedRepoPath ?? resolveDefaultRepoTargetPath(snapshotData.repos);
    if (activeRepoTargetPath) {
      const matchedRepo = snapshotData.repos.find((repo) => repo.path === activeRepoTargetPath);
      if (matchedRepo) {
        breadcrumbDetail = matchedRepo.name;
      } else {
        const parentRepo = snapshotData.repos.find((repo) =>
          repo.worktrees.some((wt) => wt.path === activeRepoTargetPath),
        );
        const matchedWt = parentRepo?.worktrees.find((wt) => wt.path === activeRepoTargetPath);
        if (parentRepo && matchedWt) {
          breadcrumbDetail = `${parentRepo.name} · ${matchedWt.branch}`;
        }
      }
      if (breadcrumbDetail && selectedRepoPath) {
        clearBreadcrumbDetail = () => setSelectedRepoPath(null);
      }
      const repoOptions: BreadcrumbSwitchOption[] = [];
      for (const repo of snapshotData.repos) {
        const repoConflictCount = repo.fileConflicts?.length ?? 0;
        repoOptions.push({
          id: repo.path,
          label: repo.name,
          secondary: repo.branch || repo.defaultBranch || "repo",
          badge:
            repoConflictCount > 0
              ? "Conflict"
              : repo.dirtyCount > 0
                ? `${repo.dirtyCount} dirty`
                : undefined,
          badgeTone: repoConflictCount > 0 ? "hold" : "new",
          active: repo.path === activeRepoTargetPath,
          onSelect: () => setSelectedRepoPath(repo.path),
        });
        for (const worktree of repo.worktrees) {
          if (worktree.isDetached) {
            continue;
          }
          repoOptions.push({
            id: worktree.path,
            label: worktree.branch,
            secondary: repo.name,
            badge: !worktree.isClean ? `${worktree.dirtyCount} dirty` : undefined,
            badgeTone: "new",
            indented: true,
            active: worktree.path === activeRepoTargetPath,
            onSelect: () => setSelectedRepoPath(worktree.path),
          });
        }
      }
      detailSwitcherOptions = repoOptions;
    }
  }

  const activeMasterLabel =
    activeTab === "tickets"
      ? "tickets"
      : activeTab === "repos"
        ? "repos"
        : activeTab === "archive"
          ? "notes"
          : undefined;
  const isSplitTab = Boolean(activeMasterLabel);
  const shellClassName = focusMode
    ? "workbench-shell workbench-shell-focus"
    : sidebarCollapsed
      ? "workbench-shell workbench-shell-rail"
      : "workbench-shell";

  return (
    <div
      className={shellClassName}
      style={
        focusMode || sidebarCollapsed
          ? undefined
          : { "--sidebar-width": `${sidebarResize.width}px` }
      }
    >
      {!focusMode ? (
        <>
          <Header
            snapshot={snapshotData}
            partition={partition}
            radar={radar}
            activeTab={activeTab}
            theme={theme}
            collapsed={sidebarCollapsed}
            alertsEnabled={alertsEnabled}
            waitingAgentsCount={waitingAgentsCount}
            freshWaitingAgentsCount={freshWaitingAgentsCount}
            isRefreshing={isRefreshing}
            isLiveConnected={isLiveConnected}
            onSelectTab={(tab) => {
              setSelectedTicketKey(null);
              if (tab !== "tickets" && tab !== "repos" && tab !== "archive") {
                setMasterCollapsed(false);
              }
              setActiveTab(tab);
            }}
            onToggleTheme={() =>
              setTheme((current) => (current === "light" ? "dark" : "light"))
            }
            onToggleCollapse={() => setSidebarCollapsed((current) => !current)}
            onToggleAlerts={() => void handleToggleAlerts()}
            onRefresh={handleRefreshAll}
            onSwitchWorkspace={(path) => void handleSwitchWorkspace(path)}
            onPickWorkspace={handlePickWorkspace}
            onOpenNewLane={() => {
              setNewLaneInitialValues(null);
              setSpawnLaneError(null);
              setShowNewLaneModal(true);
            }}
            onOpenDailyDigest={() => setShowDailyDigest(true)}
            onToggleFocusMode={() => setFocusMode((current) => !current)}
            onToggleShortcutsHelp={() => setShowShortcutsHelp((current) => !current)}
          />

          {!sidebarCollapsed ? (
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
          ) : null}
        </>
      ) : null}

      <main className="workbench-main">
        <ContextBar
          workspaceName={snapshotData.workspace.name}
          sectionLabel={sectionLabels[activeTab]}
          detailLabel={breadcrumbDetail}
          detailSwitcherOptions={detailSwitcherOptions}
          focusMode={focusMode}
          masterCollapsed={isSplitTab && masterCollapsed}
          masterLabel={activeMasterLabel}
          fileConflictsCount={totalFileConflicts}
          waitingAgentsCount={waitingAgentsCount}
          freshWaitingAgentsCount={freshWaitingAgentsCount}
          runningAgentsCount={runningAgentsCount}
          expiringCacheCount={attentionSummary.expiringSoonCount}
          onGoHome={() => {
            setSelectedTicketKey(null);
            setActiveTab("needs-you");
          }}
          onClearDetail={clearBreadcrumbDetail}
          onToggleFocusMode={() => setFocusMode((current) => !current)}
          onToggleMasterCollapsed={
            isSplitTab ? () => setMasterCollapsed((current) => !current) : undefined
          }
          onJumpToConflicts={() => {
            setSelectedTicketKey(null);
            if (conflictRepos[0]) {
              setSelectedRepoPath(conflictRepos[0].path);
            }
            setActiveTab("repos");
          }}
          onJumpToWaitingAgents={() => {
            setSelectedTicketKey(null);
            setRadarStatusFilter("waiting");
            setRadarViewMode("sessions");
            setActiveTab("radar");
          }}
          onJumpToActiveAgents={() => {
            setSelectedTicketKey(null);
            setRadarStatusFilter("active");
            setRadarViewMode("sessions");
            setActiveTab("radar");
          }}
          onJumpToExpiringAgents={() => {
            setSelectedTicketKey(null);
            setRadarStatusFilter("all");
            setRadarViewMode("sessions");
            setActiveTab("radar");
          }}
          onOpenCommandPalette={() => setShowCommandPalette(true)}
        />

        {snapshotState.data.prNotice &&
        snapshotState.data.prNotice !== dismissedPrNotice ? (
          <div className="workbench-topbar-notice" role="status">
            <span>PR status notice: {snapshotState.data.prNotice}</span>
            <button
              type="button"
              className="btn workbench-topbar-dismiss"
              aria-label="Dismiss PR status notice"
              onClick={() => setDismissedPrNotice(snapshotState.data.prNotice ?? null)}
            >
              ×
            </button>
          </div>
        ) : null}

        <div className="workbench-content">
          {activeTab === "needs-you" ? (
            <NeedsYouView
              partition={partition}
              radar={radar}
              handoffs={snapshotState.data.handoffs}
              tickets={snapshotState.data.tickets}
              repos={snapshotState.data.repos}
              mutedSessionIds={sessionPrefs.mutedIds}
              selectedTicketKey={selectedTicketKey}
              steeringSessionId={steeringSessionId}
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
              onFixFailingCI={handleFixFailingCI}
              onSteerSession={handleSteerSession}
              onToggleMuteSession={handleToggleMuteSession}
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
              onInspectSession={(sessionId) => {
                setSelectedTicketKey(null);
                setSelectedRadarSessionId(sessionId);
                setRadarStatusFilter("all");
                setRadarViewMode("sessions");
                setActiveTab("radar");
              }}
              onOpenFleetBoard={() => {
                setSelectedTicketKey(null);
                setRadarViewMode("fleet");
                setActiveTab("radar");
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
              selectedSessionId={selectedRadarSessionId}
              onSelectSessionId={setSelectedRadarSessionId}
              viewMode={radarViewMode}
              onViewModeChange={setRadarViewMode}
              statusFilter={radarStatusFilter}
              onStatusFilterChange={setRadarStatusFilter}
              draftSteerPrompt={draftSteerPrompt}
              onClearDraftSteerPrompt={() => setDraftSteerPrompt(null)}
              compactingSessionId={compactingSessionId}
              steeringSessionId={steeringSessionId}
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
              onOpenRepoPath={(targetPath) => {
                setSelectedRepoPath(targetPath);
                setActiveTab("repos");
              }}
              onCompactSession={(session) => void handleCompactSession(session)}
              onSteerSession={handleSteerSession}
              onBatchCompactSessions={handleBatchCompactSessions}
              onBatchSteerSessions={handleBatchSteerSessions}
              onUpdateAutoCompact={(session, percent) =>
                void handleUpdateAutoCompact(session, percent)
              }
              sessionPrefs={sessionPrefs}
              onTogglePinSession={handleTogglePinSession}
              onToggleMuteSession={handleToggleMuteSession}
            />
          ) : activeTab === "telemetry" ? (
            <div className="single-pane">
              <TelemetryView
                state={telemetryState ?? { status: "loading" }}
                days={telemetryDays}
                onChangeDays={(nextDays) => {
                  setTelemetryDays(nextDays);
                  void loadTelemetry(nextDays, false);
                }}
                onRefresh={() => void loadTelemetry(telemetryDays, true)}
                onSelectSession={(sessionId) => {
                  setSelectedRadarSessionId(sessionId);
                  setRadarViewMode("sessions");
                  setActiveTab("radar");
                }}
              />
            </div>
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
              masterCollapsed={masterCollapsed}
              onToggleMasterCollapsed={() => setMasterCollapsed((current) => !current)}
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
              radar={radar}
              client={client}
              fetchingRepo={fetchingRepo}
              selectedPath={selectedRepoPath}
              onSelectPath={setSelectedRepoPath}
              masterWidth={masterResize.width}
              masterResizeHandle={masterResizeHandle}
              masterCollapsed={masterCollapsed}
              onToggleMasterCollapsed={() => setMasterCollapsed((current) => !current)}
              onOpenEditor={(path) => void handleOpenEditor(path)}
              onOpenTerminal={(input) => void handleOpenTerminal(input)}
              onGitFetch={(repoName) => void handleGitFetch(repoName)}
              onRemoveWorktree={(repoName, wtPath) =>
                void handleRemoveWorktree(repoName, wtPath)
              }
              onInspectSession={(sessionId) => {
                setSelectedRadarSessionId(sessionId);
                setRadarStatusFilter("all");
                setRadarViewMode("sessions");
                setActiveTab("radar");
              }}
              onSteerSessionWithDraft={(sessionId, prompt) => {
                setSelectedRadarSessionId(sessionId);
                setRadarStatusFilter("all");
                setRadarViewMode("sessions");
                setDraftSteerPrompt(prompt);
                setActiveTab("radar");
              }}
              onCopyText={(text, label) => void handleCopyText(text, label)}
            />
          ) : (
            <NotesArchiveView
              notes={snapshotState.data.notes}
              archive={snapshotState.data.archive}
              client={client}
              searchQuery={notesQuery}
              masterWidth={masterResize.width}
              masterResizeHandle={masterResizeHandle}
              masterCollapsed={masterCollapsed}
              onToggleMasterCollapsed={() => setMasterCollapsed((current) => !current)}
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
        initialValues={newLaneInitialValues}
        isSubmitting={isSpawningLane}
        errorMessage={spawnLaneError}
        onClose={() => {
          setShowNewLaneModal(false);
          setNewLaneInitialValues(null);
          setSpawnLaneError(null);
        }}
        onSubmit={(input) => void handleSpawnLane(input)}
      />

      <DailyDigestModal
        isOpen={showDailyDigest}
        snapshot={snapshotData}
        radar={radar}
        telemetry={telemetryState?.status === "success" ? telemetryState.data : null}
        isSaving={isSavingDigest}
        onClose={() => setShowDailyDigest(false)}
        onCopyMarkdown={(markdown) =>
          void handleCopyText(markdown, "Copied Daily Digest markdown")
        }
        onSaveNote={(filename, content) =>
          void handleSaveDigestNote(filename, content)
        }
      />

      <CommandPalette
        isOpen={showCommandPalette}
        items={paletteItems}
        onClose={() => setShowCommandPalette(false)}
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
              <div><kbd>Ctrl</kbd> + <kbd>K</kbd></div>
              <div>Open Command Palette</div>
              <div><kbd>1</kbd> – <kbd>7</kbd></div>
              <div>Switch views (Needs You → Archive)</div>
              <div><kbd>j</kbd> / <kbd>k</kbd></div>
              <div>Next / previous item in active list</div>
              <div><kbd>/</kbd></div>
              <div>Focus search (or jump to All Tickets)</div>
              <div><kbd>r</kbd></div>
              <div>Refresh snapshot &amp; radar</div>
              <div><kbd>n</kbd></div>
              <div>Open New Lane dialog</div>
              <div><kbd>d</kbd></div>
              <div>Open Daily Engineering Digest</div>
              <div><kbd>f</kbd></div>
              <div>Toggle Focus Mode (hide sidebar)</div>
              <div><kbd>[</kbd> / <kbd>]</kbd></div>
              <div>Collapse icon rail / Collapse master list pane</div>
              <div><kbd>Alt</kbd> + <kbd>←</kbd> / <kbd>→</kbd></div>
              <div>Newer / older commit in diff workspace</div>
              <div><kbd>Alt</kbd> + <kbd>↑</kbd> / <kbd>↓</kbd></div>
              <div>Previous / next changed file in diff workspace</div>
              <div><kbd>e</kbd> / <kbd>t</kbd> / <kbd>c</kbd></div>
              <div>Open VS Code / Terminal / Compact active target</div>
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
