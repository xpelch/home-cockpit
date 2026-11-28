import type {
  ActivityPhase,
  AgentSession,
  ArchivedItem,
  AutoCompactResult,
  ChangedFile,
  CheckConclusion,
  CommitDetails,
  CommitFileChange,
  CommitSummary,
  CompactSessionResult,
  DailyTelemetry,
  DecisionChoice,
  DecisionGroup,
  DecisionItem,
  FileConflict,
  FileDiffPreview,
  FilePreview,
  FolderPickResult,
  Handoff,
  HandoffKind,
  HarnessTelemetry,
  ModelTelemetry,
  Note,
  PermissionMode,
  PRCheck,
  PRComment,
  PRDetails,
  PullRequest,
  RadarSnapshot,
  RemoteBranchView,
  RepoStatus,
  RepoTelemetry,
  SaveNoteResult,
  SessionCostSummary,
  SessionEvent,
  SessionEventKind,
  SessionState,
  SessionSweepReason,
  SessionTimeline,
  Snapshot,
  SpawnLaneResult,
  SteerSessionResult,
  SteerState,
  SteerStatus,
  SweepResult,
  SweepSessionsResponse,
  SweepableSession,
  TelemetrySnapshot,
  Ticket,
  TicketStage,
  WorkingTreeInspection,
  WorkspaceEntry,
  WorktreeStatus,
} from "../domain/types";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readString(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  if (typeof value !== "string") {
    throw new Error(`Expected string for "${key}"`);
  }
  return value;
}

function readOptionalString(record: Record<string, unknown>, key: string): string | undefined {
  const value = record[key];
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new Error(`Expected optional string for "${key}"`);
  }
  return value;
}

function readNumber(record: Record<string, unknown>, key: string): number {
  const value = record[key];
  if (typeof value !== "number") {
    throw new Error(`Expected number for "${key}"`);
  }
  return value;
}

function readOptionalNumber(record: Record<string, unknown>, key: string): number | undefined {
  const value = record[key];
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value !== "number") {
    throw new Error(`Expected optional number for "${key}"`);
  }
  return value;
}

function readBoolean(record: Record<string, unknown>, key: string): boolean {
  const value = record[key];
  if (typeof value !== "boolean") {
    throw new Error(`Expected boolean for "${key}"`);
  }
  return value;
}

function readOptionalBoolean(record: Record<string, unknown>, key: string, fallback: boolean): boolean {
  const value = record[key];
  if (value === undefined || value === null) {
    return fallback;
  }
  if (typeof value !== "boolean") {
    throw new Error(`Expected optional boolean for "${key}"`);
  }
  return value;
}

function readStringArray(record: Record<string, unknown>, key: string): readonly string[] {
  const value = record[key];
  if (value === undefined || value === null) {
    return [];
  }
  if (!Array.isArray(value)) {
    throw new Error(`Expected array for "${key}"`);
  }
  return value.map((item) => {
    if (typeof item !== "string") {
      throw new Error(`Expected string element in "${key}"`);
    }
    return item;
  });
}

function parseStage(value: string): TicketStage {
  switch (value) {
    case "explain":
    case "plan":
    case "in-progress":
    case "review":
    case "pr-ready":
    case "blocker":
      return value;
    default:
      throw new Error(`Unknown ticket stage "${value}"`);
  }
}

function parseCheckConclusion(value: string): CheckConclusion {
  switch (value) {
    case "none":
    case "pass":
    case "fail":
    case "pending":
      return value;
    default:
      return "none";
  }
}

function parseHandoffKind(value: string | undefined): HandoffKind {
  return value === "auto-resume" ? "auto-resume" : "human";
}

function parseDecisionChoice(value: string | undefined): DecisionChoice {
  switch (value) {
    case "approve":
    case "option-a":
    case "option-b":
    case "defer":
    case "drop":
      return value;
    default:
      return "";
  }
}

function parseSessionState(value: string): SessionState {
  switch (value) {
    case "active":
    case "expiring":
    case "warm":
    case "idle":
      return value;
    default:
      return "idle";
  }
}

function parsePullRequest(value: unknown): PullRequest {
  if (!isRecord(value)) {
    throw new Error("Expected pull request object");
  }
  return {
    number: readNumber(value, "number"),
    title: readString(value, "title"),
    state: readOptionalString(value, "state") ?? "OPEN",
    draft: readBoolean(value, "draft"),
    branch: readString(value, "branch"),
    headRefOid: readOptionalString(value, "headRefOid"),
    url: readString(value, "url"),
    mergedAt: readOptionalString(value, "mergedAt"),
    checks: parseCheckConclusion(readString(value, "checks")),
    provider: readString(value, "provider"),
  };
}

