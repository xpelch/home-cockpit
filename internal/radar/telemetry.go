package radar

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"runtime"
	"sort"
	"strings"
	"sync"
	"time"

	"github.com/xpelch/home-cockpit/internal/workspace"
)

type cachedTelemetryRecord struct {
	modTimeUnixNano int64
	sizeBytes       int64
	record          sessionTelemetryRecord
	ok              bool
}

type telemetryFileTask struct {
	harness         string
	surface         string
	sessionID       string
	annotationTitle string
	filePath        string
	modTime         time.Time
	sizeBytes       int64
}

const (
	defaultTelemetryDays = 7
	maxTelemetryDays     = 30
	maxTopCostSessions   = 15
)

// DailyTelemetry aggregates token and estimated spend metrics for one UTC calendar date.
type DailyTelemetry struct {
	Date                string  `json:"date"`
	ClaudeCostUSD       float64 `json:"claudeCostUsd"`
	CodexCostUSD        float64 `json:"codexCostUsd"`
	AntigravityCostUSD  float64 `json:"antigravityCostUsd"`
	TotalCostUSD        float64 `json:"totalCostUsd"`
	CacheSavingsUSD     float64 `json:"cacheSavingsUsd"`
	InputTokens         int64   `json:"inputTokens"`
	CacheReadTokens     int64   `json:"cacheReadTokens"`
	CacheCreationTokens int64   `json:"cacheCreationTokens"`
	OutputTokens        int64   `json:"outputTokens"`
	SessionsCount       int     `json:"sessionsCount"`
}

// HarnessTelemetry summarizes token and spend metrics for a single harness.
type HarnessTelemetry struct {
	Harness             string  `json:"harness"`
	SessionsCount       int     `json:"sessionsCount"`
	InputTokens         int64   `json:"inputTokens"`
	CacheReadTokens     int64   `json:"cacheReadTokens"`
	CacheCreationTokens int64   `json:"cacheCreationTokens"`
	OutputTokens        int64   `json:"outputTokens"`
	TotalTokens         int64   `json:"totalTokens"`
	EstimatedCostUSD    float64 `json:"estimatedCostUsd"`
	CacheSavingsUSD     float64 `json:"cacheSavingsUsd"`
	CacheHitRatio       float64 `json:"cacheHitRatio"`
}

// ModelTelemetry summarizes token and spend metrics for a specific model name.
type ModelTelemetry struct {
	Harness          string  `json:"harness"`
	Model            string  `json:"model"`
	SessionsCount    int     `json:"sessionsCount"`
	TotalTokens      int64   `json:"totalTokens"`
	EstimatedCostUSD float64 `json:"estimatedCostUsd"`
	CacheSavingsUSD  float64 `json:"cacheSavingsUsd"`
}

// RepoTelemetry summarizes token and spend metrics grouped by repository name.
type RepoTelemetry struct {
	Repo                string  `json:"repo"`
	SessionsCount       int     `json:"sessionsCount"`
	InputTokens         int64   `json:"inputTokens"`
	CacheReadTokens     int64   `json:"cacheReadTokens"`
	CacheCreationTokens int64   `json:"cacheCreationTokens"`
	OutputTokens        int64   `json:"outputTokens"`
	TotalTokens         int64   `json:"totalTokens"`
	EstimatedCostUSD    float64 `json:"estimatedCostUsd"`
	CacheSavingsUSD     float64 `json:"cacheSavingsUsd"`
	CacheHitRatio       float64 `json:"cacheHitRatio"`
}

// SessionCostSummary reports estimated spend and cache efficiency for a single session.
type SessionCostSummary struct {
	Harness             string    `json:"harness"`
	Surface             string    `json:"surface,omitempty"`
	SessionID           string    `json:"sessionId"`
	ShortID             string    `json:"shortId"`
	Title               string    `json:"title"`
	MatchedRepo         string    `json:"matchedRepo,omitempty"`
	BelongsToWorkspace  bool      `json:"belongsToWorkspace"`
	Model               string    `json:"model,omitempty"`
	InputTokens         int64     `json:"inputTokens"`
	CacheReadTokens     int64     `json:"cacheReadTokens"`
	CacheCreationTokens int64     `json:"cacheCreationTokens"`
	OutputTokens        int64     `json:"outputTokens"`
	TotalTokens         int64     `json:"totalTokens"`
	EstimatedCostUSD    float64   `json:"estimatedCostUsd"`
	CacheSavingsUSD     float64   `json:"cacheSavingsUsd"`
	CacheHitRatio       float64   `json:"cacheHitRatio"`
	LastActivityAt      time.Time `json:"lastActivityAt"`
}

// TelemetrySnapshot holds multi-day cost, token, and prompt-cache efficiency telemetry.
type TelemetrySnapshot struct {
	Days               int                  `json:"days"`
	TotalCostUSD       float64              `json:"totalCostUsd"`
	DailyBurnRateUSD   float64              `json:"dailyBurnRateUsd"`
	TotalCacheSavings  float64              `json:"totalCacheSavingsUsd"`
	CacheHitRatio      float64              `json:"cacheHitRatio"`
	TotalInputTokens   int64                `json:"totalInputTokens"`
	TotalCacheReadTok  int64                `json:"totalCacheReadTokens"`
	TotalCacheWriteTok int64                `json:"totalCacheCreationTokens"`
	TotalOutputTokens  int64                `json:"totalOutputTokens"`
	TotalTokens        int64                `json:"totalTokens"`
	SessionsCount      int                  `json:"sessionsCount"`
	Daily              []DailyTelemetry     `json:"daily"`
	ByHarness          []HarnessTelemetry   `json:"byHarness"`
	ByModel            []ModelTelemetry     `json:"byModel"`
	ByRepo             []RepoTelemetry      `json:"byRepo"`
	TopSessions        []SessionCostSummary `json:"topSessions"`
	GeneratedAt        time.Time            `json:"generatedAt"`
}

