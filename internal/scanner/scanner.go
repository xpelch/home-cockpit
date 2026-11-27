package scanner

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"time"

	"github.com/xpelch/home-cockpit/internal/workspace"
)

// TicketStage represents the inferred workflow phase of a ticket folder.
type TicketStage string

const (
	StageExplain    TicketStage = "explain"
	StagePlan       TicketStage = "plan"
	StageInProgress TicketStage = "in-progress"
	StageReview     TicketStage = "review"
	StagePRReady    TicketStage = "pr-ready"
	StageBlocker    TicketStage = "blocker"
)

const (
	HandoffKindHuman      = "human"
	HandoffKindAutoResume = "auto-resume"
)

// StageLabel returns the human-readable badge label for a TicketStage.
func StageLabel(stage TicketStage) (string, error) {
	switch stage {
	case StageExplain:
		return "Explain", nil
	case StagePlan:
		return "Plan", nil
	case StageInProgress:
		return "In Progress", nil
	case StageReview:
		return "Review", nil
	case StagePRReady:
		return "PR Ready", nil
	case StageBlocker:
		return "Blocker", nil
	default:
		return "", fmt.Errorf("unknown ticket stage %q", stage)
	}
}

// Ticket represents an active ticket folder under tickets/<KEY>/.
type Ticket struct {
	Key           string      `json:"key"`
	Title         string      `json:"title"`
	Repo          string      `json:"repo"`
	RelativeDir   string      `json:"relativeDir"`
	Stage         TicketStage `json:"stage"`
	StageLabel    string      `json:"stageLabel"`
	Artifacts     []string    `json:"artifacts"`
	Files         []string    `json:"files"`
	ReviewVerdict string      `json:"reviewVerdict,omitempty"`
	ReviewHead    string      `json:"reviewHead,omitempty"`
	HasBlockers   bool        `json:"hasBlockers"`
	OpenBlockers  []string    `json:"openBlockers,omitempty"`
	Worktree      string      `json:"worktree,omitempty"`
	Branch        string      `json:"branch,omitempty"`
	PRURL         string      `json:"prUrl,omitempty"`
	LeftSummary   string      `json:"leftSummary,omitempty"`
	UpdatedAt     time.Time   `json:"updatedAt"`
	AgeDays       int         `json:"ageDays"`
	IsStale       bool        `json:"isStale"`
	ResumePrompt  string      `json:"resumePrompt"`
}

// Handoff represents an unarchived handoff Markdown file under handoffs/.
type Handoff struct {
	Filename     string    `json:"filename"`
	RelativePath string    `json:"relativePath"`
	Title        string    `json:"title"`
	Date         string    `json:"date"`
	Summary      string    `json:"summary"`
	Kind         string    `json:"kind"`
	HasDecisions bool      `json:"hasDecisions"`
	Decisions    []string  `json:"decisions,omitempty"`
	UpdatedAt    time.Time `json:"updatedAt"`
	AgeDays      int       `json:"ageDays"`
	IsStale      bool      `json:"isStale"`
}

// Note represents a note file under notes/.
type Note struct {
	Filename     string    `json:"filename"`
	RelativePath string    `json:"relativePath"`
	Title        string    `json:"title"`
	Date         string    `json:"date"`
	Summary      string    `json:"summary"`
	UpdatedAt    time.Time `json:"updatedAt"`
}

// ArchivedItem represents an archived ticket folder or handoff file.
type ArchivedItem struct {
	Kind         string    `json:"kind"`
	ID           string    `json:"id"`
	Title        string    `json:"title"`
	RelativePath string    `json:"relativePath"`
	UpdatedAt    time.Time `json:"updatedAt"`
}

var (
	datePrefixPattern = regexp.MustCompile(`^(\d{4}-\d{2}-\d{2})-`)
	urlPattern        = regexp.MustCompile(`https?://[^\s)>\]]+`)
	autoResumePattern = regexp.MustCompile(`(?i)-resume-[0-9a-f]{6,}\.md$`)
	headSHAPattern    = regexp.MustCompile(`(?i)^head:\s*([0-9a-f]{7,40})\b`)
	numberedItemRegex = regexp.MustCompile(`^\d+\.\s+(.*)$`)
)

