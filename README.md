# Home Cockpit

[![CI](https://github.com/xpelch/home-cockpit/actions/workflows/ci.yml/badge.svg)](https://github.com/xpelch/home-cockpit/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Go 1.25+](https://img.shields.io/badge/Go-1.25%2B-00ADD8.svg)

Portable, local-first AI engineering cockpit and embedded web UI for workspaces following the [Home Repo Pattern](https://www.aihero.dev/the-home-repo-pattern).

Compiles to a single dependency-free binary (embedded React SPA + Go stdlib backend) so you can drop it onto any Windows, macOS, or Linux workstation and supervise multiple home-repos, worktrees, pull requests, and AI coding agents from one place.

## Features

- **Needs You Triage**: Aggregates pending human decisions from handoffs (`## Decisions`) and ticket specs (`## À trancher`), blockers, failing CI checks, dirty repositories, and active agent sessions. Save verdicts (`Approve`, `Option A`/`B`, `Defer`, `Drop`) plus notes directly to Markdown sidecars and generate a ready-to-paste **Dispatch Prompt**.
- **Live Agent Radar (SSE) & Fleet Board**: Streams real-time status (`GET /api/events`) across **Claude Code** (`~/.claude/projects`), **Codex** (`~/.codex/sessions`), and **Antigravity App & CLI** (`~/.gemini/antigravity` & `~/.gemini/antigravity-cli`):
  - Switch between master-detail **Sessions** view and a 4-column **Fleet Board** (*Waiting on you*, *Running*, *Warm / Expiring*, *Idle / Cold*).
  - **Agent Steering**: Send follow-up prompts directly to live/idle CLI sessions (`Continue`, `Run tests and fix failures`, or custom prompt) and inspect the session's live **Working Tree Diff** alongside the turn-by-turn **Activity Timeline** (`GET /api/radar/timeline`).
  - Context usage meter, 1h/5m prompt-cache expiry countdowns, one-click **Compact**, and an interactive **Auto-compact** threshold slider (preserving 1M Claude context windows and syncing `modelSettings`).
  - Browser desktop notifications + live tab title attention counter (`Alerts` toggle) whenever a workspace agent waits for your input or prompt cache drops under 5 minutes.
  - Honest App vs. CLI compaction handling (one-click CLI compaction, copyable `/compact` command for Antigravity App desktop sessions).
  - One-click **Resume in Terminal**, copy resume command, open in **VS Code**, and bidirectional Ticket ↔ Session linking.
- **Cost, Tokens & Cache Telemetry (`5`)**: Aggregates multi-day spend estimates (`$`), prompt-cache savings, cache hit rates, daily stacked spend charts, per-harness/model breakdowns, and top sessions across 1d / 7d / 14d / 30d windows (`GET /api/radar/telemetry`).
- **Full Ticket Workspace & Syntax Highlighting**: Click any ticket or dirty repository count to inspect live `git status`, commits ahead/behind, syntax-highlighted per-file unified diffs (`/api/git/inspect`), optional `gh`/`glab` PR/MR checks and review comments (`/api/pr/details`), linked agent sessions, and full GitHub-Flavored Markdown previews with syntax-highlighted fenced code blocks and XSS-safe sanitization.
- **Command Palette (`Ctrl+K` / `Cmd+K`)**: Instant keyboard navigation across agents, tickets, repositories, notes, workspaces, and global actions.
- **+ New Lane (`n`)**: Creates `tickets/<KEY>/state.md`, adds an isolated sibling git worktree on a validated feature branch (protecting `main`, `master`, `dev`, release, and production branches), and launches a terminal with Claude Code, Codex, Antigravity, or a plain shell inside the new worktree.
- **1-Click Safe Sweep**: Groups merged PR tickets (`gh`/`glab`), merged remote origin branches (with protected-branch guards), auto-resume noise, sweepable agent sessions, and clean merged worktrees (strictly protecting detached pool slots and dirty trees) for reversible archiving and cleanup.
- **Workbench UX**: Persistent breadcrumb & live attention context bar, sequential `1`–`7` tab shortcuts, `j`/`k` list navigation, full-viewport resizable panes, native OS folder picker (Windows / macOS / Linux), persistent multi-home-repo switcher (`workspaces.json` + sibling auto-discovery), Light & Dark Ledger themes, URL query sync, and keyboard shortcuts (`Ctrl+K`, `1`–`7`, `j`/`k`, `/`, `r`, `n`, `?`, `Esc`).

## Quickstart

### Option A: Install script

```powershell
# Windows (installs into %LOCALAPPDATA%\Programs\home-cockpit\home-cockpit.exe)
.\scripts\install.ps1
```

```sh
# macOS / Linux (installs into ~/.local/bin/home-cockpit)
./scripts/install.sh
```

### Option B: Build from source

Requires **Go 1.25+** and **Node.js 22+** (only at build time; the resulting binary has zero runtime dependencies).

```sh
# 1. Build the embedded frontend bundle first (required before go build)
npm --prefix web ci
npm --prefix web run build

# 2. Build the Go binary for your OS
go build -o home-cockpit ./cmd/home-cockpit
# Windows:
# go build -o home-cockpit.exe ./cmd/home-cockpit

# 3. Launch against any home-repo (defaults to current directory)
./home-cockpit /path/to/your/home-repo
```

### CLI Flags

- `--port <port>`: loopback TCP port to listen on (default `4318`; `0` picks an ephemeral port)
- `--no-open`: do not launch the browser automatically
- `--version`: print version and exit
- `[path]`: optional path inside a home-repo (defaults to the current working directory)

## Optional `.cockpit.json`

Place `.cockpit.json` at the root of your home-repo to customize directories, stale thresholds, editor command, extra repositories, or issue tracker URL templates:

```json
{
  "name": "home-repo",
  "ticketsDir": "tickets",
  "handoffsDir": "handoffs",
  "notesDir": "notes",
  "staleDays": { "ticket": 7, "handoff": 3 },
  "editor": ["code", "-g", "{path}"],
  "trackers": {
    "api-service": "https://github.com/your-org/api-service/issues/{id}"
  }
}
```

## Development & Testing

`web/embed.go` embeds `web/dist`, so always run `npm --prefix web run build` before `go test` or `go build`:

```sh
# Frontend typecheck, unit tests, and production bundle
npm --prefix web run typecheck
npm --prefix web test
npm --prefix web run build

# Go formatting, static checks, tests, and binary
gofmt -w .
go vet ./...
go test ./...
go build -o home-cockpit ./cmd/home-cockpit
```

See [CONTRIBUTING.md](CONTRIBUTING.md) for guidelines on submitting pull requests.

## Security Model

- **Loopback only**: Binds strictly to `127.0.0.1`.
- **CSRF & Origin protection**: Enforces matching `Origin`/`Host` headers and a per-session `X-Cockpit-Token` on all `POST` mutations.
- **Path containment**: Validates canonical resolved paths against allowed workspace and repository roots before reading, writing, or launching tools.
- **No shell injection**: Invokes `git`, `gh`, `glab`, editors, terminals, and OS pickers directly without shell interpolation (`exec.Command`), and guards default/release/production branches against deletion or new-lane creation.

See [SECURITY.md](SECURITY.md) to report security issues.

## License

Released under the [MIT License](LICENSE).
