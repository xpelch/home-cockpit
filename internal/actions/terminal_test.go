package actions

import (
	"context"
	"reflect"
	"testing"
)

func TestBuildTerminalCommand(t *testing.T) {
	exe, args, err := BuildTerminalCommand("windows", `c:\Programming\demo`, "claude", "abc-123", "", true)
	if err != nil {
		t.Fatalf("windows wt: %v", err)
	}
	wantWT := []string{"-d", `c:\Programming\demo`, "powershell", "-NoExit", "-Command", "claude --resume abc-123"}
	if exe != "wt.exe" || !reflect.DeepEqual(args, wantWT) {
		t.Fatalf("got %s %v, want wt.exe %v", exe, args, wantWT)
	}

	exeAuto, argsAuto, err := BuildTerminalCommand("windows", `c:\Programming\demo`, "claude", "abc-123", PermissionAuto, true)
	if err != nil {
		t.Fatalf("windows wt claude auto: %v", err)
	}
	wantWTAuto := []string{"-d", `c:\Programming\demo`, "powershell", "-NoExit", "-Command", "claude --resume abc-123 --permission-mode auto"}
	if exeAuto != "wt.exe" || !reflect.DeepEqual(argsAuto, wantWTAuto) {
		t.Fatalf("got %s %v, want wt.exe %v", exeAuto, argsAuto, wantWTAuto)
	}

	exeFallback, argsFallback, err := BuildTerminalCommand("windows", `c:\Programming\demo`, "codex", "01a1faac", PermissionBypass, false)
	if err != nil {
		t.Fatalf("windows fallback: %v", err)
	}
	wantFallback := []string{"/c", "start", "", "/D", `c:\Programming\demo`, "powershell", "-NoExit", "-Command", "codex resume --dangerously-bypass-approvals-and-sandbox 01a1faac"}
	if exeFallback != "cmd" || !reflect.DeepEqual(argsFallback, wantFallback) {
		t.Fatalf("got %s %v, want cmd %v", exeFallback, argsFallback, wantFallback)
	}

	exeMac, argsMac, err := BuildTerminalCommand("darwin", "/tmp/demo", "", "", "", false)
	if err != nil || exeMac != "open" || len(argsMac) != 3 {
		t.Fatalf("unexpected darwin command: %s %v (%v)", exeMac, argsMac, err)
	}

	exeLinux, argsLinux, err := BuildTerminalCommand("linux", "/tmp/demo", "claude", "sess_1", "", false)
	if err != nil || exeLinux != "x-terminal-emulator" || argsLinux[2] != "-e" {
		t.Fatalf("unexpected linux command: %s %v (%v)", exeLinux, argsLinux, err)
	}

	exeAgy, argsAgy, err := BuildTerminalCommand("windows", `c:\Programming\demo`, "antigravity", "328df99f-ff86", PermissionAuto, true)
	wantAgy := []string{"-d", `c:\Programming\demo`, "powershell", "-NoExit", "-Command", "agy --resume 328df99f-ff86 --mode auto"}
	if err != nil || exeAgy != "wt.exe" || !reflect.DeepEqual(argsAgy, wantAgy) {
		t.Fatalf("unexpected antigravity resume command: %s %v (%v)", exeAgy, argsAgy, err)
	}

	if _, _, err := BuildTerminalCommand("windows", `c:\Programming\demo`, "claude", "bad; rm -rf /", "", true); err == nil {
		t.Fatalf("expected injection sessionId to be rejected")
	}
	if _, _, err := BuildTerminalCommand("windows", `c:\Programming\demo`, "claude", "abc-123", "bogus", true); err == nil {
		t.Fatalf("expected unsupported permissionMode to be rejected")
	}
	if _, _, err := BuildTerminalCommand("windows", `c:\Programming\demo`, "zsh", "abc-123", "", true); err == nil {
		t.Fatalf("expected unsupported harness to be rejected")
	}
}

