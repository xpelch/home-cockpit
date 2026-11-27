package gitinfo

import (
	"context"
	"fmt"
	"os"
	"os/exec"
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
	defaultWorkers = 4
	commandTimeout = 5 * time.Second
)

// CommandRunner executes an external command without a shell.
type CommandRunner interface {
	Run(ctx context.Context, dir string, name string, args ...string) ([]byte, error)
}

// ExecRunner runs commands via os/exec.CommandContext.
type ExecRunner struct{}

// Run executes name with args inside dir.
func (runner ExecRunner) Run(ctx context.Context, dir string, name string, args ...string) ([]byte, error) {
	command := exec.CommandContext(ctx, name, args...)
	if dir != "" {
		command.Dir = dir
	}
	if name == "git" {
		command.Env = append(os.Environ(), "GIT_TERMINAL_PROMPT=0")
	}
	return command.CombinedOutput()
}

// WorktreeStatus describes an attached git worktree for a mapped repository.
type WorktreeStatus struct {
	Path       string   `json:"path"`
	Branch     string   `json:"branch"`
	DirtyCount int      `json:"dirtyCount"`
	DirtyFiles []string `json:"dirtyFiles,omitempty"`
	IsClean    bool     `json:"isClean"`
	IsMerged   bool     `json:"isMerged"`
	IsDetached bool     `json:"isDetached"`
}

// FileConflict reports a repository-relative file modified across two or more checkouts.
type FileConflict struct {
	File     string   `json:"file"`
	Branches []string `json:"branches"`
	Paths    []string `json:"paths"`
}

// RepoStatus describes live git state for one mapped repository.
type RepoStatus struct {
	Name                 string           `json:"name"`
	RawPath              string           `json:"rawPath"`
	Path                 string           `json:"path"`
	Remote               string           `json:"remote"`
	Scope                string           `json:"scope"`
	Missing              bool             `json:"missing"`
	Branch               string           `json:"branch"`
	DefaultBranch        string           `json:"defaultBranch,omitempty"`
	Ahead                int              `json:"ahead"`
	Behind               int              `json:"behind"`
	DirtyCount           int              `json:"dirtyCount"`
	DirtyFiles           []string         `json:"dirtyFiles,omitempty"`
	Worktrees            []WorktreeStatus `json:"worktrees"`
	RemoteBranches       []string         `json:"remoteBranches,omitempty"`
	MergedRemoteBranches []string         `json:"mergedRemoteBranches,omitempty"`
	OpenPRs              int              `json:"openPrs"`
	Error                string           `json:"error,omitempty"`
}

// Inspector queries live git status across mapped repositories.
type Inspector struct {
	runner  CommandRunner
	workers int
}

// NewInspector creates an Inspector backed by runner.
func NewInspector(runner CommandRunner) *Inspector {
	return &Inspector{
		runner:  runner,
		workers: defaultWorkers,
	}
}

// InspectAll checks git status and attached worktrees concurrently across repos.
func (inspector *Inspector) InspectAll(ctx context.Context, repos []workspace.RepoMapping) []RepoStatus {
	results := make([]RepoStatus, len(repos))
	if len(repos) == 0 {
		return results
	}

	jobs := make(chan int, len(repos))
	for index := range repos {
		jobs <- index
	}
	close(jobs)

	workerCount := inspector.workers
	if len(repos) < workerCount {
		workerCount = len(repos)
	}

	var waitGroup sync.WaitGroup
	for workerIdx := 0; workerIdx < workerCount; workerIdx++ {
		waitGroup.Add(1)
		go func() {
			defer waitGroup.Done()
			for repoIndex := range jobs {
				results[repoIndex] = inspector.inspectOne(ctx, repos[repoIndex])
			}
		}()
	}
	waitGroup.Wait()

	return results
}

