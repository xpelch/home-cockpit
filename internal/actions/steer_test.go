package actions

import (
	"context"
	"errors"
	"reflect"
	"strings"
	"testing"
)

func TestBuildSteerCommand(t *testing.T) {
	cases := []struct {
		name      string
		harness   string
		sessionID string
		prompt    string
		wantExe   string
		wantArgs  []string
		wantErr   bool
	}{
		{
			name:      "claude",
			harness:   "claude",
			sessionID: "404431b3-0000",
			prompt:    "Run unit tests and fix failures",
			wantExe:   "claude",
			wantArgs:  []string{"--resume", "404431b3-0000", "-p", "Run unit tests and fix failures"},
		},
		{
			name:      "codex",
			harness:   "codex",
			sessionID: "01a1faac-9999",
			prompt:    "Continue",
			wantExe:   "codex",
			wantArgs:  []string{"exec", "resume", "01a1faac-9999", "Continue"},
		},
		{
			name:      "antigravity",
			harness:   "antigravity",
			sessionID: "328df99f-ff86",
			prompt:    "Summarize current status",
			wantExe:   "agy",
			wantArgs:  []string{"--resume", "328df99f-ff86", "-p", "Summarize current status"},
		},
		{
			name:      "invalid session id",
			harness:   "claude",
			sessionID: "bad;id",
			prompt:    "Continue",
			wantErr:   true,
		},
		{
			name:      "empty prompt",
			harness:   "claude",
			sessionID: "404431b3-0000",
			prompt:    "   ",
			wantErr:   true,
		},
		{
			name:      "oversized prompt",
			harness:   "claude",
			sessionID: "404431b3-0000",
			prompt:    strings.Repeat("x", maxSteerPromptBytes+1),
			wantErr:   true,
		},
		{
			name:      "unsupported harness",
			harness:   "unknown",
			sessionID: "abc-123",
			prompt:    "Continue",
			wantErr:   true,
		},
	}

	for _, testCase := range cases {
		t.Run(testCase.name, func(t *testing.T) {
			exe, args, err := BuildSteerCommand(testCase.harness, testCase.sessionID, testCase.prompt)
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

func TestSteerSession(t *testing.T) {
	runner := &recordingOutputRunner{output: []byte("Turn completed cleanly.\n")}

	output, err := SteerSession(
		context.Background(),
		runner,
		"claude",
		"404431b3-0000",
		"/tmp/worktree",
		"Run go test ./...",
	)
	if err != nil {
		t.Fatalf("SteerSession: %v", err)
	}
	if output != "Turn completed cleanly." {
		t.Fatalf("unexpected output: %q", output)
	}
	if runner.executable != "claude" || runner.dir != "/tmp/worktree" {
		t.Fatalf("unexpected runner call: exe=%q dir=%q", runner.executable, runner.dir)
	}

	errRunner := &recordingOutputRunner{
		output: []byte("session locked"),
		err:    errors.New("exit status 1"),
	}
	if _, err := SteerSession(context.Background(), errRunner, "codex", "01a1faac-9999", "/tmp/worktree", "Continue"); err == nil || !strings.Contains(err.Error(), "session locked") {
		t.Fatalf("expected wrapped runner error with output, got %v", err)
	}
}
