export type ActiveTab =
  | "needs-you"
  | "radar"
  | "sweep"
  | "tickets"
  | "repos"
  | "archive"
  | "telemetry";

export type TicketStage =
  | "explain"
  | "plan"
  | "in-progress"
  | "review"
  | "pr-ready"
  | "blocker";

export type StampTone = "ok" | "new" | "hold" | "other";

export type CheckConclusion = "none" | "pass" | "fail" | "pending";

export type HandoffKind = "human" | "auto-resume";

export type SessionState = "active" | "expiring" | "warm" | "idle";

export type DecisionChoice = "" | "approve" | "option-a" | "option-b" | "defer" | "drop";

export interface PullRequest {
  readonly number: number;
  readonly title: string;
  readonly state: string;
  readonly draft: boolean;
  readonly branch: string;
  readonly headRefOid?: string;
  readonly url: string;
  readonly mergedAt?: string;
  readonly checks: CheckConclusion;
  readonly provider: string;
}

export interface Ticket {
  readonly key: string;
  readonly title: string;
  readonly repo: string;
  readonly relativeDir: string;
  readonly stage: TicketStage;
  readonly stageLabel: string;
  readonly artifacts: readonly string[];
  readonly files: readonly string[];
  readonly reviewVerdict?: string;
  readonly reviewHead?: string;
  readonly hasBlockers: boolean;
  readonly openBlockers: readonly string[];
  readonly worktree?: string;
  readonly branch?: string;
  readonly prUrl?: string;
  readonly leftSummary?: string;
  readonly updatedAt: string;
  readonly ageDays: number;
  readonly isStale: boolean;
  readonly resumePrompt: string;
  readonly matchedPr?: PullRequest;
}

export interface Handoff {
  readonly filename: string;
  readonly relativePath: string;
  readonly title: string;
  readonly date: string;
  readonly summary: string;
  readonly kind: HandoffKind;
  readonly hasDecisions: boolean;
  readonly decisions: readonly string[];
  readonly updatedAt: string;
  readonly ageDays: number;
  readonly isStale: boolean;
}

export interface DecisionItem {
  readonly index: number;
  readonly title: string;
  readonly detail?: string;
  readonly options: readonly string[];
  readonly choice: DecisionChoice;
  readonly note: string;
}

export interface DecisionGroup {
  readonly sourceKind: "handoff" | "ticket";
  readonly sourceId: string;
  readonly title: string;
  readonly relativePath: string;
  readonly sidecarPath: string;
  readonly items: readonly DecisionItem[];
  readonly decidedCount: number;
  readonly dispatchPrompt: string;
}

export type ActivityPhase = "running-tool" | "waiting-input" | "thinking" | "idle";

export type PermissionMode = "auto" | "bypass" | "acceptEdits" | "plan" | "default";

export interface OpenTerminalInput {
  readonly path: string;
  readonly harness?: "claude" | "codex" | "antigravity";
  readonly sessionId?: string;
  readonly permissionMode?: PermissionMode;
}

export interface SpawnLaneInput {
  readonly repoName: string;
  readonly ticketKey: string;
  readonly branch?: string;
  readonly harness?: "claude" | "codex" | "antigravity" | "";
  readonly permissionMode?: PermissionMode;
  readonly prompt?: string;
  readonly createWorktree: boolean;
  readonly launchTerminal: boolean;
}

export interface CompactSessionInput {
  readonly harness: "claude" | "codex" | "antigravity";
  readonly surface?: "cli" | "app";
  readonly sessionId: string;
  readonly path?: string;
}

export interface CompactSessionResult {
  readonly compacted: boolean;
  readonly sessionId: string;
  readonly output: string;
}

export interface SteerSessionInput {
  readonly harness: "claude" | "codex" | "antigravity";
  readonly surface?: "cli" | "app";
  readonly sessionId: string;
  readonly path?: string;
  readonly prompt: string;
  readonly permissionMode?: PermissionMode;
}

export interface SteerSessionResult {
  readonly sent: boolean;
  readonly sessionId: string;
  readonly output: string;
}

