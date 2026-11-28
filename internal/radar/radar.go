package radar

import (
	"bufio"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/xpelch/home-cockpit/internal/workspace"
)

const (
	defaultWindow         = 24 * time.Hour
	maxHeadScanBytes      = 512 * 1024
	maxHeadLines          = 4
	tailReadBytes         = 512 * 1024
	activeThreshold       = 2 * time.Minute
	codexOpenTurnMaxAge   = 5 * time.Minute
	expiringWarnThreshold = 12 * time.Minute
)

// SessionState classifies an agent session's cache and activity state.
type SessionState string

const (
	StateActive   SessionState = "active"
	StateExpiring SessionState = "expiring"
	StateWarm     SessionState = "warm"
	StateIdle     SessionState = "idle"
)

func stateSortRank(state SessionState) (int, error) {
	switch state {
	case StateActive:
		return 0, nil
	case StateExpiring:
		return 1, nil
	case StateWarm:
		return 2, nil
	case StateIdle:
		return 3, nil
	default:
		return 99, fmt.Errorf("unknown session state %q", state)
	}
}

// SteerState captures the latest steer/follow-up execution status and output for an AgentSession.
type SteerState struct {
	Status         string     `json:"status"`
	Prompt         string     `json:"prompt"`
	PermissionMode string     `json:"permissionMode,omitempty"`
	Output         string     `json:"output,omitempty"`
	Error          string     `json:"error,omitempty"`
	StartedAt      time.Time  `json:"startedAt"`
	FinishedAt     *time.Time `json:"finishedAt,omitempty"`
}

// AgentSession summarizes one live or recent Claude Code / Codex session on the machine.
type AgentSession struct {
	Harness            string       `json:"harness"`
	Surface            string       `json:"surface,omitempty"`
	SessionID          string       `json:"sessionId"`
	ShortID            string       `json:"shortId"`
	Title              string       `json:"title"`
	CWD                string       `json:"cwd"`
	MatchedRepo        string       `json:"matchedRepo,omitempty"`
	BelongsToWorkspace bool         `json:"belongsToWorkspace"`
	Branch             string       `json:"branch,omitempty"`
	Model              string       `json:"model,omitempty"`
	ContextTokens      int          `json:"contextTokens"`
	ContextWindow      int          `json:"contextWindow"`
	CompactionLimit    int          `json:"compactionLimit,omitempty"`
	AutoCompactPct     int          `json:"autoCompactPct,omitempty"`
	CompactError       string       `json:"compactError,omitempty"`
	TotalTokens        int64        `json:"totalTokens"`
	CacheTTLMinutes    int          `json:"cacheTtlMinutes"`
	LastActivityAt     time.Time    `json:"lastActivityAt"`
	CacheExpiresAt     *time.Time   `json:"cacheExpiresAt,omitempty"`
	CacheRemainingSec  int          `json:"cacheRemainingSec"`
	State              SessionState `json:"state"`
	ActivityPhase      string       `json:"activityPhase,omitempty"`
	ActiveTool         string       `json:"activeTool,omitempty"`
	LastSnippet        string       `json:"lastSnippet,omitempty"`
	EstimatedCostUSD   float64      `json:"estimatedCostUsd,omitempty"`
	CacheHitRatio      float64      `json:"cacheHitRatio,omitempty"`
	LastSteer          *SteerState  `json:"lastSteer,omitempty"`
	ResumeCommand      string       `json:"resumeCommand"`
	WorkspaceRoots     []string     `json:"-"`
	FilePath           string       `json:"-"`
	FileSize           int64        `json:"-"`
}

// SweepableSession represents an old or cache-expired agent session eligible for archive or deletion.
type SweepableSession struct {
	Harness            string    `json:"harness"`
	SessionID          string    `json:"sessionId"`
	ShortID            string    `json:"shortId"`
	Title              string    `json:"title"`
	CWD                string    `json:"cwd"`
	MatchedRepo        string    `json:"matchedRepo,omitempty"`
	BelongsToWorkspace bool      `json:"belongsToWorkspace"`
	FilePath           string    `json:"filePath"`
	SizeBytes          int64     `json:"sizeBytes"`
	LastActivityAt     time.Time `json:"lastActivityAt"`
	AgeDays            int       `json:"ageDays"`
	Reason             string    `json:"reason"`
}

// RadarSnapshot holds all discovered recent sessions across local harnesses.
type RadarSnapshot struct {
	Sessions      []AgentSession `json:"sessions"`
	ActiveCount   int            `json:"activeCount"`
	ExpiringCount int            `json:"expiringCount"`
	GeneratedAt   time.Time      `json:"generatedAt"`
}

// Clock provides current wall time for deterministic tests.
type Clock interface {
	Now() time.Time
}

type realClock struct{}

func (realClock) Now() time.Time {
	return time.Now()
}

// Scanner discovers live and recent sessions under ~/.claude/projects, ~/.codex/sessions, and Antigravity brains.
type Scanner struct {
	userHomeDir    string
	window         time.Duration
	clock          Clock
	telemetryMu    sync.Mutex
	telemetryFiles map[string]cachedTelemetryRecord
}

// NewScanner builds a Scanner anchored at the current user's home directory.
func NewScanner() *Scanner {
	homeDir, err := os.UserHomeDir()
	if err != nil {
		homeDir = ""
	}
	return NewScannerWithHome(homeDir, defaultWindow, realClock{})
}

// NewScannerWithHome builds a Scanner with explicit home directory, lookback window, and clock.
func NewScannerWithHome(userHomeDir string, window time.Duration, clock Clock) *Scanner {
	if window <= 0 {
		window = defaultWindow
	}
	if clock == nil {
		clock = realClock{}
	}
	return &Scanner{
		userHomeDir:    userHomeDir,
		window:         window,
		clock:          clock,
		telemetryFiles: make(map[string]cachedTelemetryRecord),
	}
}

