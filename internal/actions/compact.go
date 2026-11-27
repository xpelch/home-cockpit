package actions

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/xpelch/home-cockpit/internal/gitinfo"
)

const (
	compactTimeout            = 3 * time.Minute
	minAutoCompactPct         = 20
	maxAutoCompactPct         = 95
	defaultCodexContextWindow = 258400
)

type cockpitAutoCompactConfig struct {
	AntigravityPct int `json:"antigravityPct"`
}

// BuildCompactCommand constructs the CLI executable and arguments to compact an active or idle session.
func BuildCompactCommand(harness string, sessionID string) (string, []string, error) {
	trimmedSessionID := strings.TrimSpace(sessionID)
	if !validSessionIDPattern.MatchString(trimmedSessionID) {
		return "", nil, fmt.Errorf("invalid sessionId format")
	}

	switch strings.TrimSpace(harness) {
	case "antigravity":
		return "agy", []string{"--resume", trimmedSessionID, "-p", "/compact"}, nil
	case "claude":
		return "claude", []string{"--resume", trimmedSessionID, "-p", "/compact"}, nil
	case "codex":
		return "codex", []string{"exec", "resume", trimmedSessionID, "/compact"}, nil
	default:
		return "", nil, fmt.Errorf("unsupported harness %q", harness)
	}
}

// CompactSession triggers manual conversation compaction for sessionID inside workingDir.
func CompactSession(
	ctx context.Context,
	runner gitinfo.CommandRunner,
	harness string,
	sessionID string,
	workingDir string,
) (string, error) {
	executable, args, err := BuildCompactCommand(harness, sessionID)
	if err != nil {
		return "", err
	}

	cmdCtx, cancel := context.WithTimeout(ctx, compactTimeout)
	defer cancel()

	targetDir := strings.TrimSpace(workingDir)
	output, runErr := runner.Run(cmdCtx, targetDir, executable, args...)
	trimmedOutput := strings.TrimSpace(string(output))
	if runErr != nil {
		if trimmedOutput != "" {
			return "", fmt.Errorf("compact %s session %s: %w (%s)", harness, sessionID, runErr, trimmedOutput)
		}
		return "", fmt.Errorf("compact %s session %s: %w", harness, sessionID, runErr)
	}
	return trimmedOutput, nil
}

// SetAutoCompactThreshold persists the auto-compact threshold percent (or 0 to disable) for harness.
func SetAutoCompactThreshold(
	userHomeDir string,
	cockpitConfigPath string,
	harness string,
	percent int,
	contextWindow int,
	model string,
) (int, error) {
	if percent != 0 && (percent < minAutoCompactPct || percent > maxAutoCompactPct) {
		return 0, fmt.Errorf("auto-compact percent must be 0 or between %d and %d, got %d", minAutoCompactPct, maxAutoCompactPct, percent)
	}

	switch strings.TrimSpace(harness) {
	case "claude":
		return setClaudeAutoCompactThreshold(userHomeDir, percent, contextWindow, model)
	case "codex":
		return setCodexAutoCompactThreshold(userHomeDir, percent, contextWindow)
	case "antigravity":
		return setAntigravityAutoCompactThreshold(cockpitConfigPath, percent, contextWindow)
	default:
		return 0, fmt.Errorf("unsupported harness %q", harness)
	}
}

// LoadAntigravityAutoCompactPct reads the persisted Antigravity auto-compact percentage from cockpitConfigPath.
func LoadAntigravityAutoCompactPct(cockpitConfigPath string) int {
	trimmedPath := strings.TrimSpace(cockpitConfigPath)
	if trimmedPath == "" {
		return 0
	}
	raw, err := os.ReadFile(trimmedPath)
	if err != nil {
		return 0
	}
	var parsed cockpitAutoCompactConfig
	if json.Unmarshal(raw, &parsed) != nil {
		return 0
	}
	if parsed.AntigravityPct < minAutoCompactPct || parsed.AntigravityPct > maxAutoCompactPct {
		return 0
	}
	return parsed.AntigravityPct
}

