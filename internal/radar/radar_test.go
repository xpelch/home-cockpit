package radar

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/xpelch/home-cockpit/internal/workspace"
)

type fixedClock struct {
	now time.Time
}

func (clock fixedClock) Now() time.Time {
	return clock.now
}

func TestScanner_ClaudeAndCodexSessions(t *testing.T) {
	base := t.TempDir()
	fakeHome := filepath.Join(base, "userhome")
	homeRoot := filepath.Join(base, "home-repo")
	repoPath := filepath.Join(base, "fire_red_project")
	otherRepo := filepath.Join(base, "other-project")

	now := time.Date(2026, 11, 26, 18, 0, 0, 0, time.UTC)

	// 1. Active Claude session inside mapped repo (1h cache, active 30s ago)
	claudeDir := filepath.Join(fakeHome, ".claude", "projects", "fire-red")
	if err := os.MkdirAll(filepath.Join(claudeDir, "subagents"), 0o755); err != nil {
		t.Fatalf("mkdir claude: %v", err)
	}
	activeTS := now.Add(-30 * time.Second).Format(time.RFC3339)
	claudeActive := fmt.Sprintf(
		`{"type":"assistant","timestamp":%q,"cwd":%q,"gitBranch":"main","customTitle":"Gen4 Lane 1","message":{"model":"claude-opus-5-5","usage":{"input_tokens":10,"cache_creation_input_tokens":5000,"cache_read_input_tokens":350000,"output_tokens":400,"cache_creation":{"ephemeral_1h_input_tokens":5000,"ephemeral_5m_input_tokens":0}}}}`,
		activeTS, repoPath,
	)
	writeFileWithMTime(t, filepath.Join(claudeDir, "404431b3-1111-2222-3333-444455556666.jsonl"), claudeActive+"\n", now.Add(-30*time.Second))

	// Subagent transcript must be ignored
	writeFileWithMTime(t, filepath.Join(claudeDir, "subagents", "agent-123.jsonl"), claudeActive+"\n", now)

	// 2. Expiring Claude session (1h cache, last usage 52m ago -> 8m left)
	expiringTS := now.Add(-52 * time.Minute).Format(time.RFC3339)
	claudeExpiring := fmt.Sprintf(
		`{"type":"assistant","timestamp":%q,"cwd":%q,"gitBranch":"feat/x","message":{"model":"claude-sonnet-4-5","usage":{"input_tokens":4,"cache_creation_input_tokens":1000,"cache_read_input_tokens":120000,"cache_creation":{"ephemeral_1h_input_tokens":1000}}}}`,
		expiringTS, homeRoot,
	)
	writeFileWithMTime(t, filepath.Join(claudeDir, "bbbbbbbb-1111-2222-3333-444455556666.jsonl"), claudeExpiring+"\n", now.Add(-52*time.Minute))

	// 3. Codex session outside workspace (idle, >128KB to test head+tail seeking)
	codexDir := filepath.Join(fakeHome, ".codex", "sessions", "2026", "11", "26")
	if err := os.MkdirAll(codexDir, 0o755); err != nil {
		t.Fatalf("mkdir codex: %v", err)
	}
	codexHead := fmt.Sprintf(`{"type":"session_meta","timestamp":%q,"payload":{"session_id":"01a1faac-2c37-7650-ac00-ae40b51e897b","cwd":%q,"git":{"branch":"dev"}}}`, now.Add(-2*time.Hour).Format(time.RFC3339), otherRepo)
	padding := strings.Repeat(`{"type":"response_item","payload":{"type":"note"}}`+"\n", 3000)
	codexTail := fmt.Sprintf(`{"type":"event_msg","timestamp":%q,"payload":{"type":"token_count","info":{"total_token_usage":{"total_tokens":859000},"last_token_usage":{"input_tokens":102000},"model_context_window":475000}}}`, now.Add(-10*time.Minute).Format(time.RFC3339)) + "\n" +
		fmt.Sprintf(`{"type":"event_msg","timestamp":%q,"payload":{"type":"task_complete"}}`, now.Add(-10*time.Minute).Format(time.RFC3339))
	writeFileWithMTime(t, filepath.Join(codexDir, "rollout-2026-11-26-01a1faac.jsonl"), codexHead+"\n"+padding+codexTail+"\n", now.Add(-10*time.Minute))

	scanner := NewScannerWithHome(fakeHome, 24*time.Hour, fixedClock{now: now})
	snapshot := scanner.Scan(
		context.Background(),
		homeRoot,
		[]workspace.RepoMapping{{Name: "gen3-engine", ResolvedPath: repoPath}},
		nil,
	)

	if len(snapshot.Sessions) != 3 {
		t.Fatalf("len(Sessions) = %d, want 3 (%+v)", len(snapshot.Sessions), snapshot.Sessions)
	}
	if snapshot.ActiveCount != 1 || snapshot.ExpiringCount != 1 {
		t.Fatalf("counts = (active=%d, expiring=%d), want (1, 1)", snapshot.ActiveCount, snapshot.ExpiringCount)
	}

	// Workspace sessions sorted first: active, then expiring, then non-workspace idle.
	first := snapshot.Sessions[0]
	if first.State != StateActive || first.MatchedRepo != "gen3-engine" || first.ContextTokens != 355010 || first.ContextWindow != 1_000_000 {
		t.Fatalf("unexpected first session: %+v", first)
	}
	second := snapshot.Sessions[1]
	if second.State != StateExpiring || second.CacheRemainingSec != 480 {
		t.Fatalf("unexpected expiring session: %+v", second)
	}
	third := snapshot.Sessions[2]
	if third.Harness != "codex" || third.BelongsToWorkspace || third.ContextTokens != 102000 || third.ContextWindow != 475000 {
		t.Fatalf("unexpected codex tail-seeked session: %+v", third)
	}
}

