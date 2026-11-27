package actions

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/xpelch/home-cockpit/internal/scanner"
	"github.com/xpelch/home-cockpit/internal/workspace"
)

type laneCommandCall struct {
	dir  string
	exe  string
	args []string
}

type laneTestRunner struct {
	calls           []laneCommandCall
	branchExistsErr error
	worktreeAddErr  error
	terminalErr     error
}

func (runner *laneTestRunner) Run(_ context.Context, dir string, name string, args ...string) ([]byte, error) {
	copiedArgs := append([]string(nil), args...)
	runner.calls = append(runner.calls, laneCommandCall{dir: dir, exe: name, args: copiedArgs})

	if name == "git" && len(args) > 0 {
		switch args[0] {
		case "rev-parse":
			if runner.branchExistsErr != nil {
				return nil, runner.branchExistsErr
			}
			return []byte("abc123\n"), nil
		case "worktree":
			if runner.worktreeAddErr != nil {
				return []byte("worktree failed"), runner.worktreeAddErr
			}
			return nil, nil
		}
	}

	if name == "wt.exe" || name == "cmd" || name == "open" || name == "osascript" || name == "x-terminal-emulator" {
		if runner.terminalErr != nil {
			return []byte("terminal failed"), runner.terminalErr
		}
		return nil, nil
	}

	return nil, nil
}

func TestSpawnLane_CreatesWorktreeStateAndLaunchesTerminal(t *testing.T) {
	cases := []struct {
		name            string
		branchExistsErr error
		wantWorktreeArg []string
	}{
		{
			name:            "new branch creates worktree from base",
			branchExistsErr: errors.New("not found"),
			wantWorktreeArg: []string{"worktree", "add", "-b", "feat/demo-42"},
		},
		{
			name:            "existing branch checks out existing branch",
			branchExistsErr: nil,
			wantWorktreeArg: []string{"worktree", "add"},
		},
	}

	for _, testCase := range cases {
		t.Run(testCase.name, func(t *testing.T) {
			base := t.TempDir()
			homeRoot := filepath.Join(base, "home-repo")
			repoPath := filepath.Join(base, "demo")
			for _, dir := range []string{filepath.Join(homeRoot, "tickets"), repoPath} {
				if err := os.MkdirAll(dir, 0o755); err != nil {
					t.Fatalf("mkdir %s: %v", dir, err)
				}
			}

			runner := &laneTestRunner{branchExistsErr: testCase.branchExistsErr}
			now := time.Date(2026, 11, 27, 14, 0, 0, 0, time.UTC)
			repo := workspace.RepoMapping{Name: "demo", ResolvedPath: repoPath}

			result, err := SpawnLane(context.Background(), runner, SpawnLaneInput{
				HomeRoot:       homeRoot,
				TicketsDir:     "tickets",
				Repo:           repo,
				TicketKey:      "demo-42",
				BaseBranch:     "main",
				Harness:        "claude",
				Prompt:         "Implement feature 42",
				CreateWorktree: true,
				LaunchTerminal: true,
			}, now)
			if err != nil {
				t.Fatalf("SpawnLane: %v", err)
			}

			wantWorktreePath := filepath.Join(base, "demo-demo-42")
			if result.TicketKey != "demo-42" || result.Branch != "feat/demo-42" || result.WorktreePath != wantWorktreePath || !result.TerminalLaunched {
				t.Fatalf("unexpected result: %+v", result)
			}

			if len(runner.calls) != 3 {
				t.Fatalf("expected 3 runner calls (rev-parse, worktree add, terminal), got %d: %+v", len(runner.calls), runner.calls)
			}

			worktreeCall := runner.calls[1]
			if worktreeCall.exe != "git" || !reflect.DeepEqual(worktreeCall.args[:len(testCase.wantWorktreeArg)], testCase.wantWorktreeArg) {
				t.Fatalf("unexpected git worktree call: %+v", worktreeCall)
			}

			terminalCall := runner.calls[2]
			if terminalCall.dir != wantWorktreePath {
				t.Fatalf("terminal dir = %q, want %q", terminalCall.dir, wantWorktreePath)
			}

			config := workspace.Config{TicketsDir: "tickets"}
			tickets, err := scanner.ScanTickets(homeRoot, config, []workspace.RepoMapping{repo}, now)
			if err != nil {
				t.Fatalf("ScanTickets: %v", err)
			}
			if len(tickets) != 1 || tickets[0].Key != "demo-42" || tickets[0].Branch != "feat/demo-42" || tickets[0].Worktree != wantWorktreePath || tickets[0].LeftSummary != "Implement feature 42" {
				t.Fatalf("scanned ticket mismatch: %+v", tickets)
			}
		})
	}
}

