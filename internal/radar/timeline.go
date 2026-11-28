package radar

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const (
	defaultTimelineLimit = 20
	maxTimelineLimit     = 50
	timelineTailBytes    = 256 * 1024
)

// ErrSessionNotFound reports that no local transcript file exists for the requested session.
var ErrSessionNotFound = errors.New("session transcript not found")

// SessionEvent captures one recent user prompt, assistant reply, tool call, or error in a transcript.
type SessionEvent struct {
	Kind     string    `json:"kind"`
	At       time.Time `json:"at"`
	ToolName string    `json:"toolName,omitempty"`
	Target   string    `json:"target,omitempty"`
	Summary  string    `json:"summary,omitempty"`
	Detail   string    `json:"detail,omitempty"`
	Tokens   int       `json:"tokens,omitempty"`
}

// SessionTimeline holds recent activity events for one agent session, ordered newest-first.
type SessionTimeline struct {
	Harness   string         `json:"harness"`
	SessionID string         `json:"sessionId"`
	Surface   string         `json:"surface"`
	Events    []SessionEvent `json:"events"`
}

type timelineClaudeBlock struct {
	Type  string                     `json:"type"`
	Text  string                     `json:"text"`
	Name  string                     `json:"name"`
	Input map[string]json.RawMessage `json:"input"`
}

type timelineCodexToolCall struct {
	Type      string `json:"type"`
	Role      string `json:"role"`
	Name      string `json:"name"`
	Arguments string `json:"arguments"`
	Content   []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	} `json:"content"`
}

// ReadSessionTimeline parses recent events from a session transcript, returned newest-first.
func (scanner *Scanner) ReadSessionTimeline(
	harness string,
	sessionID string,
	limit int,
) (SessionTimeline, error) {
	trimmedHarness := strings.TrimSpace(harness)
	trimmedID := strings.TrimSpace(sessionID)
	if trimmedID == "" || strings.Contains(trimmedID, "..") || strings.ContainsAny(trimmedID, "/\\") {
		return SessionTimeline{}, fmt.Errorf("invalid sessionId %q", sessionID)
	}

	if limit <= 0 {
		limit = defaultTimelineLimit
	} else if limit > maxTimelineLimit {
		limit = maxTimelineLimit
	}

	transcriptPath, surface, err := scanner.locateTranscriptFile(trimmedHarness, trimmedID)
	if err != nil {
		return SessionTimeline{}, err
	}

	lines, err := readTailLines(transcriptPath, timelineTailBytes)
	if err != nil {
		return SessionTimeline{}, fmt.Errorf("read transcript %s: %w", transcriptPath, err)
	}

	var chronological []SessionEvent
	switch trimmedHarness {
	case "claude":
		chronological = parseClaudeTimelineLines(lines)
	case "codex":
		chronological = parseCodexTimelineLines(lines)
	case "antigravity":
		chronological = parseAntigravityTimelineLines(lines)
	default:
		return SessionTimeline{}, fmt.Errorf("unsupported harness %q", trimmedHarness)
	}

	if len(chronological) > limit {
		chronological = chronological[len(chronological)-limit:]
	}
	fillMissingEventTimestamps(chronological)

	newestFirst := make([]SessionEvent, len(chronological))
	for index := range chronological {
		newestFirst[index] = chronological[len(chronological)-1-index]
	}

	return SessionTimeline{
		Harness:   trimmedHarness,
		SessionID: trimmedID,
		Surface:   surface,
		Events:    newestFirst,
	}, nil
}

