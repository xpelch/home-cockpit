package server

import (
	"context"
	"crypto/rand"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"log/slog"
	"math"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/xpelch/home-cockpit/internal/actions"
	"github.com/xpelch/home-cockpit/internal/decisions"
	"github.com/xpelch/home-cockpit/internal/gitinfo"
	"github.com/xpelch/home-cockpit/internal/prstatus"
	"github.com/xpelch/home-cockpit/internal/radar"
	"github.com/xpelch/home-cockpit/internal/scanner"
	"github.com/xpelch/home-cockpit/internal/workspace"
)

const (
	tokenHeaderName = "X-Cockpit-Token"
	maxFileBytes    = 512 * 1024
)

// TicketView enriches a scanned Ticket with optional live PR status.
type TicketView struct {
	scanner.Ticket
	MatchedPR *prstatus.PullRequest `json:"matchedPr,omitempty"`
}

// WorktreeView enriches a git worktree with merged-PR detection and safe-remove eligibility.
type WorktreeView struct {
	gitinfo.WorktreeStatus
	MergedPR        *prstatus.PullRequest `json:"mergedPr,omitempty"`
	CanSafelyRemove bool                  `json:"canSafelyRemove"`
}

// RemoteBranchView represents a merged remote branch on origin eligible for deletion.
type RemoteBranchView struct {
	Branch   string                `json:"branch"`
	MergedPR *prstatus.PullRequest `json:"mergedPr,omitempty"`
}

// RepoView enriches RepoStatus with WorktreeView entries, merged remote branches, and open PR counts.
type RepoView struct {
	Name                 string                 `json:"name"`
	RawPath              string                 `json:"rawPath"`
	Path                 string                 `json:"path"`
	Remote               string                 `json:"remote"`
	Scope                string                 `json:"scope"`
	Missing              bool                   `json:"missing"`
	Branch               string                 `json:"branch"`
	DefaultBranch        string                 `json:"defaultBranch,omitempty"`
	Ahead                int                    `json:"ahead"`
	Behind               int                    `json:"behind"`
	DirtyCount           int                    `json:"dirtyCount"`
	DirtyFiles           []string               `json:"dirtyFiles,omitempty"`
	FileConflicts        []gitinfo.FileConflict `json:"fileConflicts,omitempty"`
	Worktrees            []WorktreeView         `json:"worktrees"`
	MergedRemoteBranches []RemoteBranchView     `json:"mergedRemoteBranches"`
	OpenPRs              int                    `json:"openPrs"`
	Error                string                 `json:"error,omitempty"`
}

// SnapshotResponse is returned by GET /api/snapshot.
type SnapshotResponse struct {
	Workspace  workspaceInfo              `json:"workspace"`
	Workspaces []workspace.WorkspaceEntry `json:"workspaces"`
	Handoffs   []scanner.Handoff          `json:"handoffs"`
	Tickets    []TicketView               `json:"tickets"`
	Decisions  []decisions.DecisionGroup  `json:"decisions"`
	Repos      []RepoView                 `json:"repos"`
	Notes      []scanner.Note             `json:"notes"`
	Archive    []scanner.ArchivedItem     `json:"archive"`
	PRNotice   string                     `json:"prNotice,omitempty"`
}

type workspaceInfo struct {
	Name        string `json:"name"`
	Root        string `json:"root"`
	GeneratedAt string `json:"generatedAt"`
}

type filePreviewResponse struct {
	Path      string `json:"path"`
	Content   string `json:"content"`
	Truncated bool   `json:"truncated"`
}

type fileDiffResponse struct {
	Path      string `json:"path"`
	File      string `json:"file"`
	Diff      string `json:"diff"`
	Truncated bool   `json:"truncated"`
}

type openEditorRequest struct {
	Path string `json:"path"`
}

type openTerminalRequest struct {
	Path           string `json:"path"`
	Harness        string `json:"harness,omitempty"`
	SessionID      string `json:"sessionId,omitempty"`
	PermissionMode string `json:"permissionMode,omitempty"`
}

type gitFetchRequest struct {
	RepoName string `json:"repoName"`
}

type spawnLaneRequest struct {
	RepoName       string `json:"repoName"`
	TicketKey      string `json:"ticketKey"`
	Branch         string `json:"branch,omitempty"`
	BaseBranch     string `json:"baseBranch,omitempty"`
	Harness        string `json:"harness,omitempty"`
	PermissionMode string `json:"permissionMode,omitempty"`
	Prompt         string `json:"prompt,omitempty"`
	CreateWorktree *bool  `json:"createWorktree,omitempty"`
	LaunchTerminal *bool  `json:"launchTerminal,omitempty"`
}

type archiveActionRequest struct {
	Kind string `json:"kind"`
	ID   string `json:"id"`
}

type removeWorktreeRequest struct {
	RepoName     string `json:"repoName"`
	WorktreePath string `json:"worktreePath"`
}

type switchWorkspaceRequest struct {
	Path string `json:"path"`
}

type compactSessionRequest struct {
	Harness   string `json:"harness"`
	Surface   string `json:"surface,omitempty"`
	SessionID string `json:"sessionId"`
	Path      string `json:"path,omitempty"`
}

type steerSessionRequest struct {
	Harness        string `json:"harness"`
	Surface        string `json:"surface,omitempty"`
	SessionID      string `json:"sessionId"`
	Path           string `json:"path,omitempty"`
	Prompt         string `json:"prompt"`
	PermissionMode string `json:"permissionMode,omitempty"`
}

type autoCompactRequest struct {
	Harness       string `json:"harness"`
	Percent       int    `json:"percent"`
	ContextWindow int    `json:"contextWindow,omitempty"`
	Model         string `json:"model,omitempty"`
}

type sweepItemRequest struct {
	Kind         string `json:"kind"`
	ID           string `json:"id"`
	RepoName     string `json:"repoName,omitempty"`
	DeleteRemote bool   `json:"deleteRemote,omitempty"`
	Harness      string `json:"harness,omitempty"`
	Mode         string `json:"mode,omitempty"`
}

type sweepSessionsResponse struct {
	Sessions   []radar.SweepableSession `json:"sessions"`
	TotalBytes int64                    `json:"totalBytes"`
	StaleDays  int                      `json:"staleDays"`
}

type sweepRequest struct {
	Items []sweepItemRequest `json:"items"`
}

type sweepFailure struct {
	ID    string `json:"id"`
	Error string `json:"error"`
}

type saveNoteRequest struct {
	Filename string `json:"filename"`
	Content  string `json:"content"`
}

type saveNoteResponse struct {
	Path string `json:"path"`
}

type sweepResponse struct {
	Succeeded []string       `json:"succeeded"`
	Failed    []sweepFailure `json:"failed"`
}

type errorResponse struct {
	Error string `json:"error"`
}

// Options configures the HTTP server dependencies.
type Options struct {
	HomeRoot       string
	Config         workspace.Config
	RegistryPath   string
	Inspector      *gitinfo.Inspector
	PRFetcher      *prstatus.Fetcher
	Radar          *radar.Scanner
	Runner         gitinfo.CommandRunner
	PickFolderFn   func(ctx context.Context, initialDir string) (string, bool, error)
	StaticFS       fs.FS
	Logger         *slog.Logger
	Token          string
	StreamInterval time.Duration
}

type telemetryCacheKey struct {
	homeRoot string
	days     int
}

type telemetryCacheEntry struct {
	snapshot  radar.TelemetrySnapshot
	fetchedAt time.Time
}

// Server serves the JSON API and embedded SPA over loopback HTTP.
type Server struct {
	mu                 sync.RWMutex
	pickerMu           sync.Mutex
	pickerCancel       context.CancelFunc
	pickerRunID        uint64
	autoCompactMu      sync.Mutex
	autoCompactedTurns map[string]string
	compactErrors      map[string]string
	steerMu            sync.Mutex
	steerStates        map[string]radar.SteerState
	telemetryMu        sync.Mutex
	telemetryCache     map[telemetryCacheKey]telemetryCacheEntry
	homeRoot           string
	config             workspace.Config
	registryPath       string
	lastWorktreePaths  []string

	inspector      *gitinfo.Inspector
	prFetcher      *prstatus.Fetcher
	radar          *radar.Scanner
	runner         gitinfo.CommandRunner
	pickFolderFn   func(ctx context.Context, initialDir string) (string, bool, error)
	staticFS       fs.FS
	logger         *slog.Logger
	token          string
	streamInterval time.Duration
	mux            *http.ServeMux
}

