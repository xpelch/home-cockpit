package actions

import (
	"context"
	"errors"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/xpelch/home-cockpit/internal/gitinfo"
	"github.com/xpelch/home-cockpit/internal/workspace"
)

type recordingRunner struct {
	dir        string
	executable string
	args       []string
	err        error
}

func (runner *recordingRunner) Run(_ context.Context, dir string, name string, args ...string) ([]byte, error) {
	runner.dir = dir
	runner.executable = name
	runner.args = args
	return nil, runner.err
}

func TestResolveWithinAllowedRoots(t *testing.T) {
	base := t.TempDir()
	homeRoot := filepath.Join(base, "home-repo")
	siblingEvil := filepath.Join(base, "home-repo-evil")
	nestedFile := filepath.Join(homeRoot, "tickets", "ABC-1", "STATE.md")

	if err := os.MkdirAll(filepath.Dir(nestedFile), 0o755); err != nil {
		t.Fatalf("mkdir nested: %v", err)
	}
	if err := os.WriteFile(nestedFile, []byte("ok"), 0o644); err != nil {
		t.Fatalf("write nested: %v", err)
	}

	cases := []struct {
		name      string
		target    string
		wantError bool
	}{
		{name: "allows home root itself", target: homeRoot},
		{name: "allows nested file inside home root", target: nestedFile},
		{name: "rejects parent traversal", target: filepath.Join(homeRoot, "..", "outside.txt"), wantError: true},
		{name: "rejects sibling prefix collision", target: filepath.Join(siblingEvil, "secret.txt"), wantError: true},
	}

	for _, testCase := range cases {
		t.Run(testCase.name, func(t *testing.T) {
			_, err := ResolveWithinAllowedRoots(testCase.target, []string{homeRoot})
			if testCase.wantError && !errors.Is(err, ErrPathOutsideWorkspace) {
				t.Fatalf("ResolveWithinAllowedRoots error = %v, want %v", err, ErrPathOutsideWorkspace)
			}
			if !testCase.wantError && err != nil {
				t.Fatalf("ResolveWithinAllowedRoots unexpected error = %v", err)
			}
		})
	}
}

func TestOpenInEditor(t *testing.T) {
	runner := &recordingRunner{}
	target := `c:\Programming\home-repo\README.md`

	err := OpenInEditor(context.Background(), runner, []string{"code", "-g", "{path}"}, target)
	if err != nil {
		t.Fatalf("OpenInEditor error = %v", err)
	}
	if runner.executable != "code" || len(runner.args) != 2 || runner.args[0] != "-g" || runner.args[1] != target {
		t.Fatalf("unexpected invocation: %s %v", runner.executable, runner.args)
	}
}

func TestArchiveAndRestoreTicketAndHandoff(t *testing.T) {
	homeRoot := t.TempDir()
	config := workspace.Config{TicketsDir: "tickets", HandoffsDir: "handoffs"}

	ticketFile := filepath.Join(homeRoot, "tickets", "demo-1", "EXPLAIN.md")
	handoffFile := filepath.Join(homeRoot, "handoffs", "2026-11-22-resume.md")
	if err := os.MkdirAll(filepath.Dir(ticketFile), 0o755); err != nil {
		t.Fatalf("mkdir ticket: %v", err)
	}
	if err := os.MkdirAll(filepath.Dir(handoffFile), 0o755); err != nil {
		t.Fatalf("mkdir handoff: %v", err)
	}
	if err := os.WriteFile(ticketFile, []byte("# Demo"), 0o644); err != nil {
		t.Fatalf("write ticket: %v", err)
	}
	if err := os.WriteFile(handoffFile, []byte("# Resume"), 0o644); err != nil {
		t.Fatalf("write handoff: %v", err)
	}

	if _, err := ArchiveTicket(homeRoot, config, "../evil"); !errors.Is(err, ErrInvalidItemName) {
		t.Fatalf("expected ErrInvalidItemName, got %v", err)
	}

	archivedTicket, err := ArchiveTicket(homeRoot, config, "demo-1")
	if err != nil {
		t.Fatalf("ArchiveTicket error = %v", err)
	}
	if archivedTicket != "tickets/archive/demo-1" {
		t.Fatalf("archived path = %q", archivedTicket)
	}

	restoredTicket, err := RestoreTicket(homeRoot, config, "demo-1")
	if err != nil {
		t.Fatalf("RestoreTicket error = %v", err)
	}
	if restoredTicket != "tickets/demo-1" {
		t.Fatalf("restored path = %q", restoredTicket)
	}

	if _, err := ArchiveHandoff(homeRoot, config, "2026-11-22-resume.md"); err != nil {
		t.Fatalf("ArchiveHandoff error = %v", err)
	}
	if _, err := RestoreHandoff(homeRoot, config, "2026-11-22-resume.md"); err != nil {
		t.Fatalf("RestoreHandoff error = %v", err)
	}
}