function parseTicket(value: unknown): Ticket {
  if (!isRecord(value)) {
    throw new Error("Expected ticket object");
  }
  const matchedRaw = value["matchedPr"];
  return {
    key: readString(value, "key"),
    title: readString(value, "title"),
    repo: readString(value, "repo"),
    relativeDir: readString(value, "relativeDir"),
    stage: parseStage(readString(value, "stage")),
    stageLabel: readString(value, "stageLabel"),
    artifacts: readStringArray(value, "artifacts"),
    files: readStringArray(value, "files"),
    reviewVerdict: readOptionalString(value, "reviewVerdict"),
    reviewHead: readOptionalString(value, "reviewHead"),
    hasBlockers: readBoolean(value, "hasBlockers"),
    openBlockers: readStringArray(value, "openBlockers"),
    worktree: readOptionalString(value, "worktree"),
    branch: readOptionalString(value, "branch"),
    prUrl: readOptionalString(value, "prUrl"),
    leftSummary: readOptionalString(value, "leftSummary"),
    updatedAt: readString(value, "updatedAt"),
    ageDays: readNumber(value, "ageDays"),
    isStale: readBoolean(value, "isStale"),
    resumePrompt: readString(value, "resumePrompt"),
    matchedPr: matchedRaw !== undefined && matchedRaw !== null ? parsePullRequest(matchedRaw) : undefined,
  };
}

function parseHandoff(value: unknown): Handoff {
  if (!isRecord(value)) {
    throw new Error("Expected handoff object");
  }
  return {
    filename: readString(value, "filename"),
    relativePath: readString(value, "relativePath"),
    title: readString(value, "title"),
    date: readString(value, "date"),
    summary: readString(value, "summary"),
    kind: parseHandoffKind(readOptionalString(value, "kind")),
    hasDecisions: readBoolean(value, "hasDecisions"),
    decisions: readStringArray(value, "decisions"),
    updatedAt: readString(value, "updatedAt"),
    ageDays: readNumber(value, "ageDays"),
    isStale: readBoolean(value, "isStale"),
  };
}

function parseDecisionItem(value: unknown): DecisionItem {
  if (!isRecord(value)) {
    throw new Error("Expected decision item object");
  }
  return {
    index: readNumber(value, "index"),
    title: readString(value, "title"),
    detail: readOptionalString(value, "detail"),
    options: readStringArray(value, "options"),
    choice: parseDecisionChoice(readOptionalString(value, "choice")),
    note: readOptionalString(value, "note") ?? "",
  };
}

export function parseDecisionGroup(value: unknown): DecisionGroup {
  if (!isRecord(value)) {
    throw new Error("Expected decision group object");
  }
  const sourceKind = readString(value, "sourceKind");
  if (sourceKind !== "handoff" && sourceKind !== "ticket") {
    throw new Error(`Unknown decision sourceKind "${sourceKind}"`);
  }
  const itemsRaw = value["items"];
  return {
    sourceKind,
    sourceId: readString(value, "sourceId"),
    title: readString(value, "title"),
    relativePath: readString(value, "relativePath"),
    sidecarPath: readString(value, "sidecarPath"),
    items: Array.isArray(itemsRaw) ? itemsRaw.map(parseDecisionItem) : [],
    decidedCount: readNumber(value, "decidedCount"),
    dispatchPrompt: readString(value, "dispatchPrompt"),
  };
}

function parseWorktree(value: unknown): WorktreeStatus {
  if (!isRecord(value)) {
    throw new Error("Expected worktree object");
  }
  const mergedRaw = value["mergedPr"];
  return {
    path: readString(value, "path"),
    branch: readString(value, "branch"),
    dirtyCount: readNumber(value, "dirtyCount"),
    dirtyFiles: readStringArray(value, "dirtyFiles"),
    isClean: readBoolean(value, "isClean"),
    isMerged: readBoolean(value, "isMerged"),
    isDetached: readOptionalBoolean(value, "isDetached", false),
    mergedPr: mergedRaw !== undefined && mergedRaw !== null ? parsePullRequest(mergedRaw) : undefined,
    canSafelyRemove: readOptionalBoolean(value, "canSafelyRemove", false),
  };
}

