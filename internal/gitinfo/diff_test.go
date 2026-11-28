package gitinfo

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type diffStubRunner struct {
	responses map[string]string
}

func (runner *diffStubRunner) Run(_ context.Context, _ string, _ string, args ...string) ([]byte, error) {
	joined := strings.Join(args, " ")
	if out, ok := runner.responses[joined]; ok {
		return []byte(out), nil
	}
	return []byte(""), nil
}

func TestParseChangedFilesAndCommitLog(t *testing.T) {
	porcelain := strings.Join([]string{
		"## main...origin/main [ahead 2]",
		" M web/src/App.tsx",
		"A  internal/gitinfo/diff.go",
		"R  old/name.txt -> new/name.txt",
		"?? notes/scratch.md",
		"UU conflict.txt",
	}, "\n")

	files := ParseChangedFiles(porcelain)
	if len(files) != 5 {
		t.Fatalf("expected 5 changed files, got %d (%+v)", len(files), files)
	}
	if files[0].Path != "web/src/App.tsx" || files[0].Kind != "modified" || files[0].Staged || !files[0].Unstaged {
		t.Fatalf("unexpected modified file: %+v", files[0])
	}
	if files[1].Kind != "added" || !files[1].Staged || files[1].Unstaged {
		t.Fatalf("unexpected added file: %+v", files[1])
	}
	if files[2].Path != "new/name.txt" || files[2].Kind != "renamed" {
		t.Fatalf("unexpected renamed file: %+v", files[2])
	}
	if files[3].Path != "notes/scratch.md" || files[3].Kind != "untracked" {
		t.Fatalf("unexpected untracked file: %+v", files[3])
	}
	if files[4].Kind != "conflicted" {
		t.Fatalf("unexpected conflicted file: %+v", files[4])
	}

	logOutput := "abcdef1234567890\x1fabcdef1\x1ffix(diff): add inspector\x1fXavier\x1f2 hours ago\n"
	commits := ParseCommitLog(logOutput)
	if len(commits) != 1 || commits[0].ShortHash != "abcdef1" || commits[0].Subject != "fix(diff): add inspector" {
		t.Fatalf("unexpected commits: %+v", commits)
	}
}