func setClaudeAutoCompactThreshold(userHomeDir string, percent int, contextWindow int, model string) (int, error) {
	if strings.TrimSpace(userHomeDir) == "" {
		return 0, fmt.Errorf("user home directory is required")
	}
	settingsPath := filepath.Join(userHomeDir, ".claude", "settings.json")

	settings := make(map[string]any)
	raw, err := os.ReadFile(settingsPath)
	if err != nil {
		if !errors.Is(err, os.ErrNotExist) {
			return 0, fmt.Errorf("read %s: %w", settingsPath, err)
		}
	} else if len(strings.TrimSpace(string(raw))) > 0 {
		if jsonErr := json.Unmarshal(raw, &settings); jsonErr != nil {
			return 0, fmt.Errorf("parse %s: %w", settingsPath, jsonErr)
		}
	}

	delete(settings, "autoCompactWindow")

	effectiveModel := strings.TrimSpace(model)
	if effectiveModel == "" {
		if topModel, ok := settings["model"].(string); ok {
			effectiveModel = strings.TrimSpace(topModel)
		}
	}
	syncClaudeModelSettingsAutoCompact(settings, effectiveModel, percent, contextWindow)

	var envMap map[string]any
	if existingEnv, hasEnv := settings["env"]; hasEnv && existingEnv != nil {
		typedEnv, ok := existingEnv.(map[string]any)
		if !ok {
			return 0, fmt.Errorf("%s env field must be an object", settingsPath)
		}
		envMap = typedEnv
	} else {
		envMap = make(map[string]any)
	}

	if percent > 0 {
		envMap["CLAUDE_AUTOCOMPACT_PCT_OVERRIDE"] = strconv.Itoa(percent)
		settings["env"] = envMap
	} else {
		delete(envMap, "CLAUDE_AUTOCOMPACT_PCT_OVERRIDE")
		if len(envMap) == 0 {
			delete(settings, "env")
		} else {
			settings["env"] = envMap
		}
	}

	encoded, err := json.MarshalIndent(settings, "", "  ")
	if err != nil {
		return 0, fmt.Errorf("encode %s: %w", settingsPath, err)
	}
	encoded = append(encoded, '\n')
	if err := writeFileAtomic(settingsPath, encoded, 0o644); err != nil {
		return 0, err
	}

	if percent == 0 || contextWindow <= 0 {
		return 0, nil
	}
	return (contextWindow * percent) / 100, nil
}

func syncClaudeModelSettingsAutoCompact(
	settings map[string]any,
	effectiveModel string,
	percent int,
	contextWindow int,
) {
	if strings.TrimSpace(effectiveModel) == "" {
		return
	}
	rawModelSettings, exists := settings["modelSettings"]
	if !exists || rawModelSettings == nil {
		return
	}
	modelSettings, ok := rawModelSettings.(map[string]any)
	if !ok {
		return
	}

	matchedKey := findMatchingClaudeModelKey(modelSettings, effectiveModel)
	if matchedKey == "" {
		return
	}
	entry, ok := modelSettings[matchedKey].(map[string]any)
	if !ok {
		return
	}

	if percent > 0 && contextWindow > 0 {
		entry["autoCompactWindow"] = (contextWindow * percent) / 100
		modelSettings[matchedKey] = entry
		return
	}

	delete(entry, "autoCompactWindow")
	if len(entry) == 0 {
		delete(modelSettings, matchedKey)
	} else {
		modelSettings[matchedKey] = entry
	}
	if len(modelSettings) == 0 {
		delete(settings, "modelSettings")
	}
}

func findMatchingClaudeModelKey(modelSettings map[string]any, model string) string {
	lowerModel := strings.ToLower(strings.TrimSpace(model))
	bestKey := ""
	bestPrefixLen := -1
	for key := range modelSettings {
		lowerKey := strings.ToLower(strings.TrimSpace(key))
		if lowerKey == lowerModel {
			return key
		}
		if strings.HasPrefix(lowerModel, lowerKey) && len(lowerKey) > bestPrefixLen {
			bestPrefixLen = len(lowerKey)
			bestKey = key
		}
	}
	return bestKey
}

func setCodexAutoCompactThreshold(userHomeDir string, percent int, contextWindow int) (int, error) {
	if strings.TrimSpace(userHomeDir) == "" {
		return 0, fmt.Errorf("user home directory is required")
	}
	configPath := filepath.Join(userHomeDir, ".codex", "config.toml")

	effectiveWindow := contextWindow
	if effectiveWindow <= 0 {
		effectiveWindow = defaultCodexContextWindow
	}
	tokenLimit := 0
	if percent > 0 {
		tokenLimit = (effectiveWindow * percent) / 100
	}

	existing := ""
	if raw, err := os.ReadFile(configPath); err != nil {
		if !errors.Is(err, os.ErrNotExist) {
			return 0, fmt.Errorf("read %s: %w", configPath, err)
		}
	} else {
		existing = string(raw)
	}

	updated := updateCodexAutoCompactTOML(existing, tokenLimit)
	if err := writeFileAtomic(configPath, []byte(updated), 0o644); err != nil {
		return 0, err
	}
	return tokenLimit, nil
}

