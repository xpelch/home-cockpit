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
		name           string
		harness        string
		sessionID      string
		prompt         string
		permissionMode string
		wantExe        string
		wantArgs       []string
		wantErr        bool
	}{
		{
			name:      "claude empty mode defaults to auto",
			harness:   "claude",
			sessionID: "404431b3-0000",
			prompt:    "Run unit tests and fix failures",
			wantExe:   "claude",
			wantArgs:  []string{"--resume", "404431b3-0000", "--permission-mode", "auto", "-p", "Run unit tests and fix failures"},
		},
		{
			name:           "claude bypass permissions",
			harness:        "claude",
			sessionID:      "404431b3-0000",
			prompt:         "Merge PR #42",
			permissionMode: PermissionBypass,
			wantExe:        "claude",
			wantArgs:       []string{"--resume", "404431b3-0000", "--permission-mode", "bypassPermissions", "-p", "Merge PR #42"},
		},
		{
			name:           "claude acceptEdits permissions",
			harness:        "claude",
			sessionID:      "404431b3-0000",
			prompt:         "Apply patch",
			permissionMode: PermissionAcceptEdits,
			wantExe:        "claude",
			wantArgs:       []string{"--resume", "404431b3-0000", "--permission-mode", "acceptEdits", "-p", "Apply patch"},
		},
		{
			name:           "claude plan permissions",
			harness:        "claude",
			sessionID:      "404431b3-0000",
			prompt:         "Plan fix",
			permissionMode: PermissionPlan,
			wantExe:        "claude",
			wantArgs:       []string{"--resume", "404431b3-0000", "--permission-mode", "plan", "-p", "Plan fix"},
		},
		{
			name:           "claude cli default passes no permission flag",
			harness:        "claude",
			sessionID:      "404431b3-0000",
			prompt:         "Continue",
			permissionMode: PermissionDefault,
			wantExe:        "claude",
			wantArgs:       []string{"--resume", "404431b3-0000", "-p", "Continue"},
		},
		{
			name:      "codex empty mode defaults to auto",
			harness:   "codex",
			sessionID: "01a1faac-9999",
			prompt:    "Continue",
			wantExe:   "codex",
			wantArgs:  []string{"exec", "resume", "-c", `approval_policy="never"`, "01a1faac-9999", "Continue"},
		},
		{
			name:           "codex acceptEdits",
			harness:        "codex",
			sessionID:      "01a1faac-9999",
			prompt:         "Edit files",
			permissionMode: PermissionAcceptEdits,
			wantExe:        "codex",
			wantArgs:       []string{"exec", "resume", "-c", `approval_policy="never"`, "-c", `sandbox_mode="workspace-write"`, "01a1faac-9999", "Edit files"},
		},
		{
			name:           "codex plan",
			harness:        "codex",
			sessionID:      "01a1faac-9999",
			prompt:         "Review only",
			permissionMode: PermissionPlan,
			wantExe:        "codex",
			wantArgs:       []string{"exec", "resume", "-c", `approval_policy="never"`, "-c", `sandbox_mode="read-only"`, "01a1faac-9999", "Review only"},
		},
		{
			name:           "codex bypass",
			harness:        "codex",
			sessionID:      "01a1faac-9999",
			prompt:         "Push branch",
			permissionMode: PermissionBypass,
			wantExe:        "codex",
			wantArgs:       []string{"exec", "resume", "--dangerously-bypass-approvals-and-sandbox", "01a1faac-9999", "Push branch"},
		},
		{
			name:           "codex cli default passes no extra flags",
			harness:        "codex",
			sessionID:      "01a1faac-9999",
			prompt:         "Continue",
			permissionMode: PermissionDefault,
			wantExe:        "codex",
			wantArgs:       []string{"exec", "resume", "01a1faac-9999", "Continue"},
		},
		{
			name:      "antigravity empty mode defaults to auto",
			harness:   "antigravity",
			sessionID: "328df99f-ff86",
			prompt:    "Summarize current status",
			wantExe:   "agy",
			wantArgs:  []string{"--resume", "328df99f-ff86", "--mode", "auto", "-p", "Summarize current status"},
		},
		{
			name:           "antigravity acceptEdits",
			harness:        "antigravity",
			sessionID:      "328df99f-ff86",
			prompt:         "Fix bug",
			permissionMode: PermissionAcceptEdits,
			wantExe:        "agy",
			wantArgs:       []string{"--resume", "328df99f-ff86", "--mode", "accept-edits", "-p", "Fix bug"},
		},
		{
			name:           "antigravity plan",
			harness:        "antigravity",
			sessionID:      "328df99f-ff86",
			prompt:         "Plan",
			permissionMode: PermissionPlan,
			wantExe:        "agy",
			wantArgs:       []string{"--resume", "328df99f-ff86", "--mode", "plan", "-p", "Plan"},
		},
		{
			name:           "antigravity bypass",
			harness:        "antigravity",
			sessionID:      "328df99f-ff86",
			prompt:         "Deploy",
			permissionMode: PermissionBypass,
			wantExe:        "agy",
			wantArgs:       []string{"--resume", "328df99f-ff86", "--dangerously-skip-permissions", "-p", "Deploy"},
		},
		{
			name:           "invalid permission mode",
			harness:        "claude",
			sessionID:      "404431b3-0000",
			prompt:         "Continue",
			permissionMode: "yolo",
			wantErr:        true,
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
			exe, args, err := BuildSteerCommand(testCase.harness, testCase.sessionID, testCase.prompt, testCase.permissionMode)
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
		PermissionAuto,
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
	if _, err := SteerSession(context.Background(), errRunner, "codex", "01a1faac-9999", "/tmp/worktree", "Continue", PermissionDefault); err == nil || !strings.Contains(err.Error(), "session locked") {
		t.Fatalf("expected wrapped runner error with output, got %v", err)
	}
}