function parseFileConflict(value: unknown): FileConflict {
  if (!isRecord(value)) {
    throw new Error("Expected file conflict object");
  }
  return {
    file: readString(value, "file"),
    branches: readStringArray(value, "branches"),
    paths: readStringArray(value, "paths"),
  };
}

function parseRemoteBranchView(value: unknown): RemoteBranchView {
  if (!isRecord(value)) {
    throw new Error("Expected remote branch object");
  }
  const mergedRaw = value["mergedPr"];
  return {
    branch: readString(value, "branch"),
    mergedPr: mergedRaw !== undefined && mergedRaw !== null ? parsePullRequest(mergedRaw) : undefined,
  };
}

function parseRepo(value: unknown): RepoStatus {
  if (!isRecord(value)) {
    throw new Error("Expected repo object");
  }
  const worktreesRaw = value["worktrees"];
  const worktrees = Array.isArray(worktreesRaw) ? worktreesRaw.map(parseWorktree) : [];
  const mergedBranchesRaw = value["mergedRemoteBranches"];
  const mergedRemoteBranches = Array.isArray(mergedBranchesRaw)
    ? mergedBranchesRaw.map(parseRemoteBranchView)
    : [];
  const conflictsRaw = value["fileConflicts"];
  const fileConflicts = Array.isArray(conflictsRaw)
    ? conflictsRaw.map(parseFileConflict)
    : [];
  return {
    name: readString(value, "name"),
    rawPath: readString(value, "rawPath"),
    path: readString(value, "path"),
    remote: readString(value, "remote"),
    scope: readString(value, "scope"),
    missing: readBoolean(value, "missing"),
    branch: readString(value, "branch"),
    defaultBranch: readOptionalString(value, "defaultBranch"),
    ahead: readNumber(value, "ahead"),
    behind: readNumber(value, "behind"),
    dirtyCount: readNumber(value, "dirtyCount"),
    dirtyFiles: readStringArray(value, "dirtyFiles"),
    fileConflicts,
    worktrees,
    mergedRemoteBranches,
    openPrs: readNumber(value, "openPrs"),
    error: readOptionalString(value, "error"),
  };
}

function parseNote(value: unknown): Note {
  if (!isRecord(value)) {
    throw new Error("Expected note object");
  }
  return {
    filename: readString(value, "filename"),
    relativePath: readString(value, "relativePath"),
    title: readString(value, "title"),
    date: readString(value, "date"),
    summary: readString(value, "summary"),
    updatedAt: readString(value, "updatedAt"),
  };
}

function parseArchivedItem(value: unknown): ArchivedItem {
  if (!isRecord(value)) {
    throw new Error("Expected archived item object");
  }
  const kind = readString(value, "kind");
  if (kind !== "ticket" && kind !== "handoff") {
    throw new Error(`Unknown archived item kind "${kind}"`);
  }
  return {
    kind,
    id: readString(value, "id"),
    title: readString(value, "title"),
    relativePath: readString(value, "relativePath"),
    updatedAt: readString(value, "updatedAt"),
  };
}

export function parseWorkspaceEntry(value: unknown): WorkspaceEntry {
  if (!isRecord(value)) {
    throw new Error("Expected workspace entry object");
  }
  return {
    name: readString(value, "name"),
    root: readString(value, "root"),
    lastOpenedAt: readOptionalString(value, "lastOpenedAt"),
  };
}

export function parseSnapshot(raw: unknown): Snapshot {
  if (!isRecord(raw)) {
    throw new Error("Snapshot payload must be an object");
  }

  const workspaceRaw = raw["workspace"];
  if (!isRecord(workspaceRaw)) {
    throw new Error("Snapshot missing workspace object");
  }

  const workspacesRaw = raw["workspaces"];
  const handoffsRaw = raw["handoffs"];
  const ticketsRaw = raw["tickets"];
  const decisionsRaw = raw["decisions"];
  const reposRaw = raw["repos"];
  const notesRaw = raw["notes"];
  const archiveRaw = raw["archive"];

  return {
    workspace: {
      name: readString(workspaceRaw, "name"),
      root: readString(workspaceRaw, "root"),
      generatedAt: readString(workspaceRaw, "generatedAt"),
    },
    workspaces: Array.isArray(workspacesRaw) ? workspacesRaw.map(parseWorkspaceEntry) : [],
    handoffs: Array.isArray(handoffsRaw) ? handoffsRaw.map(parseHandoff) : [],
    tickets: Array.isArray(ticketsRaw) ? ticketsRaw.map(parseTicket) : [],
    decisions: Array.isArray(decisionsRaw) ? decisionsRaw.map(parseDecisionGroup) : [],
    repos: Array.isArray(reposRaw) ? reposRaw.map(parseRepo) : [],
    notes: Array.isArray(notesRaw) ? notesRaw.map(parseNote) : [],
    archive: Array.isArray(archiveRaw) ? archiveRaw.map(parseArchivedItem) : [],
    prNotice: readOptionalString(raw, "prNotice"),
  };
}