func (scanner *Scanner) locateTranscriptFile(harness string, sessionID string) (string, string, error) {
	if strings.TrimSpace(scanner.userHomeDir) == "" {
		return "", "", ErrSessionNotFound
	}

	switch harness {
	case "claude":
		projectsDir := filepath.Join(scanner.userHomeDir, ".claude", "projects")
		entries, err := os.ReadDir(projectsDir)
		if err != nil {
			return "", "", ErrSessionNotFound
		}
		targetName := sessionID + ".jsonl"
		for _, entry := range entries {
			if !entry.IsDir() {
				continue
			}
			candidate := filepath.Join(projectsDir, entry.Name(), targetName)
			if info, statErr := os.Stat(candidate); statErr == nil && !info.IsDir() {
				return candidate, "cli", nil
			}
		}
		return "", "", ErrSessionNotFound

	case "codex":
		codexDir := filepath.Join(scanner.userHomeDir, ".codex", "sessions")
		foundPath := ""
		_ = filepath.WalkDir(codexDir, func(candidatePath string, entry fs.DirEntry, walkErr error) error {
			if walkErr != nil || entry.IsDir() || foundPath != "" {
				return nil
			}
			lowerName := strings.ToLower(entry.Name())
			if !strings.HasPrefix(lowerName, "rollout-") || !strings.HasSuffix(lowerName, ".jsonl") {
				return nil
			}
			if extractFallbackCodexSessionID(entry.Name()) == sessionID || strings.HasSuffix(entry.Name(), "-"+sessionID+".jsonl") {
				foundPath = candidatePath
			}
			return nil
		})
		if foundPath != "" {
			return foundPath, "cli", nil
		}
		return "", "", ErrSessionNotFound

	case "antigravity":
		candidates := []struct {
			rootDir string
			surface string
		}{
			{
				rootDir: filepath.Join(scanner.userHomeDir, ".gemini", "antigravity-cli"),
				surface: "cli",
			},
			{
				rootDir: filepath.Join(scanner.userHomeDir, ".gemini", "antigravity"),
				surface: "app",
			},
		}
		for _, candidate := range candidates {
			transcriptPath := filepath.Join(candidate.rootDir, "brain", sessionID, ".system_generated", "logs", "transcript.jsonl")
			if info, statErr := os.Stat(transcriptPath); statErr == nil && !info.IsDir() {
				return transcriptPath, candidate.surface, nil
			}
		}
		return "", "", ErrSessionNotFound

	default:
		return "", "", fmt.Errorf("unsupported harness %q", harness)
	}
}

func readTailLines(filePath string, maxBytes int64) ([]string, error) {
	fileHandle, err := os.Open(filePath)
	if err != nil {
		return nil, err
	}
	defer fileHandle.Close()

	info, err := fileHandle.Stat()
	if err != nil {
		return nil, err
	}
	size := info.Size()
	seeked := false

	if size > maxBytes && maxBytes > 0 {
		if _, seekErr := fileHandle.Seek(size-maxBytes, io.SeekStart); seekErr == nil {
			seeked = true
		}
	}

	rawBytes, err := io.ReadAll(fileHandle)
	if err != nil {
		return nil, err
	}
	lines := splitLines(string(rawBytes))
	if seeked && len(lines) > 1 {
		lines = lines[1:]
	}
	return lines, nil
}