// Scan inspects Claude Code and Codex session transcripts modified within the lookback window.
func (scanner *Scanner) Scan(
	ctx context.Context,
	homeRoot string,
	repos []workspace.RepoMapping,
	worktreePaths []string,
) RadarSnapshot {
	now := scanner.clock.Now().UTC()
	snapshot := RadarSnapshot{
		Sessions:    []AgentSession{},
		GeneratedAt: now,
	}
	if strings.TrimSpace(scanner.userHomeDir) == "" {
		return snapshot
	}

	cutoff := now.Add(-scanner.window)
	sessions := make([]AgentSession, 0)

	sessions = append(sessions, scanner.scanClaudeProjects(ctx, cutoff, now)...)
	sessions = append(sessions, scanner.scanCodexSessions(ctx, cutoff, now)...)
	sessions = append(sessions, scanner.scanAntigravitySessions(ctx, cutoff, now)...)

	claudeCache := make(map[string]*claudeConfigFile)
	codexCache := make(map[string]int)

	for index := range sessions {
		matchedRepo, belongs := matchSessionWorkspace(sessions[index], homeRoot, repos, worktreePaths)
		sessions[index].MatchedRepo = matchedRepo
		sessions[index].BelongsToWorkspace = belongs
		switch sessions[index].Harness {
		case "claude":
			if strings.TrimSpace(sessions[index].Model) == "" {
				configuredModel := resolveClaudeDefaultModel(
					scanner.userHomeDir,
					homeRoot,
					sessions[index].CWD,
					claudeCache,
				)
				if configuredModel != "" {
					sessions[index].Model = configuredModel
					sessions[index].ContextWindow = inferClaudeContextWindow(configuredModel)
				}
			}
			sessions[index].CompactionLimit = resolveClaudeCompactionLimit(
				scanner.userHomeDir,
				homeRoot,
				sessions[index].CWD,
				sessions[index].Model,
				sessions[index].ContextWindow,
				claudeCache,
			)
		case "codex":
			sessions[index].CompactionLimit = resolveCodexCompactionLimit(
				scanner.userHomeDir,
				homeRoot,
				sessions[index].CWD,
				codexCache,
			)
		}
	}

	scanner.telemetryMu.Lock()
	if scanner.telemetryFiles != nil {
		for index := range sessions {
			if sessions[index].FilePath == "" {
				continue
			}
			if cached, hit := scanner.telemetryFiles[sessions[index].FilePath]; hit && cached.ok {
				sessions[index].EstimatedCostUSD = cached.record.costUSD
				sessions[index].CacheHitRatio = computeCacheHitRatio(
					cached.record.inputTokens,
					cached.record.cacheReadTokens,
					cached.record.cacheCreationTokens,
				)
			}
		}
	}
	scanner.telemetryMu.Unlock()

	sort.Slice(sessions, func(leftIdx int, rightIdx int) bool {
		if sessions[leftIdx].BelongsToWorkspace != sessions[rightIdx].BelongsToWorkspace {
			return sessions[leftIdx].BelongsToWorkspace
		}
		leftRank, _ := stateSortRank(sessions[leftIdx].State)
		rightRank, _ := stateSortRank(sessions[rightIdx].State)
		if leftRank != rightRank {
			return leftRank < rightRank
		}
		return sessions[leftIdx].LastActivityAt.After(sessions[rightIdx].LastActivityAt)
	})

	for _, session := range sessions {
		if session.BelongsToWorkspace {
			if session.State == StateActive {
				snapshot.ActiveCount++
			} else if session.State == StateExpiring {
				snapshot.ExpiringCount++
			}
		}
	}

	snapshot.Sessions = sessions
	return snapshot
}

// UserHomeDir returns the user home directory configured on this Scanner.
func (scanner *Scanner) UserHomeDir() string {
	return scanner.userHomeDir
}

// ScanSweepableSessions returns old (>= staleDays) or cache-expired sessions safe to archive or delete.
func (scanner *Scanner) ScanSweepableSessions(
	ctx context.Context,
	homeRoot string,
	repos []workspace.RepoMapping,
	worktreePaths []string,
	staleDays int,
) []SweepableSession {
	if strings.TrimSpace(scanner.userHomeDir) == "" {
		return []SweepableSession{}
	}
	if staleDays <= 0 {
		staleDays = 3
	}

	now := scanner.clock.Now().UTC()
	var zeroCutoff time.Time
	allSessions := make([]AgentSession, 0)
	allSessions = append(allSessions, scanner.scanClaudeProjects(ctx, zeroCutoff, now)...)
	allSessions = append(allSessions, scanner.scanCodexSessions(ctx, zeroCutoff, now)...)

	results := make([]SweepableSession, 0)
	for _, session := range allSessions {
		idleDuration := now.Sub(session.LastActivityAt)
		if idleDuration < 10*time.Minute || session.State == StateActive {
			continue
		}

		ageDays := int(idleDuration.Hours() / 24)
		reason := ""
		if ageDays >= staleDays {
			reason = "stale"
		} else if session.Harness == "claude" &&
			session.CacheExpiresAt != nil &&
			session.CacheRemainingSec == 0 &&
			idleDuration >= time.Hour {
			reason = "cache-expired"
		}
		if reason == "" {
			continue
		}

		matchedRepo, belongs := matchSessionWorkspace(session, homeRoot, repos, worktreePaths)
		totalSize := session.FileSize
		if session.Harness == "claude" && session.FilePath != "" {
			totalSize += dirSizeBytes(strings.TrimSuffix(session.FilePath, ".jsonl"))
		}

		results = append(results, SweepableSession{
			Harness:            session.Harness,
			SessionID:          session.SessionID,
			ShortID:            session.ShortID,
			Title:              session.Title,
			CWD:                session.CWD,
			MatchedRepo:        matchedRepo,
			BelongsToWorkspace: belongs,
			FilePath:           session.FilePath,
			SizeBytes:          totalSize,
			LastActivityAt:     session.LastActivityAt,
			AgeDays:            ageDays,
			Reason:             reason,
		})
	}

	sort.Slice(results, func(leftIdx int, rightIdx int) bool {
		if results[leftIdx].BelongsToWorkspace != results[rightIdx].BelongsToWorkspace {
			return results[leftIdx].BelongsToWorkspace
		}
		if results[leftIdx].Reason != results[rightIdx].Reason {
			return results[leftIdx].Reason == "stale"
		}
		return results[leftIdx].LastActivityAt.Before(results[rightIdx].LastActivityAt)
	})

	return results
}