// New builds a configured Server with a random per-session CSRF token if Options.Token is empty.
func New(options Options) (*Server, error) {
	token := options.Token
	if token == "" {
		generated, err := generateRandomToken()
		if err != nil {
			return nil, fmt.Errorf("generate session token: %w", err)
		}
		token = generated
	}

	logger := options.Logger
	if logger == nil {
		logger = slog.New(slog.NewTextHandler(io.Discard, nil))
	}

	radarScanner := options.Radar
	if radarScanner == nil {
		radarScanner = radar.NewScannerWithHome("", 0, nil)
	}

	streamInterval := options.StreamInterval
	if streamInterval <= 0 {
		streamInterval = 1500 * time.Millisecond
	}

	srv := &Server{
		homeRoot:           options.HomeRoot,
		config:             options.Config,
		registryPath:       options.RegistryPath,
		autoCompactedTurns: make(map[string]string),
		compactErrors:      make(map[string]string),
		steerStates:        make(map[string]radar.SteerState),
		telemetryCache:     make(map[telemetryCacheKey]telemetryCacheEntry),
		inspector:          options.Inspector,
		prFetcher:          options.PRFetcher,
		radar:              radarScanner,
		runner:             options.Runner,
		pickFolderFn:       options.PickFolderFn,
		staticFS:           options.StaticFS,
		logger:             logger,
		token:              token,
		streamInterval:     streamInterval,
		mux:                http.NewServeMux(),
	}
	srv.registerRoutes()
	return srv, nil
}

// ServeHTTP delegates to the internal ServeMux.
func (srv *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	srv.mux.ServeHTTP(w, r)
}

// Token returns the active session token (used in tests).
func (srv *Server) Token() string {
	return srv.token
}

func (srv *Server) activeWorkspace() (string, workspace.Config) {
	srv.mu.RLock()
	defer srv.mu.RUnlock()
	return srv.homeRoot, srv.config
}

func (srv *Server) registerRoutes() {
	srv.mux.HandleFunc("GET /api/snapshot", srv.handleSnapshot)
	srv.mux.HandleFunc("GET /api/radar", srv.handleRadar)
	srv.mux.HandleFunc("GET /api/radar/timeline", srv.handleRadarTimeline)
	srv.mux.HandleFunc("GET /api/radar/telemetry", srv.handleRadarTelemetry)
	srv.mux.HandleFunc("GET /api/events", srv.handleEvents)
	srv.mux.HandleFunc("GET /api/sweep/sessions", srv.handleSweepSessions)
	srv.mux.HandleFunc("GET /api/git/inspect", srv.handleGitInspect)
	srv.mux.HandleFunc("GET /api/pr/details", srv.handlePRDetails)
	srv.mux.HandleFunc("GET /api/file", srv.handleFilePreview)
	srv.mux.HandleFunc("POST /api/actions/open-editor", srv.handleOpenEditor)
	srv.mux.HandleFunc("POST /api/actions/open-terminal", srv.handleOpenTerminal)
	srv.mux.HandleFunc("POST /api/actions/compact-session", srv.handleCompactSession)
	srv.mux.HandleFunc("POST /api/actions/steer-session", srv.handleSteerSession)
	srv.mux.HandleFunc("POST /api/actions/auto-compact", srv.handleAutoCompact)
	srv.mux.HandleFunc("POST /api/actions/git-fetch", srv.handleGitFetch)
	srv.mux.HandleFunc("POST /api/actions/spawn-lane", srv.handleSpawnLane)
	srv.mux.HandleFunc("POST /api/actions/archive", srv.handleArchive)
	srv.mux.HandleFunc("POST /api/actions/restore", srv.handleRestore)
	srv.mux.HandleFunc("POST /api/actions/remove-worktree", srv.handleRemoveWorktree)
	srv.mux.HandleFunc("POST /api/actions/sweep", srv.handleSweep)
	srv.mux.HandleFunc("POST /api/actions/decide", srv.handleDecide)
	srv.mux.HandleFunc("POST /api/actions/save-note", srv.handleSaveNote)
	srv.mux.HandleFunc("POST /api/workspace/switch", srv.handleWorkspaceSwitch)
	srv.mux.HandleFunc("POST /api/workspace/pick", srv.handleWorkspacePick)
	srv.mux.HandleFunc("GET /", srv.handleStatic)
}

func (srv *Server) handleSnapshot(w http.ResponseWriter, r *http.Request) {
	now := time.Now().UTC()
	homeRoot, config := srv.activeWorkspace()
	if refreshedCfg, err := workspace.LoadConfig(homeRoot); err == nil {
		config = refreshedCfg
		srv.mu.Lock()
		if srv.homeRoot == homeRoot {
			srv.config = refreshedCfg
		}
		srv.mu.Unlock()
	}

	repos, err := workspace.ParseRepositories(homeRoot, config)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, fmt.Sprintf("parse repositories: %v", err))
		return
	}

	tickets, err := scanner.ScanTickets(homeRoot, config, repos, now)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, fmt.Sprintf("scan tickets: %v", err))
		return
	}

	handoffs, err := scanner.ScanHandoffs(homeRoot, config, now)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, fmt.Sprintf("scan handoffs: %v", err))
		return
	}

	decisionGroups, err := decisions.CollectDecisionGroups(homeRoot, config, handoffs, tickets)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, fmt.Sprintf("collect decisions: %v", err))
		return
	}

	notes, err := scanner.ScanNotes(homeRoot, config)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, fmt.Sprintf("scan notes: %v", err))
		return
	}

	archived, err := scanner.ScanArchive(homeRoot, config)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, fmt.Sprintf("scan archive: %v", err))
		return
	}

	repoStatuses := srv.inspector.InspectAll(r.Context(), repos)

	forceRefresh := r.URL.Query().Get("refresh") == "1"
	prResult := srv.prFetcher.FetchAll(r.Context(), repos, forceRefresh)

	worktreePaths := make([]string, 0)
	repoViews := make([]RepoView, 0, len(repoStatuses))
	for _, repoStatus := range repoStatuses {
		repoPRs := prResult.ByRepo[repoStatus.Name]
		openPRCount := 0
		for _, prItem := range repoPRs {
			if strings.EqualFold(prItem.State, "OPEN") {
				openPRCount++
			}
		}

		wtViews := make([]WorktreeView, 0, len(repoStatus.Worktrees))
		for _, worktree := range repoStatus.Worktrees {
			worktreePaths = append(worktreePaths, worktree.Path)
			mergedPR := prstatus.MatchWorktreeMergedPR(worktree.Branch, repoPRs)
			canRemove := worktree.IsClean && !worktree.IsDetached && (worktree.IsMerged || mergedPR != nil)
			wtViews = append(wtViews, WorktreeView{
				WorktreeStatus:  worktree,
				MergedPR:        mergedPR,
				CanSafelyRemove: canRemove,
			})
		}

		mergedRemoteBranches := buildMergedRemoteBranchViews(repoStatus, repoPRs)

		repoViews = append(repoViews, RepoView{
			Name:                 repoStatus.Name,
			RawPath:              repoStatus.RawPath,
			Path:                 repoStatus.Path,
			Remote:               repoStatus.Remote,
			Scope:                repoStatus.Scope,
			Missing:              repoStatus.Missing,
			Branch:               repoStatus.Branch,
			DefaultBranch:        repoStatus.DefaultBranch,
			Ahead:                repoStatus.Ahead,
			Behind:               repoStatus.Behind,
			DirtyCount:           repoStatus.DirtyCount,
			DirtyFiles:           repoStatus.DirtyFiles,
			FileConflicts:        gitinfo.DetectFileConflicts(repoStatus),
			Worktrees:            wtViews,
			MergedRemoteBranches: mergedRemoteBranches,
			OpenPRs:              openPRCount,
			Error:                repoStatus.Error,
		})
	}

	srv.mu.Lock()
	if srv.homeRoot == homeRoot {
		srv.lastWorktreePaths = worktreePaths
	}
	srv.mu.Unlock()

	ticketViews := make([]TicketView, 0, len(tickets))
	for _, ticket := range tickets {
		matched := prstatus.MatchTicketPR(ticket, prResult.ByRepo[ticket.Repo])
		ticketViews = append(ticketViews, TicketView{
			Ticket:    ticket,
			MatchedPR: matched,
		})
	}

	reg, _ := workspace.LoadRegistry(srv.registryPath)
	siblings := workspace.DiscoverSiblingWorkspaces(homeRoot)
	choices := workspace.MergeWorkspaceChoices(
		workspace.WorkspaceEntry{Name: config.Name, Root: homeRoot},
		reg,
		siblings,
	)

	writeJSON(w, http.StatusOK, SnapshotResponse{
		Workspace: workspaceInfo{
			Name:        config.Name,
			Root:        homeRoot,
			GeneratedAt: now.Format(time.RFC3339),
		},
		Workspaces: choices,
		Handoffs:   handoffs,
		Tickets:    ticketViews,
		Decisions:  decisionGroups,
		Repos:      repoViews,
		Notes:      notes,
		Archive:    archived,
		PRNotice:   prResult.Notice,
	})
}

func (srv *Server) handleRadar(w http.ResponseWriter, r *http.Request) {
	radarSnapshot := srv.buildRadarSnapshot(r.Context())
	writeJSON(w, http.StatusOK, radarSnapshot)
}

