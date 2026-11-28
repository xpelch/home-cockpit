package radar

import (
	"context"
	"math"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/xpelch/home-cockpit/internal/workspace"
)

func TestComputeTelemetry_AggregatesHarnessesAndDedupesClaudeStreaming(t *testing.T) {
	base := t.TempDir()
	fakeHome := filepath.Join(base, "userhome")
	homeRoot := filepath.Join(base, "home-repo")
	repoDir := filepath.Join(base, "demo")
	now := time.Date(2026, 11, 27, 15, 0, 0, 0, time.UTC)

	claudeDir := filepath.Join(fakeHome, ".claude", "projects", "demo")
	codexDir := filepath.Join(fakeHome, ".codex", "sessions", "2026", "11", "27")
	agyBrainDir := filepath.Join(fakeHome, ".gemini", "antigravity-cli", "brain", "agy-1111", ".system_generated", "logs")
	for _, dir := range []string{claudeDir, codexDir, agyBrainDir, homeRoot, repoDir} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatalf("mkdir %s: %v", dir, err)
		}
	}

	// Claude session with duplicate streaming message.id and no cost-state
	claudeFile := filepath.Join(claudeDir, "claude-stream-1.jsonl")
	claudeLines := strings.Join([]string{
		`{"type":"assistant","timestamp":"2026-11-27T12:00:00Z","cwd":` + jsonQuote(repoDir) + `,"customTitle":"Refactor parser","message":{"id":"msg-1","model":"claude-sonnet-5-5","usage":{"input_tokens":10000,"cache_read_input_tokens":90000,"cache_creation_input_tokens":5000,"output_tokens":1000}}}`,
		`{"type":"assistant","timestamp":"2026-11-27T12:00:02Z","cwd":` + jsonQuote(repoDir) + `,"message":{"id":"msg-1","model":"claude-sonnet-5-5","usage":{"input_tokens":10000,"cache_read_input_tokens":90000,"cache_creation_input_tokens":5000,"output_tokens":2000}}}`,
	}, "\n") + "\n"
	writeFileWithMTime(t, claudeFile, claudeLines, now.Add(-1*time.Hour))

	// Codex session from yesterday
	codexFile := filepath.Join(codexDir, "rollout-2026-11-26T10-00-00-codex-2222.jsonl")
	codexLines := strings.Join([]string{
		`{"type":"session_meta","timestamp":"2026-11-26T10:00:00Z","payload":{"session_id":"codex-2222","cwd":` + jsonQuote(repoDir) + `,"model":"gpt-6.2-codex"}}`,
		`{"type":"event_msg","timestamp":"2026-11-26T10:05:00Z","payload":{"type":"user_message","message":"Fix auth bug"}}`,
		`{"type":"event_msg","timestamp":"2026-11-26T10:06:00Z","payload":{"type":"token_count","info":{"total_token_usage":{"input_tokens":50000,"cached_input_tokens":40000,"output_tokens":5000,"total_tokens":55000}}}}`,
	}, "\n") + "\n"
	writeFileWithMTime(t, codexFile, codexLines, now.Add(-20*time.Hour))

	// Antigravity CLI session today
	agyFile := filepath.Join(agyBrainDir, "transcript.jsonl")
	agyLines := strings.Join([]string{
		`{"type":"USER_INPUT","created_at":"2026-11-27T14:00:00Z","content":"<USER_REQUEST>Build fleet board</USER_REQUEST>"}`,
		`{"type":"PLANNER_RESPONSE","created_at":"2026-11-27T14:01:00Z","model":"gemini-3-pro","input_tokens":20000,"cache_read_tokens":80000,"output_tokens":4000,"tool_calls":[{"name":"read_file","args":{"Path":` + jsonQuote(filepath.Join(repoDir, "main.go")) + `}}]}`,
	}, "\n") + "\n"
	writeFileWithMTime(t, agyFile, agyLines, now.Add(-30*time.Minute))

	scanner := NewScannerWithHome(fakeHome, 24*time.Hour, fixedClock{now: now})
	repos := []workspace.RepoMapping{{Name: "demo", ResolvedPath: repoDir}}

	telemetry := scanner.ComputeTelemetry(context.Background(), homeRoot, repos, nil, 7)

	if telemetry.Days != 7 || len(telemetry.Daily) != 7 {
		t.Fatalf("expected 7 daily buckets, got days=%d len=%d", telemetry.Days, len(telemetry.Daily))
	}
	if telemetry.SessionsCount != 3 {
		t.Fatalf("SessionsCount = %d, want 3", telemetry.SessionsCount)
	}
	// Claude deduped output should be 2000 (not 3000), input 10000 + Codex uncached 10000 + Agy 20000 = 40000.
	if telemetry.TotalInputTokens != 40000 || telemetry.TotalCacheReadTok != 210000 || telemetry.TotalOutputTokens != 11000 {
		t.Fatalf("unexpected token totals: in=%d read=%d out=%d", telemetry.TotalInputTokens, telemetry.TotalCacheReadTok, telemetry.TotalOutputTokens)
	}
	if telemetry.TotalCostUSD <= 0 || telemetry.TotalCacheSavings <= 0 {
		t.Fatalf("expected positive cost and cache savings, got cost=%f savings=%f", telemetry.TotalCostUSD, telemetry.TotalCacheSavings)
	}
	if telemetry.CacheHitRatio < 0.75 || telemetry.CacheHitRatio > 0.90 {
		t.Fatalf("unexpected CacheHitRatio: %f", telemetry.CacheHitRatio)
	}
	if len(telemetry.ByHarness) != 3 || len(telemetry.TopSessions) != 3 || len(telemetry.ByRepo) != 1 {
		t.Fatalf("expected 3 harnesses, 3 sessions, and 1 repo, got %d / %d / %d", len(telemetry.ByHarness), len(telemetry.TopSessions), len(telemetry.ByRepo))
	}
	if math.Abs(telemetry.DailyBurnRateUSD-(telemetry.TotalCostUSD/7.0)) > 0.0001 {
		t.Fatalf("DailyBurnRateUSD = %f, want %f", telemetry.DailyBurnRateUSD, telemetry.TotalCostUSD/7.0)
	}
	if telemetry.ByRepo[0].Repo != "demo" || telemetry.ByRepo[0].SessionsCount != 3 || telemetry.ByRepo[0].CacheHitRatio <= 0 {
		t.Fatalf("unexpected ByRepo entry: %+v", telemetry.ByRepo[0])
	}
	if telemetry.TopSessions[0].CacheHitRatio <= 0 {
		t.Fatalf("expected positive TopSessions[0].CacheHitRatio, got %f", telemetry.TopSessions[0].CacheHitRatio)
	}
	// Verify Claude exact deduped sonnet calculation:
	// (10k*3 + 90k*0.3 + 5k*3.75 + 2k*15) / 1e6 = (30000 + 27000 + 18750 + 30000) / 1e6 = 0.10575
	for _, h := range telemetry.ByHarness {
		if h.Harness == "claude" && math.Abs(h.EstimatedCostUSD-0.10575) > 0.0001 {
			t.Fatalf("claude cost = %f, want 0.10575", h.EstimatedCostUSD)
		}
	}
}