function parseActivityPhase(value: string | undefined): ActivityPhase | undefined {
  switch (value) {
    case "running-tool":
    case "waiting-input":
    case "thinking":
    case "idle":
      return value;
    default:
      return undefined;
  }
}

function parseSessionSurface(value: string | undefined): "cli" | "app" | undefined {
  if (value === "cli" || value === "app") {
    return value;
  }
  return undefined;
}

function parseSteerStatus(value: string): SteerStatus {
  switch (value) {
    case "running":
    case "done":
    case "error":
      return value;
    default:
      return "done";
  }
}

function parseSteerPermissionMode(value: string | undefined): PermissionMode | undefined {
  switch (value) {
    case "auto":
    case "bypass":
    case "acceptEdits":
    case "plan":
    case "default":
      return value;
    default:
      return undefined;
  }
}

function parseSteerState(value: unknown): SteerState | undefined {
  if (!isRecord(value)) {
    return undefined;
  }
  return {
    status: parseSteerStatus(readString(value, "status")),
    prompt: readString(value, "prompt"),
    permissionMode: parseSteerPermissionMode(readOptionalString(value, "permissionMode")),
    output: readOptionalString(value, "output"),
    error: readOptionalString(value, "error"),
    startedAt: readString(value, "startedAt"),
    finishedAt: readOptionalString(value, "finishedAt"),
  };
}

function parseAgentSession(value: unknown): AgentSession {
  if (!isRecord(value)) {
    throw new Error("Expected agent session object");
  }
  const harnessRaw = readString(value, "harness");
  const harness =
    harnessRaw === "codex"
      ? "codex"
      : harnessRaw === "antigravity"
        ? "antigravity"
        : "claude";
  return {
    harness,
    surface: parseSessionSurface(readOptionalString(value, "surface")),
    sessionId: readString(value, "sessionId"),
    shortId: readString(value, "shortId"),
    title: readString(value, "title"),
    cwd: readString(value, "cwd"),
    matchedRepo: readOptionalString(value, "matchedRepo"),
    belongsToWorkspace: readBoolean(value, "belongsToWorkspace"),
    branch: readOptionalString(value, "branch"),
    model: readOptionalString(value, "model"),
    contextTokens: readNumber(value, "contextTokens"),
    contextWindow: readNumber(value, "contextWindow"),
    compactionLimit: readOptionalNumber(value, "compactionLimit"),
    autoCompactPct: readOptionalNumber(value, "autoCompactPct"),
    compactError: readOptionalString(value, "compactError"),
    totalTokens: readNumber(value, "totalTokens"),
    cacheTtlMinutes: readNumber(value, "cacheTtlMinutes"),
    lastActivityAt: readString(value, "lastActivityAt"),
    cacheExpiresAt: readOptionalString(value, "cacheExpiresAt"),
    cacheRemainingSec: readNumber(value, "cacheRemainingSec"),
    state: parseSessionState(readString(value, "state")),
    activityPhase: parseActivityPhase(readOptionalString(value, "activityPhase")),
    activeTool: readOptionalString(value, "activeTool"),
    lastSnippet: readOptionalString(value, "lastSnippet"),
    estimatedCostUsd: readOptionalNumber(value, "estimatedCostUsd"),
    cacheHitRatio: readOptionalNumber(value, "cacheHitRatio"),
    lastSteer: parseSteerState(value["lastSteer"]),
    resumeCommand: readString(value, "resumeCommand"),
  };
}

export function parseRadarSnapshot(raw: unknown): RadarSnapshot {
  if (!isRecord(raw)) {
    throw new Error("Radar payload must be an object");
  }
  const sessionsRaw = raw["sessions"];
  return {
    sessions: Array.isArray(sessionsRaw) ? sessionsRaw.map(parseAgentSession) : [],
    activeCount: readNumber(raw, "activeCount"),
    expiringCount: readNumber(raw, "expiringCount"),
    generatedAt: readString(raw, "generatedAt"),
  };
}