func updateCodexAutoCompactTOML(existing string, tokenLimit int) string {
	lineEnding := "\n"
	if strings.Contains(existing, "\r\n") {
		lineEnding = "\r\n"
	}

	normalized := strings.ReplaceAll(existing, "\r\n", "\n")
	rawLines := []string{}
	if normalized != "" {
		normalized = strings.TrimSuffix(normalized, "\n")
		rawLines = strings.Split(normalized, "\n")
	}

	filteredLines := make([]string, 0, len(rawLines)+1)
	inTopLevel := true
	firstSectionIdx := -1
	replacedAtIdx := -1

	for _, line := range rawLines {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "[") {
			if inTopLevel {
				inTopLevel = false
				firstSectionIdx = len(filteredLines)
			}
		} else if inTopLevel && isCodexAutoCompactKeyLine(trimmed) {
			if tokenLimit > 0 && replacedAtIdx == -1 {
				replacedAtIdx = len(filteredLines)
				filteredLines = append(filteredLines, fmt.Sprintf("model_auto_compact_token_limit = %d", tokenLimit))
			}
			continue
		}
		filteredLines = append(filteredLines, line)
	}

	if tokenLimit > 0 && replacedAtIdx == -1 {
		settingLine := fmt.Sprintf("model_auto_compact_token_limit = %d", tokenLimit)
		if firstSectionIdx >= 0 {
			insertIdx := firstSectionIdx
			for insertIdx > 0 && strings.TrimSpace(filteredLines[insertIdx-1]) == "" {
				insertIdx--
			}
			updatedLines := make([]string, 0, len(filteredLines)+2)
			updatedLines = append(updatedLines, filteredLines[:insertIdx]...)
			updatedLines = append(updatedLines, settingLine)
			if insertIdx == firstSectionIdx && firstSectionIdx > 0 {
				updatedLines = append(updatedLines, "")
			}
			updatedLines = append(updatedLines, filteredLines[insertIdx:]...)
			filteredLines = updatedLines
		} else {
			filteredLines = append(filteredLines, settingLine)
		}
	}

	if len(filteredLines) == 0 {
		return ""
	}
	return strings.Join(filteredLines, lineEnding) + lineEnding
}

func isCodexAutoCompactKeyLine(trimmedLine string) bool {
	if trimmedLine == "" || strings.HasPrefix(trimmedLine, "#") {
		return false
	}
	withoutComment := trimmedLine
	if hashIdx := strings.Index(withoutComment, "#"); hashIdx >= 0 {
		withoutComment = withoutComment[:hashIdx]
	}
	eqIdx := strings.Index(withoutComment, "=")
	if eqIdx < 0 {
		return false
	}
	key := strings.TrimSpace(withoutComment[:eqIdx])
	return key == "model_auto_compact_token_limit"
}

func setAntigravityAutoCompactThreshold(cockpitConfigPath string, percent int, contextWindow int) (int, error) {
	trimmedPath := strings.TrimSpace(cockpitConfigPath)
	if trimmedPath == "" {
		return 0, fmt.Errorf("cockpit auto-compact config path is required")
	}

	payload := cockpitAutoCompactConfig{AntigravityPct: percent}
	encoded, err := json.MarshalIndent(payload, "", "  ")
	if err != nil {
		return 0, fmt.Errorf("encode %s: %w", trimmedPath, err)
	}
	encoded = append(encoded, '\n')
	if err := writeFileAtomic(trimmedPath, encoded, 0o644); err != nil {
		return 0, err
	}

	if percent == 0 || contextWindow <= 0 {
		return 0, nil
	}
	return (contextWindow * percent) / 100, nil
}

func writeFileAtomic(targetPath string, content []byte, perm os.FileMode) error {
	parentDir := filepath.Dir(targetPath)
	if err := os.MkdirAll(parentDir, 0o755); err != nil {
		return fmt.Errorf("create directory %s: %w", parentDir, err)
	}

	tempFile, err := os.CreateTemp(parentDir, ".tmp-*")
	if err != nil {
		return fmt.Errorf("create temp file in %s: %w", parentDir, err)
	}
	tempPath := tempFile.Name()
	cleanupTemp := true
	defer func() {
		if cleanupTemp {
			_ = os.Remove(tempPath)
		}
	}()

	if _, err := tempFile.Write(content); err != nil {
		_ = tempFile.Close()
		return fmt.Errorf("write %s: %w", tempPath, err)
	}
	if err := tempFile.Close(); err != nil {
		return fmt.Errorf("close %s: %w", tempPath, err)
	}
	if err := os.Chmod(tempPath, perm); err != nil {
		return fmt.Errorf("chmod %s: %w", tempPath, err)
	}
	if err := os.Rename(tempPath, targetPath); err != nil {
		return fmt.Errorf("rename %s to %s: %w", tempPath, targetPath, err)
	}
	cleanupTemp = false
	return nil
}