type modelPricing struct {
	inputPerMillion      float64
	cacheReadPerMillion  float64
	cacheWritePerMillion float64
	outputPerMillion     float64
}

func resolveModelPricing(harness string, model string) modelPricing {
	lower := strings.ToLower(strings.TrimSpace(model))
	switch harness {
	case "claude":
		switch {
		case strings.Contains(lower, "haiku"):
			return modelPricing{inputPerMillion: 0.80, cacheReadPerMillion: 0.08, cacheWritePerMillion: 1.00, outputPerMillion: 4.00}
		case strings.Contains(lower, "sonnet"):
			return modelPricing{inputPerMillion: 3.00, cacheReadPerMillion: 0.30, cacheWritePerMillion: 3.75, outputPerMillion: 15.00}
		default:
			// Opus family default
			return modelPricing{inputPerMillion: 15.00, cacheReadPerMillion: 1.50, cacheWritePerMillion: 18.75, outputPerMillion: 75.00}
		}
	case "codex":
		switch {
		case strings.Contains(lower, "mini"):
			return modelPricing{inputPerMillion: 1.50, cacheReadPerMillion: 0.375, cacheWritePerMillion: 1.50, outputPerMillion: 6.00}
		default:
			return modelPricing{inputPerMillion: 2.50, cacheReadPerMillion: 0.625, cacheWritePerMillion: 2.50, outputPerMillion: 10.00}
		}
	case "antigravity":
		if strings.Contains(lower, "flash") {
			return modelPricing{inputPerMillion: 0.30, cacheReadPerMillion: 0.075, cacheWritePerMillion: 0.30, outputPerMillion: 2.50}
		}
		if strings.Contains(lower, "claude") {
			return resolveModelPricing("claude", lower)
		}
		return modelPricing{inputPerMillion: 1.25, cacheReadPerMillion: 0.31, cacheWritePerMillion: 1.25, outputPerMillion: 10.00}
	default:
		return modelPricing{inputPerMillion: 3.00, cacheReadPerMillion: 0.30, cacheWritePerMillion: 3.75, outputPerMillion: 15.00}
	}
}

func estimateTokenCostAndSavings(
	harness string,
	model string,
	inputTok int64,
	cacheReadTok int64,
	cacheWriteTok int64,
	outputTok int64,
) (float64, float64) {
	pricing := resolveModelPricing(harness, model)
	const perMillion = 1_000_000.0
	cost := (float64(inputTok)*pricing.inputPerMillion +
		float64(cacheReadTok)*pricing.cacheReadPerMillion +
		float64(cacheWriteTok)*pricing.cacheWritePerMillion +
		float64(outputTok)*pricing.outputPerMillion) / perMillion
	savings := float64(cacheReadTok) * (pricing.inputPerMillion - pricing.cacheReadPerMillion) / perMillion
	if savings < 0 {
		savings = 0
	}
	return cost, savings
}

