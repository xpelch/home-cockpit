# Contributing to Home Cockpit

Contributions, bug reports, and feature ideas are welcome.

## Prerequisites

- **Go 1.25+** (the backend intentionally uses the Go standard library only — zero third-party Go module dependencies)
- **Node.js 22+** and `npm`
- **Git**

Optional CLIs used at runtime when available: `gh` (GitHub), `glab` (GitLab), `claude`, `codex`, `agy`.

## Local Development

1. Fork and clone the repository.
2. Install frontend dependencies:

   ```sh
   npm --prefix web ci
   ```

3. For fast UI iteration with hot reload, run the Go server and Vite dev server or rebuild `web/dist` before compiling the Go binary. Note that `web/embed.go` embeds `web/dist`, so `npm --prefix web run build` **must** succeed before running `go test ./...` or `go build`.

## Running Checks Before Opening a PR

Run all frontend and Go checks cleanly:

```sh
npm --prefix web run typecheck
npm --prefix web test
npm --prefix web run build

gofmt -w .
go vet ./...
go test ./...
go build ./cmd/home-cockpit
```

## Engineering Guidelines

- **Keep Go dependency-free**: Stick to the Go standard library unless there is a compelling reason discussed in an issue first.
- **Respect security invariants**:
  - Loopback binding (`127.0.0.1`) only.
  - Validate canonical path containment for filesystem operations.
  - Execute external commands (`git`, `gh`, `glab`, editors, terminals) directly without shell invocation.
  - Protect default, release, and production branches from deletion or accidental lane mutations.
- **Test coverage**: Add Go tests (`*_test.go`) or Vitest component/domain tests (`*.test.ts`/`*.test.tsx`) for new behavior and bug fixes, using synthetic/temporary fixtures with no personal paths or credentials.