func TestGitFetchRepo(t *testing.T) {
	runner := &recordingRunner{}
	if err := GitFetchRepo(context.Background(), runner, `c:\Programming\demo`); err != nil {
		t.Fatalf("GitFetchRepo: %v", err)
	}
	want := []string{"fetch", "--prune", "origin"}
	if runner.executable != "git" || !reflect.DeepEqual(runner.args, want) {
		t.Fatalf("got %s %v, want git %v", runner.executable, runner.args, want)
	}
}

func TestBuildLaneTerminalCommand(t *testing.T) {
	cases := []struct {
		name               string
		goos               string
		dir                string
		harness            string
		ticketKey          string
		stateFile          string
		permissionMode     string
		hasWindowsTerminal bool
		wantExe            string
		wantArgs           []string
		wantErr            bool
	}{
		{
			name:               "windows wt claude",
			goos:               "windows",
			dir:                `c:\Programming\demo-ABC-1`,
			harness:            "claude",
			ticketKey:          "ABC-1",
			stateFile:          "tickets/ABC-1/state.md",
			hasWindowsTerminal: true,
			wantExe:            "wt.exe",
			wantArgs: []string{
				"-d", `c:\Programming\demo-ABC-1`,
				"powershell", "-NoExit", "-Command",
				"& claude 'Read tickets/ABC-1/state.md and start working on ticket ABC-1.'",
			},
		},
		{
			name:               "windows wt claude auto permission",
			goos:               "windows",
			dir:                `c:\Programming\demo-ABC-1`,
			harness:            "claude",
			ticketKey:          "ABC-1",
			stateFile:          "tickets/ABC-1/state.md",
			permissionMode:     PermissionAuto,
			hasWindowsTerminal: true,
			wantExe:            "wt.exe",
			wantArgs: []string{
				"-d", `c:\Programming\demo-ABC-1`,
				"powershell", "-NoExit", "-Command",
				"& claude --permission-mode auto 'Read tickets/ABC-1/state.md and start working on ticket ABC-1.'",
			},
		},
		{
			name:               "windows wt codex auto permission",
			goos:               "windows",
			dir:                `c:\Programming\demo-ABC-1`,
			harness:            "codex",
			ticketKey:          "ABC-1",
			stateFile:          "tickets/ABC-1/state.md",
			permissionMode:     PermissionAuto,
			hasWindowsTerminal: true,
			wantExe:            "wt.exe",
			wantArgs: []string{
				"-d", `c:\Programming\demo-ABC-1`,
				"powershell", "-NoExit", "-Command",
				"& codex -a never 'Read tickets/ABC-1/state.md and start working on ticket ABC-1.'",
			},
		},
		{
			name:               "windows wt antigravity bypass permission",
			goos:               "windows",
			dir:                `c:\Programming\demo-ABC-6`,
			harness:            "antigravity",
			ticketKey:          "ABC-6",
			stateFile:          "tickets/ABC-6/state.md",
			permissionMode:     PermissionBypass,
			hasWindowsTerminal: true,
			wantExe:            "wt.exe",
			wantArgs: []string{
				"-d", `c:\Programming\demo-ABC-6`,
				"powershell", "-NoExit", "-Command",
				"& agy --dangerously-skip-permissions -i 'Read tickets/ABC-6/state.md and start working on ticket ABC-6.'",
			},
		},
		{
			name:               "windows fallback escapes single quotes",
			goos:               "windows",
			dir:                `c:\Programming\demo-ABC-2`,
			harness:            "codex",
			ticketKey:          "ABC-2",
			stateFile:          "tickets/O'Connor/state.md",
			hasWindowsTerminal: false,
			wantExe:            "cmd",
			wantArgs: []string{
				"/c", "start", "", "/D", `c:\Programming\demo-ABC-2`,
				"powershell", "-NoExit", "-Command",
				"& codex 'Read tickets/O''Connor/state.md and start working on ticket ABC-2.'",
			},
		},
		{
			name:      "darwin codex",
			goos:      "darwin",
			dir:       "/tmp/demo-ABC-3",
			harness:   "codex",
			ticketKey: "ABC-3",
			stateFile: "tickets/ABC-3/state.md",
			wantExe:   "osascript",
			wantArgs: []string{
				"-e",
				`tell application "Terminal" to do script "cd '/tmp/demo-ABC-3' && codex 'Read tickets/ABC-3/state.md and start working on ticket ABC-3.'"`,
			},
		},
		{
			name:      "linux plain terminal",
			goos:      "linux",
			dir:       "/tmp/demo-ABC-4",
			harness:   "",
			ticketKey: "ABC-4",
			stateFile: "tickets/ABC-4/state.md",
			wantExe:   "x-terminal-emulator",
			wantArgs:  []string{"--working-directory", "/tmp/demo-ABC-4"},
		},
		{
			name:      "linux claude",
			goos:      "linux",
			dir:       "/tmp/demo-ABC-5",
			harness:   "claude",
			ticketKey: "ABC-5",
			stateFile: "tickets/ABC-5/state.md",
			wantExe:   "x-terminal-emulator",
			wantArgs: []string{
				"--working-directory", "/tmp/demo-ABC-5",
				"-e", "claude", "Read tickets/ABC-5/state.md and start working on ticket ABC-5.",
			},
		},
		{
			name:               "windows wt antigravity",
			goos:               "windows",
			dir:                `c:\Programming\demo-ABC-6`,
			harness:            "antigravity",
			ticketKey:          "ABC-6",
			stateFile:          "tickets/ABC-6/state.md",
			hasWindowsTerminal: true,
			wantExe:            "wt.exe",
			wantArgs: []string{
				"-d", `c:\Programming\demo-ABC-6`,
				"powershell", "-NoExit", "-Command",
				"& agy -i 'Read tickets/ABC-6/state.md and start working on ticket ABC-6.'",
			},
		},
		{
			name:      "darwin antigravity",
			goos:      "darwin",
			dir:       "/tmp/demo-ABC-7",
			harness:   "antigravity",
			ticketKey: "ABC-7",
			stateFile: "tickets/ABC-7/state.md",
			wantExe:   "osascript",
			wantArgs: []string{
				"-e",
				`tell application "Terminal" to do script "cd '/tmp/demo-ABC-7' && agy -i 'Read tickets/ABC-7/state.md and start working on ticket ABC-7.'"`,
			},
		},
		{
			name:      "linux antigravity",
			goos:      "linux",
			dir:       "/tmp/demo-ABC-8",
			harness:   "antigravity",
			ticketKey: "ABC-8",
			stateFile: "tickets/ABC-8/state.md",
			wantExe:   "x-terminal-emulator",
			wantArgs: []string{
				"--working-directory", "/tmp/demo-ABC-8",
				"-e", "agy", "-i", "Read tickets/ABC-8/state.md and start working on ticket ABC-8.",
			},
		},
		{
			name:    "rejects unsupported harness",
			goos:    "windows",
			dir:     `c:\Programming\demo`,
			harness: "bash",
			wantErr: true,
		},
		{
			name:           "rejects unsupported permission mode",
			goos:           "windows",
			dir:            `c:\Programming\demo`,
			harness:        "claude",
			permissionMode: "unsafe",
			wantErr:        true,
		},
	}

	for _, testCase := range cases {
		t.Run(testCase.name, func(t *testing.T) {
			exe, args, err := BuildLaneTerminalCommand(
				testCase.goos,
				testCase.dir,
				testCase.harness,
				testCase.ticketKey,
				testCase.stateFile,
				testCase.permissionMode,
				testCase.hasWindowsTerminal,
			)
			if testCase.wantErr {
				if err == nil {
					t.Fatalf("expected error, got nil (%s %v)", exe, args)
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