// ComputeTelemetry scans local agent transcripts over the last N days and aggregates cost and cache efficiency.
func (scanner *Scanner) ComputeTelemetry(
	ctx context.Context,
	homeRoot string,
	repos []workspace.RepoMapping,
	worktreePaths []string,
	days int,
) TelemetrySnapshot {
	if days <= 0 {
		days = defaultTelemetryDays
	}
	if days > maxTelemetryDays {
		days = maxTelemetryDays
	}

	now := scanner.clock.Now().UTC()
	today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
	startDay := today.AddDate(0, 0, -(days - 1))

	snapshot := TelemetrySnapshot{
		Days:        days,
		Daily:       make([]DailyTelemetry, 0, days),
		ByHarness:   []HarnessTelemetry{},
		ByModel:     []ModelTelemetry{},
		ByRepo:      []RepoTelemetry{},
		TopSessions: []SessionCostSummary{},
		GeneratedAt: now,
	}

	dailyMap := make(map[string]*DailyTelemetry, days)
	for i := 0; i < days; i++ {
		dateKey := startDay.AddDate(0, 0, i).Format("2006-01-02")
		dailyMap[dateKey] = &DailyTelemetry{Date: dateKey}
	}

	if strings.TrimSpace(scanner.userHomeDir) == "" {
		for i := 0; i < days; i++ {
			dateKey := startDay.AddDate(0, 0, i).Format("2006-01-02")
			snapshot.Daily = append(snapshot.Daily, *dailyMap[dateKey])
		}
		return snapshot
	}

	parsedSessions := scanner.collectAllTelemetryConcurrent(ctx, startDay)

	harnessMap := make(map[string]*HarnessTelemetry)
	modelMap := make(map[string]*ModelTelemetry)
	repoMap := make(map[string]*RepoTelemetry)
	summaries := make([]SessionCostSummary, 0, len(parsedSessions))

	for _, record := range parsedSessions {
		if ctx.Err() != nil {
			break
		}
		activity := record.lastActivityAt.UTC()
		if activity.Before(startDay) {
			continue
		}
		matchedRepo, belongs := matchSessionWorkspace(AgentSession{
			CWD:            record.cwd,
			WorkspaceRoots: record.workspaceRoots,
		}, homeRoot, repos, worktreePaths)

		totalTok := record.inputTokens + record.cacheReadTokens + record.cacheCreationTokens + record.outputTokens
		snapshot.TotalInputTokens += record.inputTokens
		snapshot.TotalCacheReadTok += record.cacheReadTokens
		snapshot.TotalCacheWriteTok += record.cacheCreationTokens
		snapshot.TotalOutputTokens += record.outputTokens
		snapshot.TotalTokens += totalTok
		snapshot.TotalCostUSD += record.costUSD
		snapshot.TotalCacheSavings += record.cacheSavingsUSD
		snapshot.SessionsCount++

		dateKey := activity.Format("2006-01-02")
		if bucket, exists := dailyMap[dateKey]; exists {
			switch record.harness {
			case "claude":
				bucket.ClaudeCostUSD += record.costUSD
			case "codex":
				bucket.CodexCostUSD += record.costUSD
			case "antigravity":
				bucket.AntigravityCostUSD += record.costUSD
			}
			bucket.TotalCostUSD += record.costUSD
			bucket.CacheSavingsUSD += record.cacheSavingsUSD
			bucket.InputTokens += record.inputTokens
			bucket.CacheReadTokens += record.cacheReadTokens
			bucket.CacheCreationTokens += record.cacheCreationTokens
			bucket.OutputTokens += record.outputTokens
			bucket.SessionsCount++
		}

		harnessAgg, ok := harnessMap[record.harness]
		if !ok {
			harnessAgg = &HarnessTelemetry{Harness: record.harness}
			harnessMap[record.harness] = harnessAgg
		}
		harnessAgg.SessionsCount++
		harnessAgg.InputTokens += record.inputTokens
		harnessAgg.CacheReadTokens += record.cacheReadTokens
		harnessAgg.CacheCreationTokens += record.cacheCreationTokens
		harnessAgg.OutputTokens += record.outputTokens
		harnessAgg.TotalTokens += totalTok
		harnessAgg.EstimatedCostUSD += record.costUSD
		harnessAgg.CacheSavingsUSD += record.cacheSavingsUSD

		modelName := strings.TrimSpace(record.model)
		if modelName == "" {
			modelName = "unknown"
		}
		modelKey := record.harness + "|" + modelName
		modelAgg, ok := modelMap[modelKey]
		if !ok {
			modelAgg = &ModelTelemetry{Harness: record.harness, Model: modelName}
			modelMap[modelKey] = modelAgg
		}
		modelAgg.SessionsCount++
		modelAgg.TotalTokens += totalTok
		modelAgg.EstimatedCostUSD += record.costUSD
		modelAgg.CacheSavingsUSD += record.cacheSavingsUSD

		repoKey := strings.TrimSpace(matchedRepo)
		if repoKey == "" {
			repoKey = fallbackTelemetryRepoName(record.cwd, scanner.userHomeDir)
		}
		repoAgg, ok := repoMap[repoKey]
		if !ok {
			repoAgg = &RepoTelemetry{Repo: repoKey}
			repoMap[repoKey] = repoAgg
		}
		repoAgg.SessionsCount++
		repoAgg.InputTokens += record.inputTokens
		repoAgg.CacheReadTokens += record.cacheReadTokens
		repoAgg.CacheCreationTokens += record.cacheCreationTokens
		repoAgg.OutputTokens += record.outputTokens
		repoAgg.TotalTokens += totalTok
		repoAgg.EstimatedCostUSD += record.costUSD
		repoAgg.CacheSavingsUSD += record.cacheSavingsUSD

		sessionCacheRatio := computeCacheHitRatio(
			record.inputTokens,
			record.cacheReadTokens,
			record.cacheCreationTokens,
		)

		summaries = append(summaries, SessionCostSummary{
			Harness:             record.harness,
			Surface:             record.surface,
			SessionID:           record.sessionID,
			ShortID:             shortSessionID(record.sessionID),
			Title:               record.title,
			MatchedRepo:         matchedRepo,
			BelongsToWorkspace:  belongs,
			Model:               record.model,
			InputTokens:         record.inputTokens,
			CacheReadTokens:     record.cacheReadTokens,
			CacheCreationTokens: record.cacheCreationTokens,
			OutputTokens:        record.outputTokens,
			TotalTokens:         totalTok,
			EstimatedCostUSD:    record.costUSD,
			CacheSavingsUSD:     record.cacheSavingsUSD,
			CacheHitRatio:       sessionCacheRatio,
			LastActivityAt:      record.lastActivityAt,
		})
	}

	if days > 0 {
		snapshot.DailyBurnRateUSD = snapshot.TotalCostUSD / float64(days)
	}

	snapshot.CacheHitRatio = computeCacheHitRatio(
		snapshot.TotalInputTokens,
		snapshot.TotalCacheReadTok,
		snapshot.TotalCacheWriteTok,
	)

	for i := 0; i < days; i++ {
		dateKey := startDay.AddDate(0, 0, i).Format("2006-01-02")
		snapshot.Daily = append(snapshot.Daily, *dailyMap[dateKey])
	}

	for _, harnessAgg := range harnessMap {
		harnessAgg.CacheHitRatio = computeCacheHitRatio(
			harnessAgg.InputTokens,
			harnessAgg.CacheReadTokens,
			harnessAgg.CacheCreationTokens,
		)
		snapshot.ByHarness = append(snapshot.ByHarness, *harnessAgg)
	}
	sort.Slice(snapshot.ByHarness, func(left int, right int) bool {
		return snapshot.ByHarness[left].EstimatedCostUSD > snapshot.ByHarness[right].EstimatedCostUSD
	})

	for _, modelAgg := range modelMap {
		snapshot.ByModel = append(snapshot.ByModel, *modelAgg)
	}
	sort.Slice(snapshot.ByModel, func(left int, right int) bool {
		return snapshot.ByModel[left].EstimatedCostUSD > snapshot.ByModel[right].EstimatedCostUSD
	})

	for _, repoAgg := range repoMap {
		repoAgg.CacheHitRatio = computeCacheHitRatio(
			repoAgg.InputTokens,
			repoAgg.CacheReadTokens,
			repoAgg.CacheCreationTokens,
		)
		snapshot.ByRepo = append(snapshot.ByRepo, *repoAgg)
	}
	sort.Slice(snapshot.ByRepo, func(left int, right int) bool {
		if snapshot.ByRepo[left].EstimatedCostUSD != snapshot.ByRepo[right].EstimatedCostUSD {
			return snapshot.ByRepo[left].EstimatedCostUSD > snapshot.ByRepo[right].EstimatedCostUSD
		}
		return snapshot.ByRepo[left].TotalTokens > snapshot.ByRepo[right].TotalTokens
	})

	sort.Slice(summaries, func(left int, right int) bool {
		if summaries[left].EstimatedCostUSD != summaries[right].EstimatedCostUSD {
			return summaries[left].EstimatedCostUSD > summaries[right].EstimatedCostUSD
		}
		return summaries[left].TotalTokens > summaries[right].TotalTokens
	})
	if len(summaries) > maxTopCostSessions {
		summaries = summaries[:maxTopCostSessions]
	}
	snapshot.TopSessions = summaries

	return snapshot
}