export interface AutoCompactInput {
  readonly harness: "claude" | "codex" | "antigravity";
  readonly percent: number;
  readonly contextWindow?: number;
  readonly model?: string;
}

export interface AutoCompactResult {
  readonly harness: "claude" | "codex" | "antigravity";
  readonly percent: number;
  readonly compactionLimit: number;
}

export interface SpawnLaneResult {
  readonly ticketKey: string;
  readonly ticketDir: string;
  readonly stateFile: string;
  readonly repoName: string;
  readonly branch: string;
  readonly worktreePath: string;
  readonly harness: string;
  readonly terminalLaunched: boolean;
}

export type SteerStatus = "running" | "done" | "error";

export interface SteerState {
  readonly status: SteerStatus;
  readonly prompt: string;
  readonly permissionMode?: PermissionMode;
  readonly output?: string;
  readonly error?: string;
  readonly startedAt: string;
  readonly finishedAt?: string;
}

export interface AgentSession {
  readonly harness: "claude" | "codex" | "antigravity";
  readonly surface?: "cli" | "app";
  readonly sessionId: string;
  readonly shortId: string;
  readonly title: string;
  readonly cwd: string;
  readonly matchedRepo?: string;
  readonly belongsToWorkspace: boolean;
  readonly branch?: string;
  readonly model?: string;
  readonly contextTokens: number;
  readonly contextWindow: number;
  readonly compactionLimit?: number;
  readonly autoCompactPct?: number;
  readonly compactError?: string;
  readonly totalTokens: number;
  readonly cacheTtlMinutes: number;
  readonly lastActivityAt: string;
  readonly cacheExpiresAt?: string;
  readonly cacheRemainingSec: number;
  readonly state: SessionState;
  readonly activityPhase?: ActivityPhase;
  readonly activeTool?: string;
  readonly lastSnippet?: string;
  readonly estimatedCostUsd?: number;
  readonly cacheHitRatio?: number;
  readonly lastSteer?: SteerState;
  readonly resumeCommand: string;
}

export interface RadarSnapshot {
  readonly sessions: readonly AgentSession[];
  readonly activeCount: number;
  readonly expiringCount: number;
  readonly generatedAt: string;
}

export type SessionEventKind = "user" | "assistant" | "tool" | "error";

export interface SessionEvent {
  readonly kind: SessionEventKind;
  readonly at: string;
  readonly toolName?: string;
  readonly target?: string;
  readonly summary?: string;
  readonly detail?: string;
  readonly tokens?: number;
}

export interface SessionTimeline {
  readonly harness: "claude" | "codex" | "antigravity";
  readonly sessionId: string;
  readonly surface?: "cli" | "app";
  readonly events: readonly SessionEvent[];
}

export interface DailyTelemetry {
  readonly date: string;
  readonly claudeCostUsd: number;
  readonly codexCostUsd: number;
  readonly antigravityCostUsd: number;
  readonly totalCostUsd: number;
  readonly cacheSavingsUsd: number;
  readonly inputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheCreationTokens: number;
  readonly outputTokens: number;
  readonly sessionsCount: number;
}

export interface HarnessTelemetry {
  readonly harness: "claude" | "codex" | "antigravity";
  readonly sessionsCount: number;
  readonly inputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheCreationTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
  readonly estimatedCostUsd: number;
  readonly cacheSavingsUsd: number;
  readonly cacheHitRatio: number;
}

export interface ModelTelemetry {
  readonly harness: "claude" | "codex" | "antigravity";
  readonly model: string;
  readonly sessionsCount: number;
  readonly totalTokens: number;
  readonly estimatedCostUsd: number;
  readonly cacheSavingsUsd: number;
}

export interface RepoTelemetry {
  readonly repo: string;
  readonly sessionsCount: number;
  readonly inputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheCreationTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
  readonly estimatedCostUsd: number;
  readonly cacheSavingsUsd: number;
  readonly cacheHitRatio: number;
}

