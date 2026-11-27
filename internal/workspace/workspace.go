package workspace

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
)

const (
	defaultTicketsDir   = "tickets"
	defaultHandoffsDir  = "handoffs"
	defaultNotesDir     = "notes"
	defaultTicketStale  = 7
	defaultHandoffStale = 3
	defaultSessionStale = 3
)

// ErrRootNotFound indicates no home-repo root markers were found walking upward.
var ErrRootNotFound = errors.New("home-repo root not found")

// StaleThresholds configures staleness thresholds in days.
type StaleThresholds struct {
	Ticket  int `json:"ticket"`
	Handoff int `json:"handoff"`
	Session int `json:"session"`
}

// RepoOverride defines an extra or overridden repository mapping in .cockpit.json.
type RepoOverride struct {
	Name      string `json:"name"`
	Path      string `json:"path"`
	Remote    string `json:"remote"`
	EntryDocs string `json:"entryDocs"`
	Scope     string `json:"scope"`
}

// Config holds the resolved home-repo configuration (defaults merged with optional .cockpit.json).
type Config struct {
	Name        string            `json:"name"`
	TicketsDir  string            `json:"ticketsDir"`
	HandoffsDir string            `json:"handoffsDir"`
	NotesDir    string            `json:"notesDir"`
	StaleDays   StaleThresholds   `json:"staleDays"`
	Editor      []string          `json:"editor"`
	Trackers    map[string]string `json:"trackers"`
	ExtraRepos  []RepoOverride    `json:"extraRepos"`
}

// RepoMapping represents a target repository declared in AGENTS.md, repos/*.md, or .cockpit.json.
type RepoMapping struct {
	Name         string `json:"name"`
	RawPath      string `json:"rawPath"`
	ResolvedPath string `json:"resolvedPath"`
	Remote       string `json:"remote"`
	EntryDocs    string `json:"entryDocs"`
	Scope        string `json:"scope"`
}

type rawConfig struct {
	Name        string            `json:"name"`
	TicketsDir  string            `json:"ticketsDir"`
	HandoffsDir string            `json:"handoffsDir"`
	NotesDir    string            `json:"notesDir"`
	StaleDays   *StaleThresholds  `json:"staleDays"`
	Editor      json.RawMessage   `json:"editor"`
	Trackers    map[string]string `json:"trackers"`
	ExtraRepos  []RepoOverride    `json:"extraRepos"`
}

// DiscoverRoot walks up from startPath until it finds a home-repo root.
func DiscoverRoot(startPath string) (string, error) {
	if strings.TrimSpace(startPath) == "" {
		return "", fmt.Errorf("discover root: empty start path")
	}

	absPath, err := filepath.Abs(startPath)
	if err != nil {
		return "", fmt.Errorf("resolve start path %s: %w", startPath, err)
	}

	info, err := os.Stat(absPath)
	if err != nil {
		return "", fmt.Errorf("stat start path %s: %w", absPath, err)
	}
	if !info.IsDir() {
		absPath = filepath.Dir(absPath)
	}

	currentDir := absPath
	for {
		if isHomeRepoRoot(currentDir) {
			return currentDir, nil
		}

		parentDir := filepath.Dir(currentDir)
		if parentDir == currentDir {
			return "", fmt.Errorf("%w from %s", ErrRootNotFound, absPath)
		}
		currentDir = parentDir
	}
}

func isHomeRepoRoot(candidateDir string) bool {
	if fileExists(filepath.Join(candidateDir, ".cockpit.json")) {
		return true
	}

	hasAgents := fileExists(filepath.Join(candidateDir, "AGENTS.md"))
	if !hasAgents {
		return false
	}

	return dirExists(filepath.Join(candidateDir, defaultTicketsDir)) ||
		dirExists(filepath.Join(candidateDir, defaultHandoffsDir))
}

func fileExists(path string) bool {
	info, err := os.Stat(path)
	return err == nil && !info.IsDir()
}

func dirExists(path string) bool {
	info, err := os.Stat(path)
	return err == nil && info.IsDir()
}