func computeCacheHitRatio(inputTok int64, cacheReadTok int64, cacheWriteTok int64) float64 {
	denominator := inputTok + cacheReadTok + cacheWriteTok
	if denominator <= 0 {
		return 0
	}
	return float64(cacheReadTok) / float64(denominator)
}

type sessionTelemetryRecord struct {
	harness             string
	surface             string
	sessionID           string
	title               string
	cwd                 string
	workspaceRoots      []string
	model               string
	inputTokens         int64
	cacheReadTokens     int64
	cacheCreationTokens int64
	outputTokens        int64
	costUSD             float64
	cacheSavingsUSD     float64
	lastActivityAt      time.Time
}

type claudeTelemetryLine struct {
	Type        string `json:"type"`
	Timestamp   string `json:"timestamp"`
	CWD         string `json:"cwd"`
	CustomTitle string `json:"customTitle"`
	AgentName   string `json:"agentName"`
	LastPrompt  string `json:"lastPrompt"`
	Attachment  *struct {
		Identity *struct {
			ModelID string `json:"modelId"`
		} `json:"identity"`
	} `json:"attachment"`
	ModelUsage map[string]struct {
		CostUSD                  float64 `json:"costUSD"`
		InputTokens              int64   `json:"inputTokens"`
		OutputTokens             int64   `json:"outputTokens"`
		CacheReadInputTokens     int64   `json:"cacheReadInputTokens"`
		CacheCreationInputTokens int64   `json:"cacheCreationInputTokens"`
	} `json:"modelUsage"`
	Message *struct {
		ID    string `json:"id"`
		Model string `json:"model"`
		Usage *struct {
			InputTokens              int64 `json:"input_tokens"`
			CacheCreationInputTokens int64 `json:"cache_creation_input_tokens"`
			CacheReadInputTokens     int64 `json:"cache_read_input_tokens"`
			OutputTokens             int64 `json:"output_tokens"`
		} `json:"usage"`
	} `json:"message"`
}

