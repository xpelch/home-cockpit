package actions

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/xpelch/home-cockpit/internal/gitinfo"
)

const (
	steerTimeout        = 8 * time.Minute
	maxSteerPromptBytes = 16 * 1024

	PermissionDefault     = "default"
	PermissionAuto        = "auto"
	PermissionAcceptEdits = "acceptEdits"
	PermissionPlan        = "plan"
	PermissionBypass      = "bypass"
)

// NormalizePermissionMode validates a CLI permission mode string and falls back to defaultMode when empty.
func NormalizePermissionMode(raw string, defaultMode string) (string, error) {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" {
		return defaultMode, nil
	}
	switch trimmed {
	case PermissionDefault, PermissionAuto, PermissionAcceptEdits, PermissionPlan, PermissionBypass:
		return trimmed, nil
	default:
		return "", fmt.Errorf("unsupported permissionMode %q", trimmed)
	}
}

func steerPermissionArgs(harness string, mode string) ([]string, error) {
	if mode == PermissionDefault {
		return nil, nil
	}
	switch strings.TrimSpace(harness) {
	case "claude":
		switch mode {
		case PermissionAuto:
			return []string{"--permission-mode", "auto"}, nil
		case PermissionAcceptEdits:
			return []string{"--permission-mode", "acceptEdits"}, nil
		case PermissionPlan:
			return []string{"--permission-mode", "plan"}, nil
		case PermissionBypass:
			return []string{"--permission-mode", "bypassPermissions"}, nil
		}
	case "codex":
		switch mode {
		case PermissionAuto:
			return []string{"-c", `approval_policy="never"`}, nil
		case PermissionAcceptEdits:
			return []string{"-c", `approval_policy="never"`, "-c", `sandbox_mode="workspace-write"`}, nil
		case PermissionPlan:
			return []string{"-c", `approval_policy="never"`, "-c", `sandbox_mode="read-only"`}, nil
		case PermissionBypass:
			return []string{"--dangerously-bypass-approvals-and-sandbox"}, nil
		}
	case "antigravity":
		switch mode {
		case PermissionAuto:
			return []string{"--mode", "auto"}, nil
		case PermissionAcceptEdits:
			return []string{"--mode", "accept-edits"}, nil
		case PermissionPlan:
			return []string{"--mode", "plan"}, nil
		case PermissionBypass:
			return []string{"--dangerously-skip-permissions"}, nil
		}
	}
	return nil, fmt.Errorf("unsupported permissionMode %q for harness %q", mode, harness)
}

func interactivePermissionArgs(harness string, mode string) ([]string, error) {
	if mode == PermissionDefault {
		return nil, nil
	}
	if strings.TrimSpace(harness) == "codex" {
		switch mode {
		case PermissionAuto:
			return []string{"-a", "never"}, nil
		case PermissionAcceptEdits:
			return []string{"-a", "never", "-s", "workspace-write"}, nil
		case PermissionPlan:
			return []string{"-a", "never", "-s", "read-only"}, nil
		case PermissionBypass:
			return []string{"--dangerously-bypass-approvals-and-sandbox"}, nil
		}
	}
	return steerPermissionArgs(harness, mode)
}

// BuildSteerCommand constructs the CLI executable and arguments to send a follow-up prompt to sessionID.
func BuildSteerCommand(harness string, sessionID string, prompt string, permissionMode string) (string, []string, error) {
	trimmedSessionID := strings.TrimSpace(sessionID)
	if !validSessionIDPattern.MatchString(trimmedSessionID) {
		return "", nil, fmt.Errorf("invalid sessionId format")
	}

	trimmedPrompt := strings.TrimSpace(prompt)
	if trimmedPrompt == "" {
		return "", nil, fmt.Errorf("prompt is required")
	}
	if len(trimmedPrompt) > maxSteerPromptBytes {
		return "", nil, fmt.Errorf("prompt exceeds %d bytes", maxSteerPromptBytes)
	}

	normalizedMode, err := NormalizePermissionMode(permissionMode, PermissionAuto)
	if err != nil {
		return "", nil, err
	}

	switch strings.TrimSpace(harness) {
	case "antigravity":
		permArgs, err := steerPermissionArgs("antigravity", normalizedMode)
		if err != nil {
			return "", nil, err
		}
		args := []string{"--resume", trimmedSessionID}
		args = append(args, permArgs...)
		args = append(args, "-p", trimmedPrompt)
		return "agy", args, nil
	case "claude":
		permArgs, err := steerPermissionArgs("claude", normalizedMode)
		if err != nil {
			return "", nil, err
		}
		args := []string{"--resume", trimmedSessionID}
		args = append(args, permArgs...)
		args = append(args, "-p", trimmedPrompt)
		return "claude", args, nil
	case "codex":
		permArgs, err := steerPermissionArgs("codex", normalizedMode)
		if err != nil {
			return "", nil, err
		}
		args := []string{"exec", "resume"}
		args = append(args, permArgs...)
		args = append(args, trimmedSessionID, trimmedPrompt)
		return "codex", args, nil
	default:
		return "", nil, fmt.Errorf("unsupported harness %q", harness)
	}
}

// SteerSession sends a follow-up prompt to a live or idle CLI session inside workingDir.
func SteerSession(
	ctx context.Context,
	runner gitinfo.CommandRunner,
	harness string,
	sessionID string,
	workingDir string,
	prompt string,
	permissionMode string,
) (string, error) {
	executable, args, err := BuildSteerCommand(harness, sessionID, prompt, permissionMode)
	if err != nil {
		return "", err
	}

	cmdCtx, cancel := context.WithTimeout(ctx, steerTimeout)
	defer cancel()

	targetDir := strings.TrimSpace(workingDir)
	output, runErr := runner.Run(cmdCtx, targetDir, executable, args...)
	trimmedOutput := strings.TrimSpace(string(output))
	if runErr != nil {
		if trimmedOutput != "" {
			return "", fmt.Errorf("steer %s session %s: %w (%s)", harness, sessionID, runErr, trimmedOutput)
		}
		return "", fmt.Errorf("steer %s session %s: %w", harness, sessionID, runErr)
	}
	return trimmedOutput, nil
}