// ScanTickets reads active tickets under config.TicketsDir, excluding archive/.
func ScanTickets(homeRoot string, config workspace.Config, repos []workspace.RepoMapping, now time.Time) ([]Ticket, error) {
	ticketsRoot := filepath.Join(homeRoot, config.TicketsDir)
	entries, err := os.ReadDir(ticketsRoot)
	if os.IsNotExist(err) {
		return []Ticket{}, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read tickets dir %s: %w", ticketsRoot, err)
	}

	tickets := make([]Ticket, 0)
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		if strings.EqualFold(entry.Name(), "archive") {
			continue
		}

		ticketDir := filepath.Join(ticketsRoot, entry.Name())
		ticket, err := scanSingleTicket(homeRoot, config, ticketDir, entry.Name(), repos, now)
		if err != nil {
			return nil, fmt.Errorf("scan ticket %s: %w", entry.Name(), err)
		}
		tickets = append(tickets, ticket)
	}

	sort.Slice(tickets, func(leftIdx int, rightIdx int) bool {
		if tickets[leftIdx].UpdatedAt.Equal(tickets[rightIdx].UpdatedAt) {
			return tickets[leftIdx].Key < tickets[rightIdx].Key
		}
		return tickets[leftIdx].UpdatedAt.After(tickets[rightIdx].UpdatedAt)
	})

	return tickets, nil
}