// LoadConfig loads optional .cockpit.json from homeRoot and applies defaults.
func LoadConfig(homeRoot string) (Config, error) {
	config := Config{
		Name:        filepath.Base(homeRoot),
		TicketsDir:  defaultTicketsDir,
		HandoffsDir: defaultHandoffsDir,
		NotesDir:    defaultNotesDir,
		StaleDays: StaleThresholds{
			Ticket:  defaultTicketStale,
			Handoff: defaultHandoffStale,
			Session: defaultSessionStale,
		},
		Editor:   []string{"code", "-g", "{path}"},
		Trackers: map[string]string{},
	}

	configPath := filepath.Join(homeRoot, ".cockpit.json")
	content, err := os.ReadFile(configPath)
	if errors.Is(err, os.ErrNotExist) {
		return config, nil
	}
	if err != nil {
		return Config{}, fmt.Errorf("read config %s: %w", configPath, err)
	}

	var parsed rawConfig
	if err := json.Unmarshal(content, &parsed); err != nil {
		return Config{}, fmt.Errorf("parse config %s: %w", configPath, err)
	}

	if strings.TrimSpace(parsed.Name) != "" {
		config.Name = strings.TrimSpace(parsed.Name)
	}
	if strings.TrimSpace(parsed.TicketsDir) != "" {
		config.TicketsDir = strings.TrimSpace(parsed.TicketsDir)
	}
	if strings.TrimSpace(parsed.HandoffsDir) != "" {
		config.HandoffsDir = strings.TrimSpace(parsed.HandoffsDir)
	}
	if strings.TrimSpace(parsed.NotesDir) != "" {
		config.NotesDir = strings.TrimSpace(parsed.NotesDir)
	}
	if parsed.StaleDays != nil {
		if parsed.StaleDays.Ticket > 0 {
			config.StaleDays.Ticket = parsed.StaleDays.Ticket
		}
		if parsed.StaleDays.Handoff > 0 {
			config.StaleDays.Handoff = parsed.StaleDays.Handoff
		}
		if parsed.StaleDays.Session > 0 {
			config.StaleDays.Session = parsed.StaleDays.Session
		}
	}
	if len(parsed.Editor) > 0 {
		editorArgs, err := parseEditorField(parsed.Editor)
		if err != nil {
			return Config{}, fmt.Errorf("parse editor in %s: %w", configPath, err)
		}
		if len(editorArgs) > 0 {
			config.Editor = editorArgs
		}
	}
	if parsed.Trackers != nil {
		config.Trackers = parsed.Trackers
	}
	config.ExtraRepos = parsed.ExtraRepos

	return config, nil
}

func parseEditorField(raw json.RawMessage) ([]string, error) {
	var argSlice []string
	if err := json.Unmarshal(raw, &argSlice); err == nil {
		cleaned := make([]string, 0, len(argSlice))
		for _, part := range argSlice {
			trimmed := strings.TrimSpace(part)
			if trimmed != "" {
				cleaned = append(cleaned, trimmed)
			}
		}
		return cleaned, nil
	}

	var argString string
	if err := json.Unmarshal(raw, &argString); err == nil {
		return strings.Fields(argString), nil
	}

	return nil, errors.New("editor must be a string or string array")
}

// ParseRepositories parses repository mappings from AGENTS.md, repos/*.md, and config.ExtraRepos.
func ParseRepositories(homeRoot string, config Config) ([]RepoMapping, error) {
	sourceFiles := []string{filepath.Join(homeRoot, "AGENTS.md")}

	splitPattern := filepath.Join(homeRoot, "repos", "*.md")
	splitFiles, err := filepath.Glob(splitPattern)
	if err == nil && len(splitFiles) > 0 {
		sort.Strings(splitFiles)
		sourceFiles = append(sourceFiles, splitFiles...)
	}

	seen := make(map[string]int)
	mappings := make([]RepoMapping, 0)

	for _, filePath := range sourceFiles {
		content, readErr := os.ReadFile(filePath)
		if errors.Is(readErr, os.ErrNotExist) {
			continue
		}
		if readErr != nil {
			return nil, fmt.Errorf("read repository source %s: %w", filePath, readErr)
		}

		parsed := parseMarkdownRepositoryTables(homeRoot, string(content))
		for _, entry := range parsed {
			if idx, exists := seen[entry.Name]; exists {
				mappings[idx] = entry
				continue
			}
			seen[entry.Name] = len(mappings)
			mappings = append(mappings, entry)
		}
	}

	for _, extra := range config.ExtraRepos {
		if strings.TrimSpace(extra.Name) == "" || strings.TrimSpace(extra.Path) == "" {
			continue
		}
		entry := RepoMapping{
			Name:         strings.TrimSpace(extra.Name),
			RawPath:      strings.TrimSpace(extra.Path),
			ResolvedPath: resolveRepoPath(homeRoot, strings.TrimSpace(extra.Path)),
			Remote:       strings.TrimSpace(extra.Remote),
			EntryDocs:    strings.TrimSpace(extra.EntryDocs),
			Scope:        strings.TrimSpace(extra.Scope),
		}
		if idx, exists := seen[entry.Name]; exists {
			mappings[idx] = entry
			continue
		}
		seen[entry.Name] = len(mappings)
		mappings = append(mappings, entry)
	}

	return mappings, nil
}

