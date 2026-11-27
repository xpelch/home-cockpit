package actions

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
)

type recordingOutputRunner struct {
	executable string
	dir        string
	args       []string
	output     []byte
	err        error
}

func (runner *recordingOutputRunner) Run(
	_ context.Context,
	dir string,
	name string,
	args ...string,
) ([]byte, error) {
	runner.dir = dir
	runner.executable = name
	runner.args = append([]string(nil), args...)
	return runner.output, runner.err
}

func TestBuildCompactCommand(t *testing.T) {
	cases := []struct {
		name      string
		harness   string
		sessionID string
		wantExe   string
		wantArgs  []string
		wantErr   bool
	}{
		{
			name:      "claude",
			harness:   "claude",
			sessionID: "404431b3-0000",
			wantExe:   "claude",
			wantArgs:  []string{"--resume", "404431b3-0000", "-p", "/compact"},
		},
		{
			name:      "codex",
			harness:   "codex",
			sessionID: "01a1faac-9999",
			wantExe:   "codex",
			wantArgs:  []string{"exec", "resume", "01a1faac-9999", "/compact"},
		},
		{
			name:      "antigravity",
			harness:   "antigravity",
			sessionID: "328df99f-ff86",
			wantExe:   "agy",
			wantArgs:  []string{"--resume", "328df99f-ff86", "-p", "/compact"},
		},
		{
			name:      "invalid session id",
			harness:   "claude",
			sessionID: "bad;id",
			wantErr:   true,
		},
		{
			name:      "unsupported harness",
			harness:   "unknown",
			sessionID: "abc-123",
			wantErr:   true,
		},
	}

	for _, testCase := range cases {
		t.Run(testCase.name, func(t *testing.T) {
			exe, args, err := BuildCompactCommand(testCase.harness, testCase.sessionID)
			if testCase.wantErr {
				if err == nil {
					t.Fatalf("expected error, got %s %v", exe, args)
				}
				return
			}
			if err != nil {
				t.Fatalf("unexpected error: %v", err)
			}
			if exe != testCase.wantExe || !reflect.DeepEqual(args, testCase.wantArgs) {
				t.Fatalf("got %s %v, want %s %v", exe, args, testCase.wantExe, testCase.wantArgs)
			}
		})
	}
}

func TestCompactSession(t *testing.T) {
	runner := &recordingOutputRunner{output: []byte("Compacted 42 turns.\n")}

	output, err := CompactSession(context.Background(), runner, "antigravity", "328df99f-ff86", `c:\Programming\home-repo`)
	if err != nil {
		t.Fatalf("CompactSession: %v", err)
	}
	if output != "Compacted 42 turns." {
		t.Fatalf("unexpected output: %q", output)
	}
	if runner.executable != "agy" || runner.dir != `c:\Programming\home-repo` {
		t.Fatalf("unexpected runner call: exe=%q dir=%q", runner.executable, runner.dir)
	}
}