func scanSingleTicket(
	homeRoot string,
	config workspace.Config,
	ticketDir string,
	ticketKey string,
	repos []workspace.RepoMapping,
	now time.Time,
) (Ticket, error) {
	dirEntries, err := os.ReadDir(ticketDir)
	if err != nil {
		return Ticket{}, fmt.Errorf("read ticket dir %s: %w", ticketDir, err)
	}

	var (
		hasExplain   bool
		hasPlan      bool
		hasState     bool
		hasReview    bool
		hasPR        bool
		hasLogsGates bool
		explainFile  string
		planFile     string
		stateFile    string
		reviewFile   string
		prFile       string
		latestMod    time.Time
		files        []string
	)

	for _, entry := range dirEntries {
		fullPath := filepath.Join(ticketDir, entry.Name())
		info, statErr := entry.Info()
		if statErr == nil && info.ModTime().After(latestMod) {
			latestMod = info.ModTime()
		}

		lowerName := strings.ToLower(entry.Name())
		if entry.IsDir() {
			if lowerName == "gates" {
				hasLogsGates = true
			}
			continue
		}

		relPath, relErr := filepath.Rel(homeRoot, fullPath)
		if relErr == nil {
			files = append(files, filepath.ToSlash(relPath))
		}

		switch {
		case strings.HasPrefix(lowerName, "explain") && strings.HasSuffix(lowerName, ".md"):
			hasExplain = true
			if explainFile == "" {
				explainFile = fullPath
			}
		case strings.HasPrefix(lowerName, "plan") && strings.HasSuffix(lowerName, ".md"):
			hasPlan = true
			if planFile == "" {
				planFile = fullPath
			}
		case lowerName == "state.md":
			hasState = true
			stateFile = fullPath
		case strings.HasPrefix(lowerName, "review") && strings.HasSuffix(lowerName, ".md"):
			hasReview = true
			if reviewFile == "" {
				reviewFile = fullPath
			}
		case strings.HasPrefix(lowerName, "pr") && strings.HasSuffix(lowerName, ".md"):
			hasPR = true
			if prFile == "" {
				prFile = fullPath
			}
		case strings.HasSuffix(lowerName, ".log"):
			hasLogsGates = true
		}
	}

	sort.Strings(files)

	artifacts := make([]string, 0, 5)
	if hasExplain {
		artifacts = append(artifacts, "EXPLAIN")
	}
	if hasPlan {
		artifacts = append(artifacts, "PLAN")
	}
	if hasState {
		artifacts = append(artifacts, "STATE")
	}
	if hasReview {
		artifacts = append(artifacts, "REVIEW")
	}
	if hasPR {
		artifacts = append(artifacts, "PR")
	}

	var (
		reviewVerdict string
		reviewHead    string
		hasBlockers   bool
		openBlockers  []string
		worktree      string
		branch        string
		prURL         string
		leftSummary   string
		title         string
	)

	if reviewFile != "" {
		if rawReview, readErr := os.ReadFile(reviewFile); readErr == nil {
			reviewVerdict, reviewHead, hasBlockers, openBlockers = parseReviewMetadata(string(rawReview))
		}
	}
	if stateFile != "" {
		if rawState, readErr := os.ReadFile(stateFile); readErr == nil {
			worktree, branch, prURL, leftSummary = parseStateMetadata(string(rawState))
		}
	}

	for _, titleCandidate := range []string{explainFile, planFile, stateFile, prFile, reviewFile} {
		if titleCandidate == "" {
			continue
		}
		if rawContent, readErr := os.ReadFile(titleCandidate); readErr == nil {
			if heading := extractHeading(string(rawContent)); heading != "" {
				title = heading
				break
			}
		}
	}
	if title == "" {
		title = ticketKey
	}

	stage := inferStage(hasBlockers, hasPR, prURL != "", hasReview, hasState, hasLogsGates, hasPlan)
	stageLabel, err := StageLabel(stage)
	if err != nil {
		return Ticket{}, err
	}

	ageDays := computeAgeDays(now, latestMod)
	relDir, _ := filepath.Rel(homeRoot, ticketDir)

	ticket := Ticket{
		Key:           ticketKey,
		Title:         title,
		Repo:          matchRepoForTicket(ticketKey, repos),
		RelativeDir:   filepath.ToSlash(relDir),
		Stage:         stage,
		StageLabel:    stageLabel,
		Artifacts:     artifacts,
		Files:         files,
		ReviewVerdict: reviewVerdict,
		ReviewHead:    reviewHead,
		HasBlockers:   hasBlockers,
		OpenBlockers:  openBlockers,
		Worktree:      worktree,
		Branch:        branch,
		PRURL:         prURL,
		LeftSummary:   leftSummary,
		UpdatedAt:     latestMod,
		AgeDays:       ageDays,
		IsStale:       config.StaleDays.Ticket > 0 && ageDays >= config.StaleDays.Ticket,
	}
	ticket.ResumePrompt = BuildTicketResumePrompt(ticket)

	return ticket, nil
}

func inferStage(hasBlockers, hasPRFile, hasPRURL, hasReview, hasState, hasLogsGates, hasPlan bool) TicketStage {
	if hasBlockers {
		return StageBlocker
	}
	if hasPRFile || hasPRURL {
		return StagePRReady
	}
	if hasReview {
		return StageReview
	}
	if hasState || hasLogsGates {
		return StageInProgress
	}
	if hasPlan {
		return StagePlan
	}
	return StageExplain
}

func matchRepoForTicket(ticketKey string, repos []workspace.RepoMapping) string {
	lowerKey := strings.ToLower(ticketKey)
	bestRepo := ""
	bestLen := -1

	for _, repo := range repos {
		lowerRepo := strings.ToLower(repo.Name)
		if lowerKey == lowerRepo || strings.HasPrefix(lowerKey, lowerRepo+"-") {
			if len(repo.Name) > bestLen {
				bestRepo = repo.Name
				bestLen = len(repo.Name)
			}
		}
	}
	if bestRepo != "" {
		return bestRepo
	}

	if idx := strings.LastIndex(ticketKey, "-"); idx > 0 {
		return ticketKey[:idx]
	}
	return "unknown"
}