func (scanner *Scanner) collectAllTelemetryConcurrent(
	ctx context.Context,
	cutoff time.Time,
) []sessionTelemetryRecord {
	var tasks []telemetryFileTask
	tasks = append(tasks, scanner.listClaudeTelemetryTasks(cutoff)...)
	tasks = append(tasks, scanner.listCodexTelemetryTasks(cutoff)...)
	tasks = append(tasks, scanner.listAntigravityTelemetryTasks(cutoff)...)
	if len(tasks) == 0 {
		return nil
	}

	records := make([]sessionTelemetryRecord, 0, len(tasks))
	uncached := make([]telemetryFileTask, 0, len(tasks))

	scanner.telemetryMu.Lock()
	for _, task := range tasks {
		if scanner.telemetryFiles != nil {
			if cached, hit := scanner.telemetryFiles[task.filePath]; hit &&
				cached.modTimeUnixNano == task.modTime.UnixNano() &&
				cached.sizeBytes == task.sizeBytes {
				if cached.ok {
					records = append(records, cached.record)
				}
				continue
			}
		}
		uncached = append(uncached, task)
	}
	scanner.telemetryMu.Unlock()

	if len(uncached) == 0 {
		return records
	}

	workers := runtime.NumCPU()
	if workers > 8 {
		workers = 8
	}
	if workers < 2 {
		workers = 2
	}
	if workers > len(uncached) {
		workers = len(uncached)
	}

	taskCh := make(chan telemetryFileTask, len(uncached))
	for _, task := range uncached {
		taskCh <- task
	}
	close(taskCh)

	type parsedOutcome struct {
		task   telemetryFileTask
		record sessionTelemetryRecord
		ok     bool
	}
	outcomeCh := make(chan parsedOutcome, len(uncached))

	var waitGroup sync.WaitGroup
	for i := 0; i < workers; i++ {
		waitGroup.Add(1)
		go func() {
			defer waitGroup.Done()
			for task := range taskCh {
				if ctx.Err() != nil {
					return
				}
				var record sessionTelemetryRecord
				var ok bool
				switch task.harness {
				case "claude":
					record, ok = parseClaudeTelemetryFile(task.filePath, task.modTime)
				case "codex":
					record, ok = parseCodexTelemetryFile(task.filePath, task.modTime)
				case "antigravity":
					record, ok = parseAntigravityTelemetryFile(
						task.filePath,
						task.sessionID,
						task.surface,
						task.annotationTitle,
						task.modTime,
					)
				}
				outcomeCh <- parsedOutcome{task: task, record: record, ok: ok}
			}
		}()
	}
	waitGroup.Wait()
	close(outcomeCh)

	scanner.telemetryMu.Lock()
	if scanner.telemetryFiles == nil {
		scanner.telemetryFiles = make(map[string]cachedTelemetryRecord)
	}
	for outcome := range outcomeCh {
		scanner.telemetryFiles[outcome.task.filePath] = cachedTelemetryRecord{
			modTimeUnixNano: outcome.task.modTime.UnixNano(),
			sizeBytes:       outcome.task.sizeBytes,
			record:          outcome.record,
			ok:              outcome.ok,
		}
		if outcome.ok {
			records = append(records, outcome.record)
		}
	}
	scanner.telemetryMu.Unlock()

	return records
}

func (scanner *Scanner) listClaudeTelemetryTasks(cutoff time.Time) []telemetryFileTask {
	projectsDir := filepath.Join(scanner.userHomeDir, ".claude", "projects")
	projectEntries, err := os.ReadDir(projectsDir)
	if err != nil {
		return nil
	}

	var tasks []telemetryFileTask
	for _, projectEntry := range projectEntries {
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
			if infoErr != nil || info.ModTime().UTC().Before(cutoff) {
				continue
			}
			tasks = append(tasks, telemetryFileTask{
				harness:   "claude",
				filePath:  filepath.Join(projectPath, fileEntry.Name()),
				modTime:   info.ModTime().UTC(),
				sizeBytes: info.Size(),
			})
		}
	}
	return tasks
}

func shouldParseClaudeTelemetryLine(line string) bool {
	return strings.Contains(line, `"usage"`) ||
		strings.Contains(line, `"modelUsage"`) ||
		strings.Contains(line, `"cwd"`) ||
		strings.Contains(line, `"customTitle"`) ||
		strings.Contains(line, `"agentName"`) ||
		strings.Contains(line, `"lastPrompt"`) ||
		strings.Contains(line, `"modelId"`)
}

func (scanner *Scanner) collectClaudeTelemetry(ctx context.Context, cutoff time.Time) []sessionTelemetryRecord {
	var records []sessionTelemetryRecord
	for _, task := range scanner.listClaudeTelemetryTasks(cutoff) {
		if ctx.Err() != nil {
			break
		}
		if record, ok := parseClaudeTelemetryFile(task.filePath, task.modTime); ok {
			records = append(records, record)
		}
	}
	return records
}