func (srv *Server) buildRadarSnapshot(ctx context.Context) radar.RadarSnapshot {
	srv.mu.RLock()
	homeRoot := srv.homeRoot
	config := srv.config
	worktreePaths := append([]string(nil), srv.lastWorktreePaths...)
	srv.mu.RUnlock()

	repos, _ := workspace.ParseRepositories(homeRoot, config)
	radarSnapshot := srv.radar.Scan(ctx, homeRoot, repos, worktreePaths)
	antigravityPct := actions.LoadAntigravityAutoCompactPct(srv.autoCompactConfigPath())
	compactErrors := srv.snapshotCompactErrors()
	steerStates := srv.snapshotSteerStates()

	for index := range radarSnapshot.Sessions {
		session := &radarSnapshot.Sessions[index]
		if steerState, ok := steerStates[session.SessionID]; ok {
			stateCopy := steerState
			session.LastSteer = &stateCopy
		}
		if session.Harness == "antigravity" && antigravityPct > 0 && session.ContextWindow > 0 {
			session.CompactionLimit = (session.ContextWindow * antigravityPct) / 100
		}
		if session.CompactionLimit > 0 && session.ContextWindow > 0 {
			pct := int(math.Round(float64(session.CompactionLimit) * 100 / float64(session.ContextWindow)))
			if pct < 1 {
				pct = 1
			} else if pct > 100 {
				pct = 100
			}
			session.AutoCompactPct = pct
		}
		if errMsg := compactErrors[session.SessionID]; errMsg != "" {
			session.CompactError = errMsg
		}

		if antigravityPct > 0 &&
			session.Harness == "antigravity" &&
			session.Surface == "cli" &&
			session.BelongsToWorkspace &&
			session.ActivityPhase == "waiting-input" &&
			session.CompactionLimit > 0 &&
			session.ContextTokens >= session.CompactionLimit &&
			srv.claimAntigravityAutoCompact(session.SessionID, session.LastActivityAt) {
			targetSession := *session
			go srv.runAntigravityAutoCompact(targetSession)
		}
	}

	return radarSnapshot
}

func (srv *Server) handleRadarTimeline(w http.ResponseWriter, r *http.Request) {
	harness := strings.TrimSpace(r.URL.Query().Get("harness"))
	sessionID := strings.TrimSpace(r.URL.Query().Get("sessionId"))
	if harness == "" || sessionID == "" {
		writeJSONError(w, http.StatusBadRequest, "harness and sessionId are required")
		return
	}

	limit := 0
	if rawLimit := strings.TrimSpace(r.URL.Query().Get("limit")); rawLimit != "" {
		parsedLimit, err := strconv.Atoi(rawLimit)
		if err != nil || parsedLimit <= 0 {
			writeJSONError(w, http.StatusBadRequest, "limit must be a positive integer")
			return
		}
		limit = parsedLimit
	}

	timeline, err := srv.radar.ReadSessionTimeline(harness, sessionID, limit)
	if err != nil {
		if errors.Is(err, radar.ErrSessionNotFound) {
			writeJSONError(w, http.StatusNotFound, err.Error())
			return
		}
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	writeJSON(w, http.StatusOK, timeline)
}

const telemetryCacheTTL = 30 * time.Second

func (srv *Server) handleRadarTelemetry(w http.ResponseWriter, r *http.Request) {
	days := 7
	if rawDays := strings.TrimSpace(r.URL.Query().Get("days")); rawDays != "" {
		parsedDays, err := strconv.Atoi(rawDays)
		if err != nil || parsedDays <= 0 || parsedDays > 30 {
			writeJSONError(w, http.StatusBadRequest, "days must be between 1 and 30")
			return
		}
		days = parsedDays
	}
	forceRefresh := r.URL.Query().Get("refresh") == "1"

	srv.mu.RLock()
	homeRoot := srv.homeRoot
	config := srv.config
	worktreePaths := append([]string(nil), srv.lastWorktreePaths...)
	srv.mu.RUnlock()

	cacheKey := telemetryCacheKey{homeRoot: homeRoot, days: days}
	if !forceRefresh {
		srv.telemetryMu.Lock()
		cached, found := srv.telemetryCache[cacheKey]
		srv.telemetryMu.Unlock()
		if found && time.Since(cached.fetchedAt) < telemetryCacheTTL {
			writeJSON(w, http.StatusOK, cached.snapshot)
			return
		}
	}

	repos, _ := workspace.ParseRepositories(homeRoot, config)
	telemetry := srv.radar.ComputeTelemetry(r.Context(), homeRoot, repos, worktreePaths, days)

	srv.telemetryMu.Lock()
	srv.telemetryCache[cacheKey] = telemetryCacheEntry{
		snapshot:  telemetry,
		fetchedAt: time.Now(),
	}
	srv.telemetryMu.Unlock()

	writeJSON(w, http.StatusOK, telemetry)
}

// WarmTelemetryAsync pre-populates session cost metrics in the background on startup without blocking HTTP readiness.
func (srv *Server) WarmTelemetryAsync(ctx context.Context) {
	go func() {
		warmCtx, cancel := context.WithTimeout(ctx, 30*time.Second)
		defer cancel()

		homeRoot, config := srv.activeWorkspace()
		srv.mu.RLock()
		worktreePaths := append([]string(nil), srv.lastWorktreePaths...)
		srv.mu.RUnlock()

		repos, _ := workspace.ParseRepositories(homeRoot, config)
		telemetry := srv.radar.ComputeTelemetry(warmCtx, homeRoot, repos, worktreePaths, 7)

		cacheKey := telemetryCacheKey{homeRoot: homeRoot, days: 7}
		srv.telemetryMu.Lock()
		srv.telemetryCache[cacheKey] = telemetryCacheEntry{
			snapshot:  telemetry,
			fetchedAt: time.Now(),
		}
		srv.telemetryMu.Unlock()
	}()
}

func (srv *Server) handleEvents(w http.ResponseWriter, r *http.Request) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		writeJSONError(w, http.StatusInternalServerError, "streaming unsupported")
		return
	}

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")

	_ = http.NewResponseController(w).SetWriteDeadline(time.Time{})

	initialSnapshot := srv.buildRadarSnapshot(r.Context())
	lastSignature := radarSnapshotSignature(initialSnapshot)
	if err := writeSSEEvent(w, flusher, "radar", initialSnapshot); err != nil {
		return
	}

	pollTicker := time.NewTicker(srv.streamInterval)
	defer pollTicker.Stop()
	pingTicker := time.NewTicker(25 * time.Second)
	defer pingTicker.Stop()

	for {
		select {
		case <-r.Context().Done():
			return
		case <-pingTicker.C:
			if _, err := io.WriteString(w, ": ping\n\n"); err != nil {
				return
			}
			flusher.Flush()
		case <-pollTicker.C:
			snapshot := srv.buildRadarSnapshot(r.Context())
			signature := radarSnapshotSignature(snapshot)
			if signature == lastSignature {
				continue
			}
			lastSignature = signature
			if err := writeSSEEvent(w, flusher, "radar", snapshot); err != nil {
				return
			}
		}
	}
}

func writeSSEEvent(w http.ResponseWriter, flusher http.Flusher, eventName string, payload any) error {
	encoded, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	if _, err := fmt.Fprintf(w, "event: %s\ndata: %s\n\n", eventName, encoded); err != nil {
		return err
	}
	flusher.Flush()
	return nil
}

func radarSnapshotSignature(snapshot radar.RadarSnapshot) string {
	var builder strings.Builder
	for index, session := range snapshot.Sessions {
		if index > 0 {
			builder.WriteByte('\n')
		}
		steerSig := ""
		if session.LastSteer != nil {
			finishedSig := ""
			if session.LastSteer.FinishedAt != nil {
				finishedSig = session.LastSteer.FinishedAt.UTC().Format(time.RFC3339Nano)
			}
			steerSig = session.LastSteer.Status + ":" + session.LastSteer.StartedAt.UTC().Format(time.RFC3339Nano) + ":" + finishedSig
		}
		fmt.Fprintf(
			&builder,
			"%s|%s|%s|%s|%s|%d|%d|%d|%s|%s|%s",
			session.SessionID,
			session.Surface,
			session.State,
			session.ActivityPhase,
			session.ActiveTool,
			session.ContextTokens,
			session.CompactionLimit,
			int(math.Round(session.EstimatedCostUSD*100)),
			session.CompactError,
			session.LastActivityAt.UTC().Format(time.RFC3339Nano),
			steerSig,
		)
	}
	return builder.String()
}

func truncateSteerText(raw string, maxRunes int) string {
	trimmed := strings.TrimSpace(raw)
	if trimmed == "" || maxRunes <= 0 {
		return ""
	}
	runes := []rune(trimmed)
	if len(runes) <= maxRunes {
		return trimmed
	}
	return string(runes[:maxRunes-3]) + "..."
}

func (srv *Server) snapshotSteerStates() map[string]radar.SteerState {
	srv.steerMu.Lock()
	defer srv.steerMu.Unlock()
	copied := make(map[string]radar.SteerState, len(srv.steerStates))
	for sessionID, state := range srv.steerStates {
		copied[sessionID] = state
	}
	return copied
}