func TestScanner_CompactionLimitsFromConfigs(t *testing.T) {
	base := t.TempDir()
	fakeHome := filepath.Join(base, "userhome")
	homeRoot := filepath.Join(base, "home-repo")
	repoPath := filepath.Join(base, "my-repo")
	codexRepo := filepath.Join(base, "codex-repo")
	now := time.Date(2026, 11, 26, 18, 0, 0, 0, time.UTC)

	for _, dir := range []string{
		filepath.Join(fakeHome, ".claude", "projects", "p1"),
		filepath.Join(fakeHome, ".codex", "sessions", "2026", "11", "26"),
		filepath.Join(homeRoot, ".claude"),
		filepath.Join(repoPath, ".claude"),
		filepath.Join(codexRepo, ".codex"),
	} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatalf("mkdir %s: %v", dir, err)
		}
	}

	// Global Claude settings: modelSettings autoCompactWindow = 400000 for opus-5-5, env override = 75%
	globalClaude := `{
  "env": { "CLAUDE_AUTOCOMPACT_PCT_OVERRIDE": "75" },
  "modelSettings": {
    "claude-opus-5-5": { "autoCompactWindow": 400000 }
  }
}`
	writeFileWithMTime(t, filepath.Join(fakeHome, ".claude", "settings.json"), globalClaude, now)

	// Project local override for repoPath: 500000 for claude-opus-5-5
	localClaude := `{
  "modelSettings": {
    "claude-opus-5-5": { "autoCompactWindow": 500000 }
  }
}`
	writeFileWithMTime(t, filepath.Join(repoPath, ".claude", "settings.local.json"), localClaude, now)

	// Global Codex config: 320000
	writeFileWithMTime(t, filepath.Join(fakeHome, ".codex", "config.toml"), "# comment\nmodel_auto_compact_token_limit = 320000\n", now)
	// Project Codex config override: 280000
	writeFileWithMTime(t, filepath.Join(codexRepo, ".codex", "config.toml"), "model_auto_compact_token_limit = 280000\n", now)

	ts := now.Add(-30 * time.Second).Format(time.RFC3339)
	// Session 1: Claude opus in homeRoot -> uses global 400000
	lineHome := fmt.Sprintf(`{"type":"assistant","timestamp":%q,"cwd":%q,"message":{"model":"claude-opus-5-5","usage":{"input_tokens":10,"cache_read_input_tokens":100000}}}`, ts, homeRoot)
	writeFileWithMTime(t, filepath.Join(fakeHome, ".claude", "projects", "p1", "aaaa1111.jsonl"), lineHome+"\n", now)

	// Session 2: Claude opus in repoPath -> overridden to 500000 by settings.local.json
	lineRepo := fmt.Sprintf(`{"type":"assistant","timestamp":%q,"cwd":%q,"message":{"model":"claude-opus-5-5","usage":{"input_tokens":10,"cache_read_input_tokens":100000}}}`, ts, repoPath)
	writeFileWithMTime(t, filepath.Join(fakeHome, ".claude", "projects", "p1", "bbbb2222.jsonl"), lineRepo+"\n", now)

	// Session 3: Claude haiku (no modelSettings entry) -> uses 75% of 200000 = 150000
	lineHaiku := fmt.Sprintf(`{"type":"assistant","timestamp":%q,"cwd":%q,"message":{"model":"claude-haiku-4-5","usage":{"input_tokens":10,"cache_read_input_tokens":50000}}}`, ts, homeRoot)
	writeFileWithMTime(t, filepath.Join(fakeHome, ".claude", "projects", "p1", "cccc3333.jsonl"), lineHaiku+"\n", now)

	// Session 4: Codex in codexRepo -> overridden to 280000
	codexHead := fmt.Sprintf(`{"type":"session_meta","timestamp":%q,"payload":{"session_id":"dddd4444","cwd":%q}}`, ts, codexRepo)
	codexTail := fmt.Sprintf(`{"type":"event_msg","timestamp":%q,"payload":{"type":"token_count","info":{"last_token_usage":{"input_tokens":90000},"model_context_window":475000}}}`, ts)
	writeFileWithMTime(t, filepath.Join(fakeHome, ".codex", "sessions", "2026", "11", "26", "rollout-dddd4444.jsonl"), codexHead+"\n"+codexTail+"\n", now)

	scanner := NewScannerWithHome(fakeHome, 24*time.Hour, fixedClock{now: now})
	snapshot := scanner.Scan(context.Background(), homeRoot, []workspace.RepoMapping{{Name: "my-repo", ResolvedPath: repoPath}}, nil)

	byID := make(map[string]AgentSession, len(snapshot.Sessions))
	for _, session := range snapshot.Sessions {
		byID[session.SessionID] = session
	}

	if byID["aaaa1111"].CompactionLimit != 400000 {
		t.Fatalf("global claude compactionLimit = %d, want 400000", byID["aaaa1111"].CompactionLimit)
	}
	if byID["bbbb2222"].CompactionLimit != 500000 {
		t.Fatalf("local override claude compactionLimit = %d, want 500000", byID["bbbb2222"].CompactionLimit)
	}
	if byID["cccc3333"].CompactionLimit != 150000 {
		t.Fatalf("pct override claude compactionLimit = %d, want 150000", byID["cccc3333"].CompactionLimit)
	}
	if byID["dddd4444"].CompactionLimit != 280000 {
		t.Fatalf("codex compactionLimit = %d, want 280000", byID["dddd4444"].CompactionLimit)
	}
}