func TestInspectWorkingTreeAndUntrackedFileDiff(t *testing.T) {
	repoDir := t.TempDir()
	untrackedPath := filepath.Join(repoDir, "notes", "new.txt")
	if err := os.MkdirAll(filepath.Dir(untrackedPath), 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	if err := os.WriteFile(untrackedPath, []byte("hello world\nline two\n"), 0o644); err != nil {
		t.Fatalf("write untracked: %v", err)
	}

	inspector := NewInspector(&diffStubRunner{
		responses: map[string]string{
			"status --porcelain=v1 -b":                                          "## feat/demo...origin/feat/demo [ahead 1]\n?? notes/new.txt\n",
			"symbolic-ref --short refs/remotes/origin/HEAD":                     "origin/main\n",
			"log --format=%H\x1f%h\x1f%s\x1f%an\x1f%ar -n 25 origin/main..HEAD": "11112222\x1f1111222\x1ffeat: initial\x1fXavier\x1f5 minutes ago\n",
			"diff --stat HEAD":                                                  " 1 file changed, 2 insertions(+)\n",
			"diff HEAD":                                                         "diff --git a/demo.go b/demo.go\n+added line\n",
		},
	})

	inspection, err := inspector.InspectWorkingTree(context.Background(), repoDir, "")
	if err != nil {
		t.Fatalf("InspectWorkingTree: %v", err)
	}
	if inspection.Branch != "feat/demo" || inspection.Ahead != 1 || len(inspection.Files) != 1 || len(inspection.Commits) != 1 {
		t.Fatalf("unexpected inspection: %+v", inspection)
	}

	fileDiff, truncated, err := inspector.InspectFileDiff(context.Background(), repoDir, "notes/new.txt")
	if err != nil {
		t.Fatalf("InspectFileDiff: %v", err)
	}
	if truncated || !strings.Contains(fileDiff, "+hello world") || !strings.Contains(fileDiff, "+++ b/notes/new.txt") {
		t.Fatalf("unexpected untracked file diff: %q", fileDiff)
	}

	if _, _, err := inspector.InspectFileDiff(context.Background(), repoDir, "../../secret.txt"); err == nil {
		t.Fatalf("expected traversal path to be rejected")
	}
}

func TestParseCommitFilesAndInspectCommit(t *testing.T) {
	nameStatus := strings.Join([]string{
		"M\tsrc/main.go",
		"A\tsrc/new.go",
		"R100\tsrc/old_name.go\tsrc/renamed.go",
		"D\tsrc/removed.go",
		"M\tassets/logo.png",
	}, "\n")
	numstat := strings.Join([]string{
		"12\t3\tsrc/main.go",
		"25\t0\tsrc/new.go",
		"4\t2\tsrc/{old_name.go => renamed.go}",
		"0\t18\tsrc/removed.go",
		"-\t-\tassets/logo.png",
	}, "\n")

	parsed := ParseCommitFiles(nameStatus, numstat)
	if len(parsed) != 5 {
		t.Fatalf("len(ParseCommitFiles) = %d, want 5 (%+v)", len(parsed), parsed)
	}
	if parsed[0].Path != "src/main.go" || parsed[0].Additions != 12 || parsed[0].Deletions != 3 {
		t.Fatalf("unexpected modified file stats: %+v", parsed[0])
	}
	if parsed[2].Path != "src/renamed.go" || parsed[2].Kind != "renamed" || parsed[2].Additions != 4 {
		t.Fatalf("unexpected renamed file stats: %+v", parsed[2])
	}
	if !parsed[4].Binary || parsed[4].Path != "assets/logo.png" {
		t.Fatalf("expected binary flag on logo.png: %+v", parsed[4])
	}

	repoDir := t.TempDir()
	mergeHash := "31d640f9c1234567890abcdef1234567890abcd"
	inspector := NewInspector(&diffStubRunner{
		responses: map[string]string{
			"show -s --format=%H\x1f%h\x1f%an\x1f%ar\x1f%P\x1f%s\x1f%b " + mergeHash:   mergeHash + "\x1f31d640f9c\x1fClaude\x1f2 hours ago\x1faaaa1111 bbbb2222\x1fMerge entrant cure\x1fDetailed body",
			"show -m --first-parent --format= --name-status " + mergeHash:              "M\tsrc/cure.c\n",
			"show -m --first-parent --format= --numstat " + mergeHash:                  "15\t2\tsrc/cure.c\n",
			"show -m --first-parent --format= --patch " + mergeHash:                    "diff --git a/src/cure.c b/src/cure.c\n+cure_fix();\n",
			"show -m --first-parent --format= --patch " + mergeHash + " -- src/cure.c": "diff --git a/src/cure.c b/src/cure.c\n+cure_fix();\n",
		},
	})

	details, err := inspector.InspectCommit(context.Background(), repoDir, mergeHash, "")
	if err != nil {
		t.Fatalf("InspectCommit: %v", err)
	}
	if details.ShortHash != "31d640f9c" || len(details.Parents) != 2 || details.Body != "Detailed body" {
		t.Fatalf("unexpected commit details: %+v", details)
	}
	if len(details.Files) != 1 || details.Files[0].Additions != 15 || !strings.Contains(details.Diff, "+cure_fix();") {
		t.Fatalf("unexpected merge files/diff: %+v", details)
	}

	singleFileDetails, err := inspector.InspectCommit(context.Background(), repoDir, mergeHash, "src/cure.c")
	if err != nil || !strings.Contains(singleFileDetails.Diff, "+cure_fix();") {
		t.Fatalf("single-file InspectCommit failed: %v (%+v)", err, singleFileDetails)
	}

	if _, err := inspector.InspectCommit(context.Background(), repoDir, "--exec=bad", ""); err == nil {
		t.Fatalf("expected invalid commit hash to be rejected")
	}
	if _, err := inspector.InspectCommit(context.Background(), repoDir, mergeHash, "../escape.txt"); err == nil {
		t.Fatalf("expected traversal file path to be rejected")
	}
}