func parseClaudeTimelineLines(lines []string) []SessionEvent {
	events := make([]SessionEvent, 0)
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || !strings.HasPrefix(trimmed, "{") {
			continue
		}
		var parsed claudeLine
		if json.Unmarshal([]byte(trimmed), &parsed) != nil || parsed.Message == nil {
			continue
		}

		eventTime := parseRFC3339Time(parsed.Timestamp)
		if isSyntheticClaudeMessage(parsed) {
			_, _, snippet, _ := parseClaudeMessageTelemetry(parsed.Type, parsed.Message.Content)
			if snippet != "" {
				var rawErr string
				_ = json.Unmarshal(parsed.Message.Content, &rawErr)
				events = append(events, SessionEvent{
					Kind:    "error",
					At:      eventTime,
					Summary: snippet,
					Detail:  compactDetail(rawErr, snippet),
				})
			}
			continue
		}

		tokens := 0
		if parsed.Message.Usage != nil {
			tokens = parsed.Message.Usage.InputTokens +
				parsed.Message.Usage.CacheCreationInputTokens +
				parsed.Message.Usage.CacheReadInputTokens
		}

		var plainText string
		if json.Unmarshal(parsed.Message.Content, &plainText) == nil {
			cleaned := compactSnippet(plainText)
			if cleaned != "" && !isInternalSystemSnippet(cleaned) {
				kind := "user"
				if parsed.Type == "assistant" {
					kind = "assistant"
				}
				events = append(events, SessionEvent{
					Kind:    kind,
					At:      eventTime,
					Summary: cleaned,
					Detail:  compactDetail(plainText, cleaned),
					Tokens:  tokens,
				})
			}
			continue
		}

		var blocks []timelineClaudeBlock
		if json.Unmarshal(parsed.Message.Content, &blocks) != nil {
			continue
		}
		for _, block := range blocks {
			switch block.Type {
			case "text":
				cleaned := compactSnippet(block.Text)
				if cleaned != "" && !isInternalSystemSnippet(cleaned) {
					kind := "assistant"
					if parsed.Type == "user" {
						kind = "user"
					}
					events = append(events, SessionEvent{
						Kind:    kind,
						At:      eventTime,
						Summary: cleaned,
						Detail:  compactDetail(block.Text, cleaned),
						Tokens:  tokens,
					})
				}
			case "tool_use":
				if block.Name != "" {
					rawTarget := extractStringArg(block.Input, "file_path", "path", "command", "pattern", "query")
					shortTarget := compactTarget(rawTarget)
					events = append(events, SessionEvent{
						Kind:     "tool",
						At:       eventTime,
						ToolName: block.Name,
						Target:   shortTarget,
						Detail:   compactDetail(rawTarget, shortTarget),
						Tokens:   tokens,
					})
				}
			}
		}
	}
	return events
}

func parseCodexTimelineLines(lines []string) []SessionEvent {
	events := make([]SessionEvent, 0)
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || !strings.HasPrefix(trimmed, "{") {
			continue
		}
		var parsed codexLine
		if json.Unmarshal([]byte(trimmed), &parsed) != nil || len(parsed.Payload) == 0 {
			continue
		}
		eventTime := parseRFC3339Time(parsed.Timestamp)

		switch parsed.Type {
		case "event_msg":
			var event codexEventPayload
			if json.Unmarshal(parsed.Payload, &event) != nil {
				continue
			}
			switch event.Type {
			case "user_message":
				if summary := compactSnippet(event.Message); summary != "" {
					events = append(events, SessionEvent{
						Kind:    "user",
						At:      eventTime,
						Summary: summary,
						Detail:  compactDetail(event.Message, summary),
					})
				}
			case "agent_message":
				if summary := compactSnippet(event.Message); summary != "" {
					events = append(events, SessionEvent{
						Kind:    "assistant",
						At:      eventTime,
						Summary: summary,
						Detail:  compactDetail(event.Message, summary),
					})
				}
			}
		case "response_item":
			var item timelineCodexToolCall
			if json.Unmarshal(parsed.Payload, &item) != nil {
				continue
			}
			switch item.Type {
			case "function_call":
				if item.Name != "" {
					rawTarget := extractCodexRawToolTarget(item.Arguments)
					shortTarget := compactTarget(rawTarget)
					events = append(events, SessionEvent{
						Kind:     "tool",
						At:       eventTime,
						ToolName: item.Name,
						Target:   shortTarget,
						Detail:   compactDetail(rawTarget, shortTarget),
					})
				}
			case "message":
				if item.Role == "assistant" {
					textParts := make([]string, 0, len(item.Content))
					for _, part := range item.Content {
						if part.Text != "" {
							textParts = append(textParts, part.Text)
						}
					}
					joinedText := strings.Join(textParts, " ")
					if summary := compactSnippet(joinedText); summary != "" {
						events = append(events, SessionEvent{
							Kind:    "assistant",
							At:      eventTime,
							Summary: summary,
							Detail:  compactDetail(joinedText, summary),
						})
					}
				}
			}
		}
	}
	return events
}