func TestScanner_CodexDesktopLargeSessionMeta(t *testing.T) {
	base := t.TempDir()
	fakeHome := filepath.Join(base, "userhome")
	homeRoot := filepath.Join(base, "work-home-repo")
	now := time.Date(2026, 11, 26, 18, 0, 0, 0, time.UTC)

	codexDir := filepath.Join(fakeHome, ".codex", "sessions", "2026", "11", "26")
	if err := os.MkdirAll(codexDir, 0o755); err != nil {
		t.Fatalf("mkdir codex: %v", err)
	}
	if err := os.MkdirAll(homeRoot, 0o755); err != nil {
		t.Fatalf("mkdir homeRoot: %v", err)
	}

	// Simulate Codex Desktop App line 1 > 32 KB due to base_instructions.
	largeInstructions := strings.Repeat("rule ", 7000)
	ts := now.Add(-45 * time.Second).Format(time.RFC3339)
	headLine := fmt.Sprintf(
		`{"type":"session_meta","timestamp":%q,"payload":{"session_id":"01a1faac-2c37-7650-ac00-ae40b51e897b","cwd":%q,"runtime_workspace_roots":[%q],"base_instructions":%q,"git":{"branch":"main"}}}`,
		ts, homeRoot, homeRoot, largeInstructions,
	)
	padding := strings.Repeat(`{"type":"response_item","payload":{"type":"note"}}`+"\n", 3000)
	tailLine := fmt.Sprintf(
		`{"type":"event_msg","timestamp":%q,"payload":{"type":"token_count","info":{"last_token_usage":{"input_tokens":180222},"model_context_window":475000}}}`,
		ts,
	)

	filePath := filepath.Join(codexDir, "rollout-2026-11-20T15-35-50-01a1faac-2c37-7650-ac00-ae40b51e897b.jsonl")
	writeFileWithMTime(t, filePath, headLine+"\n"+padding+tailLine+"\n", now)

	scanner := NewScannerWithHome(fakeHome, 24*time.Hour, fixedClock{now: now})
	snapshot := scanner.Scan(context.Background(), homeRoot, nil, nil)

	if len(snapshot.Sessions) != 1 {
		t.Fatalf("len(Sessions) = %d, want 1", len(snapshot.Sessions))
	}
	session := snapshot.Sessions[0]
	if session.SessionID != "01a1faac-2c37-7650-ac00-ae40b51e897b" || session.ShortID != "01a1faac" {
		t.Fatalf("unexpected session ID: %+v", session)
	}
	if session.CWD != homeRoot || !session.BelongsToWorkspace || session.MatchedRepo != "work-home-repo" {
		t.Fatalf("expected session to match work-home-repo workspace: %+v", session)
	}
	if session.ContextTokens != 180222 || session.ContextWindow != 475000 || session.State != StateActive {
		t.Fatalf("unexpected token/state fields: %+v", session)
	}
}