func (srv *Server) setSteerState(sessionID string, state radar.SteerState) {
	srv.steerMu.Lock()
	defer srv.steerMu.Unlock()
	if srv.steerStates == nil {
		srv.steerStates = make(map[string]radar.SteerState)
	}
	srv.steerStates[sessionID] = state
}

func (srv *Server) snapshotCompactErrors() map[string]string {
	srv.autoCompactMu.Lock()
	defer srv.autoCompactMu.Unlock()
	copied := make(map[string]string, len(srv.compactErrors))
	for sessionID, errMessage := range srv.compactErrors {
		copied[sessionID] = errMessage
	}
	return copied
}

func (srv *Server) setCompactError(sessionID string, errMessage string) {
	srv.autoCompactMu.Lock()
	defer srv.autoCompactMu.Unlock()
	if srv.compactErrors == nil {
		srv.compactErrors = make(map[string]string)
	}
	if errMessage == "" {
		delete(srv.compactErrors, sessionID)
		return
	}
	srv.compactErrors[sessionID] = errMessage
}

func (srv *Server) autoCompactConfigPath() string {
	if strings.TrimSpace(srv.registryPath) != "" {
		return filepath.Join(filepath.Dir(srv.registryPath), "autocompact.json")
	}
	homeDir := strings.TrimSpace(srv.radar.UserHomeDir())
	if homeDir == "" {
		return ""
	}
	return filepath.Join(homeDir, ".config", "home-cockpit", "autocompact.json")
}

func (srv *Server) claimAntigravityAutoCompact(sessionID string, lastActivityAt time.Time) bool {
	turnKey := lastActivityAt.UTC().Format(time.RFC3339Nano)
	srv.autoCompactMu.Lock()
	defer srv.autoCompactMu.Unlock()
	if srv.autoCompactedTurns == nil {
		srv.autoCompactedTurns = make(map[string]string)
	}
	if srv.autoCompactedTurns[sessionID] == turnKey {
		return false
	}
	srv.autoCompactedTurns[sessionID] = turnKey
	return true
}

func (srv *Server) runAntigravityAutoCompact(session radar.AgentSession) {
	workingDir := strings.TrimSpace(session.CWD)
	if workingDir == "" {
		homeRoot, _ := srv.activeWorkspace()
		workingDir = homeRoot
	}
	output, err := actions.CompactSession(context.Background(), srv.runner, "antigravity", session.SessionID, workingDir)
	if err != nil {
		srv.setCompactError(session.SessionID, err.Error())
		srv.logger.Warn("antigravity auto-compact failed", "sessionId", session.SessionID, "error", err)
		return
	}
	srv.setCompactError(session.SessionID, "")
	srv.logger.Info("antigravity auto-compact triggered", "sessionId", session.SessionID, "output", output)
}

func (srv *Server) handleSweepSessions(w http.ResponseWriter, r *http.Request) {
	srv.mu.RLock()
	homeRoot := srv.homeRoot
	config := srv.config
	worktreePaths := append([]string(nil), srv.lastWorktreePaths...)
	srv.mu.RUnlock()

	staleDays := config.StaleDays.Session
	if staleDays <= 0 {
		staleDays = 3
	}

	repos, _ := workspace.ParseRepositories(homeRoot, config)
	sessions := srv.radar.ScanSweepableSessions(r.Context(), homeRoot, repos, worktreePaths, staleDays)
	var totalBytes int64
	for _, session := range sessions {
		totalBytes += session.SizeBytes
	}

	writeJSON(w, http.StatusOK, sweepSessionsResponse{
		Sessions:   sessions,
		TotalBytes: totalBytes,
		StaleDays:  staleDays,
	})
}

func buildMergedRemoteBranchViews(repoStatus gitinfo.RepoStatus, repoPRs []prstatus.PullRequest) []RemoteBranchView {
	mergedSet := make(map[string]*prstatus.PullRequest)

	for _, branch := range repoStatus.MergedRemoteBranches {
		if !actions.IsProtectedBranch(branch, repoStatus.DefaultBranch) {
			mergedSet[branch] = prstatus.MatchWorktreeMergedPR(branch, repoPRs)
		}
	}

	for _, branch := range repoStatus.RemoteBranches {
		if actions.IsProtectedBranch(branch, repoStatus.DefaultBranch) {
			continue
		}
		if mergedPR := prstatus.MatchWorktreeMergedPR(branch, repoPRs); mergedPR != nil {
			mergedSet[branch] = mergedPR
		}
	}

	views := make([]RemoteBranchView, 0, len(mergedSet))
	for branch, mergedPR := range mergedSet {
		views = append(views, RemoteBranchView{
			Branch:   branch,
			MergedPR: mergedPR,
		})
	}
	return views
}

func (srv *Server) handleFilePreview(w http.ResponseWriter, r *http.Request) {
	homeRoot, _ := srv.activeWorkspace()
	requested := strings.TrimSpace(r.URL.Query().Get("path"))
	if requested == "" {
		writeJSONError(w, http.StatusBadRequest, "missing path query parameter")
		return
	}

	candidate := requested
	if !filepath.IsAbs(filepath.FromSlash(candidate)) {
		candidate = filepath.Join(homeRoot, filepath.FromSlash(requested))
	}

	resolved, err := actions.ResolveWithinAllowedRoots(candidate, []string{homeRoot})
	if err != nil {
		writeJSONError(w, http.StatusForbidden, "path is outside the active home-repo")
		return
	}

	fileHandle, err := os.Open(resolved)
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			writeJSONError(w, http.StatusNotFound, "file not found")
			return
		}
		writeJSONError(w, http.StatusInternalServerError, "unable to read file")
		return
	}
	defer fileHandle.Close()

	limited := io.LimitReader(fileHandle, maxFileBytes+1)
	rawBytes, err := io.ReadAll(limited)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "unable to read file content")
		return
	}

	truncated := len(rawBytes) > maxFileBytes
	if truncated {
		rawBytes = rawBytes[:maxFileBytes]
	}

	relPath, relErr := filepath.Rel(homeRoot, resolved)
	displayPath := requested
	if relErr == nil {
		displayPath = filepath.ToSlash(relPath)
	}

	writeJSON(w, http.StatusOK, filePreviewResponse{
		Path:      displayPath,
		Content:   string(rawBytes),
		Truncated: truncated,
	})
}

func (srv *Server) resolveAllowedRoots(ctx context.Context, homeRoot string, config workspace.Config) ([]string, error) {
	repos, err := workspace.ParseRepositories(homeRoot, config)
	if err != nil {
		return nil, err
	}

	roots := []string{homeRoot}
	for _, repo := range repos {
		roots = append(roots, repo.ResolvedPath)
	}

	srv.mu.RLock()
	cachedWorktrees := append([]string(nil), srv.lastWorktreePaths...)
	srv.mu.RUnlock()

	if len(cachedWorktrees) > 0 {
		roots = append(roots, cachedWorktrees...)
		return roots, nil
	}

	repoStatuses := srv.inspector.InspectAll(ctx, repos)
	worktreePaths := make([]string, 0)
	for _, repoStatus := range repoStatuses {
		for _, worktree := range repoStatus.Worktrees {
			worktreePaths = append(worktreePaths, worktree.Path)
			roots = append(roots, worktree.Path)
		}
	}
	srv.mu.Lock()
	if srv.homeRoot == homeRoot {
		srv.lastWorktreePaths = worktreePaths
	}
	srv.mu.Unlock()
	return roots, nil
}

func (srv *Server) handleGitInspect(w http.ResponseWriter, r *http.Request) {
	homeRoot, config := srv.activeWorkspace()
	requested := strings.TrimSpace(r.URL.Query().Get("path"))
	if requested == "" {
		writeJSONError(w, http.StatusBadRequest, "missing path query parameter")
		return
	}

	allowedRoots, err := srv.resolveAllowedRoots(r.Context(), homeRoot, config)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "unable to resolve workspace roots")
		return
	}

	candidate := requested
	if !filepath.IsAbs(filepath.FromSlash(candidate)) {
		candidate = filepath.Join(homeRoot, filepath.FromSlash(candidate))
	}
	resolved, err := actions.ResolveWithinAllowedRoots(candidate, allowedRoots)
	if err != nil {
		writeJSONError(w, http.StatusForbidden, "path is outside allowed workspace roots")
		return
	}

	fileParam := strings.TrimSpace(r.URL.Query().Get("file"))
	commitParam := strings.TrimSpace(r.URL.Query().Get("commit"))
	if commitParam != "" {
		commitDetails, err := srv.inspector.InspectCommit(r.Context(), resolved, commitParam, fileParam)
		if err != nil {
			writeJSONError(w, http.StatusBadRequest, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, commitDetails)
		return
	}

	if fileParam != "" {
		diffText, truncated, err := srv.inspector.InspectFileDiff(r.Context(), resolved, fileParam)
		if err != nil {
			writeJSONError(w, http.StatusBadRequest, err.Error())
			return
		}
		writeJSON(w, http.StatusOK, fileDiffResponse{
			Path:      resolved,
			File:      filepath.ToSlash(fileParam),
			Diff:      diffText,
			Truncated: truncated,
		})
		return
	}

	baseParam := strings.TrimSpace(r.URL.Query().Get("base"))
	inspection, err := srv.inspector.InspectWorkingTree(r.Context(), resolved, baseParam)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, inspection)
}