// VerifyWorktreeClean verifies worktreePath is an attached non-main worktree of repoPath and reads its live status.
func (inspector *Inspector) VerifyWorktreeClean(ctx context.Context, repoPath string, worktreePath string) (WorktreeStatus, bool, error) {
	cmdCtx, cancel := context.WithTimeout(ctx, commandTimeout)
	defer cancel()

	rawWorktrees, err := inspector.runner.Run(cmdCtx, repoPath, "git", "worktree", "list", "--porcelain")
	if err != nil {
		return WorktreeStatus{}, false, fmt.Errorf("list worktrees in %s: %w", repoPath, err)
	}

	targetKey := normalizePathKey(worktreePath)
	mergedBranches := inspector.readMergedBranches(cmdCtx, repoPath)
	parsed := ParseWorktreeList(string(rawWorktrees), repoPath)

	for _, candidate := range parsed {
		if normalizePathKey(candidate.Path) != targetKey {
			continue
		}
		wtStatusRaw, statusErr := inspector.runner.Run(cmdCtx, candidate.Path, "git", "status", "--porcelain=v1")
		if statusErr != nil {
			return WorktreeStatus{}, true, fmt.Errorf("check status of %s: %w", candidate.Path, statusErr)
		}
		_, _, _, dirtyCount := ParsePorcelainStatus(string(wtStatusRaw))
		candidate.DirtyCount = dirtyCount
		candidate.IsClean = dirtyCount == 0
		if !candidate.IsDetached && mergedBranches[candidate.Branch] {
			candidate.IsMerged = true
		}
		return candidate, true, nil
	}

	return WorktreeStatus{}, false, nil
}

func (inspector *Inspector) inspectOne(ctx context.Context, mapping workspace.RepoMapping) RepoStatus {
	status := RepoStatus{
		Name:      mapping.Name,
		RawPath:   mapping.RawPath,
		Path:      mapping.ResolvedPath,
		Remote:    mapping.Remote,
		Scope:     mapping.Scope,
		Worktrees: []WorktreeStatus{},
	}

	info, err := os.Stat(mapping.ResolvedPath)
	if err != nil || !info.IsDir() {
		status.Missing = true
		return status
	}

	cmdCtx, cancel := context.WithTimeout(ctx, commandTimeout)
	defer cancel()

	rawStatus, err := inspector.runner.Run(cmdCtx, mapping.ResolvedPath, "git", "status", "--porcelain=v1", "-b")
	if err != nil {
		status.Error = strings.TrimSpace(err.Error())
		return status
	}

	branch, ahead, behind, dirtyCount := ParsePorcelainStatus(string(rawStatus))
	status.Branch = branch
	status.Ahead = ahead
	status.Behind = behind
	status.DirtyCount = dirtyCount
	status.DirtyFiles = ParsePorcelainDirtyFiles(string(rawStatus))

	rawWorktrees, wtErr := inspector.runner.Run(cmdCtx, mapping.ResolvedPath, "git", "worktree", "list", "--porcelain")
	if wtErr != nil {
		return status
	}

	mergedBranches := inspector.readMergedBranches(cmdCtx, mapping.ResolvedPath)
	parsedWorktrees := ParseWorktreeList(string(rawWorktrees), mapping.ResolvedPath)

	for index := range parsedWorktrees {
		wtPath := parsedWorktrees[index].Path
		if wtStatusRaw, err := inspector.runner.Run(cmdCtx, wtPath, "git", "status", "--porcelain=v1"); err == nil {
			_, _, _, wtDirty := ParsePorcelainStatus(string(wtStatusRaw))
			parsedWorktrees[index].DirtyCount = wtDirty
			parsedWorktrees[index].DirtyFiles = ParsePorcelainDirtyFiles(string(wtStatusRaw))
			parsedWorktrees[index].IsClean = wtDirty == 0
		}
		if !parsedWorktrees[index].IsDetached && mergedBranches[parsedWorktrees[index].Branch] {
			parsedWorktrees[index].IsMerged = true
		}
	}

	status.Worktrees = parsedWorktrees
	status.DefaultBranch = inspector.readDefaultBranch(cmdCtx, mapping.ResolvedPath)
	status.RemoteBranches = inspector.readRemoteBranches(cmdCtx, mapping.ResolvedPath)
	status.MergedRemoteBranches = inspector.readMergedRemoteBranches(cmdCtx, mapping.ResolvedPath, status.DefaultBranch)
	return status
}

func (inspector *Inspector) readDefaultBranch(ctx context.Context, repoDir string) string {
	raw, err := inspector.runner.Run(ctx, repoDir, "git", "symbolic-ref", "--short", "refs/remotes/origin/HEAD")
	if err != nil {
		return ""
	}
	trimmed := strings.TrimSpace(string(raw))
	return strings.TrimPrefix(trimmed, "origin/")
}

func (inspector *Inspector) readRemoteBranches(ctx context.Context, repoDir string) []string {
	raw, err := inspector.runner.Run(ctx, repoDir, "git", "for-each-ref", "--format=%(refname:short)", "refs/remotes/origin")
	if err != nil {
		return nil
	}
	return ParseRemoteBranches(string(raw))
}

