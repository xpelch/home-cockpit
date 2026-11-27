package actions

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestArchiveAndDeleteAgentSession(t *testing.T) {
	fakeHome := t.TempDir()
	oldTime := time.Now().Add(-4 * 24 * time.Hour)

	// Claude session + sibling subagent folder
	claudeProject := filepath.Join(fakeHome, ".claude", "projects", "demo-proj")
	claudeSession := filepath.Join(claudeProject, "aaaa1111.jsonl")
	claudeSubDir := filepath.Join(claudeProject, "aaaa1111", "subagents")
	if err := os.MkdirAll(claudeSubDir, 0o755); err != nil {
		t.Fatalf("mkdir claude: %v", err)
	}
	if err := os.WriteFile(claudeSession, []byte("{}\n"), 0o644); err != nil {
		t.Fatalf("write claude session: %v", err)
	}
	if err := os.WriteFile(filepath.Join(claudeSubDir, "agent-1.jsonl"), []byte("{}\n"), 0o644); err != nil {
		t.Fatalf("write subagent: %v", err)
	}
	if err := os.Chtimes(claudeSession, oldTime, oldTime); err != nil {
		t.Fatalf("chtimes claude: %v", err)
	}

	// Archive Claude session (moves jsonl + sibling dir)
	archivedPath, err := ArchiveAgentSession(fakeHome, "claude", claudeSession)
	if err != nil {
		t.Fatalf("ArchiveAgentSession claude: %v", err)
	}
	if _, statErr := os.Stat(archivedPath); statErr != nil {
		t.Fatalf("expected archived claude file at %s: %v", archivedPath, statErr)
	}
	if _, statErr := os.Stat(filepath.Join(fakeHome, ".claude", "archived_projects", "demo-proj", "aaaa1111", "subagents", "agent-1.jsonl")); statErr != nil {
		t.Fatalf("expected sibling subagents folder moved: %v", statErr)
	}

	// Reject active session (< 5m)
	activeSession := filepath.Join(claudeProject, "bbbb2222.jsonl")
	if err := os.WriteFile(activeSession, []byte("{}\n"), 0o644); err != nil {
		t.Fatalf("write active: %v", err)
	}
	if _, err := ArchiveAgentSession(fakeHome, "claude", activeSession); !errors.Is(err, ErrSessionActive) {
		t.Fatalf("expected ErrSessionActive, got %v", err)
	}

	// Reject path outside ~/.claude/projects
	outsideFile := filepath.Join(fakeHome, "secret.jsonl")
	if err := os.WriteFile(outsideFile, []byte("{}\n"), 0o644); err != nil {
		t.Fatalf("write outside: %v", err)
	}
	if err := DeleteAgentSession(fakeHome, "claude", outsideFile); !errors.Is(err, ErrPathOutsideWorkspace) {
		t.Fatalf("expected ErrPathOutsideWorkspace, got %v", err)
	}

	// Codex archive + delete
	codexDir := filepath.Join(fakeHome, ".codex", "sessions", "2026", "11", "20")
	if err := os.MkdirAll(codexDir, 0o755); err != nil {
		t.Fatalf("mkdir codex: %v", err)
	}
	codexArchiveTarget := filepath.Join(codexDir, "rollout-1.jsonl")
	codexDeleteTarget := filepath.Join(codexDir, "rollout-2.jsonl")
	for _, target := range []string{codexArchiveTarget, codexDeleteTarget} {
		if err := os.WriteFile(target, []byte("{}\n"), 0o644); err != nil {
			t.Fatalf("write %s: %v", target, err)
		}
		if err := os.Chtimes(target, oldTime, oldTime); err != nil {
			t.Fatalf("chtimes %s: %v", target, err)
		}
	}

	archivedCodex, err := ArchiveAgentSession(fakeHome, "codex", codexArchiveTarget)
	if err != nil {
		t.Fatalf("ArchiveAgentSession codex: %v", err)
	}
	if filepath.Dir(archivedCodex) != filepath.Join(fakeHome, ".codex", "archived_sessions") {
		t.Fatalf("unexpected codex archive dir: %s", archivedCodex)
	}

	if err := DeleteAgentSession(fakeHome, "codex", codexDeleteTarget); err != nil {
		t.Fatalf("DeleteAgentSession codex: %v", err)
	}
	if _, statErr := os.Stat(codexDeleteTarget); !os.IsNotExist(statErr) {
		t.Fatalf("expected deleted codex session to be gone")
	}
}