func parseAntigravityTimelineLines(lines []string) []SessionEvent {
	events := make([]SessionEvent, 0)
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || !strings.HasPrefix(trimmed, "{") {
			continue
		}
		var parsed antigravityLine
		if json.Unmarshal([]byte(trimmed), &parsed) != nil {
			continue
		}
		eventTime := parseRFC3339Time(parsed.CreatedAt)
		tokens := parsed.InputTokens + parsed.CacheReadTokens

		switch parsed.Type {
		case "USER_INPUT":
			userText := extractAntigravityUserRequest(parsed.Content)
			if userText == "" {
				userText = compactSnippet(parsed.Content)
			}
			if userText != "" {
				events = append(events, SessionEvent{
					Kind:    "user",
					At:      eventTime,
					Summary: userText,
					Detail:  compactDetail(parsed.Content, userText),
				})
			}
		case "PLANNER_RESPONSE":
			if len(parsed.ToolCalls) > 0 {
				for _, call := range parsed.ToolCalls {
					if call.Name == "" {
						continue
					}
					rawTarget := extractStringArg(call.Args, "Path", "path", "CommandLine", "Query", "query", "SearchPath")
					shortTarget := compactTarget(rawTarget)
					events = append(events, SessionEvent{
						Kind:     "tool",
						At:       eventTime,
						ToolName: call.Name,
						Target:   shortTarget,
						Detail:   compactDetail(rawTarget, shortTarget),
						Tokens:   tokens,
					})
				}
			}
			if summary := compactSnippet(parsed.Content); summary != "" {
				events = append(events, SessionEvent{
					Kind:    "assistant",
					At:      eventTime,
					Summary: summary,
					Detail:  compactDetail(parsed.Content, summary),
					Tokens:  tokens,
				})
			}
		}
	}
	return events
}

func parseRFC3339Time(raw string) time.Time {
	if raw == "" {
		return time.Time{}
	}
	parsed, err := time.Parse(time.RFC3339Nano, raw)
	if err != nil {
		return time.Time{}
	}
	return parsed.UTC()
}

func extractStringArg(args map[string]json.RawMessage, keys ...string) string {
	for _, key := range keys {
		rawValue, exists := args[key]
		if !exists {
			continue
		}
		var stringVal string
		if json.Unmarshal(rawValue, &stringVal) == nil {
			cleaned := strings.TrimSpace(strings.Trim(stringVal, `"`))
			if cleaned != "" {
				return cleaned
			}
		}
	}
	return ""
}

func extractCodexRawToolTarget(rawArguments string) string {
	if strings.TrimSpace(rawArguments) == "" {
		return ""
	}
	var parsedArgs map[string]json.RawMessage
	if json.Unmarshal([]byte(rawArguments), &parsedArgs) != nil {
		return ""
	}
	return extractStringArg(parsedArgs, "cmd", "command", "path", "file_path", "workdir")
}

func extractCodexToolTarget(rawArguments string) string {
	return compactTarget(extractCodexRawToolTarget(rawArguments))
}

func compactDetail(raw string, preview string) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || trimmed == strings.TrimSpace(preview) {
		return ""
	}
	const maxDetailRunes = 1800
	runes := []rune(trimmed)
	if len(runes) <= maxDetailRunes {
		return trimmed
	}
	return string(runes[:maxDetailRunes-3]) + "..."
}

func compactTarget(raw string) string {
	fields := strings.Fields(raw)
	if len(fields) == 0 {
		return ""
	}
	joined := strings.Join(fields, " ")
	runes := []rune(joined)
	if len(runes) <= 96 {
		return joined
	}
	return string(runes[:93]) + "..."
}

func fillMissingEventTimestamps(events []SessionEvent) {
	var lastValid time.Time
	for index := range events {
		if !events[index].At.IsZero() {
			lastValid = events[index].At
		} else if !lastValid.IsZero() {
			events[index].At = lastValid
		}
	}
	var nextValid time.Time
	for index := len(events) - 1; index >= 0; index-- {
		if !events[index].At.IsZero() {
			nextValid = events[index].At
		} else if !nextValid.IsZero() {
			events[index].At = nextValid
		}
	}
}