func (srv *Server) handlePRDetails(w http.ResponseWriter, r *http.Request) {
	homeRoot, config := srv.activeWorkspace()
	repoName := strings.TrimSpace(r.URL.Query().Get("repo"))
	rawNumber := strings.TrimSpace(r.URL.Query().Get("number"))
	prNumber, convErr := strconv.Atoi(rawNumber)
	if repoName == "" || convErr != nil || prNumber <= 0 {
		writeJSONError(w, http.StatusBadRequest, "valid repo and positive number query parameters are required")
		return
	}

	repos, err := workspace.ParseRepositories(homeRoot, config)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, fmt.Sprintf("parse repositories: %v", err))
		return
	}

	var targetRepo *workspace.RepoMapping
	for index := range repos {
		if repos[index].Name == repoName {
			targetRepo = &repos[index]
			break
		}
	}
	if targetRepo == nil {
		writeJSONError(w, http.StatusNotFound, fmt.Sprintf("unknown repository %q", repoName))
		return
	}

	details, err := srv.prFetcher.FetchPRDetails(r.Context(), *targetRepo, prNumber)
	if err != nil {
		writeJSONError(w, http.StatusBadGateway, err.Error())
		return
	}
	writeJSON(w, http.StatusOK, details)
}

func (srv *Server) handleOpenEditor(w http.ResponseWriter, r *http.Request) {
	if !srv.isAuthorizedMutation(r) {
		writeJSONError(w, http.StatusForbidden, "invalid session token or origin")
		return
	}

	homeRoot, config := srv.activeWorkspace()

	var payload openEditorRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, 16*1024)).Decode(&payload); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid JSON payload")
		return
	}
	if strings.TrimSpace(payload.Path) == "" {
		writeJSONError(w, http.StatusBadRequest, "path is required")
		return
	}

	repos, err := workspace.ParseRepositories(homeRoot, config)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "unable to resolve workspace roots")
		return
	}
	allowedRoots := []string{homeRoot}
	for _, repo := range repos {
		allowedRoots = append(allowedRoots, repo.ResolvedPath)
	}
	repoStatuses := srv.inspector.InspectAll(r.Context(), repos)
	for _, repoStatus := range repoStatuses {
		for _, worktree := range repoStatus.Worktrees {
			allowedRoots = append(allowedRoots, worktree.Path)
		}
	}

	target := payload.Path
	if !filepath.IsAbs(filepath.FromSlash(target)) {
		target = filepath.Join(homeRoot, filepath.FromSlash(target))
	}

	resolved, err := actions.ResolveWithinAllowedRoots(target, allowedRoots)
	if err != nil {
		writeJSONError(w, http.StatusForbidden, "path is outside allowed workspace roots")
		return
	}

	if err := actions.OpenInEditor(r.Context(), srv.runner, config.Editor, resolved); err != nil {
		srv.logger.Warn("open editor failed", "path", resolved, "error", err)
		writeJSONError(w, http.StatusInternalServerError, "failed to launch editor")
		return
	}

	writeJSON(w, http.StatusOK, map[string]string{"opened": resolved})
}

func (srv *Server) handleOpenTerminal(w http.ResponseWriter, r *http.Request) {
	if !srv.isAuthorizedMutation(r) {
		writeJSONError(w, http.StatusForbidden, "invalid session token or origin")
		return
	}

	homeRoot, config := srv.activeWorkspace()

	var payload openTerminalRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, 16*1024)).Decode(&payload); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid JSON payload")
		return
	}
	if strings.TrimSpace(payload.Path) == "" {
		writeJSONError(w, http.StatusBadRequest, "path is required")
		return
	}

	allowedRoots, err := srv.resolveAllowedRoots(r.Context(), homeRoot, config)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, "unable to resolve workspace roots")
		return
	}

	target := payload.Path
	if !filepath.IsAbs(filepath.FromSlash(target)) {
		target = filepath.Join(homeRoot, filepath.FromSlash(target))
	}
	resolved, err := actions.ResolveWithinAllowedRoots(target, allowedRoots)
	if err != nil {
		writeJSONError(w, http.StatusForbidden, "path is outside allowed workspace roots")
		return
	}

	if err := actions.OpenInTerminal(r.Context(), srv.runner, resolved, payload.Harness, payload.SessionID, payload.PermissionMode); err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	writeJSON(w, http.StatusOK, map[string]string{"opened": resolved})
}

func (srv *Server) handleCompactSession(w http.ResponseWriter, r *http.Request) {
	if !srv.isAuthorizedMutation(r) {
		writeJSONError(w, http.StatusForbidden, "invalid session token or origin")
		return
	}

	homeRoot, config := srv.activeWorkspace()

	var payload compactSessionRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, 16*1024)).Decode(&payload); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid JSON payload")
		return
	}

	if strings.TrimSpace(payload.Harness) == "antigravity" && strings.TrimSpace(payload.Surface) == "app" {
		writeJSONError(w, http.StatusBadRequest, "Antigravity App sessions must be compacted inside the app with /compact")
		return
	}

	workingDir := homeRoot
	if strings.TrimSpace(payload.Path) != "" {
		allowedRoots, err := srv.resolveAllowedRoots(r.Context(), homeRoot, config)
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, "unable to resolve workspace roots")
			return
		}
		target := payload.Path
		if !filepath.IsAbs(filepath.FromSlash(target)) {
			target = filepath.Join(homeRoot, filepath.FromSlash(target))
		}
		resolved, err := actions.ResolveWithinAllowedRoots(target, allowedRoots)
		if err != nil {
			writeJSONError(w, http.StatusForbidden, "path is outside allowed workspace roots")
			return
		}
		workingDir = resolved
	}

	output, err := actions.CompactSession(r.Context(), srv.runner, payload.Harness, payload.SessionID, workingDir)
	if err != nil {
		srv.setCompactError(payload.SessionID, err.Error())
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	srv.setCompactError(payload.SessionID, "")

	writeJSON(w, http.StatusOK, map[string]any{
		"compacted": true,
		"sessionId": payload.SessionID,
		"output":    output,
	})
}

func (srv *Server) handleSteerSession(w http.ResponseWriter, r *http.Request) {
	if !srv.isAuthorizedMutation(r) {
		writeJSONError(w, http.StatusForbidden, "invalid session token or origin")
		return
	}

	homeRoot, config := srv.activeWorkspace()

	var payload steerSessionRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, 32*1024)).Decode(&payload); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid JSON payload")
		return
	}

	if strings.TrimSpace(payload.Harness) == "antigravity" && strings.TrimSpace(payload.Surface) == "app" {
		writeJSONError(w, http.StatusBadRequest, "Antigravity App desktop sessions must receive follow-up prompts inside the app")
		return
	}

	workingDir := homeRoot
	if strings.TrimSpace(payload.Path) != "" {
		allowedRoots, err := srv.resolveAllowedRoots(r.Context(), homeRoot, config)
		if err != nil {
			writeJSONError(w, http.StatusInternalServerError, "unable to resolve workspace roots")
			return
		}
		target := payload.Path
		if !filepath.IsAbs(filepath.FromSlash(target)) {
			target = filepath.Join(homeRoot, filepath.FromSlash(target))
		}
		resolved, err := actions.ResolveWithinAllowedRoots(target, allowedRoots)
		if err != nil {
			writeJSONError(w, http.StatusForbidden, "path is outside allowed workspace roots")
			return
		}
		workingDir = resolved
	}

	if _, _, err := actions.BuildSteerCommand(payload.Harness, payload.SessionID, payload.Prompt, payload.PermissionMode); err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}
	normalizedMode, _ := actions.NormalizePermissionMode(payload.PermissionMode, actions.PermissionAuto)

	startedAt := time.Now().UTC()
	trimmedPrompt := strings.TrimSpace(payload.Prompt)
	srv.setSteerState(payload.SessionID, radar.SteerState{
		Status:         "running",
		Prompt:         trimmedPrompt,
		PermissionMode: normalizedMode,
		StartedAt:      startedAt,
	})
	srv.logger.Info("steer started", "harness", payload.Harness, "sessionId", payload.SessionID, "permissionMode", normalizedMode)

	output, err := actions.SteerSession(context.WithoutCancel(r.Context()), srv.runner, payload.Harness, payload.SessionID, workingDir, payload.Prompt, normalizedMode)
	finishedAt := time.Now().UTC()
	if err != nil {
		srv.setSteerState(payload.SessionID, radar.SteerState{
			Status:         "error",
			Prompt:         trimmedPrompt,
			PermissionMode: normalizedMode,
			Error:          truncateSteerText(err.Error(), 2000),
			StartedAt:      startedAt,
			FinishedAt:     &finishedAt,
		})
		srv.logger.Warn("steer failed", "harness", payload.Harness, "sessionId", payload.SessionID, "error", err)
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	srv.setSteerState(payload.SessionID, radar.SteerState{
		Status:         "done",
		Prompt:         trimmedPrompt,
		PermissionMode: normalizedMode,
		Output:         truncateSteerText(output, 4000),
		StartedAt:      startedAt,
		FinishedAt:     &finishedAt,
	})
	srv.logger.Info("steer completed", "harness", payload.Harness, "sessionId", payload.SessionID, "outputLen", len(output))

	writeJSON(w, http.StatusOK, map[string]any{
		"sent":      true,
		"sessionId": payload.SessionID,
		"output":    output,
	})
}

