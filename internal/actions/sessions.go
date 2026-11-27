package actions

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const activeSessionGuard = 5 * time.Minute

// ErrSessionActive is returned when refusing to archive or delete a recently active session.
var ErrSessionActive = errors.New("session was active within the last 5 minutes")

// ArchiveAgentSession moves an inactive Claude or Codex session transcript to its native archive folder.
func ArchiveAgentSession(userHomeDir string, harness string, filePath string) (string, error) {
	resolved, err := validateSessionFilePath(userHomeDir, harness, filePath)
	if err != nil {
		return "", err
	}

	switch harness {
	case "codex":
		archiveDir := filepath.Join(userHomeDir, ".codex", "archived_sessions")
		destPath := filepath.Join(archiveDir, filepath.Base(resolved))
		return moveSessionFile(archiveDir, resolved, destPath)

	case "claude":
		projectName := filepath.Base(filepath.Dir(resolved))
		archiveDir := filepath.Join(userHomeDir, ".claude", "archived_projects", projectName)
		destPath := filepath.Join(archiveDir, filepath.Base(resolved))
		movedPath, moveErr := moveSessionFile(archiveDir, resolved, destPath)
		if moveErr != nil {
			return "", moveErr
		}

		// Move sibling <session-id>/ subagent folder if it exists.
		siblingDir := strings.TrimSuffix(resolved, ".jsonl")
		if dirInfo, statErr := os.Stat(siblingDir); statErr == nil && dirInfo.IsDir() {
			destSibling := filepath.Join(archiveDir, filepath.Base(siblingDir))
			if _, dstErr := os.Stat(destSibling); os.IsNotExist(dstErr) {
				_ = os.Rename(siblingDir, destSibling)
			}
		}
		return movedPath, nil

	default:
		return "", fmt.Errorf("unknown harness %q", harness)
	}
}

// DeleteAgentSession permanently removes an inactive Claude or Codex session transcript (and subagent dir).
func DeleteAgentSession(userHomeDir string, harness string, filePath string) error {
	resolved, err := validateSessionFilePath(userHomeDir, harness, filePath)
	if err != nil {
		return err
	}

	if err := os.Remove(resolved); err != nil {
		return fmt.Errorf("remove session %s: %w", resolved, err)
	}

	if harness == "claude" {
		siblingDir := strings.TrimSuffix(resolved, ".jsonl")
		if dirInfo, statErr := os.Stat(siblingDir); statErr == nil && dirInfo.IsDir() {
			if rmErr := os.RemoveAll(siblingDir); rmErr != nil {
				return fmt.Errorf("remove subagent dir %s: %w", siblingDir, rmErr)
			}
		}
	}

	return nil
}

func validateSessionFilePath(userHomeDir string, harness string, filePath string) (string, error) {
	if strings.TrimSpace(userHomeDir) == "" {
		return "", errors.New("user home directory unavailable")
	}

	var allowedRoot string
	switch harness {
	case "claude":
		allowedRoot = filepath.Join(userHomeDir, ".claude", "projects")
	case "codex":
		allowedRoot = filepath.Join(userHomeDir, ".codex", "sessions")
	default:
		return "", fmt.Errorf("unsupported session harness %q", harness)
	}

	resolved, err := ResolveWithinAllowedRoots(filePath, []string{allowedRoot})
	if err != nil {
		return "", err
	}

	info, err := os.Stat(resolved)
	if err != nil {
		return "", fmt.Errorf("stat session %s: %w", resolved, err)
	}
	if info.IsDir() {
		return "", fmt.Errorf("expected session file, got directory %s", resolved)
	}

	baseName := strings.ToLower(filepath.Base(resolved))
	if !strings.HasSuffix(baseName, ".jsonl") {
		return "", fmt.Errorf("invalid session extension for %s", baseName)
	}
	if harness == "claude" && strings.EqualFold(filepath.Base(filepath.Dir(resolved)), "subagents") {
		return "", errors.New("cannot target subagent transcript directly")
	}
	if harness == "codex" && !strings.HasPrefix(baseName, "rollout-") {
		return "", fmt.Errorf("invalid codex session filename %s", baseName)
	}

	if time.Since(info.ModTime()) < activeSessionGuard {
		return "", ErrSessionActive
	}

	return resolved, nil
}

func moveSessionFile(archiveDir string, sourcePath string, destPath string) (string, error) {
	if _, statErr := os.Stat(destPath); statErr == nil {
		return "", fmt.Errorf("%w: %s", ErrAlreadyExists, destPath)
	}
	if err := os.MkdirAll(archiveDir, 0o755); err != nil {
		return "", fmt.Errorf("create archive dir %s: %w", archiveDir, err)
	}
	if err := os.Rename(sourcePath, destPath); err != nil {
		return "", fmt.Errorf("move session %s: %w", sourcePath, err)
	}
	return destPath, nil
}
