package radar

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestReadSessionTimeline_Claude(t *testing.T) {
	homeDir := t.TempDir()
	projectDir := filepath.Join(homeDir, ".claude", "projects", "demo")
	if err := os.MkdirAll(projectDir, 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}

	sessionID := "claude-sess-1"
	lines := strings.Join([]string{
		`{"type":"user","timestamp":"2026-11-27T10:00:00Z","message":{"role":"user","content":"Fix failing test"}}`,
		`{"type":"assistant","timestamp":"2026-11-27T10:00:05Z","message":{"role":"assistant","content":[{"type":"tool_use","name":"Read","input":{"file_path":"internal/server/server.go"}}],"usage":{"input_tokens":12000,"cache_read_input_tokens":30000}}}`,
		`{"type":"assistant","timestamp":"2026-11-27T10:00:10Z","isApiErrorMessage":true,"message":{"role":"assistant","model":"<synthetic>","content":"You've hit your 5-hour limit"}}`,
		`{"type":"assistant","timestamp":"2026-11-27T10:00:15Z","message":{"role":"assistant","content":[{"type":"text","text":"All tests pass now."}],"usage":{"input_tokens":15000,"cache_read_input_tokens":31000}}}`,
	}, "\n") + "\n"
	if err := os.WriteFile(filepath.Join(projectDir, sessionID+".jsonl"), []byte(lines), 0o644); err != nil {
		t.Fatalf("write transcript: %v", err)
	}

	scanner := NewScannerWithHome(homeDir, 24*time.Hour, nil)
	timeline, err := scanner.ReadSessionTimeline("claude", sessionID, 3)
	if err != nil {
		t.Fatalf("ReadSessionTimeline: %v", err)
	}

	if timeline.Surface != "cli" || len(timeline.Events) != 3 {
		t.Fatalf("unexpected timeline metadata/count: %+v", timeline)
	}
	if timeline.Events[0].Kind != "assistant" || timeline.Events[0].Summary != "All tests pass now." || timeline.Events[0].Tokens != 46000 {
		t.Fatalf("unexpected newest event: %+v", timeline.Events[0])
	}
	if timeline.Events[1].Kind != "error" || !strings.Contains(timeline.Events[1].Summary, "5-hour limit") {
		t.Fatalf("unexpected middle error event: %+v", timeline.Events[1])
	}
	if timeline.Events[2].Kind != "tool" || timeline.Events[2].ToolName != "Read" || timeline.Events[2].Target != "internal/server/server.go" {
		t.Fatalf("unexpected oldest kept tool event: %+v", timeline.Events[2])
	}
}

