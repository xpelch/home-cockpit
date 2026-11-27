package gitinfo

import (
	"context"
	"errors"
	"path/filepath"
	"strings"
	"testing"

	"github.com/xpelch/home-cockpit/internal/workspace"
)

type fakeRunner struct {
	responses map[string]fakeResult
}

type fakeResult struct {
	output []byte
	err    error
}

func (runner fakeRunner) Run(_ context.Context, dir string, name string, args ...string) ([]byte, error) {
	key := filepath.Clean(dir) + "|" + name + " " + strings.Join(args, " ")
	if result, ok := runner.responses[key]; ok {
		return result.output, result.err
	}
	return nil, errors.New("unexpected command: " + key)
}

func TestParsePorcelainStatus(t *testing.T) {
	cases := []struct {
		name       string
		input      string
		wantBranch string
		wantAhead  int
		wantBehind int
		wantDirty  int
	}{
		{
			name:       "clean synced branch",
			input:      "## main...origin/main\n",
			wantBranch: "main",
		},
		{
			name:       "ahead behind and dirty",
			input:      "## feat/ui...origin/feat/ui [ahead 2, behind 1]\n M app.go\n?? new.go\n",
			wantBranch: "feat/ui",
			wantAhead:  2,
			wantBehind: 1,
			wantDirty:  2,
		},
		{
			name:       "detached head",
			input:      "## HEAD (no branch)\n",
			wantBranch: "HEAD (detached)",
		},
	}

	for _, testCase := range cases {
		t.Run(testCase.name, func(t *testing.T) {
			branch, ahead, behind, dirty := ParsePorcelainStatus(testCase.input)
			if branch != testCase.wantBranch || ahead != testCase.wantAhead || behind != testCase.wantBehind || dirty != testCase.wantDirty {
				t.Fatalf("got (%q, %d, %d, %d), want (%q, %d, %d, %d)",
					branch, ahead, behind, dirty,
					testCase.wantBranch, testCase.wantAhead, testCase.wantBehind, testCase.wantDirty)
			}
		})
	}
}

func TestInspector_InspectAllAndVerifyWorktree(t *testing.T) {
	existingRepo := t.TempDir()
	worktreeClean := t.TempDir()
	worktreeDetached := t.TempDir()
	missingRepo := filepath.Join(t.TempDir(), "does-not-exist")

	wtListOutput := strings.Join([]string{
		"worktree " + filepath.ToSlash(existingRepo) + "\nbranch refs/heads/main",
		"worktree " + filepath.ToSlash(worktreeClean) + "\nbranch refs/heads/feat/clean",
		"worktree " + filepath.ToSlash(worktreeDetached) + "\ndetached",
	}, "\n\n")

	runner := fakeRunner{
		responses: map[string]fakeResult{
			existingRepo + "|git status --porcelain=v1 -b": {
				output: []byte("## main...origin/main [ahead 1]\n"),
			},
			existingRepo + "|git worktree list --porcelain": {
				output: []byte(wtListOutput),
			},
			existingRepo + "|git branch --merged": {
				output: []byte("* main\n  feat/clean\n"),
			},
			worktreeClean + "|git status --porcelain=v1": {
				output: []byte(""),
			},
			worktreeDetached + "|git status --porcelain=v1": {
				output: []byte(""),
			},
		},
	}

	inspector := NewInspector(runner)
	statuses := inspector.InspectAll(context.Background(), []workspace.RepoMapping{
		{Name: "alpha", ResolvedPath: existingRepo},
		{Name: "missing", ResolvedPath: missingRepo},
	})

	if len(statuses) != 2 {
		t.Fatalf("len(statuses) = %d, want 2", len(statuses))
	}
	if statuses[0].Branch != "main" || len(statuses[0].Worktrees) != 2 {
		t.Fatalf("unexpected alpha status: %+v", statuses[0])
	}
	if !statuses[0].Worktrees[0].IsClean || !statuses[0].Worktrees[0].IsMerged || statuses[0].Worktrees[0].IsDetached {
		t.Fatalf("expected clean+merged attached worktree: %+v", statuses[0].Worktrees[0])
	}
	if !statuses[0].Worktrees[1].IsDetached {
		t.Fatalf("expected detached worktree flag: %+v", statuses[0].Worktrees[1])
	}
	if !statuses[1].Missing {
		t.Fatalf("expected missing repo flag: %+v", statuses[1])
	}

	verified, found, err := inspector.VerifyWorktreeClean(context.Background(), existingRepo, worktreeClean)
	if err != nil || !found || !verified.IsClean || !verified.IsMerged {
		t.Fatalf("VerifyWorktreeClean = (%+v, %v, %v), want clean+merged found", verified, found, err)
	}

	_, foundUnknown, err := inspector.VerifyWorktreeClean(context.Background(), existingRepo, filepath.Join(t.TempDir(), "unknown"))
	if err != nil || foundUnknown {
		t.Fatalf("expected found=false for unknown worktree, got found=%v err=%v", foundUnknown, err)
	}
}

func TestParseRemoteAndMergedBranches(t *testing.T) {
	remoteOut := "origin/HEAD\norigin/main\norigin/feat/done\norigin/fix/bug\n"
	remotes := ParseRemoteBranches(remoteOut)
	if len(remotes) != 3 || remotes[0] != "main" || remotes[1] != "feat/done" {
		t.Fatalf("ParseRemoteBranches = %v", remotes)
	}

	mergedOut := "  origin/HEAD -> origin/main\n  origin/main\n  origin/dev\n  origin/feat/done\n  upstream/other\n"
	merged := ParseMergedRemoteBranches(mergedOut, "main")
	if len(merged) != 1 || merged[0] != "feat/done" {
		t.Fatalf("ParseMergedRemoteBranches = %v, want [feat/done]", merged)
	}
}

func TestParsePorcelainDirtyFilesAndDetectFileConflicts(t *testing.T) {
	mainOut := "## main\n M internal/app.go\nR  old.go -> renamed.go\n?? extra.txt\n"
	mainFiles := ParsePorcelainDirtyFiles(mainOut)
	if len(mainFiles) != 3 || mainFiles[0] != "internal/app.go" || mainFiles[1] != "renamed.go" {
		t.Fatalf("unexpected dirty files: %v", mainFiles)
	}

	repoStatus := RepoStatus{
		Name:       "demo",
		Path:       "/repos/demo",
		Branch:     "main",
		DirtyFiles: mainFiles,
		Worktrees: []WorktreeStatus{
			{
				Path:       "/repos/demo-feat",
				Branch:     "feat/x",
				DirtyFiles: []string{"internal/app.go", "other.go"},
			},
			{
				Path:       "/repos/demo-clean",
				Branch:     "feat/y",
				DirtyFiles: []string{"unique.go"},
			},
		},
	}

	conflicts := DetectFileConflicts(repoStatus)
	if len(conflicts) != 1 || conflicts[0].File != "internal/app.go" || len(conflicts[0].Branches) != 2 {
		t.Fatalf("unexpected conflicts: %+v", conflicts)
	}
}