func (srv *Server) handleAutoCompact(w http.ResponseWriter, r *http.Request) {
	if !srv.isAuthorizedMutation(r) {
		writeJSONError(w, http.StatusForbidden, "invalid session token or origin")
		return
	}

	var payload autoCompactRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, 16*1024)).Decode(&payload); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid JSON payload")
		return
	}

	compactionLimit, err := actions.SetAutoCompactThreshold(
		srv.radar.UserHomeDir(),
		srv.autoCompactConfigPath(),
		payload.Harness,
		payload.Percent,
		payload.ContextWindow,
		payload.Model,
	)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"harness":         payload.Harness,
		"percent":         payload.Percent,
		"compactionLimit": compactionLimit,
	})
}

func (srv *Server) handleGitFetch(w http.ResponseWriter, r *http.Request) {
	if !srv.isAuthorizedMutation(r) {
		writeJSONError(w, http.StatusForbidden, "invalid session token or origin")
		return
	}

	homeRoot, config := srv.activeWorkspace()

	var payload gitFetchRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, 16*1024)).Decode(&payload); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid JSON payload")
		return
	}
	repoName := strings.TrimSpace(payload.RepoName)
	if repoName == "" {
		writeJSONError(w, http.StatusBadRequest, "repoName is required")
		return
	}

	repos, err := workspace.ParseRepositories(homeRoot, config)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, fmt.Sprintf("parse repositories: %v", err))
		return
	}

	var targetRepo *workspace.RepoMapping
	for index := range repos {
		if repos[index].Name == repoName {
			targetRepo = &repos[index]
			break
		}
	}
	if targetRepo == nil {
		writeJSONError(w, http.StatusNotFound, fmt.Sprintf("unknown repository %q", repoName))
		return
	}

	if err := actions.GitFetchRepo(r.Context(), srv.runner, targetRepo.ResolvedPath); err != nil {
		writeJSONError(w, http.StatusBadGateway, err.Error())
		return
	}

	srv.prFetcher.ClearCache()
	writeJSON(w, http.StatusOK, map[string]string{"fetched": targetRepo.Name})
}

func (srv *Server) handleSpawnLane(w http.ResponseWriter, r *http.Request) {
	if !srv.isAuthorizedMutation(r) {
		writeJSONError(w, http.StatusForbidden, "invalid session token or origin")
		return
	}

	homeRoot, config := srv.activeWorkspace()

	var payload spawnLaneRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, 64*1024)).Decode(&payload); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid JSON payload")
		return
	}

	repoName := strings.TrimSpace(payload.RepoName)
	if repoName == "" {
		writeJSONError(w, http.StatusBadRequest, "repoName is required")
		return
	}

	repos, err := workspace.ParseRepositories(homeRoot, config)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, fmt.Sprintf("parse repositories: %v", err))
		return
	}

	var targetRepo *workspace.RepoMapping
	for index := range repos {
		if repos[index].Name == repoName {
			targetRepo = &repos[index]
			break
		}
	}
	if targetRepo == nil {
		writeJSONError(w, http.StatusNotFound, fmt.Sprintf("unknown repository %q", repoName))
		return
	}

	baseBranch := strings.TrimSpace(payload.BaseBranch)
	if baseBranch == "" {
		statuses := srv.inspector.InspectAll(r.Context(), []workspace.RepoMapping{*targetRepo})
		if len(statuses) > 0 && statuses[0].DefaultBranch != "" {
			baseBranch = statuses[0].DefaultBranch
		}
	}

	createWorktree := true
	if payload.CreateWorktree != nil {
		createWorktree = *payload.CreateWorktree
	}
	launchTerminal := true
	if payload.LaunchTerminal != nil {
		launchTerminal = *payload.LaunchTerminal
	}

	result, err := actions.SpawnLane(r.Context(), srv.runner, actions.SpawnLaneInput{
		HomeRoot:       homeRoot,
		TicketsDir:     config.TicketsDir,
		Repo:           *targetRepo,
		TicketKey:      payload.TicketKey,
		Branch:         payload.Branch,
		BaseBranch:     baseBranch,
		Harness:        payload.Harness,
		PermissionMode: payload.PermissionMode,
		Prompt:         payload.Prompt,
		CreateWorktree: createWorktree,
		LaunchTerminal: launchTerminal,
	}, time.Now().UTC())
	if err != nil {
		statusCode := http.StatusBadRequest
		if errors.Is(err, actions.ErrAlreadyExists) {
			statusCode = http.StatusConflict
		}
		writeJSONError(w, statusCode, err.Error())
		return
	}

	writeJSON(w, http.StatusCreated, result)
}

func (srv *Server) handleArchive(w http.ResponseWriter, r *http.Request) {
	if !srv.isAuthorizedMutation(r) {
		writeJSONError(w, http.StatusForbidden, "invalid session token or origin")
		return
	}

	var payload archiveActionRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, 16*1024)).Decode(&payload); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid JSON payload")
		return
	}

	archivedPath, err := srv.archiveOne(payload.Kind, payload.ID)
	if err != nil {
		statusCode := http.StatusBadRequest
		if errors.Is(err, actions.ErrAlreadyExists) {
			statusCode = http.StatusConflict
		}
		writeJSONError(w, statusCode, err.Error())
		return
	}

	writeJSON(w, http.StatusOK, map[string]string{"archived": archivedPath})
}

func (srv *Server) handleRestore(w http.ResponseWriter, r *http.Request) {
	if !srv.isAuthorizedMutation(r) {
		writeJSONError(w, http.StatusForbidden, "invalid session token or origin")
		return
	}

	homeRoot, config := srv.activeWorkspace()

	var payload archiveActionRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, 16*1024)).Decode(&payload); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid JSON payload")
		return
	}

	var (
		restoredPath string
		err          error
	)
	switch payload.Kind {
	case "ticket":
		restoredPath, err = actions.RestoreTicket(homeRoot, config, payload.ID)
	case "handoff":
		restoredPath, err = actions.RestoreHandoff(homeRoot, config, payload.ID)
	default:
		writeJSONError(w, http.StatusBadRequest, "kind must be ticket or handoff")
		return
	}
	if err != nil {
		statusCode := http.StatusBadRequest
		if errors.Is(err, actions.ErrAlreadyExists) {
			statusCode = http.StatusConflict
		}
		writeJSONError(w, statusCode, err.Error())
		return
	}

	writeJSON(w, http.StatusOK, map[string]string{"restored": restoredPath})
}

func (srv *Server) handleRemoveWorktree(w http.ResponseWriter, r *http.Request) {
	if !srv.isAuthorizedMutation(r) {
		writeJSONError(w, http.StatusForbidden, "invalid session token or origin")
		return
	}

	var payload removeWorktreeRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, 16*1024)).Decode(&payload); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid JSON payload")
		return
	}

	if err := srv.removeWorktreeSafely(r.Context(), payload.RepoName, payload.WorktreePath); err != nil {
		statusCode := http.StatusBadRequest
		if errors.Is(err, actions.ErrUnsafeWorktree) {
			statusCode = http.StatusConflict
		}
		writeJSONError(w, statusCode, err.Error())
		return
	}

	writeJSON(w, http.StatusOK, map[string]string{"removed": payload.WorktreePath})
}

func (srv *Server) handleSweep(w http.ResponseWriter, r *http.Request) {
	if !srv.isAuthorizedMutation(r) {
		writeJSONError(w, http.StatusForbidden, "invalid session token or origin")
		return
	}

	var payload sweepRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, 128*1024)).Decode(&payload); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid JSON payload")
		return
	}

	response := sweepResponse{
		Succeeded: []string{},
		Failed:    []sweepFailure{},
	}

	remoteItems := make([]sweepItemRequest, 0)
	for _, item := range payload.Items {
		if item.Kind == "remote-branch" {
			remoteItems = append(remoteItems, item)
			continue
		}

		var itemErr error
		switch item.Kind {
		case "ticket", "handoff":
			_, itemErr = srv.archiveOne(item.Kind, item.ID)
		case "worktree":
			itemErr = srv.removeWorktreeAndOptionalRemote(r.Context(), item.RepoName, item.ID, item.DeleteRemote)
		case "session":
			itemErr = srv.sweepSession(item.Harness, item.ID, item.Mode)
		default:
			itemErr = fmt.Errorf("unknown sweep kind %q", item.Kind)
		}

		if itemErr != nil {
			srv.logger.Warn("sweep item failed", "kind", item.Kind, "id", item.ID, "error", itemErr)
			response.Failed = append(response.Failed, sweepFailure{
				ID:    item.ID,
				Error: itemErr.Error(),
			})
		} else {
			response.Succeeded = append(response.Succeeded, item.ID)
		}
	}

	if len(remoteItems) > 0 {
		remoteSucceeded, remoteFailed := srv.sweepRemoteBranchItems(r.Context(), remoteItems)
		response.Succeeded = append(response.Succeeded, remoteSucceeded...)
		for _, failure := range remoteFailed {
			srv.logger.Warn("sweep item failed", "kind", "remote-branch", "id", failure.ID, "error", failure.Error)
		}
		response.Failed = append(response.Failed, remoteFailed...)
	}

	writeJSON(w, http.StatusOK, response)
}