func parseClaudeTelemetryFile(filePath string, modTime time.Time) (sessionTelemetryRecord, bool) {
	file, err := os.Open(filePath)
	if err != nil {
		return sessionTelemetryRecord{}, false
	}
	defer file.Close()

	sessionID := strings.TrimSuffix(filepath.Base(filePath), ".jsonl")
	type msgUsageSample struct {
		model     string
		input     int64
		cacheRead int64
		cacheMake int64
		output    int64
	}
	usageByMessageID := make(map[string]msgUsageSample)
	anonymousSamples := make([]msgUsageSample, 0)

	var (
		cwd             string
		title           string
		lastPrompt      string
		model           string
		lastTime        time.Time
		costStateCost   float64
		hasCostState    bool
		costStateInputs int64
		costStateReads  int64
		costStateWrites int64
		costStateOut    int64
		costStateModel  string
	)

	reader := bufio.NewReaderSize(file, 64*1024)
	for {
		rawLine, readErr := reader.ReadString('\n')
		trimmed := strings.TrimSpace(rawLine)
		if trimmed != "" && strings.HasPrefix(trimmed, "{") && shouldParseClaudeTelemetryLine(trimmed) {
			var parsed claudeTelemetryLine
			if json.Unmarshal([]byte(trimmed), &parsed) == nil {
				if parsed.CWD != "" {
					cwd = parsed.CWD
				}
				if parsed.CustomTitle != "" {
					title = parsed.CustomTitle
				} else if parsed.AgentName != "" && title == "" {
					title = parsed.AgentName
				}
				if parsed.LastPrompt != "" {
					lastPrompt = parsed.LastPrompt
				}
				if parsed.Attachment != nil && parsed.Attachment.Identity != nil && parsed.Attachment.Identity.ModelID != "" {
					model = strings.TrimSpace(parsed.Attachment.Identity.ModelID)
				}
				if parsed.Timestamp != "" {
					if ts, tsErr := time.Parse(time.RFC3339Nano, parsed.Timestamp); tsErr == nil && ts.UTC().After(lastTime) {
						lastTime = ts.UTC()
					}
				}
				if parsed.Type == "cost-state" && len(parsed.ModelUsage) > 0 {
					hasCostState = true
					costStateCost = 0
					costStateInputs = 0
					costStateReads = 0
					costStateWrites = 0
					costStateOut = 0
					var topCost float64
					for modelKey, stats := range parsed.ModelUsage {
						costStateCost += stats.CostUSD
						costStateInputs += stats.InputTokens
						costStateReads += stats.CacheReadInputTokens
						costStateWrites += stats.CacheCreationInputTokens
						costStateOut += stats.OutputTokens
						if stats.CostUSD >= topCost {
							topCost = stats.CostUSD
							costStateModel = modelKey
						}
					}
				}
				if parsed.Message != nil && parsed.Message.Usage != nil && !strings.EqualFold(strings.TrimSpace(parsed.Message.Model), "<synthetic>") {
					msgModel := strings.TrimSpace(parsed.Message.Model)
					if msgModel != "" {
						model = msgModel
					}
					sample := msgUsageSample{
						model:     msgModel,
						input:     parsed.Message.Usage.InputTokens,
						cacheRead: parsed.Message.Usage.CacheReadInputTokens,
						cacheMake: parsed.Message.Usage.CacheCreationInputTokens,
						output:    parsed.Message.Usage.OutputTokens,
					}
					if parsed.Message.ID != "" {
						usageByMessageID[parsed.Message.ID] = sample
					} else {
						anonymousSamples = append(anonymousSamples, sample)
					}
				}
			}
		}
		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			return sessionTelemetryRecord{}, false
		}
	}

	if lastTime.IsZero() {
		lastTime = modTime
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
	if model == "" {
		model = costStateModel
	}

	var inputTok, cacheReadTok, cacheWriteTok, outputTok int64
	var costUSD, savingsUSD float64

	if hasCostState && (costStateInputs+costStateReads+costStateWrites+costStateOut) > 0 {
		inputTok = costStateInputs
		cacheReadTok = costStateReads
		cacheWriteTok = costStateWrites
		outputTok = costStateOut
		costUSD = costStateCost
		_, savingsUSD = estimateTokenCostAndSavings("claude", model, inputTok, cacheReadTok, cacheWriteTok, outputTok)
	} else {
		for _, sample := range usageByMessageID {
			sampleModel := sample.model
			if sampleModel == "" {
				sampleModel = model
			}
			inputTok += sample.input
			cacheReadTok += sample.cacheRead
			cacheWriteTok += sample.cacheMake
			outputTok += sample.output
			sampleCost, sampleSavings := estimateTokenCostAndSavings("claude", sampleModel, sample.input, sample.cacheRead, sample.cacheMake, sample.output)
			costUSD += sampleCost
			savingsUSD += sampleSavings
		}
		for _, sample := range anonymousSamples {
			sampleModel := sample.model
			if sampleModel == "" {
				sampleModel = model
			}
			inputTok += sample.input
			cacheReadTok += sample.cacheRead
			cacheWriteTok += sample.cacheMake
			outputTok += sample.output
			sampleCost, sampleSavings := estimateTokenCostAndSavings("claude", sampleModel, sample.input, sample.cacheRead, sample.cacheMake, sample.output)
			costUSD += sampleCost
			savingsUSD += sampleSavings
		}
	}

	if inputTok+cacheReadTok+cacheWriteTok+outputTok == 0 {
		return sessionTelemetryRecord{}, false
	}

	return sessionTelemetryRecord{
		harness:             "claude",
		surface:             "cli",
		sessionID:           sessionID,
		title:               title,
		cwd:                 cwd,
		model:               model,
		inputTokens:         inputTok,
		cacheReadTokens:     cacheReadTok,
		cacheCreationTokens: cacheWriteTok,
		outputTokens:        outputTok,
		costUSD:             costUSD,
		cacheSavingsUSD:     savingsUSD,
		lastActivityAt:      lastTime,
	}, true
}

func (scanner *Scanner) listCodexTelemetryTasks(cutoff time.Time) []telemetryFileTask {
	codexDir := filepath.Join(scanner.userHomeDir, ".codex", "sessions")
	if _, err := os.Stat(codexDir); err != nil {
		return nil
	}

	var tasks []telemetryFileTask
	_ = filepath.WalkDir(codexDir, func(path string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil || entry.IsDir() {
			return nil
		}
		lowerName := strings.ToLower(entry.Name())
		if !strings.HasPrefix(lowerName, "rollout-") || !strings.HasSuffix(lowerName, ".jsonl") {
			return nil
		}
		info, infoErr := entry.Info()
		if infoErr != nil || info.ModTime().UTC().Before(cutoff) {
			return nil
		}
		tasks = append(tasks, telemetryFileTask{
			harness:   "codex",
			filePath:  path,
			modTime:   info.ModTime().UTC(),
			sizeBytes: info.Size(),
		})
		return nil
	})
	return tasks
}

func shouldParseCodexTelemetryLine(line string) bool {
	return strings.Contains(line, `"session_meta"`) ||
		strings.Contains(line, `"token_count"`) ||
		strings.Contains(line, `"user_message"`)
}

