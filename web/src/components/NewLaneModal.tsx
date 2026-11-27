import { useEffect, useState, type ReactNode } from "react";
import type { RepoStatus, SpawnLaneInput } from "../domain/types";

interface NewLaneModalProps {
  readonly isOpen: boolean;
  readonly repos: readonly RepoStatus[];
  readonly isSubmitting: boolean;
  readonly errorMessage: string | null;
  readonly onClose: () => void;
  readonly onSubmit: (input: SpawnLaneInput) => void;
}

type HarnessChoice = "claude" | "codex" | "antigravity" | "";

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
  isSubmitting,
  errorMessage,
  onClose,
  onSubmit,
}: NewLaneModalProps): ReactNode {
  const localRepos = repos.filter((repo) => !repo.missing);
  const [repoName, setRepoName] = useState<string>(() => localRepos[0]?.name ?? "");
  const [ticketKey, setTicketKey] = useState<string>("");
  const [branch, setBranch] = useState<string>("");
  const [harness, setHarness] = useState<HarnessChoice>("claude");
  const [createWorktree, setCreateWorktree] = useState<boolean>(true);
  const [launchTerminal, setLaunchTerminal] = useState<boolean>(true);
  const [prompt, setPrompt] = useState<string>("");

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    setTicketKey("");
    setBranch("");
    setPrompt("");
  }, [isOpen]);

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