func (inspector *Inspector) readMergedRemoteBranches(ctx context.Context, repoDir string, defaultBranch string) []string {
	raw, err := inspector.runner.Run(ctx, repoDir, "git", "branch", "-r", "--merged")
	if err != nil {
		return nil
	}
	return ParseMergedRemoteBranches(string(raw), defaultBranch)
}

// ParseRemoteBranches parses `git for-each-ref --format=%(refname:short) refs/remotes/origin` output.
func ParseRemoteBranches(output string) []string {
	branches := make([]string, 0)
	for _, rawLine := range strings.Split(strings.ReplaceAll(output, "\r\n", "\n"), "\n") {
		trimmed := strings.TrimSpace(rawLine)
		if trimmed == "" || trimmed == "origin" || trimmed == "origin/HEAD" {
			continue
		}
		if strings.HasPrefix(trimmed, "origin/") {
			name := strings.TrimPrefix(trimmed, "origin/")
			if name != "" {
				branches = append(branches, name)
			}
		}
	}
	return branches
}

// ParseMergedRemoteBranches parses `git branch -r --merged` output, excluding default & protected branches.
func ParseMergedRemoteBranches(output string, defaultBranch string) []string {
	branches := make([]string, 0)
	for _, rawLine := range strings.Split(strings.ReplaceAll(output, "\r\n", "\n"), "\n") {
		trimmed := strings.TrimSpace(rawLine)
		if trimmed == "" || strings.Contains(trimmed, "->") {
			continue
		}
		if !strings.HasPrefix(trimmed, "origin/") {
			continue
		}
		name := strings.TrimPrefix(trimmed, "origin/")
		if isProtectedRemoteBranch(name, defaultBranch) {
			continue
		}
		branches = append(branches, name)
	}
	return branches
}

func isProtectedRemoteBranch(branch string, defaultBranch string) bool {
	trimmed := strings.TrimSpace(branch)
	if trimmed == "" || trimmed == "HEAD" || strings.EqualFold(trimmed, defaultBranch) {
		return true
	}
	lower := strings.ToLower(trimmed)
	switch lower {
	case "main", "master", "dev", "develop", "staging", "production", "prod", "trunk", "release", "releases":
		return true
	}
	return strings.HasPrefix(lower, "releases_") ||
		strings.HasPrefix(lower, "release_") ||
		strings.HasPrefix(lower, "release/") ||
		strings.HasSuffix(lower, "_prod") ||
		strings.HasSuffix(lower, "-prod")
}

func (inspector *Inspector) readMergedBranches(ctx context.Context, repoDir string) map[string]bool {
	merged := make(map[string]bool)
	rawMerged, err := inspector.runner.Run(ctx, repoDir, "git", "branch", "--merged")
	if err != nil {
		return merged
	}
	lines := strings.Split(strings.ReplaceAll(string(rawMerged), "\r\n", "\n"), "\n")
	for _, line := range lines {
		name := strings.TrimSpace(strings.TrimPrefix(strings.TrimSpace(line), "*"))
		name = strings.TrimSpace(strings.TrimPrefix(name, "+"))
		if name != "" {
			merged[name] = true
		}
	}
	return merged
}

var (
	aheadPattern  = regexp.MustCompile(`ahead (\d+)`)
	behindPattern = regexp.MustCompile(`behind (\d+)`)
)

// ParsePorcelainStatus parses `git status --porcelain=v1 -b` output.
func ParsePorcelainStatus(output string) (branch string, ahead int, behind int, dirtyCount int) {
	lines := strings.Split(strings.ReplaceAll(output, "\r\n", "\n"), "\n")
	for _, line := range lines {
		if line == "" {
			continue
		}
		if strings.HasPrefix(line, "## ") {
			header := strings.TrimPrefix(line, "## ")
			branch = parseBranchHeader(header)
			if match := aheadPattern.FindStringSubmatch(header); len(match) == 2 {
				ahead, _ = strconv.Atoi(match[1])
			}
			if match := behindPattern.FindStringSubmatch(header); len(match) == 2 {
				behind, _ = strconv.Atoi(match[1])
			}
			continue
		}
		dirtyCount++
	}
	return branch, ahead, behind, dirtyCount
}

func parseBranchHeader(header string) string {
	if strings.HasPrefix(header, "No commits yet on ") {
		return strings.TrimPrefix(header, "No commits yet on ")
	}
	if strings.HasPrefix(header, "HEAD (no branch)") {
		return "HEAD (detached)"
	}
	if idx := strings.Index(header, "..."); idx >= 0 {
		return header[:idx]
	}
	if idx := strings.Index(header, " ["); idx >= 0 {
		return header[:idx]
	}
	return strings.TrimSpace(header)
}