func TestRemoveCleanMergedWorktree(t *testing.T) {
	cases := []struct {
		name       string
		status     gitinfo.WorktreeStatus
		prMerged   bool
		wantErr    bool
		wantCalled bool
	}{
		{
			name:    "rejects detached pool slot",
			status:  gitinfo.WorktreeStatus{Path: "/wt", Branch: "HEAD (detached)", IsClean: true, IsDetached: true},
			wantErr: true,
		},
		{
			name:    "rejects dirty worktree",
			status:  gitinfo.WorktreeStatus{Path: "/wt", Branch: "feat/x", IsClean: false, DirtyCount: 3, IsMerged: true},
			wantErr: true,
		},
		{
			name:    "rejects unmerged worktree without merged PR",
			status:  gitinfo.WorktreeStatus{Path: "/wt", Branch: "feat/x", IsClean: true, IsMerged: false},
			wantErr: true,
		},
		{
			name:       "allows clean worktree with squash-merged PR",
			status:     gitinfo.WorktreeStatus{Path: "/wt", Branch: "feat/traced-portraits", IsClean: true, IsMerged: false},
			prMerged:   true,
			wantCalled: true,
		},
	}

	for _, testCase := range cases {
		t.Run(testCase.name, func(t *testing.T) {
			runner := &recordingRunner{}
			err := RemoveCleanMergedWorktree(context.Background(), runner, "/repo", testCase.status.Path, testCase.status, testCase.prMerged)
			if testCase.wantErr && !errors.Is(err, ErrUnsafeWorktree) {
				t.Fatalf("error = %v, want %v", err, ErrUnsafeWorktree)
			}
			if !testCase.wantErr && err != nil {
				t.Fatalf("unexpected error = %v", err)
			}
			if testCase.wantCalled && runner.executable != "git" {
				t.Fatalf("expected git worktree remove invocation, got %q %v", runner.executable, runner.args)
			}
		})
	}
}