func parseReviewMetadata(markdown string) (verdict string, reviewHead string, hasBlockers bool, openBlockers []string) {
	lines := strings.Split(strings.ReplaceAll(markdown, "\r\n", "\n"), "\n")
	inBlockers := false

	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		lower := strings.ToLower(trimmed)

		if strings.HasPrefix(lower, "verdict:") && verdict == "" {
			verdict = strings.TrimSpace(trimmed[len("verdict:"):])
			continue
		}

		if reviewHead == "" {
			if match := headSHAPattern.FindStringSubmatch(trimmed); len(match) == 2 {
				reviewHead = match[1]
				continue
			}
		}

		if lower == "blockers" || strings.HasPrefix(lower, "## blockers") || strings.HasPrefix(lower, "### blockers") {
			inBlockers = true
			continue
		}

		if inBlockers {
			if trimmed == "" {
				continue
			}
			if strings.HasPrefix(trimmed, "#") ||
				strings.HasPrefix(lower, "should fix") ||
				strings.HasPrefix(lower, "fixed") ||
				strings.HasPrefix(lower, "nits") ||
				strings.HasPrefix(lower, "pre-existing") ||
				strings.HasPrefix(lower, "refuted") ||
				strings.HasPrefix(lower, "left open") {
				inBlockers = false
				continue
			}
			if strings.HasPrefix(trimmed, "-") || strings.HasPrefix(trimmed, "*") {
				bulletText := strings.TrimSpace(strings.TrimLeft(trimmed, "-* "))
				if isEmptyOrFixedBlocker(bulletText) {
					continue
				}
				openBlockers = append(openBlockers, truncateText(stripBoldMarkers(bulletText), 140))
			}
		}
	}

	if strings.HasPrefix(strings.ToLower(strings.TrimSpace(verdict)), "ready") {
		return verdict, reviewHead, false, nil
	}

	return verdict, reviewHead, len(openBlockers) > 0, openBlockers
}

func isEmptyOrFixedBlocker(bulletText string) bool {
	lower := strings.ToLower(strings.TrimSpace(bulletText))
	if lower == "" || lower == "0" || lower == "none" || lower == "(none)" || lower == "none." {
		return true
	}
	if strings.HasPrefix(lower, "none open") || strings.HasPrefix(lower, "none (") {
		return true
	}
	if strings.Contains(lower, "fixed:") || strings.Contains(lower, "fixed.") || strings.Contains(lower, ": fixed") {
		return true
	}
	return false
}

func parseStateMetadata(markdown string) (worktree, branch, prURL, leftSummary string) {
	lines := strings.Split(strings.ReplaceAll(markdown, "\r\n", "\n"), "\n")
	inLeft := false

	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		lower := strings.ToLower(trimmed)

		if strings.HasPrefix(lower, "## left") {
			inLeft = true
			continue
		}
		if inLeft {
			if strings.HasPrefix(trimmed, "#") {
				inLeft = false
			} else if trimmed != "" && leftSummary == "" {
				leftSummary = strings.TrimSpace(strings.TrimLeft(trimmed, "-* "))
			}
		}

		if strings.Contains(lower, "worktree:") && worktree == "" {
			after := afterColon(trimmed, "worktree:")
			if idx := strings.Index(strings.ToLower(after), ", branch "); idx >= 0 {
				worktree = strings.TrimSpace(after[:idx])
				branch = strings.TrimSpace(strings.Trim(after[idx+len(", branch "):], "` "))
			} else {
				worktree = strings.TrimSpace(strings.Trim(after, "` "))
			}
		}

		if strings.Contains(lower, "pr:") && prURL == "" {
			if match := urlPattern.FindString(trimmed); match != "" {
				prURL = match
			}
		}
	}

	return worktree, branch, prURL, leftSummary
}

func afterColon(line string, marker string) string {
	lower := strings.ToLower(line)
	idx := strings.Index(lower, marker)
	if idx < 0 {
		return ""
	}
	return strings.TrimSpace(line[idx+len(marker):])
}

