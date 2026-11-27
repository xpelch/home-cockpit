package actions

import (
	"context"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	"github.com/xpelch/home-cockpit/internal/gitinfo"
	"github.com/xpelch/home-cockpit/internal/workspace"
)

var (
	validTicketKeyPattern = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$`)
	validBranchPattern    = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$`)
)

// SpawnLaneInput configures creating a ticket folder, optional worktree, and terminal launch.
type SpawnLaneInput struct {
	HomeRoot       string
	TicketsDir     string
	Repo           workspace.RepoMapping
	TicketKey      string
	Branch         string
	BaseBranch     string
	Harness        string
	PermissionMode string
	Prompt         string
	CreateWorktree bool
	LaunchTerminal bool
}

// SpawnLaneResult summarizes the created ticket state and worktree location.
type SpawnLaneResult struct {
	TicketKey        string `json:"ticketKey"`
	TicketDir        string `json:"ticketDir"`
	StateFile        string `json:"stateFile"`
	RepoName         string `json:"repoName"`
	Branch           string `json:"branch"`
	WorktreePath     string `json:"worktreePath"`
	Harness          string `json:"harness"`
	TerminalLaunched bool   `json:"terminalLaunched"`
}

// SpawnLane creates tickets/<KEY>/state.md, optionally adds an isolated git worktree, and optionally opens a terminal.
func SpawnLane(
	ctx context.Context,
	runner gitinfo.CommandRunner,
	input SpawnLaneInput,
	now time.Time,
) (SpawnLaneResult, error) {
	ticketKey, err := validateTicketKey(input.TicketKey)
	if err != nil {
		return SpawnLaneResult{}, err
	}

	branch, err := validateLaneBranch(input.Branch, ticketKey, input.BaseBranch)
	if err != nil {
		return SpawnLaneResult{}, err
	}

	harness := strings.TrimSpace(input.Harness)
	if harness != "" && harness != "claude" && harness != "codex" && harness != "antigravity" {
		return SpawnLaneResult{}, fmt.Errorf("unsupported harness %q", harness)
	}
	permissionMode, err := NormalizePermissionMode(input.PermissionMode, PermissionDefault)
	if err != nil {
		return SpawnLaneResult{}, err
	}

	repoInfo, statErr := os.Stat(input.Repo.ResolvedPath)
	if statErr != nil || !repoInfo.IsDir() {
		return SpawnLaneResult{}, fmt.Errorf("repository %q is not cloned locally at %s", input.Repo.Name, input.Repo.ResolvedPath)
	}

	ticketsDir := strings.TrimSpace(input.TicketsDir)
	if ticketsDir == "" {
		ticketsDir = "tickets"
	}

	rawTicketDir := filepath.Join(input.HomeRoot, ticketsDir, ticketKey)
	ticketDir, err := ResolveWithinAllowedRoots(rawTicketDir, []string{input.HomeRoot})
	if err != nil {
		return SpawnLaneResult{}, fmt.Errorf("resolve ticket dir: %w", err)
	}
	if _, err := os.Stat(ticketDir); err == nil {
		return SpawnLaneResult{}, fmt.Errorf("%w: ticket %s", ErrAlreadyExists, ticketKey)
	}

	targetDir := input.Repo.ResolvedPath
	if input.CreateWorktree {
		worktreePath := filepath.Join(filepath.Dir(input.Repo.ResolvedPath), input.Repo.Name+"-"+ticketKey)
		if _, err := os.Stat(worktreePath); err == nil {
			return SpawnLaneResult{}, fmt.Errorf("%w: worktree %s", ErrAlreadyExists, worktreePath)
		}
		if err := createLaneWorktree(ctx, runner, input.Repo.ResolvedPath, worktreePath, branch, input.BaseBranch); err != nil {
			return SpawnLaneResult{}, err
		}
		targetDir = worktreePath
	}

	if err := os.MkdirAll(ticketDir, 0o755); err != nil {
		return SpawnLaneResult{}, fmt.Errorf("create ticket directory %s: %w", ticketDir, err)
	}

	stateFileAbs := filepath.Join(ticketDir, "state.md")
	stateMarkdown := buildLaneStateMarkdown(ticketKey, input.Repo.Name, targetDir, branch, harness, input.Prompt, now)
	if err := os.WriteFile(stateFileAbs, []byte(stateMarkdown), 0o644); err != nil {
		return SpawnLaneResult{}, fmt.Errorf("write %s: %w", stateFileAbs, err)
	}

	relTicketDir, err := filepath.Rel(input.HomeRoot, ticketDir)
	if err != nil {
		relTicketDir = filepath.Join(ticketsDir, ticketKey)
	}
	relStateFile, err := filepath.Rel(input.HomeRoot, stateFileAbs)
	if err != nil {
		relStateFile = filepath.Join(ticketsDir, ticketKey, "state.md")
	}

	terminalLaunched := false
	if input.LaunchTerminal {
		if err := OpenLaneInTerminal(ctx, runner, targetDir, harness, ticketKey, stateFileAbs, permissionMode); err != nil {
			return SpawnLaneResult{}, err
		}
		terminalLaunched = true
	}

	return SpawnLaneResult{
		TicketKey:        ticketKey,
		TicketDir:        filepath.ToSlash(relTicketDir),
		StateFile:        filepath.ToSlash(relStateFile),
		RepoName:         input.Repo.Name,
		Branch:           branch,
		WorktreePath:     targetDir,
		Harness:          harness,
		TerminalLaunched: terminalLaunched,
	}, nil
}

