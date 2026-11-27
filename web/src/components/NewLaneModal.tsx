import { useEffect, useState, type ReactNode } from "react";
import { parsePermissionMode, permissionModeOptions } from "../domain/sessionPrefs";
import type { PermissionMode, RepoStatus, SpawnLaneInput } from "../domain/types";

export interface NewLaneInitialValues {
  readonly repoName?: string;
  readonly ticketKey?: string;
  readonly branch?: string;
  readonly prompt?: string;
}

interface NewLaneModalProps {
  readonly isOpen: boolean;
  readonly repos: readonly RepoStatus[];
  readonly initialValues?: NewLaneInitialValues | null;
  readonly isSubmitting: boolean;
  readonly errorMessage: string | null;
  readonly onClose: () => void;
  readonly onSubmit: (input: SpawnLaneInput) => void;
}

type HarnessChoice = "claude" | "codex" | "antigravity" | "";
type LaneTemplateId = "custom" | "bugfix" | "feature" | "review" | "research";

interface LaneTemplate {
  readonly id: LaneTemplateId;
  readonly label: string;
  readonly harness: HarnessChoice;
  readonly createWorktree: boolean;
  readonly prompt: string;
}

const laneTemplates: readonly LaneTemplate[] = [
  {
    id: "custom",
    label: "Custom (blank)",
    harness: "claude",
    createWorktree: true,
    prompt: "",
  },
  {
    id: "bugfix",
    label: "Bugfix + TDD",
    harness: "claude",
    createWorktree: true,
    prompt:
      "Reproduce the failure with a failing test first, implement the minimal fix, and verify the full test suite passes.",
  },
  {
    id: "feature",
    label: "Feature from ticket",
    harness: "claude",
    createWorktree: true,
    prompt:
      "Read the ticket acceptance criteria in full, plan the implementation, build with tests, and run branch-review before finishing.",
  },
  {
    id: "review",
    label: "Branch review & polish",
    harness: "codex",
    createWorktree: false,
    prompt:
      "Review all changes on the current branch for bugs, edge cases, and test coverage gaps.",
  },
  {
    id: "research",
    label: "Research & investigation",
    harness: "antigravity",
    createWorktree: false,
    prompt:
      "Investigate the root cause and write findings and recommendations before editing code.",
  },
];

function parseTemplateId(value: string): LaneTemplateId {
  switch (value) {
    case "bugfix":
    case "feature":
    case "review":
    case "research":
      return value;
    default:
      return "custom";
  }
}

function worktreePreviewPath(repo: RepoStatus | undefined, ticketKey: string): string {
  if (!repo) {
    return "";
  }
  const normalized = repo.path.replace(/\\/g, "/").replace(/\/+$/, "");
  const slashIdx = normalized.lastIndexOf("/");
  const parentDir = slashIdx >= 0 ? normalized.slice(0, slashIdx) : "";
  const cleanKey = ticketKey.trim() || "<ticket-key>";
  return parentDir ? `${parentDir}/${repo.name}-${cleanKey}` : `../${repo.name}-${cleanKey}`;
}

