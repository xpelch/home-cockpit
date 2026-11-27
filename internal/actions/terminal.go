package actions

import (
	"context"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"

	"github.com/xpelch/home-cockpit/internal/gitinfo"
)

var validSessionIDPattern = regexp.MustCompile(`^[A-Za-z0-9._-]{1,128}$`)

// BuildTerminalCommand constructs the OS-specific terminal command and arguments without invoking a shell.
func BuildTerminalCommand(
	goos string,
	resolvedDir string,
	harness string,
	sessionID string,
	hasWindowsTerminal bool,
) (string, []string, error) {
	trimmedDir := strings.TrimSpace(resolvedDir)
	if trimmedDir == "" {
		return "", nil, fmt.Errorf("terminal working directory is required")
	}

	trimmedHarness := strings.TrimSpace(harness)
	trimmedSessionID := strings.TrimSpace(sessionID)
	resumeCommand := ""

	if trimmedHarness != "" {
		if !validSessionIDPattern.MatchString(trimmedSessionID) {
			return "", nil, fmt.Errorf("invalid sessionId format")
		}
		switch trimmedHarness {
		case "claude":
			resumeCommand = "claude --resume " + trimmedSessionID
		case "codex":
			resumeCommand = "codex resume " + trimmedSessionID
		case "antigravity":
			resumeCommand = "agy --resume " + trimmedSessionID
		default:
			return "", nil, fmt.Errorf("unsupported harness %q", trimmedHarness)
		}
	}

	switch goos {
	case "windows":
		if hasWindowsTerminal {
			args := []string{"-d", trimmedDir}
			if resumeCommand != "" {
				args = append(args, "powershell", "-NoExit", "-Command", resumeCommand)
			}
			return "wt.exe", args, nil
		}
		args := []string{"/c", "start", "", "/D", trimmedDir, "powershell", "-NoExit"}
		if resumeCommand != "" {
			args = append(args, "-Command", resumeCommand)
		}
		return "cmd", args, nil

	case "darwin":
		if resumeCommand != "" {
			escapedDir := strings.ReplaceAll(trimmedDir, `'`, `'\''`)
			script := fmt.Sprintf(`tell application "Terminal" to do script "cd '%s' && %s"`, escapedDir, resumeCommand)
			return "osascript", []string{"-e", script}, nil
		}
		return "open", []string{"-a", "Terminal", trimmedDir}, nil

	default:
		args := []string{"--working-directory", trimmedDir}
		if resumeCommand != "" {
			args = append(args, "-e", resumeCommand)
		}
		return "x-terminal-emulator", args, nil
	}
}

// OpenInTerminal launches an interactive terminal window inside resolvedPath (optionally resuming a session).
func OpenInTerminal(
	ctx context.Context,
	runner gitinfo.CommandRunner,
	resolvedPath string,
	harness string,
	sessionID string,
) error {
	targetDir := resolveTerminalDir(resolvedPath)
	hasWindowsTerminal := detectWindowsTerminal()

	executable, args, err := BuildTerminalCommand(runtime.GOOS, targetDir, harness, sessionID, hasWindowsTerminal)
	if err != nil {
		return err
	}

	return invokeTerminal(ctx, runner, targetDir, executable, args)
}