func TestScanner_ScanSweepableSessions(t *testing.T) {
	base := t.TempDir()
	fakeHome := filepath.Join(base, "userhome")
	homeRoot := filepath.Join(base, "home-repo")
	now := time.Date(2026, 11, 26, 18, 0, 0, 0, time.UTC)

	claudeProj := filepath.Join(fakeHome, ".claude", "projects", "demo")
	subDir := filepath.Join(claudeProj, "stale-1111", "subagents")
	codexDir := filepath.Join(fakeHome, ".codex", "sessions", "2026", "11", "20")
	for _, dir := range []string{subDir, codexDir, homeRoot} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatalf("mkdir %s: %v", dir, err)
		}
	}

	// 1. Stale Claude session (4 days old) with subagent file
	staleTS := now.Add(-4 * 24 * time.Hour).Format(time.RFC3339)
	staleLine := fmt.Sprintf(`{"type":"assistant","timestamp":%q,"cwd":%q,"customTitle":"Old Task","message":{"model":"claude-opus-5-5","usage":{"input_tokens":10,"cache_read_input_tokens":100000,"cache_creation":{"ephemeral_1h_input_tokens":100}}}}`, staleTS, homeRoot)
	writeFileWithMTime(t, filepath.Join(claudeProj, "stale-1111.jsonl"), staleLine+"\n", now.Add(-4*24*time.Hour))
	writeFileWithMTime(t, filepath.Join(subDir, "agent-a.jsonl"), strings.Repeat("x", 200), now.Add(-4*24*time.Hour))

	// 2. Cache-expired Claude session (2 hours old, 1h cache expired)
	expiredTS := now.Add(-2 * time.Hour).Format(time.RFC3339)
	expiredLine := fmt.Sprintf(`{"type":"assistant","timestamp":%q,"cwd":%q,"customTitle":"Expired Cache","message":{"model":"claude-opus-5-5","usage":{"input_tokens":10,"cache_read_input_tokens":100000,"cache_creation":{"ephemeral_1h_input_tokens":100}}}}`, expiredTS, homeRoot)
	writeFileWithMTime(t, filepath.Join(claudeProj, "expired-2222.jsonl"), expiredLine+"\n", now.Add(-2*time.Hour))

	// 3. Active Claude session (3m ago) -> must be excluded
	activeTS := now.Add(-3 * time.Minute).Format(time.RFC3339)
	activeLine := fmt.Sprintf(`{"type":"assistant","timestamp":%q,"cwd":%q,"customTitle":"Active Now","message":{"model":"claude-opus-5-5","usage":{"input_tokens":10,"cache_read_input_tokens":100000,"cache_creation":{"ephemeral_1h_input_tokens":100}}}}`, activeTS, homeRoot)
	writeFileWithMTime(t, filepath.Join(claudeProj, "active-3333.jsonl"), activeLine+"\n", now.Add(-3*time.Minute))

	// 4. Stale Codex session (5 days old, outside workspace)
	codexTS := now.Add(-5 * 24 * time.Hour).Format(time.RFC3339)
	codexHead := fmt.Sprintf(`{"type":"session_meta","timestamp":%q,"payload":{"session_id":"codex-old-4444","cwd":"/other/repo"}}`, codexTS)
	writeFileWithMTime(t, filepath.Join(codexDir, "rollout-2026-11-21T10-00-00-codex-old-4444.jsonl"), codexHead+"\n", now.Add(-5*24*time.Hour))

	scanner := NewScannerWithHome(fakeHome, 24*time.Hour, fixedClock{now: now})
	sweepable := scanner.ScanSweepableSessions(context.Background(), homeRoot, nil, nil, 3)

	if len(sweepable) != 3 {
		t.Fatalf("len(sweepable) = %d, want 3 (%+v)", len(sweepable), sweepable)
	}
	if sweepable[0].SessionID != "stale-1111" || sweepable[0].Reason != "stale" || sweepable[0].SizeBytes < 200 {
		t.Fatalf("expected stale-1111 first with subagent size included: %+v", sweepable[0])
	}
	if sweepable[1].SessionID != "expired-2222" || sweepable[1].Reason != "cache-expired" {
		t.Fatalf("expected expired-2222 second with cache-expired: %+v", sweepable[1])
	}
	if sweepable[2].SessionID != "codex-old-4444" || sweepable[2].BelongsToWorkspace || sweepable[2].Reason != "stale" {
		t.Fatalf("expected codex-old-4444 third outside workspace: %+v", sweepable[2])
	}
}