export function parseFilePreview(raw: unknown): FilePreview {
  if (!isRecord(raw)) {
    throw new Error("File preview payload must be an object");
  }
  return {
    path: readString(raw, "path"),
    content: readString(raw, "content"),
    truncated: readBoolean(raw, "truncated"),
  };
}

export function parseSweepResult(raw: unknown): SweepResult {
  if (!isRecord(raw)) {
    throw new Error("Sweep response must be an object");
  }
  const succeeded = readStringArray(raw, "succeeded");
  const failedRaw = raw["failed"];
  const failed: { readonly id: string; readonly error: string }[] = [];
  if (Array.isArray(failedRaw)) {
    for (const item of failedRaw) {
      if (isRecord(item)) {
        failed.push({
          id: readString(item, "id"),
          error: readString(item, "error"),
        });
      }
    }
  }
  return { succeeded, failed };
}

function parseSessionSweepReason(value: string): SessionSweepReason {
  return value === "cache-expired" ? "cache-expired" : "stale";
}

function parseSweepableSession(value: unknown): SweepableSession {
  if (!isRecord(value)) {
    throw new Error("Expected sweepable session object");
  }
  const harnessRaw = readString(value, "harness");
  const harness = harnessRaw === "codex" ? "codex" : "claude";
  return {
    harness,
    sessionId: readString(value, "sessionId"),
    shortId: readString(value, "shortId"),
    title: readString(value, "title"),
    cwd: readString(value, "cwd"),
    matchedRepo: readOptionalString(value, "matchedRepo"),
    belongsToWorkspace: readBoolean(value, "belongsToWorkspace"),
    filePath: readString(value, "filePath"),
    sizeBytes: readNumber(value, "sizeBytes"),
    lastActivityAt: readString(value, "lastActivityAt"),
    ageDays: readNumber(value, "ageDays"),
    reason: parseSessionSweepReason(readString(value, "reason")),
  };
}

export function parseSweepSessionsResponse(raw: unknown): SweepSessionsResponse {
  if (!isRecord(raw)) {
    throw new Error("Sweep sessions response must be an object");
  }
  const sessionsRaw = raw["sessions"];
  return {
    sessions: Array.isArray(sessionsRaw) ? sessionsRaw.map(parseSweepableSession) : [],
    totalBytes: readNumber(raw, "totalBytes"),
    staleDays: readNumber(raw, "staleDays"),
  };
}

function parseChangedFile(value: unknown): ChangedFile {
  if (!isRecord(value)) {
    throw new Error("Expected changed file object");
  }
  return {
    path: readString(value, "path"),
    indexStatus: readString(value, "indexStatus"),
    worktreeStatus: readString(value, "worktreeStatus"),
    kind: readString(value, "kind"),
    staged: readBoolean(value, "staged"),
    unstaged: readBoolean(value, "unstaged"),
  };
}

function parseCommitSummary(value: unknown): CommitSummary {
  if (!isRecord(value)) {
    throw new Error("Expected commit summary object");
  }
  return {
    hash: readString(value, "hash"),
    shortHash: readString(value, "shortHash"),
    subject: readString(value, "subject"),
    author: readString(value, "author"),
    relativeTime: readString(value, "relativeTime"),
  };
}

export function parseWorkingTreeInspection(raw: unknown): WorkingTreeInspection {
  if (!isRecord(raw)) {
    throw new Error("Git inspect payload must be an object");
  }
  const filesRaw = raw["files"];
  const commitsRaw = raw["commits"];
  return {
    path: readString(raw, "path"),
    branch: readString(raw, "branch"),
    baseBranch: readOptionalString(raw, "baseBranch"),
    ahead: readNumber(raw, "ahead"),
    behind: readNumber(raw, "behind"),
    files: Array.isArray(filesRaw) ? filesRaw.map(parseChangedFile) : [],
    commits: Array.isArray(commitsRaw) ? commitsRaw.map(parseCommitSummary) : [],
    diffStat: readString(raw, "diffStat"),
    diff: readString(raw, "diff"),
    diffTruncated: readOptionalBoolean(raw, "diffTruncated", false),
  };
}

export function parseFileDiffPreview(raw: unknown): FileDiffPreview {
  if (!isRecord(raw)) {
    throw new Error("File diff payload must be an object");
  }
  return {
    path: readString(raw, "path"),
    file: readString(raw, "file"),
    diff: readString(raw, "diff"),
    truncated: readOptionalBoolean(raw, "truncated", false),
  };
}