// ParseWorktreeList parses `git worktree list --porcelain` excluding mainRepoPath.
func ParseWorktreeList(output string, mainRepoPath string) []WorktreeStatus {
	normalizedMain := normalizePathKey(mainRepoPath)
	blocks := strings.Split(strings.ReplaceAll(output, "\r\n", "\n"), "\n\n")
	worktrees := make([]WorktreeStatus, 0)

	for _, block := range blocks {
		trimmedBlock := strings.TrimSpace(block)
		if trimmedBlock == "" {
			continue
		}

		var (
			wtPath     string
			branch     string
			isBare     bool
			isDetached bool
		)
		for _, line := range strings.Split(trimmedBlock, "\n") {
			switch {
			case strings.HasPrefix(line, "worktree "):
				wtPath = filepath.Clean(filepath.FromSlash(strings.TrimPrefix(line, "worktree ")))
			case strings.HasPrefix(line, "branch "):
				ref := strings.TrimPrefix(line, "branch ")
				branch = strings.TrimPrefix(ref, "refs/heads/")
			case line == "bare":
				isBare = true
			case line == "detached":
				isDetached = true
				if branch == "" {
					branch = "HEAD (detached)"
				}
			}
		}

		if isBare || wtPath == "" || normalizePathKey(wtPath) == normalizedMain {
			continue
		}
		if branch == "" || branch == "HEAD (detached)" {
			isDetached = true
		}

		worktrees = append(worktrees, WorktreeStatus{
			Path:       wtPath,
			Branch:     branch,
			IsDetached: isDetached,
		})
	}

	return worktrees
}

func normalizePathKey(path string) string {
	cleaned := filepath.Clean(filepath.FromSlash(path))
	return strings.ToLower(cleaned)
}

// ParsePorcelainDirtyFiles extracts normalized repository-relative file paths from `git status --porcelain=v1` output.
func ParsePorcelainDirtyFiles(output string) []string {
	const maxTrackedDirtyFiles = 200
	seen := make(map[string]bool)
	files := make([]string, 0)
	lines := strings.Split(strings.ReplaceAll(output, "\r\n", "\n"), "\n")
	for _, line := range lines {
		if len(line) < 4 || strings.HasPrefix(line, "## ") {
			continue
		}
		pathPart := strings.TrimSpace(line[3:])
		if arrowIdx := strings.Index(pathPart, " -> "); arrowIdx >= 0 {
			pathPart = strings.TrimSpace(pathPart[arrowIdx+4:])
		}
		pathPart = strings.Trim(pathPart, `"`)
		normalized := filepath.ToSlash(pathPart)
		if normalized == "" || seen[normalized] {
			continue
		}
		seen[normalized] = true
		files = append(files, normalized)
		if len(files) >= maxTrackedDirtyFiles {
			break
		}
	}
	return files
}

// DetectFileConflicts finds repository-relative files with uncommitted edits in two or more checkouts.
func DetectFileConflicts(status RepoStatus) []FileConflict {
	type checkoutTouch struct {
		branch string
		path   string
	}
	byFile := make(map[string][]checkoutTouch)
	recordFiles := func(branch string, targetPath string, dirtyFiles []string) {
		seenLocal := make(map[string]bool, len(dirtyFiles))
		label := strings.TrimSpace(branch)
		if label == "" {
			label = filepath.Base(targetPath)
		}
		for _, file := range dirtyFiles {
			if seenLocal[file] {
				continue
			}
			seenLocal[file] = true
			byFile[file] = append(byFile[file], checkoutTouch{branch: label, path: targetPath})
		}
	}

	recordFiles(status.Branch, status.Path, status.DirtyFiles)
	for _, worktree := range status.Worktrees {
		recordFiles(worktree.Branch, worktree.Path, worktree.DirtyFiles)
	}

	conflicts := make([]FileConflict, 0)
	for file, touches := range byFile {
		if len(touches) < 2 {
			continue
		}
		branches := make([]string, 0, len(touches))
		paths := make([]string, 0, len(touches))
		for _, touch := range touches {
			branches = append(branches, touch.branch)
			paths = append(paths, touch.path)
		}
		conflicts = append(conflicts, FileConflict{
			File:     file,
			Branches: branches,
			Paths:    paths,
		})
	}
	sort.Slice(conflicts, func(left int, right int) bool {
		return conflicts[left].File < conflicts[right].File
	})
	return conflicts
}
