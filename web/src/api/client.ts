import type {
  AutoCompactInput,
  AutoCompactResult,
  CommitDetails,
  CompactSessionInput,
  CompactSessionResult,
  DecisionGroup,
  FileDiffPreview,
  FilePreview,
  FolderPickResult,
  OpenTerminalInput,
  PRDetails,
  RadarSnapshot,
  SaveDecisionInput,
  SaveNoteResult,
  SessionTimeline,
  Snapshot,
  SpawnLaneInput,
  SpawnLaneResult,
  SteerSessionInput,
  SteerSessionResult,
  SweepItemInput,
  SweepResult,
  SweepSessionsResponse,
  TelemetrySnapshot,
  WorkingTreeInspection,
  WorkspaceEntry,
} from "../domain/types";
import {
  parseAutoCompactResult,
  parseCommitDetails,
  parseCompactSessionResult,
  parseDecisionGroup,
  parseFileDiffPreview,
  parseFilePreview,
  parseFolderPickResult,
  parsePRDetails,
  parseRadarSnapshot,
  parseSaveNoteResult,
  parseSessionTimeline,
  parseSnapshot,
  parseSpawnLaneResult,
  parseSteerSessionResult,
  parseSweepResult,
  parseSweepSessionsResponse,
  parseTelemetrySnapshot,
  parseWorkingTreeInspection,
  parseWorkspaceEntry,
} from "./schema";

export interface CockpitClient {
  fetchSnapshot(refresh: boolean): Promise<Snapshot>;
  fetchRadar(): Promise<RadarSnapshot>;
  fetchSessionTimeline(
    harness: "claude" | "codex" | "antigravity",
    sessionId: string,
  ): Promise<SessionTimeline>;
  fetchTelemetry(days?: number, refresh?: boolean): Promise<TelemetrySnapshot>;
  fetchSweepSessions(): Promise<SweepSessionsResponse>;
  fetchFilePreview(relativePath: string): Promise<FilePreview>;
  fetchGitInspect(targetPath: string, baseBranch?: string): Promise<WorkingTreeInspection>;
  fetchFileDiff(targetPath: string, file: string): Promise<FileDiffPreview>;
  fetchCommitDetails(targetPath: string, commitHash: string, file?: string): Promise<CommitDetails>;
  fetchPRDetails(repoName: string, prNumber: number): Promise<PRDetails>;
  openInEditor(targetPath: string): Promise<void>;
  openInTerminal(input: OpenTerminalInput): Promise<void>;
  compactSession(input: CompactSessionInput): Promise<CompactSessionResult>;
  steerSession(input: SteerSessionInput): Promise<SteerSessionResult>;
  setAutoCompact(input: AutoCompactInput): Promise<AutoCompactResult>;
  gitFetch(repoName: string): Promise<void>;
  spawnLane(input: SpawnLaneInput): Promise<SpawnLaneResult>;
  archiveItem(kind: "ticket" | "handoff", itemId: string): Promise<void>;
  restoreItem(kind: "ticket" | "handoff", itemId: string): Promise<void>;
  removeWorktree(repoName: string, worktreePath: string): Promise<void>;
  runSweep(items: readonly SweepItemInput[]): Promise<SweepResult>;
  saveDecision(input: SaveDecisionInput): Promise<DecisionGroup>;
  saveNote(filename: string, content: string): Promise<SaveNoteResult>;
  switchWorkspace(path: string): Promise<WorkspaceEntry>;
  pickWorkspaceFolder(): Promise<FolderPickResult>;
}

function readSessionToken(): string {
  const meta = document.querySelector('meta[name="cockpit-token"]');
  return meta?.getAttribute("content") ?? "";
}

async function readErrorMessage(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (typeof body === "object" && body !== null && "error" in body) {
      const message = body.error;
      if (typeof message === "string") {
        return message;
      }
    }
  } catch {
    // Fall back to HTTP status text when response body is not JSON.
  }
  return `HTTP ${response.status} ${response.statusText}`.trim();
}

async function postAuthorizedJson(endpoint: string, payload: unknown): Promise<unknown> {
  const token = readSessionToken();
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Cockpit-Token": token,
    },
    body: JSON.stringify(payload),
  });
  if (!response.ok) {
    throw new Error(await readErrorMessage(response));
  }
  return response.json();
}