function parseCommitFileChange(value: unknown): CommitFileChange {
  if (!isRecord(value)) {
    throw new Error("Expected commit file change object");
  }
  return {
    path: readString(value, "path"),
    kind: readString(value, "kind"),
    additions: readOptionalNumber(value, "additions") ?? 0,
    deletions: readOptionalNumber(value, "deletions") ?? 0,
    binary: readOptionalBoolean(value, "binary", false),
  };
}

export function parseCommitDetails(raw: unknown): CommitDetails {
  if (!isRecord(raw)) {
    throw new Error("Commit details payload must be an object");
  }
  const filesRaw = raw["files"];
  return {
    path: readString(raw, "path"),
    hash: readString(raw, "hash"),
    shortHash: readString(raw, "shortHash"),
    subject: readString(raw, "subject"),
    body: readOptionalString(raw, "body"),
    author: readString(raw, "author"),
    relativeTime: readString(raw, "relativeTime"),
    parents: readStringArray(raw, "parents"),
    files: Array.isArray(filesRaw) ? filesRaw.map(parseCommitFileChange) : [],
    diff: readString(raw, "diff"),
    diffTruncated: readOptionalBoolean(raw, "diffTruncated", false),
  };
}

function parsePRCheck(value: unknown): PRCheck {
  if (!isRecord(value)) {
    throw new Error("Expected PR check object");
  }
  return {
    name: readString(value, "name"),
    status: readString(value, "status"),
    conclusion: parseCheckConclusion(readString(value, "conclusion")),
    detailsUrl: readOptionalString(value, "detailsUrl"),
  };
}

function parsePRComment(value: unknown): PRComment {
  if (!isRecord(value)) {
    throw new Error("Expected PR comment object");
  }
  return {
    author: readString(value, "author"),
    body: readString(value, "body"),
    createdAt: readString(value, "createdAt"),
    path: readOptionalString(value, "path"),
    url: readOptionalString(value, "url"),
  };
}

export function parsePRDetails(raw: unknown): PRDetails {
  if (!isRecord(raw)) {
    throw new Error("PR details payload must be an object");
  }
  const checksRaw = raw["checks"];
  const commentsRaw = raw["comments"];
  return {
    number: readNumber(raw, "number"),
    title: readString(raw, "title"),
    state: readString(raw, "state"),
    draft: readOptionalBoolean(raw, "draft", false),
    url: readString(raw, "url"),
    baseBranch: readString(raw, "baseBranch"),
    headBranch: readString(raw, "headBranch"),
    reviewDecision: readOptionalString(raw, "reviewDecision"),
    mergeable: readOptionalString(raw, "mergeable"),
    additions: readNumber(raw, "additions"),
    deletions: readNumber(raw, "deletions"),
    changedFiles: readNumber(raw, "changedFiles"),
    checks: Array.isArray(checksRaw) ? checksRaw.map(parsePRCheck) : [],
    comments: Array.isArray(commentsRaw) ? commentsRaw.map(parsePRComment) : [],
    notice: readOptionalString(raw, "notice"),
  };
}

export function parseFolderPickResult(raw: unknown): FolderPickResult {
  if (!isRecord(raw)) {
    throw new Error("Folder picker payload must be an object");
  }
  return {
    path: readString(raw, "path"),
    cancelled: readOptionalBoolean(raw, "cancelled", false),
  };
}

export function parseSpawnLaneResult(raw: unknown): SpawnLaneResult {
  if (!isRecord(raw)) {
    throw new Error("Spawn lane response must be an object");
  }
  return {
    ticketKey: readString(raw, "ticketKey"),
    ticketDir: readString(raw, "ticketDir"),
    stateFile: readString(raw, "stateFile"),
    repoName: readString(raw, "repoName"),
    branch: readString(raw, "branch"),
    worktreePath: readString(raw, "worktreePath"),
    harness: readString(raw, "harness"),
    terminalLaunched: readOptionalBoolean(raw, "terminalLaunched", false),
  };
}

export function parseCompactSessionResult(raw: unknown): CompactSessionResult {
  if (!isRecord(raw)) {
    throw new Error("Compact session response must be an object");
  }
  return {
    compacted: readBoolean(raw, "compacted"),
    sessionId: readString(raw, "sessionId"),
    output: readOptionalString(raw, "output") ?? "",
  };
}