// ScanHandoffs reads unarchived Markdown files under config.HandoffsDir.
func ScanHandoffs(homeRoot string, config workspace.Config, now time.Time) ([]Handoff, error) {
	handoffsRoot := filepath.Join(homeRoot, config.HandoffsDir)
	entries, err := os.ReadDir(handoffsRoot)
	if os.IsNotExist(err) {
		return []Handoff{}, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read handoffs dir %s: %w", handoffsRoot, err)
	}

	handoffs := make([]Handoff, 0)
	for _, entry := range entries {
		lowerName := strings.ToLower(entry.Name())
		if entry.IsDir() || !strings.HasSuffix(lowerName, ".md") || strings.HasSuffix(lowerName, ".decisions.md") {
			continue
		}

		fullPath := filepath.Join(handoffsRoot, entry.Name())
		content, readErr := os.ReadFile(fullPath)
		if readErr != nil {
			return nil, fmt.Errorf("read handoff %s: %w", fullPath, readErr)
		}

		info, statErr := entry.Info()
		var updatedAt time.Time
		if statErr == nil {
			updatedAt = info.ModTime()
		}

		text := string(content)
		title := extractHeading(text)
		if title == "" {
			title = strings.TrimSuffix(entry.Name(), filepath.Ext(entry.Name()))
		}

		dateStr := extractDatePrefix(entry.Name(), updatedAt)
		ageDays := computeReferenceAge(now, dateStr, updatedAt)
		relPath, _ := filepath.Rel(homeRoot, fullPath)
		decisions := extractDecisionItems(text)
		kind := classifyHandoffKind(entry.Name(), text)

		handoffs = append(handoffs, Handoff{
			Filename:     entry.Name(),
			RelativePath: filepath.ToSlash(relPath),
			Title:        title,
			Date:         dateStr,
			Summary:      extractFirstParagraph(text),
			Kind:         kind,
			HasDecisions: hasDecisionsHeading(text) || len(decisions) > 0,
			Decisions:    decisions,
			UpdatedAt:    updatedAt,
			AgeDays:      ageDays,
			IsStale:      config.StaleDays.Handoff > 0 && ageDays >= config.StaleDays.Handoff,
		})
	}

	sort.Slice(handoffs, func(leftIdx int, rightIdx int) bool {
		if handoffs[leftIdx].Date == handoffs[rightIdx].Date {
			return handoffs[leftIdx].Filename < handoffs[rightIdx].Filename
		}
		return handoffs[leftIdx].Date > handoffs[rightIdx].Date
	})

	return handoffs, nil
}

func classifyHandoffKind(filename string, markdown string) string {
	if autoResumePattern.MatchString(filename) ||
		strings.Contains(strings.ToLower(markdown), "written by the session-budget hook") {
		return HandoffKindAutoResume
	}
	return HandoffKindHuman
}

func extractDecisionItems(markdown string) []string {
	lines := strings.Split(strings.ReplaceAll(markdown, "\r\n", "\n"), "\n")
	items := make([]string, 0)
	inDecisions := false

	for _, rawLine := range lines {
		trimmed := strings.TrimSpace(rawLine)
		lower := strings.ToLower(trimmed)

		if strings.HasPrefix(lower, "## ") {
			if strings.Contains(lower, "decision") {
				inDecisions = true
				continue
			}
			if inDecisions {
				break
			}
		}

		if !inDecisions || trimmed == "" {
			continue
		}

		// Only extract top-level numbered or bulleted items (skip indented sub-bullets).
		if strings.HasPrefix(rawLine, "  ") || strings.HasPrefix(rawLine, "\t") {
			continue
		}

		var itemText string
		if match := numberedItemRegex.FindStringSubmatch(trimmed); len(match) == 2 {
			itemText = match[1]
		} else if strings.HasPrefix(trimmed, "- ") || strings.HasPrefix(trimmed, "* ") {
			itemText = strings.TrimSpace(trimmed[2:])
		}

		if itemText == "" {
			continue
		}

		cleaned := truncateText(stripBoldMarkers(itemText), 140)
		items = append(items, cleaned)
		if len(items) >= 10 {
			break
		}
	}

	return items
}