export function NewLaneModal({
  isOpen,
  repos,
  initialValues,
  isSubmitting,
  errorMessage,
  onClose,
  onSubmit,
}: NewLaneModalProps): ReactNode {
  const localRepos = repos.filter((repo) => !repo.missing);
  const [templateId, setTemplateId] = useState<LaneTemplateId>("custom");
  const [repoName, setRepoName] = useState<string>(() => localRepos[0]?.name ?? "");
  const [ticketKey, setTicketKey] = useState<string>("");
  const [branch, setBranch] = useState<string>("");
  const [harness, setHarness] = useState<HarnessChoice>("claude");
  const [permissionMode, setPermissionMode] = useState<PermissionMode>("auto");
  const [createWorktree, setCreateWorktree] = useState<boolean>(true);
  const [launchTerminal, setLaunchTerminal] = useState<boolean>(true);
  const [prompt, setPrompt] = useState<string>("");

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    setTemplateId("custom");
    setPermissionMode("auto");
    if (initialValues?.repoName) {
      setRepoName(initialValues.repoName);
    }
    setTicketKey(initialValues?.ticketKey ?? "");
    setBranch(initialValues?.branch ?? "");
    setPrompt(initialValues?.prompt ?? "");
  }, [initialValues, isOpen]);

  const applyTemplate = (nextId: LaneTemplateId): void => {
    setTemplateId(nextId);
    const chosen = laneTemplates.find((entry) => entry.id === nextId);
    if (!chosen || chosen.id === "custom") {
      return;
    }
    setHarness(chosen.harness);
    setCreateWorktree(chosen.createWorktree);
    setPrompt(chosen.prompt);
  };

  if (!isOpen) {
    return null;
  }

  const selectedRepo = localRepos.find((repo) => repo.name === repoName) ?? localRepos[0];
  const derivedBranch =
    branch.trim() !== ""
      ? branch.trim()
      : ticketKey.trim() !== ""
        ? `feat/${ticketKey.trim()}`
        : "";
  const canSubmit = !isSubmitting && selectedRepo !== undefined && ticketKey.trim() !== "";

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget && !isSubmitting) {
          onClose();
        }
      }}
    >
      <div
        className="modal-card"
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-lane-title"
      >
        <div className="modal-header">
          <div>
            <p className="section-heading" style={{ margin: 0 }}>
              New engineering lane
            </p>
            <h2 id="new-lane-title" className="drawer-title">
              Spawn Ticket &amp; Worktree
            </h2>
          </div>
          <button
            type="button"
            className="btn"
            onClick={onClose}
            disabled={isSubmitting}
          >
            Cancel
          </button>
        </div>

        <form
          className="modal-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (!canSubmit || !selectedRepo) {
              return;
            }
            onSubmit({
              repoName: selectedRepo.name,
              ticketKey: ticketKey.trim(),
              branch: branch.trim() !== "" ? branch.trim() : undefined,
              harness,
              permissionMode: harness !== "" ? permissionMode : undefined,
              prompt: prompt.trim() !== "" ? prompt.trim() : undefined,
              createWorktree,
              launchTerminal,
            });
          }}
        >
          {localRepos.length === 0 ? (
            <p className="ledger-row-note" style={{ color: "var(--hold)" }}>
              No local repositories are cloned in this workspace.
            </p>
          ) : null}

          <label className="modal-field">
            <span>Template</span>
            <select
              aria-label="Lane template"
              className="input-control"
              value={templateId}
              onChange={(event) => applyTemplate(parseTemplateId(event.target.value))}
              disabled={isSubmitting}
            >
              {laneTemplates.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.label}
                </option>
              ))}
            </select>
          </label>

          <label className="modal-field">
            <span>Repository</span>
            <select
              aria-label="Repository"
              className="input-control"
              value={selectedRepo?.name ?? ""}
              onChange={(event) => setRepoName(event.target.value)}
              disabled={isSubmitting || localRepos.length === 0}
            >
              {localRepos.map((repo) => (
                <option key={repo.name} value={repo.name}>
                  {repo.name} ({repo.branch || repo.defaultBranch || "local"})
                </option>
              ))}
            </select>
          </label>

          <label className="modal-field">
            <span>Ticket key</span>
            <input
              type="text"
              aria-label="Ticket key"
              className="input-control"
              placeholder="e.g. api-250 or ABC-123"
              value={ticketKey}
              onChange={(event) => setTicketKey(event.target.value)}
              disabled={isSubmitting}
              autoFocus
            />
          </label>

          <label className="modal-field">
            <span>Branch (optional)</span>
            <input
              type="text"
              aria-label="Branch"
              className="input-control"
              placeholder={
                ticketKey.trim() !== ""
                  ? `feat/${ticketKey.trim()}`
                  : "feat/<ticket-key>"
              }
              value={branch}
              onChange={(event) => setBranch(event.target.value)}
              disabled={isSubmitting}
            />
            {derivedBranch ? (
              <span className="ledger-row-note" style={{ margin: 0 }}>
                Target branch: <span className="code-chip">{derivedBranch}</span>
              </span>
            ) : null}
          </label>

          <div className="modal-field">
            <span>Launch agent</span>
            <div className="segmented-group" role="group" aria-label="Agent harness">
              <button
                type="button"
                aria-pressed={harness === "claude"}
                className={harness === "claude" ? "btn btn-choice-active" : "btn"}
                onClick={() => setHarness("claude")}
                disabled={isSubmitting}
              >
                Claude Code
              </button>
              <button
                type="button"
                aria-pressed={harness === "codex"}
                className={harness === "codex" ? "btn btn-choice-active" : "btn"}
                onClick={() => setHarness("codex")}
                disabled={isSubmitting}
              >
                Codex
              </button>
              <button
                type="button"
                aria-pressed={harness === "antigravity"}
                className={harness === "antigravity" ? "btn btn-choice-active" : "btn"}
                onClick={() => setHarness("antigravity")}
                disabled={isSubmitting}
              >
                Antigravity
              </button>
              <button
                type="button"
                aria-pressed={harness === ""}
                className={harness === "" ? "btn btn-choice-active" : "btn"}
                onClick={() => setHarness("")}
                disabled={isSubmitting}
              >
                Terminal only
              </button>
            </div>
          </div>

          {harness !== "" ? (
            <label className="modal-field">
              <span>Permission mode</span>
              <select
                aria-label="Permission mode"
                className="input-control"
                value={permissionMode}
                onChange={(event) => setPermissionMode(parsePermissionMode(event.target.value))}
                disabled={isSubmitting}
              >
                {permissionModeOptions.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          <label className="filter-field" style={{ cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={createWorktree}
              onChange={(event) => setCreateWorktree(event.target.checked)}
              disabled={isSubmitting}
            />
            <span>Create isolated worktree beside repo</span>
          </label>
          {createWorktree && selectedRepo ? (
            <div className="ledger-row-note" style={{ margin: 0 }}>
              Worktree path:{" "}
              <span className="code-chip">
                {worktreePreviewPath(selectedRepo, ticketKey)}
              </span>
            </div>
          ) : null}

          <label className="filter-field" style={{ cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={launchTerminal}
              onChange={(event) => setLaunchTerminal(event.target.checked)}
              disabled={isSubmitting}
            />
            <span>Open terminal immediately</span>
          </label>

          <label className="modal-field">
            <span>Initial prompt / task (saved to state.md)</span>
            <textarea
              aria-label="Initial prompt"
              className="input-control"
              rows={3}
              placeholder="Optional goal or acceptance criteria note..."
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              disabled={isSubmitting}
            />
          </label>

          {errorMessage ? (
            <p className="ledger-row-note" style={{ color: "var(--hold)", margin: 0 }}>
              {errorMessage}
            </p>
          ) : null}

          <div className="modal-actions">
            <button
              type="button"
              className="btn"
              onClick={onClose}
              disabled={isSubmitting}
            >
              Cancel
            </button>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={!canSubmit}
            >
              {isSubmitting ? "Spawning..." : "Spawn Lane"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