export function parseAutoCompactResult(raw: unknown): AutoCompactResult {
  if (!isRecord(raw)) {
    throw new Error("Auto-compact response must be an object");
  }
  const harnessRaw = readString(raw, "harness");
  const harness =
    harnessRaw === "codex"
      ? "codex"
      : harnessRaw === "antigravity"
        ? "antigravity"
        : "claude";
  return {
    harness,
    percent: readNumber(raw, "percent"),
    compactionLimit: readNumber(raw, "compactionLimit"),
  };
}

function parseSessionEventKind(value: string): SessionEventKind {
  switch (value) {
    case "user":
    case "assistant":
    case "tool":
    case "error":
      return value;
    default:
      return "assistant";
  }
}

function parseSessionEvent(value: unknown): SessionEvent {
  if (!isRecord(value)) {
    throw new Error("Expected session event object");
  }
  return {
    kind: parseSessionEventKind(readString(value, "kind")),
    at: readString(value, "at"),
    toolName: readOptionalString(value, "toolName"),
    target: readOptionalString(value, "target"),
    summary: readOptionalString(value, "summary"),
    detail: readOptionalString(value, "detail"),
    tokens: readOptionalNumber(value, "tokens"),
  };
}

export function parseSessionTimeline(raw: unknown): SessionTimeline {
  if (!isRecord(raw)) {
    throw new Error("Session timeline response must be an object");
  }
  const harnessRaw = readString(raw, "harness");
  const harness =
    harnessRaw === "codex"
      ? "codex"
      : harnessRaw === "antigravity"
        ? "antigravity"
        : "claude";
  const eventsRaw = raw["events"];
  return {
    harness,
    sessionId: readString(raw, "sessionId"),
    surface: parseSessionSurface(readOptionalString(raw, "surface")),
    events: Array.isArray(eventsRaw) ? eventsRaw.map(parseSessionEvent) : [],
  };
}

export function parseSteerSessionResult(raw: unknown): SteerSessionResult {
  if (!isRecord(raw)) {
    throw new Error("Steer session response must be an object");
  }
  return {
    sent: readBoolean(raw, "sent"),
    sessionId: readString(raw, "sessionId"),
    output: readOptionalString(raw, "output") ?? "",
  };
}

function parseHarnessKind(value: string): "claude" | "codex" | "antigravity" {
  if (value === "codex") {
    return "codex";
  }
  if (value === "antigravity") {
    return "antigravity";
  }
  return "claude";
}

function parseDailyTelemetry(value: unknown): DailyTelemetry {
  if (!isRecord(value)) {
    throw new Error("Expected daily telemetry object");
  }
  return {
    date: readString(value, "date"),
    claudeCostUsd: readNumber(value, "claudeCostUsd"),
    codexCostUsd: readNumber(value, "codexCostUsd"),
    antigravityCostUsd: readNumber(value, "antigravityCostUsd"),
    totalCostUsd: readNumber(value, "totalCostUsd"),
    cacheSavingsUsd: readNumber(value, "cacheSavingsUsd"),
    inputTokens: readNumber(value, "inputTokens"),
    cacheReadTokens: readNumber(value, "cacheReadTokens"),
    cacheCreationTokens: readNumber(value, "cacheCreationTokens"),
    outputTokens: readNumber(value, "outputTokens"),
    sessionsCount: readNumber(value, "sessionsCount"),
  };
}

function parseHarnessTelemetry(value: unknown): HarnessTelemetry {
  if (!isRecord(value)) {
    throw new Error("Expected harness telemetry object");
  }
  return {
    harness: parseHarnessKind(readString(value, "harness")),
    sessionsCount: readNumber(value, "sessionsCount"),
    inputTokens: readNumber(value, "inputTokens"),
    cacheReadTokens: readNumber(value, "cacheReadTokens"),
    cacheCreationTokens: readNumber(value, "cacheCreationTokens"),
    outputTokens: readNumber(value, "outputTokens"),
    totalTokens: readNumber(value, "totalTokens"),
    estimatedCostUsd: readNumber(value, "estimatedCostUsd"),
    cacheSavingsUsd: readNumber(value, "cacheSavingsUsd"),
    cacheHitRatio: readNumber(value, "cacheHitRatio"),
  };
}

function parseModelTelemetry(value: unknown): ModelTelemetry {
  if (!isRecord(value)) {
    throw new Error("Expected model telemetry object");
  }
  return {
    harness: parseHarnessKind(readString(value, "harness")),
    model: readString(value, "model"),
    sessionsCount: readNumber(value, "sessionsCount"),
    totalTokens: readNumber(value, "totalTokens"),
    estimatedCostUsd: readNumber(value, "estimatedCostUsd"),
    cacheSavingsUsd: readNumber(value, "cacheSavingsUsd"),
  };
}