export function createCockpitClient(): CockpitClient {
  return {
    async fetchSnapshot(refresh: boolean): Promise<Snapshot> {
      const endpoint = refresh ? "/api/snapshot?refresh=1" : "/api/snapshot";
      const response = await fetch(endpoint);
      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }
      const payload: unknown = await response.json();
      return parseSnapshot(payload);
    },

    async fetchRadar(): Promise<RadarSnapshot> {
      const response = await fetch("/api/radar");
      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }
      const payload: unknown = await response.json();
      return parseRadarSnapshot(payload);
    },

    async fetchSessionTimeline(
      harness: "claude" | "codex" | "antigravity",
      sessionId: string,
    ): Promise<SessionTimeline> {
      const params = new URLSearchParams({ harness, sessionId });
      const response = await fetch(`/api/radar/timeline?${params.toString()}`);
      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }
      const payload: unknown = await response.json();
      return parseSessionTimeline(payload);
    },

    async fetchTelemetry(days = 7, refresh = false): Promise<TelemetrySnapshot> {
      const params = new URLSearchParams({ days: String(days) });
      if (refresh) {
        params.set("refresh", "1");
      }
      const response = await fetch(`/api/radar/telemetry?${params.toString()}`);
      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }
      const payload: unknown = await response.json();
      return parseTelemetrySnapshot(payload);
    },

    async fetchSweepSessions(): Promise<SweepSessionsResponse> {
      const response = await fetch("/api/sweep/sessions");
      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }
      const payload: unknown = await response.json();
      return parseSweepSessionsResponse(payload);
    },

    async fetchFilePreview(relativePath: string): Promise<FilePreview> {
      const endpoint = `/api/file?path=${encodeURIComponent(relativePath)}`;
      const response = await fetch(endpoint);
      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }
      const payload: unknown = await response.json();
      return parseFilePreview(payload);
    },

    async fetchGitInspect(
      targetPath: string,
      baseBranch?: string,
    ): Promise<WorkingTreeInspection> {
      const params = new URLSearchParams({ path: targetPath });
      if (baseBranch && baseBranch.trim() !== "") {
        params.set("base", baseBranch);
      }
      const response = await fetch(`/api/git/inspect?${params.toString()}`);
      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }
      const payload: unknown = await response.json();
      return parseWorkingTreeInspection(payload);
    },

    async fetchFileDiff(targetPath: string, file: string): Promise<FileDiffPreview> {
      const params = new URLSearchParams({ path: targetPath, file });
      const response = await fetch(`/api/git/inspect?${params.toString()}`);
      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }
      const payload: unknown = await response.json();
      return parseFileDiffPreview(payload);
    },

    async fetchCommitDetails(
      targetPath: string,
      commitHash: string,
      file?: string,
    ): Promise<CommitDetails> {
      const params = new URLSearchParams({ path: targetPath, commit: commitHash });
      if (file && file.trim() !== "") {
        params.set("file", file);
      }
      const response = await fetch(`/api/git/inspect?${params.toString()}`);
      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }
      const payload: unknown = await response.json();
      return parseCommitDetails(payload);
    },

    async fetchPRDetails(repoName: string, prNumber: number): Promise<PRDetails> {
      const params = new URLSearchParams({
        repo: repoName,
        number: String(prNumber),
      });
      const response = await fetch(`/api/pr/details?${params.toString()}`);
      if (!response.ok) {
        throw new Error(await readErrorMessage(response));
      }
      const payload: unknown = await response.json();
      return parsePRDetails(payload);
    },

    async openInEditor(targetPath: string): Promise<void> {
      await postAuthorizedJson("/api/actions/open-editor", { path: targetPath });
    },

    async openInTerminal(input: OpenTerminalInput): Promise<void> {
      await postAuthorizedJson("/api/actions/open-terminal", input);
    },

    async compactSession(input: CompactSessionInput): Promise<CompactSessionResult> {
      const payload = await postAuthorizedJson("/api/actions/compact-session", input);
      return parseCompactSessionResult(payload);
    },

    async steerSession(input: SteerSessionInput): Promise<SteerSessionResult> {
      const payload = await postAuthorizedJson("/api/actions/steer-session", input);
      return parseSteerSessionResult(payload);
    },

    async setAutoCompact(input: AutoCompactInput): Promise<AutoCompactResult> {
      const payload = await postAuthorizedJson("/api/actions/auto-compact", input);
      return parseAutoCompactResult(payload);
    },

    async gitFetch(repoName: string): Promise<void> {
      await postAuthorizedJson("/api/actions/git-fetch", { repoName });
    },

    async spawnLane(input: SpawnLaneInput): Promise<SpawnLaneResult> {
      const payload = await postAuthorizedJson("/api/actions/spawn-lane", input);
      return parseSpawnLaneResult(payload);
    },

    async archiveItem(kind: "ticket" | "handoff", itemId: string): Promise<void> {
      await postAuthorizedJson("/api/actions/archive", { kind, id: itemId });
    },

    async restoreItem(kind: "ticket" | "handoff", itemId: string): Promise<void> {
      await postAuthorizedJson("/api/actions/restore", { kind, id: itemId });
    },

    async removeWorktree(repoName: string, worktreePath: string): Promise<void> {
      await postAuthorizedJson("/api/actions/remove-worktree", { repoName, worktreePath });
    },

    async runSweep(items: readonly SweepItemInput[]): Promise<SweepResult> {
      const payload = await postAuthorizedJson("/api/actions/sweep", { items });
      return parseSweepResult(payload);
    },

    async saveDecision(input: SaveDecisionInput): Promise<DecisionGroup> {
      const payload = await postAuthorizedJson("/api/actions/decide", input);
      return parseDecisionGroup(payload);
    },

    async saveNote(filename: string, content: string): Promise<SaveNoteResult> {
      const payload = await postAuthorizedJson("/api/actions/save-note", { filename, content });
      return parseSaveNoteResult(payload);
    },

    async switchWorkspace(path: string): Promise<WorkspaceEntry> {
      const payload = await postAuthorizedJson("/api/workspace/switch", { path });
      return parseWorkspaceEntry(payload);
    },

    async pickWorkspaceFolder(): Promise<FolderPickResult> {
      const payload = await postAuthorizedJson("/api/workspace/pick", {});
      return parseFolderPickResult(payload);
    },
  };
}
