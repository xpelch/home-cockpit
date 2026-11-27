package actions

import (
	"context"
	"fmt"
	"strings"
	"time"

	"github.com/xpelch/home-cockpit/internal/gitinfo"
)

const (
	steerTimeout        = 3 * time.Minute
	maxSteerPromptBytes = 16 * 1024
)

// BuildSteerCommand constructs the CLI executable and arguments to send a follow-up prompt to sessionID.
func BuildSteerCommand(harness string, sessionID string, prompt string) (string, []string, error) {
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

	switch strings.TrimSpace(harness) {
	case "antigravity":
		return "agy", []string{"--resume", trimmedSessionID, "-p", trimmedPrompt}, nil
	case "claude":
		return "claude", []string{"--resume", trimmedSessionID, "-p", trimmedPrompt}, nil
	case "codex":
		return "codex", []string{"exec", "resume", trimmedSessionID, trimmedPrompt}, nil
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
) (string, error) {
	executable, args, err := BuildSteerCommand(harness, sessionID, prompt)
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