func (scanner *Scanner) collectCodexTelemetry(ctx context.Context, cutoff time.Time) []sessionTelemetryRecord {
	var records []sessionTelemetryRecord
	for _, task := range scanner.listCodexTelemetryTasks(cutoff) {
		if ctx.Err() != nil {
			break
		}
		if record, ok := parseCodexTelemetryFile(task.filePath, task.modTime); ok {
			records = append(records, record)
		}
	}
	return records
}

type codexTelemetryEventPayload struct {
	Type    string `json:"type"`
	Message string `json:"message"`
	Info    *struct {
		TotalTokenUsage *struct {
			InputTokens       int64 `json:"input_tokens"`
			CachedInputTokens int64 `json:"cached_input_tokens"`
			OutputTokens      int64 `json:"output_tokens"`
			TotalTokens       int64 `json:"total_tokens"`
		} `json:"total_token_usage"`
	} `json:"info"`
}

func parseCodexTelemetryFile(filePath string, modTime time.Time) (sessionTelemetryRecord, bool) {
	file, err := os.Open(filePath)
	if err != nil {
		return sessionTelemetryRecord{}, false
	}
	defer file.Close()

	sessionID := extractFallbackCodexSessionID(filepath.Base(filePath))
	var (
		cwd            string
		workspaceRoots []string
		model          = "codex"
		title          string
		lastTime       time.Time
		inputTok       int64
		cachedTok      int64
		outputTok      int64
	)

	reader := bufio.NewReaderSize(file, 64*1024)
	for {
		rawLine, readErr := reader.ReadString('\n')
		trimmed := strings.TrimSpace(rawLine)
		if trimmed != "" && strings.HasPrefix(trimmed, "{") && shouldParseCodexTelemetryLine(trimmed) {
			var parsed codexLine
			if json.Unmarshal([]byte(trimmed), &parsed) == nil {
				if parsed.Timestamp != "" {
					if ts, tsErr := time.Parse(time.RFC3339Nano, parsed.Timestamp); tsErr == nil && ts.UTC().After(lastTime) {
						lastTime = ts.UTC()
					}
				}
				if parsed.Type == "session_meta" && len(parsed.Payload) > 0 {
					var meta codexSessionMeta
					if json.Unmarshal(parsed.Payload, &meta) == nil {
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
					}
				} else if parsed.Type == "event_msg" && len(parsed.Payload) > 0 {
					var event codexTelemetryEventPayload
					if json.Unmarshal(parsed.Payload, &event) == nil {
						if event.Type == "user_message" && title == "" && event.Message != "" {
							title = compactPromptTitle(event.Message)
						} else if event.Type == "token_count" && event.Info != nil && event.Info.TotalTokenUsage != nil {
							usage := event.Info.TotalTokenUsage
							if usage.InputTokens > 0 || usage.TotalTokens > 0 {
								// OpenAI reports cached_input_tokens inside input_tokens; separate uncached vs cached for consistent pricing.
								uncached := usage.InputTokens - usage.CachedInputTokens
								if uncached < 0 {
									uncached = 0
								}
								if usage.InputTokens == 0 && usage.TotalTokens > usage.OutputTokens {
									uncached = usage.TotalTokens - usage.OutputTokens
								}
								inputTok = uncached
								cachedTok = usage.CachedInputTokens
								outputTok = usage.OutputTokens
							}
						}
					}
				}
			}
		}
		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			return sessionTelemetryRecord{}, false
		}
	}

	if lastTime.IsZero() {
		lastTime = modTime
	}
	if title == "" && cwd != "" {
		title = filepath.Base(cwd) + " · " + shortSessionID(sessionID)
	}
	if title == "" {
		title = shortSessionID(sessionID)
	}
	if inputTok+cachedTok+outputTok == 0 {
		return sessionTelemetryRecord{}, false
	}

	costUSD, savingsUSD := estimateTokenCostAndSavings("codex", model, inputTok, cachedTok, 0, outputTok)
	return sessionTelemetryRecord{
		harness:         "codex",
		surface:         "cli",
		sessionID:       sessionID,
		title:           title,
		cwd:             cwd,
		workspaceRoots:  workspaceRoots,
		model:           model,
		inputTokens:     inputTok,
		cacheReadTokens: cachedTok,
		outputTokens:    outputTok,
		costUSD:         costUSD,
		cacheSavingsUSD: savingsUSD,
		lastActivityAt:  lastTime,
	}, true
}

func (scanner *Scanner) listAntigravityTelemetryTasks(cutoff time.Time) []telemetryFileTask {
	roots := []struct {
		dir     string
		surface string
	}{
		{dir: filepath.Join(scanner.userHomeDir, ".gemini", "antigravity-cli"), surface: "cli"},
		{dir: filepath.Join(scanner.userHomeDir, ".gemini", "antigravity"), surface: "app"},
	}

	seen := make(map[string]bool)
	var tasks []telemetryFileTask
	for _, target := range roots {
		brainDir := filepath.Join(target.dir, "brain")
		entries, err := os.ReadDir(brainDir)
		if err != nil {
			continue
		}
		annotationsDir := filepath.Join(target.dir, "annotations")
		for _, entry := range entries {
			if !entry.IsDir() {
				continue
			}
			convID := entry.Name()
			if seen[convID] {
				continue
			}
			transcriptPath := filepath.Join(brainDir, convID, ".system_generated", "logs", "transcript.jsonl")
			info, statErr := os.Stat(transcriptPath)
			if statErr != nil || info.IsDir() || info.ModTime().UTC().Before(cutoff) {
				continue
			}
			seen[convID] = true
			tasks = append(tasks, telemetryFileTask{
				harness:         "antigravity",
				surface:         target.surface,
				sessionID:       convID,
				annotationTitle: readAntigravityAnnotationTitle(filepath.Join(annotationsDir, convID+".pbtxt")),
				filePath:        transcriptPath,
				modTime:         info.ModTime().UTC(),
				sizeBytes:       info.Size(),
			})
		}
	}
	return tasks
}