export interface SessionCostSummary {
  readonly harness: "claude" | "codex" | "antigravity";
  readonly surface?: "cli" | "app";
  readonly sessionId: string;
  readonly shortId: string;
  readonly title: string;
  readonly matchedRepo?: string;
  readonly belongsToWorkspace: boolean;
  readonly model?: string;
  readonly inputTokens: number;
  readonly cacheReadTokens: number;
  readonly cacheCreationTokens: number;
  readonly outputTokens: number;
  readonly totalTokens: number;
  readonly estimatedCostUsd: number;
  readonly cacheSavingsUsd: number;
  readonly cacheHitRatio: number;
  readonly lastActivityAt: string;
}

export interface TelemetrySnapshot {
  readonly days: number;
  readonly totalCostUsd: number;
  readonly dailyBurnRateUsd: number;
  readonly totalCacheSavingsUsd: number;
  readonly cacheHitRatio: number;
  readonly totalInputTokens: number;
  readonly totalCacheReadTokens: number;
  readonly totalCacheCreationTokens: number;
  readonly totalOutputTokens: number;
  readonly totalTokens: number;
  readonly sessionsCount: number;
  readonly daily: readonly DailyTelemetry[];
  readonly byHarness: readonly HarnessTelemetry[];
  readonly byModel: readonly ModelTelemetry[];
  readonly byRepo: readonly RepoTelemetry[];
  readonly topSessions: readonly SessionCostSummary[];
  readonly generatedAt: string;
}

export interface SaveNoteResult {
  readonly path: string;
}

export interface WorktreeStatus {
  readonly path: string;
  readonly branch: string;
  readonly dirtyCount: number;
  readonly dirtyFiles?: readonly string[];
  readonly isClean: boolean;
  readonly isMerged: boolean;
  readonly isDetached: boolean;
  readonly mergedPr?: PullRequest;
  readonly canSafelyRemove: boolean;
}

export interface FileConflict {
  readonly file: string;
  readonly branches: readonly string[];
  readonly paths: readonly string[];
}

export interface RemoteBranchView {
  readonly branch: string;
  readonly mergedPr?: PullRequest;
}

export interface RepoStatus {
  readonly name: string;
  readonly rawPath: string;
  readonly path: string;
  readonly remote: string;
  readonly scope: string;
  readonly missing: boolean;
  readonly branch: string;
  readonly defaultBranch?: string;
  readonly ahead: number;
  readonly behind: number;
  readonly dirtyCount: number;
  readonly dirtyFiles?: readonly string[];
  readonly fileConflicts?: readonly FileConflict[];
  readonly worktrees: readonly WorktreeStatus[];
  readonly mergedRemoteBranches: readonly RemoteBranchView[];
  readonly openPrs: number;
  readonly error?: string;
}

export interface Note {
  readonly filename: string;
  readonly relativePath: string;
  readonly title: string;
  readonly date: string;
  readonly summary: string;
  readonly updatedAt: string;
}

export interface ArchivedItem {
  readonly kind: "ticket" | "handoff";
  readonly id: string;
  readonly title: string;
  readonly relativePath: string;
  readonly updatedAt: string;
}

export interface WorkspaceEntry {
  readonly name: string;
  readonly root: string;
  readonly lastOpenedAt?: string;
}

export interface FolderPickResult {
  readonly path: string;
  readonly cancelled: boolean;
}

export interface WorkspaceInfo {
  readonly name: string;
  readonly root: string;
  readonly generatedAt: string;
}

export interface Snapshot {
  readonly workspace: WorkspaceInfo;
  readonly workspaces: readonly WorkspaceEntry[];
  readonly handoffs: readonly Handoff[];
  readonly tickets: readonly Ticket[];
  readonly decisions: readonly DecisionGroup[];
  readonly repos: readonly RepoStatus[];
  readonly notes: readonly Note[];
  readonly archive: readonly ArchivedItem[];
  readonly prNotice?: string;
}

export interface FilePreview {
  readonly path: string;
  readonly content: string;
  readonly truncated: boolean;
}