func TestReadSessionTimeline_CodexAndAntigravity(t *testing.T) {
	homeDir := t.TempDir()

	codexDir := filepath.Join(homeDir, ".codex", "sessions", "2026", "11", "27")
	if err := os.MkdirAll(codexDir, 0o755); err != nil {
		t.Fatalf("mkdir codex: %v", err)
	}
	codexID := "codex-abc"
	longCmd := "go test -count=1 ./internal/radar ./internal/server ./internal/gitinfo ./internal/prstatus && npm --prefix web run test"
	codexLines := strings.Join([]string{
		`{"type":"event_msg","timestamp":"2026-11-27T10:01:00Z","payload":{"type":"user_message","message":"Inspect git diff"}}`,
		`{"type":"response_item","timestamp":"2026-11-27T10:01:05Z","payload":{"type":"function_call","name":"shell_command","arguments":"{\"cmd\":\"` + longCmd + `\"}"}}`,
		`{"type":"event_msg","timestamp":"2026-11-27T10:01:10Z","payload":{"type":"agent_message","message":"Working tree is clean."}}`,
	}, "\n") + "\n"
	if err := os.WriteFile(filepath.Join(codexDir, "rollout-2026-11-27T10-01-00-"+codexID+".jsonl"), []byte(codexLines), 0o644); err != nil {
		t.Fatalf("write codex: %v", err)
	}

	scanner := NewScannerWithHome(homeDir, 24*time.Hour, nil)
	codexTimeline, err := scanner.ReadSessionTimeline("codex", codexID, 10)
	if err != nil {
		t.Fatalf("codex timeline: %v", err)
	}
	if codexTimeline.Surface != "cli" || len(codexTimeline.Events) != 3 {
		t.Fatalf("unexpected codex timeline: %+v", codexTimeline)
	}
	if codexTimeline.Events[1].ToolName != "shell_command" || codexTimeline.Events[1].Detail != longCmd {
		t.Fatalf("unexpected codex tool event: %+v", codexTimeline.Events[1])
	}
	if codexTimeline.Events[0].Detail != "" {
		t.Fatalf("expected short summary detail to be empty, got %q", codexTimeline.Events[0].Detail)
	}

	agyAppID := "app-123"
	agyAppDir := filepath.Join(homeDir, ".gemini", "antigravity", "brain", agyAppID, ".system_generated", "logs")
	agyCliID := "cli-123"
	agyCliDir := filepath.Join(homeDir, ".gemini", "antigravity-cli", "brain", agyCliID, ".system_generated", "logs")
	for _, dir := range []string{agyAppDir, agyCliDir} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatalf("mkdir agy: %v", err)
		}
	}

	agyLines := strings.Join([]string{
		fmt.Sprintf(`{"type":"USER_INPUT","created_at":"2026-11-27T10:02:00Z","content":"<USER_REQUEST>\nUpgrade UI\n</USER_REQUEST>"}`),
		`{"type":"PLANNER_RESPONSE","created_at":"2026-11-27T10:02:05Z","input_tokens":5000,"cache_read_tokens":20000,"tool_calls":[{"name":"read_file","args":{"Path":"\"c:/Programming/home-cockpit/web/src/App.tsx\""}}]}`,
	}, "\n") + "\n"
	if err := os.WriteFile(filepath.Join(agyAppDir, "transcript.jsonl"), []byte(agyLines), 0o644); err != nil {
		t.Fatalf("write agy app: %v", err)
	}
	if err := os.WriteFile(filepath.Join(agyCliDir, "transcript.jsonl"), []byte(agyLines), 0o644); err != nil {
		t.Fatalf("write agy cli: %v", err)
	}

	appTimeline, err := scanner.ReadSessionTimeline("antigravity", agyAppID, 10)
	if err != nil {
		t.Fatalf("agy app timeline: %v", err)
	}
	if appTimeline.Surface != "app" || len(appTimeline.Events) != 2 || appTimeline.Events[0].Target != "c:/Programming/home-cockpit/web/src/App.tsx" {
		t.Fatalf("unexpected agy app timeline: %+v", appTimeline)
	}

	cliTimeline, err := scanner.ReadSessionTimeline("antigravity", agyCliID, 10)
	if err != nil {
		t.Fatalf("agy cli timeline: %v", err)
	}
	if cliTimeline.Surface != "cli" {
		t.Fatalf("expected agy cli surface, got %q", cliTimeline.Surface)
	}
}

func TestReadSessionTimeline_ValidationAndNotFound(t *testing.T) {
	scanner := NewScannerWithHome(t.TempDir(), 24*time.Hour, nil)

	if _, err := scanner.ReadSessionTimeline("claude", "../secret", 10); err == nil {
		t.Fatalf("expected traversal sessionId to be rejected")
	}
	if _, err := scanner.ReadSessionTimeline("claude", "missing-id", 10); !errors.Is(err, ErrSessionNotFound) {
		t.Fatalf("expected ErrSessionNotFound, got %v", err)
	}
}

func TestReadSessionTimeline_FillsMissingTimestamps(t *testing.T) {
	base := t.TempDir()
	homeDir := filepath.Join(base, "home")
	claudeDir := filepath.Join(homeDir, ".claude", "projects", "demo")
	if err := os.MkdirAll(claudeDir, 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}

	lines := strings.Join([]string{
		`{"type":"user","timestamp":"2026-11-27T10:00:00Z","message":{"role":"user","content":"<cross-session-message from=\"local_1\" from-name=\"Coordinator\">Merge status?</cross-session-message>"}}`,
		`{"type":"assistant","message":{"role":"assistant","content":[{"type":"text","text":"All gates passed"}]}}`,
	}, "\n") + "\n"
	if err := os.WriteFile(filepath.Join(claudeDir, "missing-ts-1.jsonl"), []byte(lines), 0o644); err != nil {
		t.Fatalf("write: %v", err)
	}

	scanner := NewScannerWithHome(homeDir, 24*time.Hour, nil)
	timeline, err := scanner.ReadSessionTimeline("claude", "missing-ts-1", 10)
	if err != nil {
		t.Fatalf("ReadSessionTimeline: %v", err)
	}
	if len(timeline.Events) != 2 {
		t.Fatalf("len(Events) = %d, want 2", len(timeline.Events))
	}
	if timeline.Events[0].At.IsZero() || timeline.Events[0].At.Year() < 2020 {
		t.Fatalf("expected inherited timestamp, got %v", timeline.Events[0].At)
	}
	if timeline.Events[1].Summary != "[From Coordinator] Merge status?" {
		t.Fatalf("unexpected sanitized summary: %q", timeline.Events[1].Summary)
	}
}