func parseMarkdownRepositoryTables(homeRoot string, markdown string) []RepoMapping {
	lines := strings.Split(strings.ReplaceAll(markdown, "\r\n", "\n"), "\n")
	results := make([]RepoMapping, 0)

	for lineIdx := 0; lineIdx < len(lines); lineIdx++ {
		headerLine := strings.TrimSpace(lines[lineIdx])
		if !strings.HasPrefix(headerLine, "|") {
			continue
		}
		if lineIdx+1 >= len(lines) || !isSeparatorRow(lines[lineIdx+1]) {
			continue
		}

		headers := splitTableRow(headerLine)
		colIndex := mapTableColumns(headers)
		if colIndex.repo < 0 || colIndex.path < 0 {
			continue
		}

		for rowIdx := lineIdx + 2; rowIdx < len(lines); rowIdx++ {
			rowLine := strings.TrimSpace(lines[rowIdx])
			if !strings.HasPrefix(rowLine, "|") {
				lineIdx = rowIdx - 1
				break
			}
			cells := splitTableRow(rowLine)
			name := cleanCell(cellAt(cells, colIndex.repo))
			rawPath := cleanCell(cellAt(cells, colIndex.path))
			if name == "" || rawPath == "" {
				continue
			}

			results = append(results, RepoMapping{
				Name:         name,
				RawPath:      rawPath,
				ResolvedPath: resolveRepoPath(homeRoot, rawPath),
				Remote:       cleanCell(cellAt(cells, colIndex.remote)),
				EntryDocs:    cleanCell(cellAt(cells, colIndex.entryDocs)),
				Scope:        cleanCell(cellAt(cells, colIndex.scope)),
			})
			lineIdx = rowIdx
		}
	}

	return results
}

type tableColumns struct {
	repo      int
	path      int
	remote    int
	entryDocs int
	scope     int
}

func mapTableColumns(headers []string) tableColumns {
	cols := tableColumns{repo: -1, path: -1, remote: -1, entryDocs: -1, scope: -1}
	for index, header := range headers {
		normalized := strings.ToLower(cleanCell(header))
		switch normalized {
		case "repo", "repository", "name":
			cols.repo = index
		case "path", "local path":
			cols.path = index
		case "remote", "url", "origin":
			cols.remote = index
		case "entry docs", "entry", "docs":
			cols.entryDocs = index
		case "scope", "description":
			cols.scope = index
		}
	}
	return cols
}

func isSeparatorRow(line string) bool {
	trimmed := strings.TrimSpace(line)
	if !strings.HasPrefix(trimmed, "|") {
		return false
	}
	cells := splitTableRow(trimmed)
	if len(cells) == 0 {
		return false
	}
	for _, cell := range cells {
		stripped := strings.Trim(strings.TrimSpace(cell), "-:")
		if stripped != "" {
			return false
		}
	}
	return true
}

func splitTableRow(line string) []string {
	trimmed := strings.TrimSpace(line)
	trimmed = strings.TrimPrefix(trimmed, "|")
	trimmed = strings.TrimSuffix(trimmed, "|")
	return strings.Split(trimmed, "|")
}

func cellAt(cells []string, index int) string {
	if index < 0 || index >= len(cells) {
		return ""
	}
	return cells[index]
}

func cleanCell(value string) string {
	trimmed := strings.TrimSpace(value)
	if strings.HasPrefix(trimmed, "`") && strings.HasSuffix(trimmed, "`") && len(trimmed) >= 2 {
		trimmed = strings.TrimSuffix(strings.TrimPrefix(trimmed, "`"), "`")
	}
	return strings.TrimSpace(trimmed)
}

func resolveRepoPath(homeRoot string, rawPath string) string {
	nativePath := filepath.FromSlash(rawPath)
	if filepath.IsAbs(nativePath) {
		return filepath.Clean(nativePath)
	}
	return filepath.Clean(filepath.Join(homeRoot, nativePath))
}