func TestScanner_LiveAgentTelemetry(t *testing.T) {
	base := t.TempDir()
	fakeHome := filepath.Join(base, "userhome")
	homeRoot := filepath.Join(base, "home-repo")
	now := time.Date(2026, 11, 26, 18, 0, 0, 0, time.UTC)

	claudeProj := filepath.Join(fakeHome, ".claude", "projects", "demo")
	codexDir := filepath.Join(fakeHome, ".codex", "sessions", "2026", "11", "26")
	for _, dir := range []string{claudeProj, codexDir, homeRoot} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatalf("mkdir %s: %v", dir, err)
		}
	}

	recentTS := now.Add(-30 * time.Second).Format(time.RFC3339)
	claudeToolLine := fmt.Sprintf(
		`{"type":"assistant","timestamp":%q,"cwd":%q,"message":{"model":"claude-opus-5-5","content":[{"type":"text","text":"Running unit tests now."},{"type":"tool_use","name":"Bash"}],"usage":{"input_tokens":500,"cache_read_input_tokens":1000}}}`,
		recentTS, homeRoot,
	)
	writeFileWithMTime(t, filepath.Join(claudeProj, "tool-1111.jsonl"), claudeToolLine+"\n", now.Add(-30*time.Second))

	waitingTS := now.Add(-3 * time.Minute).Format(time.RFC3339)
	claudeWaitingLine := fmt.Sprintf(
		`{"type":"assistant","timestamp":%q,"cwd":%q,"message":{"model":"claude-opus-5-5","content":[{"type":"text","text":"Which terminal should we default to?"}],"usage":{"input_tokens":500,"cache_read_input_tokens":1000}}}`,
		waitingTS, homeRoot,
	)
	writeFileWithMTime(t, filepath.Join(claudeProj, "wait-2222.jsonl"), claudeWaitingLine+"\n", now.Add(-3*time.Minute))

	staleToolTS := now.Add(-15 * time.Minute).Format(time.RFC3339)
	claudeStaleLine := fmt.Sprintf(
		`{"type":"assistant","timestamp":%q,"cwd":%q,"message":{"model":"claude-opus-5-5","content":[{"type":"tool_use","name":"Read"}],"usage":{"input_tokens":500,"cache_read_input_tokens":1000}}}`,
		staleToolTS, homeRoot,
	)
	writeFileWithMTime(t, filepath.Join(claudeProj, "stale-3333.jsonl"), claudeStaleLine+"\n", now.Add(-15*time.Minute))

	codexHead := fmt.Sprintf(`{"type":"session_meta","timestamp":%q,"payload":{"session_id":"codex-live-4444","cwd":%q}}`, recentTS, homeRoot)
	codexTurn := fmt.Sprintf(`{"type":"event_msg","timestamp":%q,"payload":{"type":"task_started"}}`, recentTS)
	codexCall := fmt.Sprintf(`{"type":"response_item","timestamp":%q,"payload":{"type":"function_call","name":"exec_command"}}`, recentTS)
	codexMsg := fmt.Sprintf(`{"type":"event_msg","timestamp":%q,"payload":{"type":"agent_message","message":"Inspecting worktree changes"}}`, recentTS)
	writeFileWithMTime(
		t,
		filepath.Join(codexDir, "rollout-2026-11-26T17-59-30-codex-live-4444.jsonl"),
		strings.Join([]string{codexHead, codexTurn, codexMsg, codexCall}, "\n")+"\n",
		now.Add(-30*time.Second),
	)

	scanner := NewScannerWithHome(fakeHome, 24*time.Hour, fixedClock{now: now})
	snapshot := scanner.Scan(context.Background(), homeRoot, nil, nil)

	byID := make(map[string]AgentSession)
	for _, session := range snapshot.Sessions {
		byID[session.SessionID] = session
	}

	if byID["tool-1111"].ActivityPhase != "running-tool" || byID["tool-1111"].ActiveTool != "Bash" {
		t.Fatalf("expected tool-1111 running-tool Bash, got %+v", byID["tool-1111"])
	}
	if byID["wait-2222"].ActivityPhase != "waiting-input" || byID["wait-2222"].LastSnippet != "Which terminal should we default to?" {
		t.Fatalf("expected wait-2222 waiting-input with snippet, got %+v", byID["wait-2222"])
	}
	if byID["stale-3333"].ActivityPhase != "idle" || byID["stale-3333"].ActiveTool != "" {
		t.Fatalf("expected stale-3333 downgraded to idle, got %+v", byID["stale-3333"])
	}
	if byID["codex-live-4444"].ActivityPhase != "running-tool" || byID["codex-live-4444"].ActiveTool != "exec_command" || byID["codex-live-4444"].LastSnippet != "Inspecting worktree changes" {
		t.Fatalf("expected codex-live-4444 running-tool exec_command + snippet, got %+v", byID["codex-live-4444"])
	}
}