// ScanNotes reads Markdown notes under config.NotesDir, excluding archive/ and assets/.
func ScanNotes(homeRoot string, config workspace.Config) ([]Note, error) {
	notesRoot := filepath.Join(homeRoot, config.NotesDir)
	entries, err := os.ReadDir(notesRoot)
	if os.IsNotExist(err) {
		return []Note{}, nil
	}
	if err != nil {
		return nil, fmt.Errorf("read notes dir %s: %w", notesRoot, err)
	}

	notes := make([]Note, 0)
	for _, entry := range entries {
		lowerName := strings.ToLower(entry.Name())
		if entry.IsDir() || !strings.HasSuffix(lowerName, ".md") || strings.HasSuffix(lowerName, ".decisions.md") {
			continue
		}

		fullPath := filepath.Join(notesRoot, entry.Name())
		content, readErr := os.ReadFile(fullPath)
		if readErr != nil {
			return nil, fmt.Errorf("read note %s: %w", fullPath, readErr)
		}

		info, statErr := entry.Info()
		var updatedAt time.Time
		if statErr == nil {
			updatedAt = info.ModTime()
		}

		text := string(content)
		title := extractHeading(text)
		if title == "" {
			title = strings.TrimSuffix(entry.Name(), filepath.Ext(entry.Name()))
		}
		relPath, _ := filepath.Rel(homeRoot, fullPath)

		notes = append(notes, Note{
			Filename:     entry.Name(),
			RelativePath: filepath.ToSlash(relPath),
			Title:        title,
			Date:         extractDatePrefix(entry.Name(), updatedAt),
			Summary:      extractFirstParagraph(text),
			UpdatedAt:    updatedAt,
		})
	}

	sort.Slice(notes, func(leftIdx int, rightIdx int) bool {
		if notes[leftIdx].Date == notes[rightIdx].Date {
			return notes[leftIdx].Filename < notes[rightIdx].Filename
		}
		return notes[leftIdx].Date > notes[rightIdx].Date
	})

	return notes, nil
}

// ScanArchive reads archived tickets and archived handoffs sorted newest first.
func ScanArchive(homeRoot string, config workspace.Config) ([]ArchivedItem, error) {
	items := make([]ArchivedItem, 0)

	ticketsArchive := filepath.Join(homeRoot, config.TicketsDir, "archive")
	if entries, err := os.ReadDir(ticketsArchive); err == nil {
		for _, entry := range entries {
			if !entry.IsDir() {
				continue
			}
			fullDir := filepath.Join(ticketsArchive, entry.Name())
			info, statErr := entry.Info()
			var updatedAt time.Time
			if statErr == nil {
				updatedAt = info.ModTime()
			}
			relPath, _ := filepath.Rel(homeRoot, fullDir)
			items = append(items, ArchivedItem{
				Kind:         "ticket",
				ID:           entry.Name(),
				Title:        entry.Name(),
				RelativePath: filepath.ToSlash(relPath),
				UpdatedAt:    updatedAt,
			})
		}
	} else if !os.IsNotExist(err) {
		return nil, fmt.Errorf("read tickets archive %s: %w", ticketsArchive, err)
	}

	handoffsArchive := filepath.Join(homeRoot, config.HandoffsDir, "archive")
	if entries, err := os.ReadDir(handoffsArchive); err == nil {
		for _, entry := range entries {
			if entry.IsDir() || !strings.HasSuffix(strings.ToLower(entry.Name()), ".md") {
				continue
			}
			fullFile := filepath.Join(handoffsArchive, entry.Name())
			info, statErr := entry.Info()
			var updatedAt time.Time
			if statErr == nil {
				updatedAt = info.ModTime()
			}
			title := strings.TrimSuffix(entry.Name(), filepath.Ext(entry.Name()))
			if rawContent, readErr := os.ReadFile(fullFile); readErr == nil {
				if heading := extractHeading(string(rawContent)); heading != "" {
					title = heading
				}
			}
			relPath, _ := filepath.Rel(homeRoot, fullFile)
			items = append(items, ArchivedItem{
				Kind:         "handoff",
				ID:           entry.Name(),
				Title:        title,
				RelativePath: filepath.ToSlash(relPath),
				UpdatedAt:    updatedAt,
			})
		}
	} else if !os.IsNotExist(err) {
		return nil, fmt.Errorf("read handoffs archive %s: %w", handoffsArchive, err)
	}

	sort.Slice(items, func(leftIdx int, rightIdx int) bool {
		if items[leftIdx].UpdatedAt.Equal(items[rightIdx].UpdatedAt) {
			return items[leftIdx].ID < items[rightIdx].ID
		}
		return items[leftIdx].UpdatedAt.After(items[rightIdx].UpdatedAt)
	})

	return items, nil
}