// BuildLaneTerminalCommand constructs the OS-specific terminal command to start a new agent lane.
func BuildLaneTerminalCommand(
	goos string,
	resolvedDir string,
	harness string,
	ticketKey string,
	stateFilePath string,
	hasWindowsTerminal bool,
) (string, []string, error) {
	trimmedDir := strings.TrimSpace(resolvedDir)
	if trimmedDir == "" {
		return "", nil, fmt.Errorf("terminal working directory is required")
	}

	trimmedHarness := strings.TrimSpace(harness)
	if trimmedHarness == "" {
		return BuildTerminalCommand(goos, trimmedDir, "", "", hasWindowsTerminal)
	}
	if trimmedHarness != "claude" && trimmedHarness != "codex" && trimmedHarness != "antigravity" {
		return "", nil, fmt.Errorf("unsupported harness %q", trimmedHarness)
	}

	cleanStateFile := sanitizeSingleLine(stateFilePath)
	cleanTicketKey := sanitizeSingleLine(ticketKey)
	instruction := fmt.Sprintf("Read %s and start working on ticket %s.", cleanStateFile, cleanTicketKey)

	cliCommand := trimmedHarness
	if trimmedHarness == "antigravity" {
		cliCommand = "agy"
	}

	switch goos {
	case "windows":
		psEscaped := strings.ReplaceAll(instruction, `'`, `''`)
		psCommand := fmt.Sprintf("& %s '%s'", cliCommand, psEscaped)
		if trimmedHarness == "antigravity" {
			psCommand = fmt.Sprintf("& agy -i '%s'", psEscaped)
		}
		if hasWindowsTerminal {
			return "wt.exe", []string{"-d", trimmedDir, "powershell", "-NoExit", "-Command", psCommand}, nil
		}
		return "cmd", []string{"/c", "start", "", "/D", trimmedDir, "powershell", "-NoExit", "-Command", psCommand}, nil

	case "darwin":
		escapedDir := strings.ReplaceAll(trimmedDir, `'`, `'\''`)
		escapedInstruction := strings.ReplaceAll(instruction, `'`, `'\''`)
		shellLaunch := fmt.Sprintf("%s '%s'", cliCommand, escapedInstruction)
		if trimmedHarness == "antigravity" {
			shellLaunch = fmt.Sprintf("agy -i '%s'", escapedInstruction)
		}
		script := fmt.Sprintf(
			`tell application "Terminal" to do script "cd '%s' && %s"`,
			escapedDir,
			shellLaunch,
		)
		return "osascript", []string{"-e", script}, nil

	default:
		if trimmedHarness == "antigravity" {
			return "x-terminal-emulator", []string{"--working-directory", trimmedDir, "-e", "agy", "-i", instruction}, nil
		}
		return "x-terminal-emulator", []string{"--working-directory", trimmedDir, "-e", cliCommand, instruction}, nil
	}
}

// OpenLaneInTerminal launches a terminal inside resolvedDir starting harness on ticketKey and stateFilePath.
func OpenLaneInTerminal(
	ctx context.Context,
	runner gitinfo.CommandRunner,
	resolvedDir string,
	harness string,
	ticketKey string,
	stateFilePath string,
) error {
	targetDir := resolveTerminalDir(resolvedDir)
	hasWindowsTerminal := detectWindowsTerminal()

	executable, args, err := BuildLaneTerminalCommand(runtime.GOOS, targetDir, harness, ticketKey, stateFilePath, hasWindowsTerminal)
	if err != nil {
		return err
	}

	return invokeTerminal(ctx, runner, targetDir, executable, args)
}

func resolveTerminalDir(resolvedPath string) string {
	info, statErr := os.Stat(resolvedPath)
	if statErr == nil && !info.IsDir() {
		return filepath.Dir(resolvedPath)
	}
	return resolvedPath
}

func detectWindowsTerminal() bool {
	if runtime.GOOS != "windows" {
		return false
	}
	_, lookErr := exec.LookPath("wt.exe")
	return lookErr == nil
}

func invokeTerminal(
	ctx context.Context,
	runner gitinfo.CommandRunner,
	targetDir string,
	executable string,
	args []string,
) error {
	cmdCtx, cancel := context.WithTimeout(ctx, editorTimeout)
	defer cancel()

	if output, runErr := runner.Run(cmdCtx, targetDir, executable, args...); runErr != nil {
		return fmt.Errorf("launch terminal %s: %w (%s)", executable, runErr, strings.TrimSpace(string(output)))
	}
	return nil
}

func sanitizeSingleLine(value string) string {
	var builder strings.Builder
	for _, r := range strings.TrimSpace(value) {
		if r == '\r' || r == '\n' || r < 0x20 || r == 0x7f {
			builder.WriteRune(' ')
			continue
		}
		builder.WriteRune(r)
	}
	return strings.Join(strings.Fields(builder.String()), " ")
}

// GitFetchRepo runs `git fetch --prune origin` inside repoPath.
func GitFetchRepo(
	ctx context.Context,
	runner gitinfo.CommandRunner,
	repoPath string,
) error {
	cmdCtx, cancel := context.WithTimeout(ctx, remotePushTimeout)
	defer cancel()

	output, err := runner.Run(cmdCtx, repoPath, "git", "fetch", "--prune", "origin")
	if err != nil {
		return fmt.Errorf("git fetch --prune origin in %s: %w (%s)", repoPath, err, strings.TrimSpace(string(output)))
	}
	return nil
}