func TestScanner_ClaudeSyntheticRateLimitAndTaskNotification(t *testing.T) {
	base := t.TempDir()
	fakeHome := filepath.Join(base, "userhome")
	homeRoot := filepath.Join(base, "home-repo")
	now := time.Date(2026, 11, 27, 13, 30, 0, 0, time.UTC)

	claudeProj := filepath.Join(fakeHome, ".claude", "projects", "demo")
	for _, dir := range []string{claudeProj, homeRoot} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatalf("mkdir %s: %v", dir, err)
		}
	}

	realTS := now.Add(-10 * time.Hour).Format(time.RFC3339)
	realAssistantLine := fmt.Sprintf(
		`{"type":"assistant","timestamp":%q,"cwd":%q,"message":{"model":"claude-opus-5-5","content":[{"type":"text","text":"Waiting for the merge ctest notification."}],"usage":{"input_tokens":123,"cache_read_input_tokens":294000}}}`,
		realTS, homeRoot,
	)
	taskNotificationLine := fmt.Sprintf(
		`{"type":"user","timestamp":%q,"cwd":%q,"message":{"role":"user","content":"<task-notification><task-id>b5fw13ey5</task-id></task-notification>"}}`,
		realTS, homeRoot,
	)

	expiredResetsAt := now.Add(-2 * time.Hour).Unix()
	expiredSyntheticLine := fmt.Sprintf(
		`{"type":"assistant","timestamp":%q,"cwd":%q,"isApiErrorMessage":true,"error":"rate_limit","apiErrorParams":{"rate_limit_info":{"resetsAt":%d}},"message":{"model":"<synthetic>","usage":{"input_tokens":0},"content":[{"type":"text","text":"You've hit your 5-hour limit · resets 10:30pm (America/Toronto)"}]}}`,
		realTS, homeRoot, expiredResetsAt,
	)
	writeFileWithMTime(
		t,
		filepath.Join(claudeProj, "expired-limit-1111.jsonl"),
		strings.Join([]string{realAssistantLine, taskNotificationLine, expiredSyntheticLine}, "\n")+"\n",
		now.Add(-10*time.Hour),
	)

	activeResetsAt := now.Add(45 * time.Minute).Unix()
	activeSyntheticLine := fmt.Sprintf(
		`{"type":"assistant","timestamp":%q,"cwd":%q,"isApiErrorMessage":true,"error":"rate_limit","apiErrorParams":{"rate_limit_info":{"resetsAt":%d}},"message":{"model":"<synthetic>","usage":{"input_tokens":0},"content":[{"type":"text","text":"You've hit your 5-hour limit · resets 10:30pm (America/Toronto)"}]}}`,
		realTS, homeRoot, activeResetsAt,
	)
	writeFileWithMTime(
		t,
		filepath.Join(claudeProj, "active-limit-2222.jsonl"),
		strings.Join([]string{realAssistantLine, activeSyntheticLine}, "\n")+"\n",
		now.Add(-5*time.Minute),
	)

	scanner := NewScannerWithHome(fakeHome, 24*time.Hour, fixedClock{now: now})
	snapshot := scanner.Scan(context.Background(), homeRoot, nil, nil)

	byID := make(map[string]AgentSession)
	for _, session := range snapshot.Sessions {
		byID[session.SessionID] = session
	}

	expired := byID["expired-limit-1111"]
	if expired.Model != "claude-opus-5-5" || expired.ContextTokens != 294123 {
		t.Fatalf("expected expired-limit-1111 to preserve model and contextTokens, got %+v", expired)
	}
	if expired.LastSnippet != "Waiting for the merge ctest notification." {
		t.Fatalf("expected expired-limit-1111 snippet to skip task-notification and expired rate-limit, got %q", expired.LastSnippet)
	}

	active := byID["active-limit-2222"]
	if active.Model != "claude-opus-5-5" || active.ContextTokens != 294123 {
		t.Fatalf("expected active-limit-2222 to preserve model and contextTokens, got %+v", active)
	}
	if active.LastSnippet != "You've hit your 5-hour limit · resets 10:30pm (America/Toronto)" || active.ActivityPhase != "idle" {
		t.Fatalf("expected active-limit-2222 to show active rate-limit snippet and idle phase, got %+v", active)
	}
}