func TestSetAutoCompactThreshold_ClaudePreservesExistingKeys(t *testing.T) {
	homeDir := t.TempDir()
	claudeDir := filepath.Join(homeDir, ".claude")
	if err := os.MkdirAll(claudeDir, 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	settingsPath := filepath.Join(claudeDir, "settings.json")
	initialJSON := `{
  "model": "claude-fable-5-2",
  "autoCompactWindow": 350000,
  "modelSettings": {
    "claude-opus-5-5": {
      "autoCompactWindow": 200000
    },
    "claude-sonnet-5-5": {
      "autoCompactWindow": 400000
    }
  },
  "env": {
    "CUSTOM_FLAG": "keep-me"
  }
}
`
	if err := os.WriteFile(settingsPath, []byte(initialJSON), 0o644); err != nil {
		t.Fatalf("write initial settings: %v", err)
	}

	limit, err := SetAutoCompactThreshold(homeDir, "", "claude", 65, 1_000_000, "claude-opus-5-5")
	if err != nil {
		t.Fatalf("SetAutoCompactThreshold enable: %v", err)
	}
	if limit != 650_000 {
		t.Fatalf("limit = %d, want 650000", limit)
	}

	raw, err := os.ReadFile(settingsPath)
	if err != nil {
		t.Fatalf("read settings: %v", err)
	}
	var parsed map[string]any
	if err := json.Unmarshal(raw, &parsed); err != nil {
		t.Fatalf("parse updated settings: %v", err)
	}
	if parsed["model"] != "claude-fable-5-2" {
		t.Fatalf("lost existing model key: %+v", parsed)
	}
	if _, hasOldWindow := parsed["autoCompactWindow"]; hasOldWindow {
		t.Fatalf("expected autoCompactWindow to be cleared: %+v", parsed)
	}
	modelSettings, ok := parsed["modelSettings"].(map[string]any)
	if !ok {
		t.Fatalf("expected modelSettings preserved: %+v", parsed)
	}
	opusEntry, ok := modelSettings["claude-opus-5-5"].(map[string]any)
	if !ok || opusEntry["autoCompactWindow"] != float64(650_000) {
		t.Fatalf("expected claude-opus-5-5 autoCompactWindow updated to 650000, got %+v", modelSettings["claude-opus-5-5"])
	}
	sonnetEntry, ok := modelSettings["claude-sonnet-5-5"].(map[string]any)
	if !ok || sonnetEntry["autoCompactWindow"] != float64(400_000) {
		t.Fatalf("expected unrelated sonnet entry untouched, got %+v", modelSettings["claude-sonnet-5-5"])
	}
	envMap, ok := parsed["env"].(map[string]any)
	if !ok || envMap["CUSTOM_FLAG"] != "keep-me" || envMap["CLAUDE_AUTOCOMPACT_PCT_OVERRIDE"] != "65" {
		t.Fatalf("unexpected env map: %+v", parsed["env"])
	}

	raisedLimit, err := SetAutoCompactThreshold(homeDir, "", "claude", 95, 1_000_000, "claude-opus-5-5")
	if err != nil || raisedLimit != 950_000 {
		t.Fatalf("SetAutoCompactThreshold raise failed: limit=%d err=%v", raisedLimit, err)
	}
	rawRaised, _ := os.ReadFile(settingsPath)
	var parsedRaised map[string]any
	_ = json.Unmarshal(rawRaised, &parsedRaised)
	raisedOpus := parsedRaised["modelSettings"].(map[string]any)["claude-opus-5-5"].(map[string]any)
	if raisedOpus["autoCompactWindow"] != float64(950_000) {
		t.Fatalf("expected raised autoCompactWindow 950000, got %+v", raisedOpus)
	}

	disabledLimit, err := SetAutoCompactThreshold(homeDir, "", "claude", 0, 1_000_000, "claude-opus-5-5")
	if err != nil {
		t.Fatalf("SetAutoCompactThreshold disable: %v", err)
	}
	if disabledLimit != 0 {
		t.Fatalf("disabledLimit = %d, want 0", disabledLimit)
	}

	rawDisabled, _ := os.ReadFile(settingsPath)
	var parsedDisabled map[string]any
	_ = json.Unmarshal(rawDisabled, &parsedDisabled)
	modelSettingsAfter := parsedDisabled["modelSettings"].(map[string]any)
	if _, stillHasOpus := modelSettingsAfter["claude-opus-5-5"]; stillHasOpus {
		t.Fatalf("expected claude-opus-5-5 autoCompactWindow removed on disable: %+v", modelSettingsAfter)
	}
	envAfter, ok := parsedDisabled["env"].(map[string]any)
	if !ok || envAfter["CUSTOM_FLAG"] != "keep-me" {
		t.Fatalf("expected CUSTOM_FLAG preserved after disable: %+v", parsedDisabled)
	}
	if _, exists := envAfter["CLAUDE_AUTOCOMPACT_PCT_OVERRIDE"]; exists {
		t.Fatalf("expected CLAUDE_AUTOCOMPACT_PCT_OVERRIDE removed: %+v", envAfter)
	}
}

func TestSetAutoCompactThreshold_CodexPreservesSectionsAndComments(t *testing.T) {
	homeDir := t.TempDir()
	codexDir := filepath.Join(homeDir, ".codex")
	if err := os.MkdirAll(codexDir, 0o755); err != nil {
		t.Fatalf("mkdir: %v", err)
	}
	configPath := filepath.Join(codexDir, "config.toml")
	initialTOML := strings.Join([]string{
		`# user config`,
		`model = "gpt-6.2-sol"`,
		``,
		`[profiles.work]`,
		`model_auto_compact_token_limit = 99999`,
		``,
	}, "\n")
	if err := os.WriteFile(configPath, []byte(initialTOML), 0o644); err != nil {
		t.Fatalf("write config.toml: %v", err)
	}

	limit, err := SetAutoCompactThreshold(homeDir, "", "codex", 70, 500_000, "")
	if err != nil {
		t.Fatalf("SetAutoCompactThreshold codex insert: %v", err)
	}
	if limit != 350_000 {
		t.Fatalf("limit = %d, want 350000", limit)
	}

	raw, _ := os.ReadFile(configPath)
	text := string(raw)
	if !strings.Contains(text, "# user config") ||
		!strings.Contains(text, "model_auto_compact_token_limit = 350000\n\n[profiles.work]\nmodel_auto_compact_token_limit = 99999") {
		t.Fatalf("unexpected codex config.toml after insert:\n%s", text)
	}

	updatedLimit, err := SetAutoCompactThreshold(homeDir, "", "codex", 50, 500_000, "")
	if err != nil || updatedLimit != 250_000 {
		t.Fatalf("update failed: limit=%d err=%v", updatedLimit, err)
	}
	rawUpdated, _ := os.ReadFile(configPath)
	if !strings.Contains(string(rawUpdated), "model_auto_compact_token_limit = 250000") ||
		!strings.Contains(string(rawUpdated), "model_auto_compact_token_limit = 99999") {
		t.Fatalf("unexpected codex config.toml after update:\n%s", string(rawUpdated))
	}

	disabledLimit, err := SetAutoCompactThreshold(homeDir, "", "codex", 0, 500_000, "")
	if err != nil || disabledLimit != 0 {
		t.Fatalf("disable failed: limit=%d err=%v", disabledLimit, err)
	}
	rawDisabled, _ := os.ReadFile(configPath)
	if strings.Contains(string(rawDisabled), "model_auto_compact_token_limit = 250000") ||
		!strings.Contains(string(rawDisabled), "model_auto_compact_token_limit = 99999") {
		t.Fatalf("unexpected codex config.toml after disable:\n%s", string(rawDisabled))
	}
}

func TestSetAutoCompactThreshold_AntigravityAndValidation(t *testing.T) {
	configPath := filepath.Join(t.TempDir(), "home-cockpit", "autocompact.json")

	if _, err := SetAutoCompactThreshold("", configPath, "antigravity", 15, 1_000_000, ""); err == nil {
		t.Fatalf("expected out-of-range low percent to fail")
	}
	if _, err := SetAutoCompactThreshold("", configPath, "antigravity", 99, 1_000_000, ""); err == nil {
		t.Fatalf("expected out-of-range high percent to fail")
	}

	limit, err := SetAutoCompactThreshold("", configPath, "antigravity", 80, 1_000_000, "")
	if err != nil || limit != 800_000 {
		t.Fatalf("antigravity enable failed: limit=%d err=%v", limit, err)
	}
	if got := LoadAntigravityAutoCompactPct(configPath); got != 80 {
		t.Fatalf("LoadAntigravityAutoCompactPct = %d, want 80", got)
	}

	disabledLimit, err := SetAutoCompactThreshold("", configPath, "antigravity", 0, 1_000_000, "")
	if err != nil || disabledLimit != 0 {
		t.Fatalf("antigravity disable failed: limit=%d err=%v", disabledLimit, err)
	}
	if got := LoadAntigravityAutoCompactPct(configPath); got != 0 {
		t.Fatalf("LoadAntigravityAutoCompactPct = %d, want 0", got)
	}
}