func TestDeleteMergedRemoteBranch(t *testing.T) {
	cases := []struct {
		name          string
		branch        string
		defaultBranch string
		isMerged      bool
		wantErr       bool
	}{
		{name: "rejects main", branch: "main", defaultBranch: "main", isMerged: true, wantErr: true},
		{name: "rejects dev", branch: "dev", defaultBranch: "main", isMerged: true, wantErr: true},
		{name: "rejects custom default branch", branch: "trunk", defaultBranch: "trunk", isMerged: true, wantErr: true},
		{name: "rejects RELEASES_PROD", branch: "RELEASES_PROD", defaultBranch: "", isMerged: true, wantErr: true},
		{name: "rejects unmerged branch", branch: "feat/wip", defaultBranch: "main", isMerged: false, wantErr: true},
		{name: "deletes merged feature branch", branch: "origin/feat/done", defaultBranch: "main", isMerged: true, wantErr: false},
	}

	for _, testCase := range cases {
		t.Run(testCase.name, func(t *testing.T) {
			runner := &recordingRunner{}
			err := DeleteMergedRemoteBranch(context.Background(), runner, "/repo", testCase.branch, testCase.defaultBranch, testCase.isMerged)
			if testCase.wantErr {
				if !errors.Is(err, ErrUnsafeRemoteBranch) {
					t.Fatalf("error = %v, want %v", err, ErrUnsafeRemoteBranch)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error = %v", err)
			}
			if runner.executable != "git" || len(runner.args) != 4 || runner.args[0] != "push" || runner.args[3] != "feat/done" {
				t.Fatalf("unexpected command: %s %v", runner.executable, runner.args)
			}
		})
	}
}

type scriptedRunner struct {
	calls    []string
	handlers func(joinedArgs string) ([]byte, error)
}

func (runner *scriptedRunner) Run(_ context.Context, _ string, _ string, args ...string) ([]byte, error) {
	joined := strings.Join(args, " ")
	runner.calls = append(runner.calls, joined)
	return runner.handlers(joined)
}

func TestDeleteMergedRemoteBranch_PrunesMissingRemoteRef(t *testing.T) {
	runner := &scriptedRunner{
		handlers: func(joined string) ([]byte, error) {
			if strings.HasPrefix(joined, "push origin --delete") {
				return []byte("error: unable to delete 'feat/gone': remote ref does not exist\n"), errors.New("exit 1")
			}
			if joined == "branch -dr origin/feat/gone" {
				return []byte("Deleted remote-tracking branch origin/feat/gone.\n"), nil
			}
			return nil, nil
		},
	}

	err := DeleteMergedRemoteBranch(context.Background(), runner, "/repo", "feat/gone", "main", true)
	if err != nil {
		t.Fatalf("expected missing remote ref to prune cleanly, got %v", err)
	}
	wantCalls := []string{
		"push origin --delete feat/gone",
		"branch -dr origin/feat/gone",
	}
	if !reflect.DeepEqual(runner.calls, wantCalls) {
		t.Fatalf("calls = %v, want %v", runner.calls, wantCalls)
	}
}

func TestDeleteMergedRemoteBranchesBatch(t *testing.T) {
	runner := &scriptedRunner{
		handlers: func(joined string) ([]byte, error) {
			switch {
			case joined == "ls-remote --heads origin":
				return []byte("111\trefs/heads/main\n222\trefs/heads/feat/live-a\n333\trefs/heads/feat/live-b\n"), nil
			case strings.HasPrefix(joined, "branch -dr"):
				return []byte(""), nil
			case strings.HasPrefix(joined, "push origin --delete"):
				return []byte(""), nil
			default:
				return nil, nil
			}
		},
	}

	mergedSet := map[string]bool{
		"feat/live-a": true,
		"feat/live-b": true,
		"feat/stale":  true,
		"main":        true,
	}
	succeeded, failed := DeleteMergedRemoteBranchesBatch(
		context.Background(),
		runner,
		"/repo",
		[]string{"feat/live-a", "feat/stale", "feat/live-b", "main", "feat/unmerged"},
		"main",
		mergedSet,
	)

	wantSucceeded := []string{"feat/stale", "feat/live-a", "feat/live-b"}
	if !reflect.DeepEqual(succeeded, wantSucceeded) {
		t.Fatalf("succeeded = %v, want %v", succeeded, wantSucceeded)
	}
	if len(failed) != 2 {
		t.Fatalf("expected 2 failures (main and unmerged), got %+v", failed)
	}
	for _, failure := range failed {
		if !errors.Is(failure.Err, ErrUnsafeRemoteBranch) {
			t.Fatalf("expected ErrUnsafeRemoteBranch for %s, got %v", failure.Branch, failure.Err)
		}
	}
	wantCalls := []string{
		"ls-remote --heads origin",
		"branch -dr origin/feat/stale",
		"push origin --delete feat/live-a feat/live-b",
	}
	if !reflect.DeepEqual(runner.calls, wantCalls) {
		t.Fatalf("calls = %v, want %v", runner.calls, wantCalls)
	}
}