func TestScanner_AntigravitySessions(t *testing.T) {
	base := t.TempDir()
	fakeHome := filepath.Join(base, "userhome")
	homeRoot := filepath.Join(base, "home-repo")
	parentID := "328df99f-ff86-48bf-aaff-383f615ee193"
	childID := "8bc09f5a-81fa-47d8-b234-51545cb0e9f1"
	now := time.Date(2026, 11, 27, 14, 0, 0, 0, time.UTC)

	parentLogDir := filepath.Join(fakeHome, ".gemini", "antigravity", "brain", parentID, ".system_generated", "logs")
	parentSubDir := filepath.Join(fakeHome, ".gemini", "antigravity", "brain", parentID, ".system_generated", "subagents")
	childLogDir := filepath.Join(fakeHome, ".gemini", "antigravity", "brain", childID, ".system_generated", "logs")
	annotationsDir := filepath.Join(fakeHome, ".gemini", "antigravity", "annotations")

	for _, dir := range []string{homeRoot, parentLogDir, parentSubDir, childLogDir, annotationsDir} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatalf("mkdir %s: %v", dir, err)
		}
	}

	homeURI := "file:///" + strings.ReplaceAll(filepath.ToSlash(homeRoot), ":", "%3A")
	subagentJSON := fmt.Sprintf(`{"conversationId":%q,"workspaceUris":[%q]}`, childID, homeURI)
	if err := os.WriteFile(filepath.Join(parentSubDir, childID+".json"), []byte(subagentJSON), 0o644); err != nil {
		t.Fatalf("write subagent json: %v", err)
	}
	if err := os.WriteFile(filepath.Join(annotationsDir, parentID+".pbtxt"), []byte(`title:"Home-cockpit"`), 0o644); err != nil {
		t.Fatalf("write pbtxt: %v", err)
	}

	recentTS := now.Add(-20 * time.Second).Format(time.RFC3339)
	parentTranscript := strings.Join([]string{
		fmt.Sprintf(`{"type":"USER_INPUT","created_at":%q,"content":"<USER_REQUEST>\non passe a la slice 3\n</USER_REQUEST>"}`, now.Add(-2*time.Minute).Format(time.RFC3339)),
		fmt.Sprintf(`{"type":"PLANNER_RESPONSE","created_at":%q,"model":"gemini-4-neon-high","input_tokens":18000,"cache_read_tokens":260000,"output_tokens":900,"content":"Antigravity scanner wired up cleanly."}`, recentTS),
	}, "\n") + "\n"
	writeFileWithMTime(t, filepath.Join(parentLogDir, "transcript.jsonl"), parentTranscript, now.Add(-20*time.Second))

	childTranscript := fmt.Sprintf(`{"type":"USER_INPUT","created_at":%q,"content":"<USER_REQUEST>Browser check</USER_REQUEST>"}`, recentTS) + "\n"
	writeFileWithMTime(t, filepath.Join(childLogDir, "transcript.jsonl"), childTranscript, now.Add(-20*time.Second))

	scanner := NewScannerWithHome(fakeHome, 24*time.Hour, fixedClock{now: now})
	snapshot := scanner.Scan(context.Background(), homeRoot, nil, nil)

	if len(snapshot.Sessions) != 1 {
		t.Fatalf("expected 1 antigravity parent session (child excluded), got %d: %+v", len(snapshot.Sessions), snapshot.Sessions)
	}

	session := snapshot.Sessions[0]
	if session.Harness != "antigravity" || session.ShortID != "328df99f" || session.Title != "Home-cockpit" {
		t.Fatalf("unexpected antigravity identity fields: %+v", session)
	}
	if !session.BelongsToWorkspace || session.Model != "gemini-4-neon-high" || session.ContextTokens != 278000 || session.ContextWindow != 1_000_000 {
		t.Fatalf("unexpected workspace/token fields: %+v", session)
	}
	if session.State != StateActive || session.ActivityPhase != "waiting-input" || session.LastSnippet != "Antigravity scanner wired up cleanly." {
		t.Fatalf("unexpected state/telemetry fields: %+v", session)
	}
	if session.Surface != "app" {
		t.Fatalf("unexpected surface: %q", session.Surface)
	}
	if session.ResumeCommand != "conversation://"+parentID {
		t.Fatalf("unexpected resume command: %q", session.ResumeCommand)
	}

	cliID := "cli-session-9999"
	cliLogDir := filepath.Join(fakeHome, ".gemini", "antigravity-cli", "brain", cliID, ".system_generated", "logs")
	if err := os.MkdirAll(cliLogDir, 0o755); err != nil {
		t.Fatalf("mkdir cli log dir: %v", err)
	}
	cliTranscript := fmt.Sprintf(`{"type":"USER_INPUT","created_at":%q,"content":"<USER_REQUEST>\nCLI task\n</USER_REQUEST>"}`, recentTS) + "\n"
	writeFileWithMTime(t, filepath.Join(cliLogDir, "transcript.jsonl"), cliTranscript, now.Add(-15*time.Second))

	cliSnapshot := scanner.Scan(context.Background(), homeRoot, nil, nil)
	if len(cliSnapshot.Sessions) != 2 {
		t.Fatalf("expected 2 antigravity sessions (app + cli), got %d", len(cliSnapshot.Sessions))
	}
	var cliSession *AgentSession
	for index := range cliSnapshot.Sessions {
		if cliSnapshot.Sessions[index].SessionID == cliID {
			cliSession = &cliSnapshot.Sessions[index]
		}
	}
	if cliSession == nil || cliSession.Surface != "cli" || cliSession.ResumeCommand != "agy --resume "+cliID {
		t.Fatalf("unexpected antigravity cli session: %+v", cliSession)
	}
}