func (srv *Server) sweepRemoteBranchItems(ctx context.Context, items []sweepItemRequest) ([]string, []sweepFailure) {
	succeeded := make([]string, 0)
	failed := make([]sweepFailure, 0)

	homeRoot, config := srv.activeWorkspace()
	repos, err := workspace.ParseRepositories(homeRoot, config)
	if err != nil {
		errMessage := fmt.Sprintf("parse repositories: %v", err)
		for _, item := range items {
			failed = append(failed, sweepFailure{ID: item.ID, Error: errMessage})
		}
		return succeeded, failed
	}

	repoByName := make(map[string]workspace.RepoMapping, len(repos))
	for _, repo := range repos {
		repoByName[repo.Name] = repo
	}

	branchesByRepo := make(map[string][]string)
	repoOrder := make([]workspace.RepoMapping, 0)
	seenRepos := make(map[string]bool)

	for _, item := range items {
		repoName := strings.TrimSpace(item.RepoName)
		branchName := strings.TrimSpace(item.ID)
		if repoName == "" || branchName == "" {
			failed = append(failed, sweepFailure{ID: item.ID, Error: "repoName and branch are required"})
			continue
		}
		mapping, ok := repoByName[repoName]
		if !ok {
			failed = append(failed, sweepFailure{ID: item.ID, Error: fmt.Sprintf("unknown repository %q", repoName)})
			continue
		}
		branchesByRepo[repoName] = append(branchesByRepo[repoName], branchName)
		if !seenRepos[repoName] {
			seenRepos[repoName] = true
			repoOrder = append(repoOrder, mapping)
		}
	}

	if len(repoOrder) == 0 {
		return succeeded, failed
	}

	repoStatuses := srv.inspector.InspectAll(ctx, repoOrder)
	prResult := srv.prFetcher.FetchAll(ctx, repoOrder, false)

	statusByRepo := make(map[string]gitinfo.RepoStatus, len(repoStatuses))
	for _, repoStatus := range repoStatuses {
		statusByRepo[repoStatus.Name] = repoStatus
	}

	var (
		mu       sync.Mutex
		wg       sync.WaitGroup
		workChan = make(chan workspace.RepoMapping, len(repoOrder))
	)
	for _, mapping := range repoOrder {
		workChan <- mapping
	}
	close(workChan)

	workerCount := 4
	if len(repoOrder) < workerCount {
		workerCount = len(repoOrder)
	}

	for i := 0; i < workerCount; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for mapping := range workChan {
				branches := branchesByRepo[mapping.Name]
				repoStatus, hasStatus := statusByRepo[mapping.Name]
				if !hasStatus || repoStatus.Missing {
					mu.Lock()
					for _, branch := range branches {
						failed = append(failed, sweepFailure{
							ID:    branch,
							Error: fmt.Sprintf("repository %q is not cloned locally", mapping.Name),
						})
					}
					mu.Unlock()
					continue
				}

				mergedSet := make(map[string]bool, len(repoStatus.MergedRemoteBranches))
				for _, mergedBranch := range repoStatus.MergedRemoteBranches {
					mergedSet[mergedBranch] = true
				}
				repoPRs := prResult.ByRepo[mapping.Name]
				for _, remoteBranch := range repoStatus.RemoteBranches {
					if prstatus.MatchWorktreeMergedPR(remoteBranch, repoPRs) != nil {
						mergedSet[remoteBranch] = true
					}
				}

				batchSucceeded, batchFailed := actions.DeleteMergedRemoteBranchesBatch(
					ctx,
					srv.runner,
					mapping.ResolvedPath,
					branches,
					repoStatus.DefaultBranch,
					mergedSet,
				)

				mu.Lock()
				succeeded = append(succeeded, batchSucceeded...)
				for _, failure := range batchFailed {
					failed = append(failed, sweepFailure{
						ID:    failure.Branch,
						Error: failure.Err.Error(),
					})
				}
				mu.Unlock()
			}
		}()
	}

	wg.Wait()
	return succeeded, failed
}

func (srv *Server) handleDecide(w http.ResponseWriter, r *http.Request) {
	if !srv.isAuthorizedMutation(r) {
		writeJSONError(w, http.StatusForbidden, "invalid session token or origin")
		return
	}

	homeRoot, config := srv.activeWorkspace()

	var payload decisions.SaveAnswerRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, 32*1024)).Decode(&payload); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid JSON payload")
		return
	}

	now := time.Now().UTC()
	repos, err := workspace.ParseRepositories(homeRoot, config)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, fmt.Sprintf("parse repositories: %v", err))
		return
	}
	handoffs, err := scanner.ScanHandoffs(homeRoot, config, now)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, fmt.Sprintf("scan handoffs: %v", err))
		return
	}
	tickets, err := scanner.ScanTickets(homeRoot, config, repos, now)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, fmt.Sprintf("scan tickets: %v", err))
		return
	}

	updated, err := decisions.SaveDecisionAnswer(homeRoot, config, handoffs, tickets, payload)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	writeJSON(w, http.StatusOK, updated)
}