func dirSizeBytes(dirPath string) int64 {
	info, err := os.Stat(dirPath)
	if err != nil || !info.IsDir() {
		return 0
	}
	var total int64
	_ = filepath.WalkDir(dirPath, func(_ string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil || entry.IsDir() {
			return nil
		}
		if fileInfo, infoErr := entry.Info(); infoErr == nil {
			total += fileInfo.Size()
		}
		return nil
	})
	return total
}

func (scanner *Scanner) scanClaudeProjects(ctx context.Context, cutoff time.Time, now time.Time) []AgentSession {
	projectsDir := filepath.Join(scanner.userHomeDir, ".claude", "projects")
	projectEntries, err := os.ReadDir(projectsDir)
	if err != nil {
		return nil
	}

	sessions := make([]AgentSession, 0)
	for _, projectEntry := range projectEntries {
		if ctx.Err() != nil {
			break
		}
		if !projectEntry.IsDir() {
			continue
		}
		projectPath := filepath.Join(projectsDir, projectEntry.Name())
		files, readErr := os.ReadDir(projectPath)
		if readErr != nil {
			continue
		}
		for _, fileEntry := range files {
			if fileEntry.IsDir() || !strings.HasSuffix(strings.ToLower(fileEntry.Name()), ".jsonl") {
				continue
			}
			info, infoErr := fileEntry.Info()
			if infoErr != nil || (!cutoff.IsZero() && info.ModTime().Before(cutoff)) {
				continue
			}
			fullPath := filepath.Join(projectPath, fileEntry.Name())
			session, ok := parseClaudeSessionFile(fullPath, info.ModTime().UTC(), now)
			if ok {
				session.FilePath = fullPath
				session.FileSize = info.Size()
				sessions = append(sessions, session)
			}
		}
	}
	return sessions
}

func (scanner *Scanner) scanCodexSessions(ctx context.Context, cutoff time.Time, now time.Time) []AgentSession {
	codexDir := filepath.Join(scanner.userHomeDir, ".codex", "sessions")
	if _, err := os.Stat(codexDir); err != nil {
		return nil
	}

	sessions := make([]AgentSession, 0)
	_ = filepath.WalkDir(codexDir, func(path string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil || ctx.Err() != nil {
			return nil
		}
		if entry.IsDir() {
			return nil
		}
		lowerName := strings.ToLower(entry.Name())
		if !strings.HasPrefix(lowerName, "rollout-") || !strings.HasSuffix(lowerName, ".jsonl") {
			return nil
		}
		info, infoErr := entry.Info()
		if infoErr != nil || (!cutoff.IsZero() && info.ModTime().Before(cutoff)) {
			return nil
		}
		session, ok := parseCodexSessionFile(path, info.ModTime().UTC(), now)
		if ok {
			session.FilePath = path
			session.FileSize = info.Size()
			sessions = append(sessions, session)
		}
		return nil
	})
	return sessions
}

type claudeContentBlock struct {
	Type string `json:"type"`
	Text string `json:"text"`
	Name string `json:"name"`
}

type claudeLine struct {
	Type              string `json:"type"`
	Subtype           string `json:"subtype"`
	Timestamp         string `json:"timestamp"`
	CWD               string `json:"cwd"`
	GitBranch         string `json:"gitBranch"`
	CustomTitle       string `json:"customTitle"`
	AgentName         string `json:"agentName"`
	LastPrompt        string `json:"lastPrompt"`
	IsAPIErrorMessage bool   `json:"isApiErrorMessage"`
	ErrorKind         string `json:"error"`
	APIError          string `json:"apiError"`
	Attachment        *struct {
		Type     string `json:"type"`
		Identity *struct {
			ModelID string `json:"modelId"`
		} `json:"identity"`
	} `json:"attachment"`
	ModelUsage map[string]struct {
		CostUSD              float64 `json:"costUSD"`
		InputTokens          int     `json:"inputTokens"`
		CacheReadInputTokens int     `json:"cacheReadInputTokens"`
	} `json:"modelUsage"`
	APIErrorParams *struct {
		RateLimitInfo *struct {
			ResetsAt int64 `json:"resetsAt"`
		} `json:"rate_limit_info"`
	} `json:"apiErrorParams"`
	QuotaLimits *struct {
		ResetsAt int64 `json:"resetsAt"`
	} `json:"quotaLimits"`
	Message *struct {
		Role    string          `json:"role"`
		Model   string          `json:"model"`
		Content json.RawMessage `json:"content"`
		Usage   *struct {
			InputTokens              int `json:"input_tokens"`
			CacheCreationInputTokens int `json:"cache_creation_input_tokens"`
			CacheReadInputTokens     int `json:"cache_read_input_tokens"`
			OutputTokens             int `json:"output_tokens"`
			CacheCreation            *struct {
				Ephemeral1hInputTokens int `json:"ephemeral_1h_input_tokens"`
				Ephemeral5mInputTokens int `json:"ephemeral_5m_input_tokens"`
			} `json:"cache_creation"`
		} `json:"usage"`
	} `json:"message"`
}

func isInternalSystemSnippet(text string) bool {
	trimmed := strings.TrimSpace(text)
	for _, prefix := range []string{
		"<task-notification>",
		"<system-reminder>",
		"<local-command-",
		"<command-name>",
		"<command-message>",
		"<command-args>",
	} {
		if strings.HasPrefix(trimmed, prefix) {
			return true
		}
	}
	return false
}

func isSyntheticClaudeMessage(parsed claudeLine) bool {
	if parsed.IsAPIErrorMessage {
		return true
	}
	return parsed.Message != nil && strings.EqualFold(strings.TrimSpace(parsed.Message.Model), "<synthetic>")
}