// BuildTicketResumePrompt creates a concise resume prompt pointing an agent to a ticket's files.
func BuildTicketResumePrompt(ticket Ticket) string {
	var builder strings.Builder
	fmt.Fprintf(&builder, "Resume ticket %s (%s)", ticket.Key, ticket.Repo)
	if ticket.Branch != "" {
		fmt.Fprintf(&builder, " on branch %s", ticket.Branch)
	}
	builder.WriteString(".\n")
	if len(ticket.Files) > 0 {
		fmt.Fprintf(&builder, "Read: %s.\n", strings.Join(ticket.Files, ", "))
	}
	if ticket.LeftSummary != "" {
		fmt.Fprintf(&builder, "Remaining: %s\n", ticket.LeftSummary)
	} else if ticket.ReviewVerdict != "" {
		fmt.Fprintf(&builder, "Latest review verdict: %s\n", ticket.ReviewVerdict)
	}
	return strings.TrimSpace(builder.String())
}

func extractHeading(markdown string) string {
	lines := strings.Split(strings.ReplaceAll(markdown, "\r\n", "\n"), "\n")
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if strings.HasPrefix(trimmed, "# ") {
			return strings.TrimSpace(strings.TrimPrefix(trimmed, "# "))
		}
	}
	return ""
}

func extractFirstParagraph(markdown string) string {
	lines := strings.Split(strings.ReplaceAll(markdown, "\r\n", "\n"), "\n")
	for _, line := range lines {
		trimmed := strings.TrimSpace(line)
		if trimmed == "" || strings.HasPrefix(trimmed, "#") || strings.HasPrefix(trimmed, "---") {
			continue
		}
		return truncateText(trimmed, 180)
	}
	return ""
}

func hasDecisionsHeading(markdown string) bool {
	lines := strings.Split(strings.ReplaceAll(markdown, "\r\n", "\n"), "\n")
	for _, line := range lines {
		lower := strings.ToLower(strings.TrimSpace(line))
		if strings.HasPrefix(lower, "## ") && strings.Contains(lower, "decision") {
			return true
		}
	}
	return false
}

func stripBoldMarkers(text string) string {
	return strings.ReplaceAll(text, "**", "")
}

func truncateText(text string, limit int) string {
	if len(text) <= limit {
		return text
	}
	return strings.TrimSpace(text[:limit-3]) + "..."
}

func extractDatePrefix(filename string, fallback time.Time) string {
	if match := datePrefixPattern.FindStringSubmatch(filename); len(match) == 2 {
		return match[1]
	}
	if !fallback.IsZero() {
		return fallback.Format("2006-01-02")
	}
	return ""
}

func computeAgeDays(now time.Time, updatedAt time.Time) int {
	if updatedAt.IsZero() || now.Before(updatedAt) {
		return 0
	}
	return int(now.Sub(updatedAt).Hours() / 24)
}

func computeReferenceAge(now time.Time, datePrefix string, updatedAt time.Time) int {
	if datePrefix != "" {
		if parsed, err := time.Parse("2006-01-02", datePrefix); err == nil {
			return computeAgeDays(now, parsed)
		}
	}
	return computeAgeDays(now, updatedAt)
}