func shouldParseAntigravityTelemetryLine(line string) bool {
	return strings.Contains(line, `"PLANNER_RESPONSE"`) ||
		strings.Contains(line, `"USER_INPUT"`)
}

func (scanner *Scanner) collectAntigravityTelemetry(ctx context.Context, cutoff time.Time) []sessionTelemetryRecord {
	var records []sessionTelemetryRecord
	for _, task := range scanner.listAntigravityTelemetryTasks(cutoff) {
		if ctx.Err() != nil {
			break
		}
		if record, ok := parseAntigravityTelemetryFile(task.filePath, task.sessionID, task.surface, task.annotationTitle, task.modTime); ok {
			records = append(records, record)
		}
	}
	return records
}

func parseAntigravityTelemetryFile(
	filePath string,
	convID string,
	surface string,
	annotationTitle string,
	modTime time.Time,
) (sessionTelemetryRecord, bool) {
	file, err := os.Open(filePath)
	if err != nil {
		return sessionTelemetryRecord{}, false
	}
	defer file.Close()

	var (
		workspaceRoots  []string
		model           string
		firstUserPrompt string
		lastTime        time.Time
		inputTok        int64
		cacheReadTok    int64
		outputTok       int64
	)

	reader := bufio.NewReaderSize(file, 64*1024)
	for {
		rawLine, readErr := reader.ReadString('\n')
		trimmed := strings.TrimSpace(rawLine)
		if trimmed != "" && strings.HasPrefix(trimmed, "{") && shouldParseAntigravityTelemetryLine(trimmed) {
			var parsed antigravityLine
			if json.Unmarshal([]byte(trimmed), &parsed) == nil {
				if parsed.CreatedAt != "" {
					if ts, tsErr := time.Parse(time.RFC3339Nano, parsed.CreatedAt); tsErr == nil && ts.UTC().After(lastTime) {
						lastTime = ts.UTC()
					}
				}
				if parsed.Model != "" {
					model = parsed.Model
				}
				if parsed.Type == "PLANNER_RESPONSE" {
					inputTok += int64(parsed.InputTokens)
					cacheReadTok += int64(parsed.CacheReadTokens)
					outputTok += int64(parsed.OutputTokens)
				} else if parsed.Type == "USER_INPUT" && firstUserPrompt == "" {
					firstUserPrompt = extractAntigravityUserRequest(parsed.Content)
				}
				for _, rawURI := range fileURIRegex.FindAllString(parsed.Content, -1) {
					if decoded := decodeFileURI(rawURI); decoded != "" {
						if normalized := normalizeCandidateDir(decoded); normalized != "" {
							workspaceRoots = appendUniquePath(workspaceRoots, normalized)
						}
					}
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
			}
		}
		if readErr == io.EOF {
			break
		}
		if readErr != nil {
			return sessionTelemetryRecord{}, false
		}
	}

	if lastTime.IsZero() {
		lastTime = modTime
	}
	if inputTok+cacheReadTok+outputTok == 0 {
		return sessionTelemetryRecord{}, false
	}
	cwd := ""
	if len(workspaceRoots) > 0 {
		cwd = workspaceRoots[0]
	}
	title := strings.TrimSpace(annotationTitle)
	if title == "" {
		title = compactPromptTitle(firstUserPrompt)
	}
	if title == "" {
		title = shortSessionID(convID)
	}

	costUSD, savingsUSD := estimateTokenCostAndSavings("antigravity", model, inputTok, cacheReadTok, 0, outputTok)
	return sessionTelemetryRecord{
		harness:         "antigravity",
		surface:         surface,
		sessionID:       convID,
		title:           title,
		cwd:             cwd,
		workspaceRoots:  workspaceRoots,
		model:           model,
		inputTokens:     inputTok,
		cacheReadTokens: cacheReadTok,
		outputTokens:    outputTok,
		costUSD:         costUSD,
		cacheSavingsUSD: savingsUSD,
		lastActivityAt:  lastTime,
	}, true
}

func fallbackTelemetryRepoName(cwd string, userHomeDir string) string {
	trimmed := strings.TrimSpace(cwd)
	if trimmed == "" {
		return "external"
	}
	cleaned := filepath.Clean(filepath.FromSlash(trimmed))
	base := filepath.Base(cleaned)
	if base == "" || base == "." || base == string(filepath.Separator) || strings.HasSuffix(base, ":") {
		return "external"
	}
	if userHomeDir != "" && normalizePath(cleaned) == normalizePath(userHomeDir) {
		return "external"
	}
	tempDir := os.TempDir()
	if tempDir != "" && isSameOrNested(normalizePath(cleaned), normalizePath(tempDir)) {
		return "external"
	}
	return base
}