function parseRepoTelemetry(value: unknown): RepoTelemetry {
  if (!isRecord(value)) {
    throw new Error("Expected repo telemetry object");
  }
  return {
    repo: readString(value, "repo"),
    sessionsCount: readNumber(value, "sessionsCount"),
    inputTokens: readNumber(value, "inputTokens"),
    cacheReadTokens: readNumber(value, "cacheReadTokens"),
    cacheCreationTokens: readNumber(value, "cacheCreationTokens"),
    outputTokens: readNumber(value, "outputTokens"),
    totalTokens: readNumber(value, "totalTokens"),
    estimatedCostUsd: readNumber(value, "estimatedCostUsd"),
    cacheSavingsUsd: readNumber(value, "cacheSavingsUsd"),
    cacheHitRatio: readOptionalNumber(value, "cacheHitRatio") ?? 0,
  };
}

function parseSessionCostSummary(value: unknown): SessionCostSummary {
  if (!isRecord(value)) {
    throw new Error("Expected session cost summary object");
  }
  return {
    harness: parseHarnessKind(readString(value, "harness")),
    surface: parseSessionSurface(readOptionalString(value, "surface")),
    sessionId: readString(value, "sessionId"),
    shortId: readString(value, "shortId"),
    title: readString(value, "title"),
    matchedRepo: readOptionalString(value, "matchedRepo"),
    belongsToWorkspace: readBoolean(value, "belongsToWorkspace"),
    model: readOptionalString(value, "model"),
    inputTokens: readNumber(value, "inputTokens"),
    cacheReadTokens: readNumber(value, "cacheReadTokens"),
    cacheCreationTokens: readNumber(value, "cacheCreationTokens"),
    outputTokens: readNumber(value, "outputTokens"),
    totalTokens: readNumber(value, "totalTokens"),
    estimatedCostUsd: readNumber(value, "estimatedCostUsd"),
    cacheSavingsUsd: readNumber(value, "cacheSavingsUsd"),
    cacheHitRatio: readOptionalNumber(value, "cacheHitRatio") ?? 0,
    lastActivityAt: readString(value, "lastActivityAt"),
  };
}

export function parseTelemetrySnapshot(raw: unknown): TelemetrySnapshot {
  if (!isRecord(raw)) {
    throw new Error("Telemetry response must be an object");
  }
  const dailyRaw = raw["daily"];
  const byHarnessRaw = raw["byHarness"];
  const byModelRaw = raw["byModel"];
  const byRepoRaw = raw["byRepo"];
  const topSessionsRaw = raw["topSessions"];
  return {
    days: readNumber(raw, "days"),
    totalCostUsd: readNumber(raw, "totalCostUsd"),
    dailyBurnRateUsd: readOptionalNumber(raw, "dailyBurnRateUsd") ?? 0,
    totalCacheSavingsUsd: readNumber(raw, "totalCacheSavingsUsd"),
    cacheHitRatio: readNumber(raw, "cacheHitRatio"),
    totalInputTokens: readNumber(raw, "totalInputTokens"),
    totalCacheReadTokens: readNumber(raw, "totalCacheReadTokens"),
    totalCacheCreationTokens: readNumber(raw, "totalCacheCreationTokens"),
    totalOutputTokens: readNumber(raw, "totalOutputTokens"),
    totalTokens: readNumber(raw, "totalTokens"),
    sessionsCount: readNumber(raw, "sessionsCount"),
    daily: Array.isArray(dailyRaw) ? dailyRaw.map(parseDailyTelemetry) : [],
    byHarness: Array.isArray(byHarnessRaw) ? byHarnessRaw.map(parseHarnessTelemetry) : [],
    byModel: Array.isArray(byModelRaw) ? byModelRaw.map(parseModelTelemetry) : [],
    byRepo: Array.isArray(byRepoRaw) ? byRepoRaw.map(parseRepoTelemetry) : [],
    topSessions: Array.isArray(topSessionsRaw) ? topSessionsRaw.map(parseSessionCostSummary) : [],
    generatedAt: readString(raw, "generatedAt"),
  };
}

export function parseSaveNoteResult(raw: unknown): SaveNoteResult {
  if (!isRecord(raw)) {
    throw new Error("Save note response must be an object");
  }
  return {
    path: readString(raw, "path"),
  };
}