func claudeRateLimitResetsAt(parsed claudeLine) time.Time {
	var resetsAt int64
	if parsed.APIErrorParams != nil && parsed.APIErrorParams.RateLimitInfo != nil && parsed.APIErrorParams.RateLimitInfo.ResetsAt > 0 {
		resetsAt = parsed.APIErrorParams.RateLimitInfo.ResetsAt
	} else if parsed.QuotaLimits != nil && parsed.QuotaLimits.ResetsAt > 0 {
		resetsAt = parsed.QuotaLimits.ResetsAt
	}
	if resetsAt <= 0 {
		return time.Time{}
	}
	return time.Unix(resetsAt, 0).UTC()
}

var (
	crossSessionMsgPattern = regexp.MustCompile(`(?is)(?:Another Claude session sent a message:\s*)?<cross-session-message([^>]*)>(.*?)(?:</cross-session-message>|$)`)
	crossSessionFromRegex  = regexp.MustCompile(`(?i)from-name\s*=\s*"([^"]+)"`)
	uploadMentionPattern   = regexp.MustCompile(`@"([^"]*[/\\]uploads[/\\][^"]+)"|@([^\s"]*[/\\]uploads[/\\]\S+)`)
)

func sanitizeReadableText(raw string) string {
	text := strings.TrimSpace(raw)
	if text == "" {
		return ""
	}
	if strings.Contains(strings.ToLower(text), "<cross-session-message") {
		text = crossSessionMsgPattern.ReplaceAllStringFunc(text, func(match string) string {
			sub := crossSessionMsgPattern.FindStringSubmatch(match)
			if len(sub) < 3 {
				return match
			}
			attrs := sub[1]
			body := strings.TrimSpace(sub[2])
			fromName := ""
			if fromMatch := crossSessionFromRegex.FindStringSubmatch(attrs); len(fromMatch) >= 2 {
				fromName = strings.TrimSpace(fromMatch[1])
			}
			if fromName != "" && body != "" {
				return "[From " + fromName + "] " + body
			}
			if fromName != "" {
				return "[From " + fromName + "]"
			}
			return body
		})
	}
	if strings.Contains(text, "@") {
		replaced := uploadMentionPattern.ReplaceAllStringFunc(text, func(match string) string {
			sub := uploadMentionPattern.FindStringSubmatch(match)
			path := ""
			if len(sub) >= 3 {
				if sub[1] != "" {
					path = sub[1]
				} else {
					path = sub[2]
				}
			}
			base := filepath.Base(filepath.FromSlash(strings.ReplaceAll(path, `\`, "/")))
			if base == "." || base == string(filepath.Separator) || base == "" {
				return "[attachment]"
			}
			return "[file: " + base + "]"
		})
		text = replaced
	}
	return strings.TrimSpace(text)
}

func compactSnippet(raw string) string {
	fields := strings.Fields(sanitizeReadableText(raw))
	if len(fields) == 0 {
		return ""
	}
	joined := strings.Join(fields, " ")
	runes := []rune(joined)
	if len(runes) <= 140 {
		return joined
	}
	return string(runes[:137]) + "..."
}

func parseClaudeMessageTelemetry(
	lineType string,
	rawContent json.RawMessage,
) (phase string, toolName string, snippet string, hasToolResult bool) {
	if len(rawContent) == 0 {
		return "", "", "", false
	}
	var plainText string
	if err := json.Unmarshal(rawContent, &plainText); err == nil {
		cleaned := compactSnippet(plainText)
		if isInternalSystemSnippet(cleaned) {
			return "", "", "", false
		}
		if lineType == "assistant" && cleaned != "" {
			return "waiting-input", "", cleaned, false
		}
		if lineType == "user" && cleaned != "" {
			return "thinking", "", cleaned, false
		}
		return "", "", "", false
	}

	var blocks []claudeContentBlock
	if err := json.Unmarshal(rawContent, &blocks); err != nil || len(blocks) == 0 {
		return "", "", "", false
	}

	var lastText string
	var trailingTool string
	var sawToolResult bool
	for _, block := range blocks {
		switch block.Type {
		case "text":
			if cleaned := compactSnippet(block.Text); cleaned != "" && !isInternalSystemSnippet(cleaned) {
				lastText = cleaned
			}
			trailingTool = ""
		case "tool_use":
			if block.Name != "" {
				trailingTool = block.Name
			}
		case "tool_result":
			sawToolResult = true
		}
	}

	if lineType == "assistant" {
		if trailingTool != "" {
			return "running-tool", trailingTool, lastText, false
		}
		if lastText != "" {
			return "waiting-input", "", lastText, false
		}
	}
	if lineType == "user" {
		if sawToolResult {
			return "thinking", "", "", true
		}
		if lastText != "" {
			return "thinking", "", lastText, false
		}
	}
	return "", "", "", sawToolResult
}

func parseClaudeSessionFile(filePath string, modTime time.Time, now time.Time) (AgentSession, bool) {
	headLines, tailLines, err := readHeadAndTailLines(filePath)
	if err != nil {
		return AgentSession{}, false
	}

	sessionID := strings.TrimSuffix(filepath.Base(filePath), ".jsonl")
	var (
		cwd                    string
		branch                 string
		model                  string
		costStateModel         string
		title                  string
		lastPrompt             string
		lastPhase              string
		lastTool               string
		lastSnippet            string
		activeRateLimitSnippet string
		lastTime               time.Time
		lastUsageAt            time.Time
		contextTok             int
		cacheTTL               int
	)

	processLines := func(lines []string) {
		for _, line := range lines {
			trimmed := strings.TrimSpace(line)
			if trimmed == "" || !strings.HasPrefix(trimmed, "{") {
				continue
			}
			var parsed claudeLine
			if jsonErr := json.Unmarshal([]byte(trimmed), &parsed); jsonErr != nil {
				continue
			}

			if parsed.CWD != "" {
				cwd = parsed.CWD
			}
			if parsed.GitBranch != "" {
				branch = parsed.GitBranch
			}
			if parsed.CustomTitle != "" {
				title = parsed.CustomTitle
			} else if parsed.AgentName != "" && title == "" {
				title = parsed.AgentName
			}
			if parsed.LastPrompt != "" {
				lastPrompt = parsed.LastPrompt
			}

			if parsed.Type == "system" && parsed.Subtype == "compact_boundary" {
				contextTok = 0
			}
			if parsed.Attachment != nil &&
				parsed.Attachment.Identity != nil &&
				strings.TrimSpace(parsed.Attachment.Identity.ModelID) != "" {
				model = strings.TrimSpace(parsed.Attachment.Identity.ModelID)
			}
			if parsed.Type == "cost-state" && len(parsed.ModelUsage) > 0 {
				if primary := pickPrimaryCostStateModel(parsed.ModelUsage); primary != "" {
					costStateModel = primary
				}
			}

			var lineTime time.Time
			if parsed.Timestamp != "" {
				if ts, tsErr := time.Parse(time.RFC3339Nano, parsed.Timestamp); tsErr == nil {
					lineTime = ts.UTC()
					if lineTime.After(lastTime) {
						lastTime = lineTime
					}
				}
			}

			if parsed.Message != nil {
				if isSyntheticClaudeMessage(parsed) {
					resetsAt := claudeRateLimitResetsAt(parsed)
					if !resetsAt.IsZero() && resetsAt.After(now) {
						_, _, snippet, _ := parseClaudeMessageTelemetry(parsed.Type, parsed.Message.Content)
						if snippet != "" {
							activeRateLimitSnippet = snippet
						}
					}
					continue
				}

				activeRateLimitSnippet = ""
				if parsed.Message.Model != "" {
					model = parsed.Message.Model
				}
				if parsed.Message.Usage != nil {
					usage := parsed.Message.Usage
					contextTok = usage.InputTokens + usage.CacheCreationInputTokens + usage.CacheReadInputTokens
					if !lineTime.IsZero() {
						lastUsageAt = lineTime
					}
					if usage.CacheCreation != nil {
						if usage.CacheCreation.Ephemeral1hInputTokens > 0 {
							cacheTTL = 60
						} else if usage.CacheCreation.Ephemeral5mInputTokens > 0 && cacheTTL == 0 {
							cacheTTL = 5
						}
					}
					if cacheTTL == 0 && (usage.CacheCreationInputTokens > 0 || usage.CacheReadInputTokens > 0) {
						cacheTTL = 60
					}
				}

				phase, toolName, snippet, _ := parseClaudeMessageTelemetry(parsed.Type, parsed.Message.Content)
				if phase != "" {
					lastPhase = phase
					lastTool = toolName
				}
				if snippet != "" {
					lastSnippet = snippet
				}
			}
		}
	}

	processLines(headLines)
	processLines(tailLines)

	if lastTime.IsZero() {
		lastTime = modTime
	}
	if lastUsageAt.IsZero() {
		lastUsageAt = lastTime
	}

	if title == "" {
		title = compactPromptTitle(lastPrompt)
	}
	if title == "" && cwd != "" {
		title = filepath.Base(cwd)
	}
	if title == "" {
		title = shortSessionID(sessionID)
	}
	if lastSnippet == "" && lastPrompt != "" {
		lastSnippet = compactSnippet(lastPrompt)
	}

	if model == "" && costStateModel != "" {
		model = costStateModel
	}

	contextWindow := inferClaudeContextWindow(model)
	var (
		expiresAt    *time.Time
		remainingSec int
	)
	if cacheTTL > 0 {
		exp := lastUsageAt.Add(time.Duration(cacheTTL) * time.Minute)
		expiresAt = &exp
		if exp.After(now) {
			remainingSec = int(exp.Sub(now).Seconds())
		}
	}

	state := classifySessionState(now, lastTime, cacheTTL > 0, remainingSec, false)
	if now.Sub(lastTime) > 5*time.Minute && (lastPhase == "running-tool" || lastPhase == "thinking") {
		lastPhase = "idle"
		lastTool = ""
	}
	if activeRateLimitSnippet != "" {
		lastSnippet = activeRateLimitSnippet
		lastPhase = "idle"
		lastTool = ""
	}
	if lastPhase == "" {
		if state == StateActive {
			lastPhase = "thinking"
		} else {
			lastPhase = "idle"
		}
	}

	return AgentSession{
		Harness:           "claude",
		Surface:           "cli",
		SessionID:         sessionID,
		ShortID:           shortSessionID(sessionID),
		Title:             title,
		CWD:               cwd,
		Branch:            branch,
		Model:             model,
		ContextTokens:     contextTok,
		ContextWindow:     contextWindow,
		TotalTokens:       int64(contextTok),
		CacheTTLMinutes:   cacheTTL,
		LastActivityAt:    lastTime,
		CacheExpiresAt:    expiresAt,
		CacheRemainingSec: remainingSec,
		State:             state,
		ActivityPhase:     lastPhase,
		ActiveTool:        lastTool,
		LastSnippet:       lastSnippet,
		ResumeCommand:     "claude --resume " + sessionID,
	}, true
}

type codexLine struct {
	Type      string          `json:"type"`
	Timestamp string          `json:"timestamp"`
	Payload   json.RawMessage `json:"payload"`
}

type codexSessionMeta struct {
	SessionID             string   `json:"session_id"`
	ID                    string   `json:"id"`
	CWD                   string   `json:"cwd"`
	RuntimeWorkspaceRoots []string `json:"runtime_workspace_roots"`
	Model                 string   `json:"model"`
	Git                   *struct {
		Branch string `json:"branch"`
	} `json:"git"`
}

type codexEventPayload struct {
	Type    string `json:"type"`
	Message string `json:"message"`
	Info    *struct {
		TotalTokenUsage *struct {
			TotalTokens int64 `json:"total_tokens"`
		} `json:"total_token_usage"`
		LastTokenUsage *struct {
			InputTokens int `json:"input_tokens"`
		} `json:"last_token_usage"`
		ModelContextWindow int `json:"model_context_window"`
	} `json:"info"`
}

type codexResponsePayload struct {
	Type    string `json:"type"`
	Role    string `json:"role"`
	Name    string `json:"name"`
	Content []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	} `json:"content"`
}

var rolloutFilenamePrefix = regexp.MustCompile(`^rollout-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-`)

func extractFallbackCodexSessionID(filename string) string {
	stem := strings.TrimSuffix(filename, ".jsonl")
	return rolloutFilenamePrefix.ReplaceAllString(stem, "")
}

func parseCodexSessionFile(filePath string, modTime time.Time, now time.Time) (AgentSession, bool) {
	headLines, tailLines, err := readHeadAndTailLines(filePath)
	if err != nil {
		return AgentSession{}, false
	}

	sessionID := extractFallbackCodexSessionID(filepath.Base(filePath))
	var (
		cwd            string
		branch         string
		model          = "codex"
		workspaceRoots []string
		lastTime       time.Time
		contextTokens  int
		contextWindow  int
		totalTokens    int64
		hasOpenTurn    bool
		lastPhase      string
		lastTool       string
		lastSnippet    string
	)

	for _, line := range headLines {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || !strings.HasPrefix(trimmed, "{") {
			continue
		}
		var parsed codexLine
		if jsonErr := json.Unmarshal([]byte(trimmed), &parsed); jsonErr != nil {
			continue
		}
		if parsed.Type == "session_meta" && len(parsed.Payload) > 0 {
			var meta codexSessionMeta
			if metaErr := json.Unmarshal(parsed.Payload, &meta); metaErr == nil {
				if meta.SessionID != "" {
					sessionID = meta.SessionID
				} else if meta.ID != "" {
					sessionID = meta.ID
				}
				if meta.CWD != "" {
					cwd = meta.CWD
				}
				if len(meta.RuntimeWorkspaceRoots) > 0 {
					workspaceRoots = meta.RuntimeWorkspaceRoots
				}
				if meta.Model != "" {
					model = meta.Model
				}
				if meta.Git != nil && meta.Git.Branch != "" {
					branch = meta.Git.Branch
				}
			}
		}
	}

	tailSource := tailLines
	if len(tailSource) == 0 {
		tailSource = headLines
	}
	for _, line := range tailSource {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || !strings.HasPrefix(trimmed, "{") {
			continue
		}
		var parsed codexLine
		if jsonErr := json.Unmarshal([]byte(trimmed), &parsed); jsonErr != nil {
			continue
		}
		if parsed.Timestamp != "" {
			if ts, tsErr := time.Parse(time.RFC3339Nano, parsed.Timestamp); tsErr == nil && ts.UTC().After(lastTime) {
				lastTime = ts.UTC()
			}
		}
		if parsed.Type == "event_msg" && len(parsed.Payload) > 0 {
			var event codexEventPayload
			if evErr := json.Unmarshal(parsed.Payload, &event); evErr == nil {
				switch event.Type {
				case "task_started", "turn_started":
					hasOpenTurn = true
					lastPhase = "thinking"
					lastTool = ""
				case "task_complete", "turn_aborted":
					hasOpenTurn = false
					lastTool = ""
					if lastSnippet != "" {
						lastPhase = "waiting-input"
					}
				case "agent_message":
					if snippet := compactSnippet(event.Message); snippet != "" {
						lastSnippet = snippet
						lastPhase = "waiting-input"
						lastTool = ""
					}
				case "user_message":
					if snippet := compactSnippet(event.Message); snippet != "" && lastSnippet == "" {
						lastSnippet = snippet
					}
					lastPhase = "thinking"
					lastTool = ""
				case "token_count":
					if event.Info != nil {
						if event.Info.ModelContextWindow > 0 {
							contextWindow = event.Info.ModelContextWindow
						}
						if event.Info.LastTokenUsage != nil {
							contextTokens = event.Info.LastTokenUsage.InputTokens
						}
						if event.Info.TotalTokenUsage != nil {
							totalTokens = event.Info.TotalTokenUsage.TotalTokens
						}
					}
				}
			}
		} else if parsed.Type == "response_item" && len(parsed.Payload) > 0 {
			var responseItem codexResponsePayload
			if respErr := json.Unmarshal(parsed.Payload, &responseItem); respErr == nil {
				switch responseItem.Type {
				case "function_call":
					if responseItem.Name != "" {
						lastTool = responseItem.Name
						lastPhase = "running-tool"
					}
				case "message":
					if responseItem.Role == "assistant" {
						var textParts []string
						for _, part := range responseItem.Content {
							if part.Text != "" {
								textParts = append(textParts, part.Text)
							}
						}
						if snippet := compactSnippet(strings.Join(textParts, " ")); snippet != "" {
							lastSnippet = snippet
							lastPhase = "waiting-input"
							lastTool = ""
						}
					} else if responseItem.Role == "user" {
						lastPhase = "thinking"
						lastTool = ""
					}
				}
			}
		}
	}

	if lastTime.IsZero() {
		lastTime = modTime
	}

	title := shortSessionID(sessionID)
	if cwd != "" {
		title = filepath.Base(cwd) + " · " + shortSessionID(sessionID)
	}

	state := classifySessionState(now, lastTime, false, 0, hasOpenTurn)
	if hasOpenTurn && now.Sub(lastTime) <= codexOpenTurnMaxAge {
		if lastTool != "" {
			lastPhase = "running-tool"
		} else {
			lastPhase = "thinking"
		}
	} else if lastPhase == "waiting-input" && lastSnippet != "" && now.Sub(lastTime) <= 30*time.Minute {
		lastTool = ""
	} else {
		lastPhase = "idle"
		lastTool = ""
	}

	return AgentSession{
		Harness:        "codex",
		Surface:        "cli",
		SessionID:      sessionID,
		ShortID:        shortSessionID(sessionID),
		Title:          title,
		CWD:            cwd,
		Branch:         branch,
		Model:          model,
		ContextTokens:  contextTokens,
		ContextWindow:  contextWindow,
		TotalTokens:    totalTokens,
		LastActivityAt: lastTime,
		State:          state,
		ActivityPhase:  lastPhase,
		ActiveTool:     lastTool,
		LastSnippet:    lastSnippet,
		ResumeCommand:  "codex resume " + sessionID,
		WorkspaceRoots: workspaceRoots,
	}, true
}

func classifySessionState(
	now time.Time,
	lastActivity time.Time,
	hasCacheTTL bool,
	cacheRemainingSec int,
	hasOpenTurn bool,
) SessionState {
	idleAge := now.Sub(lastActivity)
	if idleAge < activeThreshold || (hasOpenTurn && idleAge < codexOpenTurnMaxAge) {
		return StateActive
	}
	if hasCacheTTL && cacheRemainingSec > 0 {
		if time.Duration(cacheRemainingSec)*time.Second <= expiringWarnThreshold {
			return StateExpiring
		}
		return StateWarm
	}
	return StateIdle
}

func readHeadAndTailLines(filePath string) ([]string, []string, error) {
	fileHandle, err := os.Open(filePath)
	if err != nil {
		return nil, nil, err
	}
	defer fileHandle.Close()

	info, err := fileHandle.Stat()
	if err != nil {
		return nil, nil, err
	}
	size := info.Size()

	if size <= int64(tailReadBytes) {
		allBytes, readErr := io.ReadAll(fileHandle)
		if readErr != nil {
			return nil, nil, readErr
		}
		return splitLines(string(allBytes)), nil, nil
	}

	// Read complete head lines (Codex session_meta line 1 can exceed 30 KiB due to base_instructions).
	headReader := bufio.NewReader(io.LimitReader(fileHandle, maxHeadScanBytes))
	headLines := make([]string, 0, maxHeadLines)
	for index := 0; index < maxHeadLines; index++ {
		line, readErr := headReader.ReadString('\n')
		if trimmed := strings.TrimSpace(line); trimmed != "" {
			headLines = append(headLines, trimmed)
		}
		if readErr != nil {
			break
		}
	}

	tailOffset := size - int64(tailReadBytes)
	if _, seekErr := fileHandle.Seek(tailOffset, io.SeekStart); seekErr != nil {
		return headLines, nil, nil
	}
	tailBytes, tailErr := io.ReadAll(fileHandle)
	if tailErr != nil {
		return headLines, nil, nil
	}
	tailLines := splitLines(string(tailBytes))
	// Drop the potentially truncated first line at the seek boundary.
	if len(tailLines) > 1 {
		tailLines = tailLines[1:]
	}

	return headLines, tailLines, nil
}

func splitLines(raw string) []string {
	return strings.Split(strings.ReplaceAll(raw, "\r\n", "\n"), "\n")
}

func pickPrimaryCostStateModel(
	modelUsage map[string]struct {
		CostUSD              float64 `json:"costUSD"`
		InputTokens          int     `json:"inputTokens"`
		CacheReadInputTokens int     `json:"cacheReadInputTokens"`
	},
) string {
	bestModel := ""
	bestCost := -1.0
	bestTokens := -1
	for modelName, usage := range modelUsage {
		totalTokens := usage.InputTokens + usage.CacheReadInputTokens
		if usage.CostUSD > bestCost ||
			(usage.CostUSD == bestCost && totalTokens > bestTokens) ||
			(usage.CostUSD == bestCost && totalTokens == bestTokens && (bestModel == "" || modelName < bestModel)) {
			bestModel = modelName
			bestCost = usage.CostUSD
			bestTokens = totalTokens
		}
	}
	return strings.TrimSpace(bestModel)
}

func inferClaudeContextWindow(model string) int {
	lower := strings.ToLower(strings.TrimSpace(model))
	if strings.Contains(lower, "[1m]") ||
		strings.Contains(lower, "opus-4-5") ||
		strings.Contains(lower, "opus-4-6") ||
		strings.Contains(lower, "opus-5") ||
		strings.Contains(lower, "sonnet-4-5") ||
		strings.Contains(lower, "sonnet-4-6") ||
		strings.Contains(lower, "sonnet-5") ||
		strings.Contains(lower, "haiku-5") ||
		strings.Contains(lower, "fable-5") ||
		strings.Contains(lower, "claude-5-") {
		return 1_000_000
	}
	return 200_000
}

func compactPromptTitle(prompt string) string {
	trimmed := strings.TrimSpace(sanitizeReadableText(prompt))
	if trimmed == "" {
		return ""
	}
	firstLine := strings.Split(strings.ReplaceAll(trimmed, "\r\n", "\n"), "\n")[0]
	if len(firstLine) > 64 {
		return strings.TrimSpace(firstLine[:61]) + "..."
	}
	return firstLine
}

func shortSessionID(sessionID string) string {
	if len(sessionID) <= 8 {
		return sessionID
	}
	return sessionID[:8]
}

func matchSessionWorkspace(
	session AgentSession,
	homeRoot string,
	repos []workspace.RepoMapping,
	worktreePaths []string,
) (string, bool) {
	if matchedRepo, ok := matchWorkspacePath(session.CWD, homeRoot, repos, worktreePaths); ok {
		return matchedRepo, true
	}
	for _, rootPath := range session.WorkspaceRoots {
		if matchedRepo, ok := matchWorkspacePath(rootPath, homeRoot, repos, worktreePaths); ok {
			return matchedRepo, true
		}
	}
	return "", false
}

func matchWorkspacePath(
	cwd string,
	homeRoot string,
	repos []workspace.RepoMapping,
	worktreePaths []string,
) (string, bool) {
	if strings.TrimSpace(cwd) == "" {
		return "", false
	}
	normCWD := normalizePath(cwd)

	if homeRoot != "" && isSameOrNested(normCWD, normalizePath(homeRoot)) {
		return filepath.Base(homeRoot), true
	}

	for _, repo := range repos {
		if repo.ResolvedPath != "" && isSameOrNested(normCWD, normalizePath(repo.ResolvedPath)) {
			return repo.Name, true
		}
	}

	for _, wtPath := range worktreePaths {
		if wtPath != "" && isSameOrNested(normCWD, normalizePath(wtPath)) {
			return filepath.Base(wtPath), true
		}
	}

	return "", false
}

func normalizePath(path string) string {
	return strings.ToLower(filepath.Clean(filepath.FromSlash(path)))
}

func isSameOrNested(candidate string, root string) bool {
	if candidate == root {
		return true
	}
	return strings.HasPrefix(candidate, root+string(filepath.Separator))
}

type claudeModelSetting struct {
	AutoCompactWindow int `json:"autoCompactWindow"`
}

type claudeConfigFile struct {
	Model             string                        `json:"model"`
	AutoCompactWindow int                           `json:"autoCompactWindow"`
	ModelSettings     map[string]claudeModelSetting `json:"modelSettings"`
	Env               map[string]string             `json:"env"`
}

func resolveClaudeDefaultModel(
	userHomeDir string,
	homeRoot string,
	sessionCWD string,
	cache map[string]*claudeConfigFile,
) string {
	paths := collectConfigPaths(userHomeDir, homeRoot, sessionCWD, ".claude", "settings.json", "settings.local.json")
	resolvedModel := ""
	for _, configPath := range paths {
		parsed := loadClaudeConfigCached(configPath, cache)
		if parsed != nil && strings.TrimSpace(parsed.Model) != "" {
			resolvedModel = strings.TrimSpace(parsed.Model)
		}
	}
	return resolvedModel
}

func resolveClaudeCompactionLimit(
	userHomeDir string,
	homeRoot string,
	sessionCWD string,
	model string,
	contextWindow int,
	cache map[string]*claudeConfigFile,
) int {
	paths := collectConfigPaths(userHomeDir, homeRoot, sessionCWD, ".claude", "settings.json", "settings.local.json")

	explicitWindow := 0
	pctOverride := parsePositivePct(os.Getenv("CLAUDE_AUTOCOMPACT_PCT_OVERRIDE"))

	for _, configPath := range paths {
		parsed := loadClaudeConfigCached(configPath, cache)
		if parsed == nil {
			continue
		}
		if parsed.AutoCompactWindow > 0 {
			explicitWindow = parsed.AutoCompactWindow
		}
		if modelWindow := matchClaudeModelWindow(parsed.ModelSettings, model); modelWindow > 0 {
			explicitWindow = modelWindow
		}
		if rawPct, ok := parsed.Env["CLAUDE_AUTOCOMPACT_PCT_OVERRIDE"]; ok {
			if pct := parsePositivePct(rawPct); pct > 0 {
				pctOverride = pct
			}
		}
	}

	if explicitWindow > 0 {
		return explicitWindow
	}
	if pctOverride > 0 && contextWindow > 0 {
		return (contextWindow * pctOverride) / 100
	}
	return 0
}

func loadClaudeConfigCached(configPath string, cache map[string]*claudeConfigFile) *claudeConfigFile {
	normKey := normalizePath(configPath)
	if cached, ok := cache[normKey]; ok {
		return cached
	}

	raw, err := os.ReadFile(configPath)
	if err != nil {
		cache[normKey] = nil
		return nil
	}

	var parsed claudeConfigFile
	if jsonErr := json.Unmarshal(raw, &parsed); jsonErr != nil {
		cache[normKey] = nil
		return nil
	}

	cache[normKey] = &parsed
	return &parsed
}

func matchClaudeModelWindow(modelSettings map[string]claudeModelSetting, model string) int {
	if len(modelSettings) == 0 || strings.TrimSpace(model) == "" {
		return 0
	}
	lowerModel := strings.ToLower(strings.TrimSpace(model))
	bestWindow := 0
	bestPrefixLen := -1

	for key, setting := range modelSettings {
		if setting.AutoCompactWindow <= 0 {
			continue
		}
		lowerKey := strings.ToLower(strings.TrimSpace(key))
		if lowerKey == lowerModel {
			return setting.AutoCompactWindow
		}
		if strings.HasPrefix(lowerModel, lowerKey) && len(lowerKey) > bestPrefixLen {
			bestPrefixLen = len(lowerKey)
			bestWindow = setting.AutoCompactWindow
		}
	}

	return bestWindow
}

func resolveCodexCompactionLimit(
	userHomeDir string,
	homeRoot string,
	sessionCWD string,
	cache map[string]int,
) int {
	paths := collectConfigPaths(userHomeDir, homeRoot, sessionCWD, ".codex", "config.toml")

	limit := 0
	for _, configPath := range paths {
		parsedLimit := loadCodexLimitCached(configPath, cache)
		if parsedLimit > 0 {
			limit = parsedLimit
		}
	}
	return limit
}

func loadCodexLimitCached(configPath string, cache map[string]int) int {
	normKey := normalizePath(configPath)
	if cached, ok := cache[normKey]; ok {
		return cached
	}

	raw, err := os.ReadFile(configPath)
	if err != nil {
		cache[normKey] = 0
		return 0
	}

	limit := 0
	for _, rawLine := range splitLines(string(raw)) {
		line := strings.TrimSpace(rawLine)
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		if hashIdx := strings.Index(line, "#"); hashIdx >= 0 {
			line = strings.TrimSpace(line[:hashIdx])
		}
		eqIdx := strings.Index(line, "=")
		if eqIdx < 0 {
			continue
		}
		key := strings.TrimSpace(line[:eqIdx])
		if key != "model_auto_compact_token_limit" {
			continue
		}
		valStr := strings.Trim(strings.TrimSpace(line[eqIdx+1:]), `"'_`)
		valStr = strings.ReplaceAll(valStr, "_", "")
		if parsed, convErr := strconv.Atoi(valStr); convErr == nil && parsed > 0 {
			limit = parsed
		}
	}

	cache[normKey] = limit
	return limit
}

func collectConfigPaths(
	userHomeDir string,
	homeRoot string,
	sessionCWD string,
	subDir string,
	filenames ...string,
) []string {
	roots := make([]string, 0, 3)
	seen := make(map[string]bool)

	addRoot := func(dir string) {
		if strings.TrimSpace(dir) == "" {
			return
		}
		key := normalizePath(dir)
		if seen[key] {
			return
		}
		seen[key] = true
		roots = append(roots, dir)
	}

	addRoot(userHomeDir)
	addRoot(homeRoot)
	addRoot(sessionCWD)

	paths := make([]string, 0, len(roots)*len(filenames))
	for _, root := range roots {
		for _, filename := range filenames {
			paths = append(paths, filepath.Join(root, subDir, filename))
		}
	}
	return paths
}

func parsePositivePct(raw string) int {
	parsed, err := strconv.Atoi(strings.TrimSpace(raw))
	if err != nil || parsed <= 0 || parsed > 100 {
		return 0
	}
	return parsed
}