func writeFileWithMTime(t *testing.T, path string, content string, mtime time.Time) {
	t.Helper()
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatalf("write %s: %v", path, err)
	}
	if err := os.Chtimes(path, mtime, mtime); err != nil {
		t.Fatalf("chtimes %s: %v", path, err)
	}
}

func TestInferClaudeContextWindow_OneMillionModels(t *testing.T) {
	for _, modelName := range []string{
		"claude-opus-5-5",
		"claude-sonnet-5-0",
		"claude-fable-5-2",
		"claude-opus-4-6[1m]",
		"claude-sonnet-4-6",
	} {
		if got := inferClaudeContextWindow(modelName); got != 1_000_000 {
			t.Fatalf("inferClaudeContextWindow(%q) = %d, want 1000000", modelName, got)
		}
	}
	if got := inferClaudeContextWindow("claude-3-5-sonnet-20241022"); got != 200_000 {
		t.Fatalf("inferClaudeContextWindow(legacy) = %d, want 200000", got)
	}
}

func TestParseClaudeSession_PostCompactPreserves1MContextWindow(t *testing.T) {
	base := t.TempDir()
	fakeHome := filepath.Join(base, "userhome")
	projectDir := filepath.Join(fakeHome, ".claude", "projects", "demo")
	if err := os.MkdirAll(projectDir, 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}

	now := time.Date(2026, 11, 27, 15, 0, 0, 0, time.UTC)
	padding := strings.Repeat("x", 80_000)
	transcript := strings.Join([]string{
		`{"type":"assistant","timestamp":"2026-11-27T14:50:00Z","message":{"role":"assistant","model":"claude-opus-5-5","content":"pre-compact","usage":{"input_tokens":180000,"cache_read_input_tokens":200000}}}`,
		`{"type":"system","subtype":"compact_boundary","timestamp":"2026-11-27T14:51:50Z"}`,
		fmt.Sprintf(`{"type":"skill_listing","timestamp":"2026-11-27T14:51:51Z","blob":%q}`, padding),
		fmt.Sprintf(`{"type":"agent_listing_delta","timestamp":"2026-11-27T14:51:51Z","blob":%q}`, padding),
		`{"type":"attachment","timestamp":"2026-11-27T14:51:52Z","attachment":{"type":"model","identity":{"modelId":"claude-opus-5-5"}}}`,
		`{"type":"cost-state","sessionId":"post-compact-1","modelUsage":{"claude-opus-5-5":{"costUSD":40.2,"inputTokens":250000,"cacheReadInputTokens":110000000}}}`,
	}, "\n") + "\n"

	filePath := filepath.Join(projectDir, "post-compact-1.jsonl")
	writeFileWithMTime(t, filePath, transcript, now.Add(-15*time.Second))

	scanner := NewScannerWithHome(fakeHome, 24*time.Hour, fixedClock{now: now})
	snapshot := scanner.Scan(context.Background(), base, nil, nil)
	if len(snapshot.Sessions) != 1 {
		t.Fatalf("expected 1 session, got %d", len(snapshot.Sessions))
	}
	session := snapshot.Sessions[0]
	if session.Model != "claude-opus-5-5" || session.ContextWindow != 1_000_000 || session.ContextTokens != 0 {
		t.Fatalf("unexpected post-compact claude session: %+v", session)
	}
}

func TestSanitizeReadableText_StripsXMLAndUploadPaths(t *testing.T) {
	xmlInput := `Another Claude session sent a message: <cross-session-message from="local_65b6" from-name="Coordinator - Ember">Merged PR #1200 cleanly.</cross-session-message>`
	if got := compactSnippet(xmlInput); got != "[From Coordinator - Ember] Merged PR #1200 cleanly." {
		t.Fatalf("compactSnippet xml = %q", got)
	}

	unclosedXML := `<cross-session-message from="local_65b6" from-name="Coordinator - Ember">Please run gates`
	if got := compactPromptTitle(unclosedXML); got != "[From Coordinator - Ember] Please run gates" {
		t.Fatalf("compactPromptTitle unclosed xml = %q", got)
	}

	uploadInput := `@"C:\Users\lib\.claude\uploads\38a862a7-75a3-4203.png" Fix spacing`
	if got := compactPromptTitle(uploadInput); got != "[file: 38a862a7-75a3-4203.png] Fix spacing" {
		t.Fatalf("compactPromptTitle upload = %q", got)
	}
}