func validateTicketKey(rawKey string) (string, error) {
	trimmed := strings.TrimSpace(rawKey)
	if !validTicketKeyPattern.MatchString(trimmed) || strings.Contains(trimmed, "..") || strings.EqualFold(trimmed, "archive") {
		return "", fmt.Errorf("invalid ticket key %q", rawKey)
	}
	return trimmed, nil
}

func validateLaneBranch(rawBranch string, ticketKey string, baseBranch string) (string, error) {
	branch := strings.TrimSpace(rawBranch)
	if branch == "" {
		branch = "feat/" + ticketKey
	}
	if !validBranchPattern.MatchString(branch) ||
		strings.Contains(branch, "..") ||
		strings.Contains(branch, "//") ||
		strings.Contains(branch, "@{") ||
		strings.HasSuffix(branch, "/") ||
		strings.HasSuffix(branch, ".lock") {
		return "", fmt.Errorf("invalid branch name %q", branch)
	}
	if IsProtectedBranch(branch, baseBranch) {
		return "", fmt.Errorf("protected branch %q cannot be used for a new lane", branch)
	}
	return branch, nil
}

func createLaneWorktree(
	ctx context.Context,
	runner gitinfo.CommandRunner,
	repoPath string,
	worktreePath string,
	branch string,
	baseBranch string,
) error {
	verifyCtx, verifyCancel := context.WithTimeout(ctx, editorTimeout)
	defer verifyCancel()

	_, branchExistsErr := runner.Run(verifyCtx, repoPath, "git", "rev-parse", "--verify", "--quiet", "refs/heads/"+branch)

	addCtx, addCancel := context.WithTimeout(ctx, remotePushTimeout)
	defer addCancel()

	var (
		output []byte
		addErr error
	)
	if branchExistsErr == nil {
		output, addErr = runner.Run(addCtx, repoPath, "git", "worktree", "add", worktreePath, branch)
	} else {
		baseRef := strings.TrimSpace(baseBranch)
		if baseRef == "" {
			baseRef = "HEAD"
		}
		output, addErr = runner.Run(addCtx, repoPath, "git", "worktree", "add", "-b", branch, worktreePath, baseRef)
	}
	if addErr != nil {
		return fmt.Errorf("git worktree add %s: %w (%s)", worktreePath, addErr, strings.TrimSpace(string(output)))
	}
	return nil
}

func buildLaneStateMarkdown(
	ticketKey string,
	repoName string,
	targetDir string,
	branch string,
	harness string,
	prompt string,
	now time.Time,
) string {
	agentLabel := harness
	if agentLabel == "" {
		agentLabel = "terminal"
	}
	leftText := strings.TrimSpace(prompt)
	if leftText == "" {
		leftText = "Kick off implementation in worktree."
	}

	var builder strings.Builder
	fmt.Fprintf(&builder, "# %s\n\n", ticketKey)
	fmt.Fprintf(&builder, "- Repo: %s\n", repoName)
	fmt.Fprintf(&builder, "- Worktree: %s, branch `%s`\n", targetDir, branch)
	fmt.Fprintf(&builder, "- Created: %s\n", now.UTC().Format(time.RFC3339))
	fmt.Fprintf(&builder, "- Agent: %s\n\n", agentLabel)
	builder.WriteString("## Left\n\n")
	fmt.Fprintf(&builder, "- %s\n", leftText)
	return builder.String()
}