export interface SweepWorktreeTarget {
  readonly repoName: string;
  readonly worktree: WorktreeStatus;
}

export interface SweepRemoteBranchTarget {
  readonly repoName: string;
  readonly branch: string;
  readonly mergedPr?: PullRequest;
}

export type SessionSweepReason = "stale" | "cache-expired";
export type SessionSweepMode = "archive" | "delete";

export interface SweepableSession {
  readonly harness: "claude" | "codex";
  readonly sessionId: string;
  readonly shortId: string;
  readonly title: string;
  readonly cwd: string;
  readonly matchedRepo?: string;
  readonly belongsToWorkspace: boolean;
  readonly filePath: string;
  readonly sizeBytes: number;
  readonly lastActivityAt: string;
  readonly ageDays: number;
  readonly reason: SessionSweepReason;
}

export interface SweepSessionsResponse {
  readonly sessions: readonly SweepableSession[];
  readonly totalBytes: number;
  readonly staleDays: number;
}

export interface SweepItemInput {
  readonly kind: "ticket" | "handoff" | "worktree" | "remote-branch" | "session";
  readonly id: string;
  readonly repoName?: string;
  readonly deleteRemote?: boolean;
  readonly harness?: "claude" | "codex";
  readonly mode?: SessionSweepMode;
}

export interface SweepResult {
  readonly succeeded: readonly string[];
  readonly failed: readonly { readonly id: string; readonly error: string }[];
}

export interface SaveDecisionInput {
  readonly sourceKind: "handoff" | "ticket";
  readonly sourceId: string;
  readonly itemIndex: number;
  readonly choice: DecisionChoice;
  readonly note: string;
}

export interface ChangedFile {
  readonly path: string;
  readonly indexStatus: string;
  readonly worktreeStatus: string;
  readonly kind: string;
  readonly staged: boolean;
  readonly unstaged: boolean;
}

export interface CommitSummary {
  readonly hash: string;
  readonly shortHash: string;
  readonly subject: string;
  readonly author: string;
  readonly relativeTime: string;
}

export interface CommitFileChange {
  readonly path: string;
  readonly kind: string;
  readonly additions: number;
  readonly deletions: number;
  readonly binary: boolean;
}

export interface CommitDetails {
  readonly path: string;
  readonly hash: string;
  readonly shortHash: string;
  readonly subject: string;
  readonly body?: string;
  readonly author: string;
  readonly relativeTime: string;
  readonly parents: readonly string[];
  readonly files: readonly CommitFileChange[];
  readonly diff: string;
  readonly diffTruncated: boolean;
}

export interface WorkingTreeInspection {
  readonly path: string;
  readonly branch: string;
  readonly baseBranch?: string;
  readonly ahead: number;
  readonly behind: number;
  readonly files: readonly ChangedFile[];
  readonly commits: readonly CommitSummary[];
  readonly diffStat: string;
  readonly diff: string;
  readonly diffTruncated: boolean;
}

export interface FileDiffPreview {
  readonly path: string;
  readonly file: string;
  readonly diff: string;
  readonly truncated: boolean;
}

export interface PRCheck {
  readonly name: string;
  readonly status: string;
  readonly conclusion: CheckConclusion;
  readonly detailsUrl?: string;
}

export interface PRComment {
  readonly author: string;
  readonly body: string;
  readonly createdAt: string;
  readonly path?: string;
  readonly url?: string;
}

export interface PRDetails {
  readonly number: number;
  readonly title: string;
  readonly state: string;
  readonly draft: boolean;
  readonly url: string;
  readonly baseBranch: string;
  readonly headBranch: string;
  readonly reviewDecision?: string;
  readonly mergeable?: string;
  readonly additions: number;
  readonly deletions: number;
  readonly changedFiles: number;
  readonly checks: readonly PRCheck[];
  readonly comments: readonly PRComment[];
  readonly notice?: string;
}

export type AsyncState<T> =
  | { readonly status: "loading" }
  | { readonly status: "error"; readonly message: string }
  | { readonly status: "success"; readonly data: T };
