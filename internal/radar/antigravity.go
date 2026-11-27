package radar

import (
	"context"
	"encoding/json"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

const antigravityContextWindow = 1_000_000

var (
	pbtxtTitleRegex  = regexp.MustCompile(`title:\s*"((?:[^"\\]|\\.)*)"`)
	userRequestRegex = regexp.MustCompile(`(?s)<USER_REQUEST>\s*(.*?)\s*</USER_REQUEST>`)
	fileURIRegex     = regexp.MustCompile(`file:///[^\s\)\]"'<>]+`)
)

type antigravityToolCall struct {
	Name string                     `json:"name"`
	Args map[string]json.RawMessage `json:"args"`
}

type antigravityLine struct {
	Type            string                `json:"type"`
	Source          string                `json:"source"`
	CreatedAt       string                `json:"created_at"`
	Model           string                `json:"model"`
	InputTokens     int                   `json:"input_tokens"`
	CacheReadTokens int                   `json:"cache_read_tokens"`
	OutputTokens    int                   `json:"output_tokens"`
	Content         string                `json:"content"`
	ToolCalls       []antigravityToolCall `json:"tool_calls"`
}

type antigravitySubagentMeta struct {
	ConversationID string   `json:"conversationId"`
	WorkspaceURIs  []string `json:"workspaceUris"`
}

func (scanner *Scanner) scanAntigravitySessions(
	ctx context.Context,
	cutoff time.Time,
	now time.Time,
) []AgentSession {
	roots := []struct {
		dir     string
		surface string
	}{
		{
			dir:     filepath.Join(scanner.userHomeDir, ".gemini", "antigravity-cli"),
			surface: "cli",
		},
		{
			dir:     filepath.Join(scanner.userHomeDir, ".gemini", "antigravity"),
			surface: "app",
		},
	}

	seenIDs := make(map[string]bool)
	sessions := make([]AgentSession, 0)
	for _, target := range roots {
		if ctx.Err() != nil {
			break
		}
		found := scanAntigravityRoot(ctx, target.dir, target.surface, cutoff, now)
		for _, session := range found {
			if seenIDs[session.SessionID] {
				continue
			}
			seenIDs[session.SessionID] = true
			sessions = append(sessions, session)
		}
	}
	return sessions
}

func scanAntigravityRoot(
	ctx context.Context,
	rootDir string,
	surface string,
	cutoff time.Time,
	now time.Time,
) []AgentSession {
	brainDir := filepath.Join(rootDir, "brain")
	entries, err := os.ReadDir(brainDir)
	if err != nil {
		return nil
	}

	subagentIDs := make(map[string]bool)
	parentWorkspaces := make(map[string][]string)

	for _, entry := range entries {
		if ctx.Err() != nil {
			break
		}
		if !entry.IsDir() {
			continue
		}
		convID := entry.Name()
		subagentsDir := filepath.Join(brainDir, convID, ".system_generated", "subagents")
		subFiles, readErr := os.ReadDir(subagentsDir)
		if readErr != nil {
			continue
		}
		for _, subFile := range subFiles {
			if subFile.IsDir() || !strings.HasSuffix(strings.ToLower(subFile.Name()), ".json") {
				continue
			}
			stem := strings.TrimSuffix(subFile.Name(), ".json")
			if stem != "" {
				subagentIDs[stem] = true
			}
			rawMeta, err := os.ReadFile(filepath.Join(subagentsDir, subFile.Name()))
			if err != nil {
				continue
			}
			var meta antigravitySubagentMeta
			if json.Unmarshal(rawMeta, &meta) != nil {
				continue
			}
			if meta.ConversationID != "" {
				subagentIDs[meta.ConversationID] = true
			}
			for _, rawURI := range meta.WorkspaceURIs {
				if decoded := decodeFileURI(rawURI); decoded != "" {
					parentWorkspaces[convID] = appendUniquePath(parentWorkspaces[convID], decoded)
				}
			}
		}
	}

	annotationsDir := filepath.Join(rootDir, "annotations")
	sessions := make([]AgentSession, 0)

	for _, entry := range entries {
		if ctx.Err() != nil {
			break
		}
		if !entry.IsDir() {
			continue
		}
		convID := entry.Name()
		if subagentIDs[convID] {
			continue
		}

		transcriptPath := filepath.Join(brainDir, convID, ".system_generated", "logs", "transcript.jsonl")
		info, statErr := os.Stat(transcriptPath)
		if statErr != nil || info.IsDir() {
			continue
		}
		if !cutoff.IsZero() && info.ModTime().Before(cutoff) {
			continue
		}

		annotationTitle := readAntigravityAnnotationTitle(filepath.Join(annotationsDir, convID+".pbtxt"))
		session, ok := parseAntigravitySessionFile(
			transcriptPath,
			convID,
			surface,
			annotationTitle,
			parentWorkspaces[convID],
			info.ModTime().UTC(),
			now,
		)
		if ok {
			session.FilePath = transcriptPath
			session.FileSize = info.Size()
			sessions = append(sessions, session)
		}
	}

	return sessions
}

func readAntigravityAnnotationTitle(pbtxtPath string) string {
	raw, err := os.ReadFile(pbtxtPath)
	if err != nil {
		return ""
	}
	match := pbtxtTitleRegex.FindSubmatch(raw)
	if len(match) < 2 {
		return ""
	}
	unquoted, unquoteErr := strconv.Unquote(`"` + string(match[1]) + `"`)
	if unquoteErr != nil {
		return strings.TrimSpace(string(match[1]))
	}
	return strings.TrimSpace(unquoted)
}

func parseAntigravitySessionFile(
	filePath string,
	conversationID string,
	surface string,
	annotationTitle string,
	workspaceHints []string,
	modTime time.Time,
	now time.Time,
) (AgentSession, bool) {
	headLines, tailLines, err := readHeadAndTailLines(filePath)
	if err != nil {
		return AgentSession{}, false
	}

	workspaceRoots := make([]string, 0, len(workspaceHints)+4)
	for _, hint := range workspaceHints {
		workspaceRoots = appendUniquePath(workspaceRoots, hint)
	}

	var (
		model           string
		contextTokens   int
		lastTime        time.Time
		lastPhase       string
		lastTool        string
		lastSnippet     string
		firstUserPrompt string
	)

	processLines := func(lines []string) {
		for _, line := range lines {
			trimmed := strings.TrimSpace(line)
			if trimmed == "" || !strings.HasPrefix(trimmed, "{") {
				continue
			}
			var parsed antigravityLine
			if json.Unmarshal([]byte(trimmed), &parsed) != nil {
				continue
			}

			if parsed.CreatedAt != "" {
				if ts, tsErr := time.Parse(time.RFC3339Nano, parsed.CreatedAt); tsErr == nil {
					utcTS := ts.UTC()
					if utcTS.After(lastTime) {
						lastTime = utcTS
					}
				}
			}

			if parsed.Model != "" {
				model = parsed.Model
			}
			lineTokens := parsed.InputTokens + parsed.CacheReadTokens
			if lineTokens > 0 {
				contextTokens = lineTokens
			}

			for _, toolCall := range parsed.ToolCalls {
				for _, key := range []string{"Path", "path", "Cwd", "cwd"} {
					rawArg, exists := toolCall.Args[key]
					if !exists {
						continue
					}
					var candidate string
					if json.Unmarshal(rawArg, &candidate) == nil {
						if normalized := normalizeCandidateDir(candidate); normalized != "" {
							workspaceRoots = appendUniquePath(workspaceRoots, normalized)
						}
					}
				}
			}

			for _, rawURI := range fileURIRegex.FindAllString(parsed.Content, -1) {
				if decoded := decodeFileURI(rawURI); decoded != "" {
					if normalized := normalizeCandidateDir(decoded); normalized != "" {
						workspaceRoots = appendUniquePath(workspaceRoots, normalized)
					}
				}
			}

			switch parsed.Type {
			case "PLANNER_RESPONSE":
				if len(parsed.ToolCalls) > 0 {
					lastTool = parsed.ToolCalls[len(parsed.ToolCalls)-1].Name
					lastPhase = "running-tool"
				} else if snippet := compactSnippet(parsed.Content); snippet != "" {
					lastSnippet = snippet
					lastPhase = "waiting-input"
					lastTool = ""
				}
			case "USER_INPUT":
				userText := extractAntigravityUserRequest(parsed.Content)
				if firstUserPrompt == "" && userText != "" {
					firstUserPrompt = userText
				}
				lastPhase = "thinking"
				lastTool = ""
			case "GENERIC":
				lastPhase = "thinking"
			}
		}
	}

	processLines(headLines)
	if len(tailLines) > 0 {
		processLines(tailLines)
	}

	if lastTime.IsZero() {
		lastTime = modTime
	}

	cwd := ""
	if len(workspaceRoots) > 0 {
		cwd = workspaceRoots[0]
	}

	title := strings.TrimSpace(annotationTitle)
	if title == "" {
		title = compactPromptTitle(firstUserPrompt)
	}
	if title == "" && cwd != "" {
		title = filepath.Base(cwd) + " · " + shortSessionID(conversationID)
	}
	if title == "" {
		title = shortSessionID(conversationID)
	}
	if lastSnippet == "" && firstUserPrompt != "" {
		lastSnippet = compactSnippet(firstUserPrompt)
	}

	hasOpenTurn := lastPhase == "running-tool" || lastPhase == "thinking"
	state := classifySessionState(now, lastTime, false, 0, hasOpenTurn)
	if now.Sub(lastTime) > 5*time.Minute && hasOpenTurn {
		lastPhase = "idle"
		lastTool = ""
	}
	if lastPhase == "" {
		lastPhase = "idle"
	}

	resumeCommand := "conversation://" + conversationID
	if surface == "cli" {
		resumeCommand = "agy --resume " + conversationID
	}

	return AgentSession{
		Harness:        "antigravity",
		Surface:        surface,
		SessionID:      conversationID,
		ShortID:        shortSessionID(conversationID),
		Title:          title,
		CWD:            cwd,
		Branch:         branchFromAntigravityWorkspaces(),
		Model:          model,
		ContextTokens:  contextTokens,
		ContextWindow:  antigravityContextWindow,
		TotalTokens:    int64(contextTokens),
		LastActivityAt: lastTime,
		State:          state,
		ActivityPhase:  lastPhase,
		ActiveTool:     lastTool,
		LastSnippet:    lastSnippet,
		ResumeCommand:  resumeCommand,
		WorkspaceRoots: workspaceRoots,
	}, true
}

func branchFromAntigravityWorkspaces() string {
	return ""
}

func extractAntigravityUserRequest(content string) string {
	match := userRequestRegex.FindStringSubmatch(content)
	if len(match) >= 2 {
		return compactSnippet(match[1])
	}
	return ""
}

func decodeFileURI(rawURI string) string {
	trimmed := strings.TrimSpace(rawURI)
	if !strings.HasPrefix(strings.ToLower(trimmed), "file://") {
		return ""
	}
	parsed, err := url.Parse(trimmed)
	if err != nil {
		return ""
	}
	decodedPath := parsed.Path
	if decodedPath == "" {
		return ""
	}
	if len(decodedPath) >= 3 && decodedPath[0] == '/' && isASCIILetter(decodedPath[1]) && decodedPath[2] == ':' {
		decodedPath = decodedPath[1:]
	}
	return filepath.Clean(filepath.FromSlash(decodedPath))
}

func normalizeCandidateDir(rawPath string) string {
	trimmed := strings.TrimSpace(rawPath)
	if trimmed == "" {
		return ""
	}
	slashed := filepath.ToSlash(trimmed)
	if idx := strings.Index(slashed, "#"); idx > 0 {
		slashed = slashed[:idx]
	}
	lowerSlashed := strings.ToLower(slashed)
	if strings.Contains(lowerSlashed, "/.gemini/antigravity/") ||
		strings.Contains(lowerSlashed, "/.gemini/antigravity-cli/") {
		return ""
	}
	cleaned := filepath.Clean(filepath.FromSlash(slashed))
	if ext := filepath.Ext(cleaned); ext != "" {
		return filepath.Dir(cleaned)
	}
	return cleaned
}

func appendUniquePath(slice []string, candidate string) []string {
	if candidate == "" {
		return slice
	}
	normCandidate := normalizePath(candidate)
	for _, existing := range slice {
		if normalizePath(existing) == normCandidate {
			return slice
		}
	}
	return append(slice, candidate)
}

func isASCIILetter(b byte) bool {
	return (b >= 'a' && b <= 'z') || (b >= 'A' && b <= 'Z')
}