func TestSpawnLane_WithoutWorktreeOrTerminal(t *testing.T) {
	base := t.TempDir()
	homeRoot := filepath.Join(base, "home-repo")
	repoPath := filepath.Join(base, "demo")
	if err := os.MkdirAll(homeRoot, 0o755); err != nil {
		t.Fatalf("mkdir home: %v", err)
	}
	if err := os.MkdirAll(repoPath, 0o755); err != nil {
		t.Fatalf("mkdir repo: %v", err)
	}

	runner := &laneTestRunner{}
	now := time.Date(2026, 11, 27, 14, 0, 0, 0, time.UTC)

	result, err := SpawnLane(context.Background(), runner, SpawnLaneInput{
		HomeRoot:       homeRoot,
		Repo:           workspace.RepoMapping{Name: "demo", ResolvedPath: repoPath},
		TicketKey:      "demo-99",
		Branch:         "fix/bug-99",
		CreateWorktree: false,
		LaunchTerminal: false,
	}, now)
	if err != nil {
		t.Fatalf("SpawnLane: %v", err)
	}
	if len(runner.calls) != 0 {
		t.Fatalf("expected zero runner calls, got %+v", runner.calls)
	}
	if result.WorktreePath != repoPath || result.TerminalLaunched || result.StateFile != "tickets/demo-99/state.md" {
		t.Fatalf("unexpected result: %+v", result)
	}
	raw, err := os.ReadFile(filepath.Join(homeRoot, "tickets", "demo-99", "state.md"))
	if err != nil || !strings.Contains(string(raw), "Kick off implementation in worktree.") {
		t.Fatalf("unexpected state.md content (%v): %s", err, string(raw))
	}

	agyResult, err := SpawnLane(context.Background(), runner, SpawnLaneInput{
		HomeRoot:       homeRoot,
		Repo:           workspace.RepoMapping{Name: "demo", ResolvedPath: repoPath},
		TicketKey:      "demo-agy",
		Harness:        "antigravity",
		CreateWorktree: false,
		LaunchTerminal: true,
	}, now)
	if err != nil {
		t.Fatalf("SpawnLane antigravity: %v", err)
	}
	if agyResult.Harness != "antigravity" || !agyResult.TerminalLaunched || len(runner.calls) != 1 {
		t.Fatalf("unexpected antigravity SpawnLane result: %+v calls=%+v", agyResult, runner.calls)
	}
}

func TestSpawnLane_ValidationAndConflicts(t *testing.T) {
	base := t.TempDir()
	homeRoot := filepath.Join(base, "home-repo")
	repoPath := filepath.Join(base, "demo")
	existingTicket := filepath.Join(homeRoot, "tickets", "demo-dup")
	existingWT := filepath.Join(base, "demo-demo-wtdup")
	for _, dir := range []string{existingTicket, repoPath, existingWT} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatalf("mkdir %s: %v", dir, err)
		}
	}

	now := time.Date(2026, 11, 27, 14, 0, 0, 0, time.UTC)
	validRepo := workspace.RepoMapping{Name: "demo", ResolvedPath: repoPath}

	cases := []struct {
		name    string
		input   SpawnLaneInput
		wantErr error
	}{
		{
			name:  "rejects path traversal ticket key",
			input: SpawnLaneInput{HomeRoot: homeRoot, Repo: validRepo, TicketKey: "../evil"},
		},
		{
			name:  "rejects archive ticket key",
			input: SpawnLaneInput{HomeRoot: homeRoot, Repo: validRepo, TicketKey: "archive"},
		},
		{
			name:  "rejects protected branch main",
			input: SpawnLaneInput{HomeRoot: homeRoot, Repo: validRepo, TicketKey: "demo-1", Branch: "main"},
		},
		{
			name:  "rejects protected branch RELEASES_PROD",
			input: SpawnLaneInput{HomeRoot: homeRoot, Repo: validRepo, TicketKey: "demo-1", Branch: "RELEASES_PROD"},
		},
		{
			name:  "rejects unsupported harness",
			input: SpawnLaneInput{HomeRoot: homeRoot, Repo: validRepo, TicketKey: "demo-1", Harness: "powershell"},
		},
		{
			name:  "rejects unsupported permission mode",
			input: SpawnLaneInput{HomeRoot: homeRoot, Repo: validRepo, TicketKey: "demo-1", Harness: "claude", PermissionMode: "invalid-mode"},
		},
		{
			name:  "rejects missing repo",
			input: SpawnLaneInput{HomeRoot: homeRoot, Repo: workspace.RepoMapping{Name: "missing", ResolvedPath: filepath.Join(base, "nope")}, TicketKey: "demo-1"},
		},
		{
			name:    "rejects existing ticket directory",
			input:   SpawnLaneInput{HomeRoot: homeRoot, Repo: validRepo, TicketKey: "demo-dup"},
			wantErr: ErrAlreadyExists,
		},
		{
			name:    "rejects existing worktree directory",
			input:   SpawnLaneInput{HomeRoot: homeRoot, Repo: validRepo, TicketKey: "demo-wtdup", CreateWorktree: true},
			wantErr: ErrAlreadyExists,
		},
	}

	for _, testCase := range cases {
		t.Run(testCase.name, func(t *testing.T) {
			runner := &laneTestRunner{}
			_, err := SpawnLane(context.Background(), runner, testCase.input, now)
			if err == nil {
				t.Fatalf("expected error, got nil")
			}
			if testCase.wantErr != nil && !errors.Is(err, testCase.wantErr) {
				t.Fatalf("error = %v, want %v", err, testCase.wantErr)
			}
		})
	}
}