func isValidNoteFilename(filename string) bool {
	if len(filename) < 4 || len(filename) > 120 || !strings.HasSuffix(filename, ".md") {
		return false
	}
	if strings.Contains(filename, "..") || strings.ContainsAny(filename, `/\`) {
		return false
	}
	for _, ch := range filename {
		isAlphaNum := (ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9')
		if !isAlphaNum && ch != '.' && ch != '_' && ch != '-' {
			return false
		}
	}
	return true
}

func (srv *Server) handleSaveNote(w http.ResponseWriter, r *http.Request) {
	if !srv.isAuthorizedMutation(r) {
		writeJSONError(w, http.StatusForbidden, "invalid session token or origin")
		return
	}

	const maxNoteBodyBytes = 256 * 1024
	var payload saveNoteRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, maxNoteBodyBytes+4096)).Decode(&payload); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid JSON payload")
		return
	}

	filename := strings.TrimSpace(payload.Filename)
	if !isValidNoteFilename(filename) {
		writeJSONError(w, http.StatusBadRequest, "filename must be a clean .md basename")
		return
	}
	if strings.TrimSpace(payload.Content) == "" || len(payload.Content) > maxNoteBodyBytes {
		writeJSONError(w, http.StatusBadRequest, "note content must be non-empty and under 256 KB")
		return
	}

	homeRoot, config := srv.activeWorkspace()
	notesDirName := strings.TrimSpace(config.NotesDir)
	if notesDirName == "" {
		notesDirName = "notes"
	}
	notesRoot := filepath.Join(homeRoot, notesDirName)
	if err := os.MkdirAll(notesRoot, 0o755); err != nil {
		writeJSONError(w, http.StatusInternalServerError, fmt.Sprintf("prepare notes directory: %v", err))
		return
	}

	targetPath := filepath.Join(notesRoot, filename)
	if err := os.WriteFile(targetPath, []byte(payload.Content), 0o644); err != nil {
		writeJSONError(w, http.StatusInternalServerError, fmt.Sprintf("write note: %v", err))
		return
	}

	relPath := filepath.ToSlash(filepath.Join(notesDirName, filename))
	writeJSON(w, http.StatusOK, saveNoteResponse{Path: relPath})
}

func (srv *Server) handleWorkspacePick(w http.ResponseWriter, r *http.Request) {
	if !srv.isAuthorizedMutation(r) {
		writeJSONError(w, http.StatusForbidden, "invalid session token or origin")
		return
	}

	homeRoot, _ := srv.activeWorkspace()
	initialDir := filepath.Dir(homeRoot)

	srv.pickerMu.Lock()
	if srv.pickerCancel != nil {
		srv.pickerCancel()
	}
	pickCtx, cancel := context.WithCancel(r.Context())
	srv.pickerRunID++
	runID := srv.pickerRunID
	srv.pickerCancel = cancel
	srv.pickerMu.Unlock()

	defer func() {
		cancel()
		srv.pickerMu.Lock()
		if srv.pickerRunID == runID {
			srv.pickerCancel = nil
		}
		srv.pickerMu.Unlock()
	}()

	pickFn := srv.pickFolderFn
	if pickFn == nil {
		pickFn = func(ctx context.Context, dir string) (string, bool, error) {
			return actions.PickFolder(ctx, srv.runner, dir)
		}
	}
	selectedPath, cancelled, err := pickFn(pickCtx, initialDir)
	if err != nil {
		if errors.Is(err, context.Canceled) || errors.Is(pickCtx.Err(), context.Canceled) {
			writeJSON(w, http.StatusOK, map[string]any{
				"path":      "",
				"cancelled": true,
			})
			return
		}
		writeJSONError(w, http.StatusNotImplemented, err.Error())
		return
	}

	writeJSON(w, http.StatusOK, map[string]any{
		"path":      selectedPath,
		"cancelled": cancelled,
	})
}

func (srv *Server) handleWorkspaceSwitch(w http.ResponseWriter, r *http.Request) {
	if !srv.isAuthorizedMutation(r) {
		writeJSONError(w, http.StatusForbidden, "invalid session token or origin")
		return
	}

	var payload switchWorkspaceRequest
	if err := json.NewDecoder(io.LimitReader(r.Body, 16*1024)).Decode(&payload); err != nil {
		writeJSONError(w, http.StatusBadRequest, "invalid JSON payload")
		return
	}

	newRoot, err := workspace.DiscoverRoot(payload.Path)
	if err != nil {
		writeJSONError(w, http.StatusBadRequest, err.Error())
		return
	}

	newConfig, err := workspace.LoadConfig(newRoot)
	if err != nil {
		writeJSONError(w, http.StatusInternalServerError, err.Error())
		return
	}

	if srv.registryPath != "" {
		_, _ = workspace.RegisterWorkspace(srv.registryPath, newRoot, newConfig.Name, time.Now().UTC())
	}

	srv.mu.Lock()
	srv.homeRoot = newRoot
	srv.config = newConfig
	srv.lastWorktreePaths = nil
	srv.mu.Unlock()

	srv.prFetcher.ClearCache()

	writeJSON(w, http.StatusOK, workspace.WorkspaceEntry{
		Name: newConfig.Name,
		Root: newRoot,
	})
}

func (srv *Server) archiveOne(kind string, itemID string) (string, error) {
	homeRoot, config := srv.activeWorkspace()
	switch kind {
	case "ticket":
		return actions.ArchiveTicket(homeRoot, config, itemID)
	case "handoff":
		return actions.ArchiveHandoff(homeRoot, config, itemID)
	default:
		return "", fmt.Errorf("kind must be ticket or handoff, got %q", kind)
	}
}

func (srv *Server) removeWorktreeSafely(ctx context.Context, repoName string, worktreePath string) error {
	return srv.removeWorktreeAndOptionalRemote(ctx, repoName, worktreePath, false)
}

func (srv *Server) removeWorktreeAndOptionalRemote(
	ctx context.Context,
	repoName string,
	worktreePath string,
	deleteRemote bool,
) error {
	if strings.TrimSpace(repoName) == "" || strings.TrimSpace(worktreePath) == "" {
		return errors.New("repoName and worktreePath are required")
	}

	homeRoot, config := srv.activeWorkspace()
	repos, err := workspace.ParseRepositories(homeRoot, config)
	if err != nil {
		return fmt.Errorf("parse repositories: %w", err)
	}

	var targetRepo *workspace.RepoMapping
	for index := range repos {
		if repos[index].Name == repoName {
			targetRepo = &repos[index]
			break
		}
	}
	if targetRepo == nil {
		return fmt.Errorf("unknown repository %q", repoName)
	}

	liveStatus, found, err := srv.inspector.VerifyWorktreeClean(ctx, targetRepo.ResolvedPath, worktreePath)
	if err != nil {
		return err
	}
	if !found {
		return fmt.Errorf("worktree %q is not attached to %s", worktreePath, repoName)
	}

	prResult := srv.prFetcher.FetchAll(ctx, []workspace.RepoMapping{*targetRepo}, false)
	prMerged := prstatus.MatchWorktreeMergedPR(liveStatus.Branch, prResult.ByRepo[targetRepo.Name]) != nil

	if err := actions.RemoveCleanMergedWorktree(ctx, srv.runner, targetRepo.ResolvedPath, liveStatus.Path, liveStatus, prMerged); err != nil {
		return err
	}

	if deleteRemote && !actions.IsProtectedBranch(liveStatus.Branch, "") {
		_ = srv.deleteRemoteBranchSafely(ctx, repoName, liveStatus.Branch)
	}
	return nil
}

func (srv *Server) deleteRemoteBranchSafely(ctx context.Context, repoName string, branch string) error {
	if strings.TrimSpace(repoName) == "" || strings.TrimSpace(branch) == "" {
		return errors.New("repoName and branch are required")
	}

	homeRoot, config := srv.activeWorkspace()
	repos, err := workspace.ParseRepositories(homeRoot, config)
	if err != nil {
		return fmt.Errorf("parse repositories: %w", err)
	}

	var targetRepo *workspace.RepoMapping
	for index := range repos {
		if repos[index].Name == repoName {
			targetRepo = &repos[index]
			break
		}
	}
	if targetRepo == nil {
		return fmt.Errorf("unknown repository %q", repoName)
	}

	repoStatuses := srv.inspector.InspectAll(ctx, []workspace.RepoMapping{*targetRepo})
	if len(repoStatuses) == 0 || repoStatuses[0].Missing {
		return fmt.Errorf("repository %q is not cloned locally", repoName)
	}
	repoStatus := repoStatuses[0]

	cleanBranch := strings.TrimPrefix(strings.TrimSpace(branch), "origin/")
	isGitMerged := false
	for _, mergedBranch := range repoStatus.MergedRemoteBranches {
		if mergedBranch == cleanBranch {
			isGitMerged = true
			break
		}
	}

	prResult := srv.prFetcher.FetchAll(ctx, []workspace.RepoMapping{*targetRepo}, false)
	isPRMerged := prstatus.MatchWorktreeMergedPR(cleanBranch, prResult.ByRepo[targetRepo.Name]) != nil

	return actions.DeleteMergedRemoteBranch(ctx, srv.runner, targetRepo.ResolvedPath, cleanBranch, repoStatus.DefaultBranch, isGitMerged || isPRMerged)
}

func (srv *Server) sweepSession(harness string, filePath string, mode string) error {
	userHomeDir := srv.radar.UserHomeDir()
	switch mode {
	case "", "archive":
		_, err := actions.ArchiveAgentSession(userHomeDir, harness, filePath)
		return err
	case "delete":
		return actions.DeleteAgentSession(userHomeDir, harness, filePath)
	default:
		return fmt.Errorf("session sweep mode must be archive or delete, got %q", mode)
	}
}

func (srv *Server) handleStatic(w http.ResponseWriter, r *http.Request) {
	if srv.staticFS == nil {
		writeJSONError(w, http.StatusNotFound, "frontend bundle not embedded")
		return
	}

	cleanPath := strings.TrimPrefix(r.URL.Path, "/")
	if cleanPath == "" {
		cleanPath = "index.html"
	}

	if _, err := fs.Stat(srv.staticFS, cleanPath); err != nil {
		cleanPath = "index.html"
	}

	if cleanPath == "index.html" {
		rawHTML, err := fs.ReadFile(srv.staticFS, "index.html")
		if err != nil {
			writeJSONError(w, http.StatusNotFound, "index.html missing")
			return
		}
		injected := injectTokenMeta(string(rawHTML), srv.token)
		w.Header().Set("Content-Type", "text/html; charset=utf-8")
		w.Header().Set("Cache-Control", "no-store")
		_, _ = io.WriteString(w, injected)
		return
	}

	http.FileServer(http.FS(srv.staticFS)).ServeHTTP(w, r)
}

func (srv *Server) isAuthorizedMutation(r *http.Request) bool {
	providedToken := r.Header.Get(tokenHeaderName)
	if subtle.ConstantTimeCompare([]byte(providedToken), []byte(srv.token)) != 1 {
		return false
	}

	originHeader := strings.TrimSpace(r.Header.Get("Origin"))
	if originHeader == "" {
		return false
	}
	parsedOrigin, err := url.Parse(originHeader)
	if err != nil {
		return false
	}

	host := parsedOrigin.Hostname()
	if host != "127.0.0.1" && host != "localhost" {
		return false
	}
	if r.Host != "" && !strings.EqualFold(parsedOrigin.Host, r.Host) {
		return false
	}
	return parsedOrigin.Scheme == "http"
}

func injectTokenMeta(html string, token string) string {
	metaTag := fmt.Sprintf(`<meta name="cockpit-token" content="%s" />`, token)
	if strings.Contains(html, "</head>") {
		return strings.Replace(html, "</head>", "  "+metaTag+"\n</head>", 1)
	}
	return metaTag + html
}

func generateRandomToken() (string, error) {
	buf := make([]byte, 32)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}

func writeJSON(w http.ResponseWriter, status int, payload any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(payload)
}

func writeJSONError(w http.ResponseWriter, status int, message string) {
	writeJSON(w, status, errorResponse{Error: message})
}