func jsonQuote(raw string) string {
	return `"` + strings.ReplaceAll(raw, `\`, `\\`) + `"`
}

func TestComputeTelemetry_InfersAntigravityURIAndFolderRepoName(t *testing.T) {
	base := t.TempDir()
	fakeHome := filepath.Join(base, "userhome")
	homeRoot := filepath.Join(base, "home-repo")
	cockpitDir := "/Projects/home-cockpit"
	now := time.Date(2026, 11, 27, 15, 0, 0, 0, time.UTC)

	claudeDir := filepath.Join(fakeHome, ".claude", "projects", "cockpit")
	agyDir := filepath.Join(fakeHome, ".gemini", "antigravity", "brain", "agy-uri-1", ".system_generated", "logs")
	for _, dir := range []string{claudeDir, agyDir, homeRoot} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatalf("mkdir %s: %v", dir, err)
		}
	}

	claudeFile := filepath.Join(claudeDir, "cockpit-1.jsonl")
	claudeLine := `{"type":"assistant","timestamp":"2026-11-27T14:00:00Z","cwd":` + jsonQuote(cockpitDir) + `,"customTitle":"Cockpit work","message":{"id":"msg-c1","model":"claude-sonnet-5-5","usage":{"input_tokens":10000,"output_tokens":1000}}}` + "\n"
	writeFileWithMTime(t, claudeFile, claudeLine, now.Add(-10*time.Minute))

	uriPath := "file:///" + strings.TrimPrefix(filepath.ToSlash(filepath.Join(homeRoot, "AGENTS.md")), "/")
	agyFile := filepath.Join(agyDir, "transcript.jsonl")
	agyLines := strings.Join([]string{
		`{"type":"USER_INPUT","created_at":"2026-11-27T14:05:00Z","content":"<USER_REQUEST>Check AGENTS</USER_REQUEST>"}`,
		`{"type":"PLANNER_RESPONSE","created_at":"2026-11-27T14:06:00Z","model":"gemini-3-pro","input_tokens":5000,"output_tokens":500,"content":"Read ` + uriPath + `"}`,
	}, "\n") + "\n"
	writeFileWithMTime(t, agyFile, agyLines, now.Add(-5*time.Minute))

	scanner := NewScannerWithHome(fakeHome, 24*time.Hour, fixedClock{now: now})
	telemetry := scanner.ComputeTelemetry(context.Background(), homeRoot, nil, nil, 7)

	seenRepos := make(map[string]bool)
	for _, row := range telemetry.ByRepo {
		seenRepos[row.Repo] = true
	}
	if !seenRepos["home-repo"] {
		t.Fatalf("expected Antigravity file:/// session attributed to home-repo, got %+v", telemetry.ByRepo)
	}
	if !seenRepos["home-cockpit"] {
		t.Fatalf("expected non-workspace dir to fall back to folder name home-cockpit, got %+v", telemetry.ByRepo)
	}
}
