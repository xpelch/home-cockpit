# Home Cockpit

Portable, local-first CLI and embedded web UI for workspaces following the [Home Repo Pattern](https://www.aihero.dev/the-home-repo-pattern).

## Stack & Layout

- **Go (`1.25`, stdlib only)**:
  - `cmd/home-cockpit/`: CLI entrypoint, flags (`--port`, `--no-open`, `--version`), loopback listener, browser launch, graceful shutdown.
  - `internal/workspace/`: home-repo root discovery, `.cockpit.json` loader, `AGENTS.md` and `repos/*.md` repository table parser, persistent workspace registry.
  - `internal/scanner/`: active `tickets/`, `handoffs/`, `notes/`, and `archive/` scanners, workflow stage inference, resume prompt builder.
  - `internal/decisions/`: pending decision parser (`## Decisions` / `## À trancher`) and Markdown sidecar persistence.
  - `internal/radar/`: live scanner for Claude Code, Codex, and Antigravity (App & CLI) transcripts, context window & compaction tracking, cache TTL countdowns, live activity phase & snippet extraction, turn-by-turn activity timeline (`timeline.go`), multi-day cost & cache telemetry (`telemetry.go`), and sweepable session detection.
  - `internal/gitinfo/`: bounded concurrent `git status`, `git worktree list`, per-file unified diff, and commit history inspector.
  - `internal/prstatus/`: optional read-only `gh`/`glab` PR/MR list & PR detail/check enrichment with TTL cache and graceful fallback.
  - `internal/actions/`: path-containment validator, shell-free editor & terminal launchers, native OS folder picker (`picker.go`), session steering (`steer.go`), compaction & auto-compact config writers (`compact.go`), safe worktree/remote-branch/session sweepers, and new-lane spawner (`tickets/<KEY>/state.md` + isolated worktree).
  - `internal/server/`: HTTP JSON API, live SSE stream (`/api/events`), CSRF/Origin validation, and `//go:embed` SPA host.
- **Frontend (`web/`)**: Vite + React 19 + TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`) embedded via `web/embed.go`, featuring `Ctrl+K` `CommandPalette`, `FleetBoardView`, `TelemetryView`, lightweight syntax highlighting (`syntaxHighlight.ts`), full GFM Markdown rendering (`react-markdown` + `remark-gfm`), resizable workbench panes (`useResizableWidth.ts`, `ResizeHandle.tsx`), URL query state sync (`urlState.ts`), keyboard shortcuts (`Ctrl+K`, `1`–`7`, `/`, `r`, `n`, `?`, `Esc`), full-width `TicketWorkspace`, bidirectional Ticket ↔ Session linking (`sessionLink.ts`), and `NewLaneModal`.

## Commands

```sh
# Frontend checks & bundle (must run before go build / go test)
npm --prefix web run typecheck
npm --prefix web test
npm --prefix web run build

# Go checks & binary
gofmt -w .
go vet ./...
go test ./...
go build -o home-cockpit ./cmd/home-cockpit
```

## Design & Security Invariants

- **Design system**: Ledger aesthetic — cool desk (`#e4e7ec` / `#0d121c`), flat sheet (`#ffffff` / `#161e2e`), 3px double rules, rotated `-2deg` outline semantic stamps, precedent blush (`#f8ecea` / `#2b1b22`) reserved for blockers/decisions. Offline font stacks only.
- **Security**: Bind strictly to `127.0.0.1`. Require matching `Origin`/`Host` and per-session `X-Cockpit-Token` on `POST` mutations. Validate canonical path containment within allowed workspace/repo roots. Never invoke a shell when running external commands (`git`, `gh`, `glab`, editor, terminal). Protect default, release, and production branches from remote branch deletion or new-lane creation.
