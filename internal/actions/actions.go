package actions

import (
	"context"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"time"

	"github.com/xpelch/home-cockpit/internal/gitinfo"
	"github.com/xpelch/home-cockpit/internal/workspace"
)

const editorTimeout = 5 * time.Second

// ErrPathOutsideWorkspace is returned when a target path escapes all allowed workspace roots.
var (
	ErrPathOutsideWorkspace = errors.New("path is outside allowed workspace roots")
	ErrUnsafeWorktree       = errors.New("worktree cannot be removed safely")
	ErrUnsafeRemoteBranch   = errors.New("remote branch cannot be deleted safely")
	ErrAlreadyExists        = errors.New("destination already exists")
	ErrInvalidItemName      = errors.New("invalid archive item name")
)

// ResolveWithinAllowedRoots resolves targetPath and checks it sits inside at least one root in allowedRoots.
func ResolveWithinAllowedRoots(targetPath string, allowedRoots []string) (string, error) {
	if strings.TrimSpace(targetPath) == "" {
		return "", fmt.Errorf("empty target path")
	}

	absTarget, err := filepath.Abs(filepath.FromSlash(targetPath))
	if err != nil {
		return "", fmt.Errorf("resolve target path %s: %w", targetPath, err)
	}
	canonicalTarget := evalExistingOrClean(absTarget)

	for _, root := range allowedRoots {
		if strings.TrimSpace(root) == "" {
			continue
		}
		absRoot, rootErr := filepath.Abs(filepath.FromSlash(root))
		if rootErr != nil {
			continue
		}
		canonicalRoot := evalExistingOrClean(absRoot)

		if isWithinRoot(canonicalTarget, canonicalRoot) {
			return canonicalTarget, nil
		}
	}

	return "", fmt.Errorf("%w: %s", ErrPathOutsideWorkspace, targetPath)
}

func evalExistingOrClean(absPath string) string {
	resolved, err := filepath.EvalSymlinks(absPath)
	if err == nil {
		return filepath.Clean(resolved)
	}
	return filepath.Clean(absPath)
}

func isWithinRoot(targetPath string, rootPath string) bool {
	relPath, err := filepath.Rel(rootPath, targetPath)
	if err != nil {
		return false
	}
	if relPath == "." {
		return true
	}
	if relPath == ".." || strings.HasPrefix(relPath, ".."+string(filepath.Separator)) {
		return false
	}
	return !filepath.IsAbs(relPath)
}

// OpenInEditor invokes the configured editor command with resolvedPath substituted for {path}.
func OpenInEditor(
	ctx context.Context,
	runner gitinfo.CommandRunner,
	editorTemplate []string,
	resolvedPath string,
) error {
	if len(editorTemplate) == 0 {
		editorTemplate = []string{"code", "-g", "{path}"}
	}

	executable := editorTemplate[0]
	args := make([]string, 0, len(editorTemplate)-1)
	replaced := false
	for _, token := range editorTemplate[1:] {
		if strings.Contains(token, "{path}") {
			args = append(args, strings.ReplaceAll(token, "{path}", resolvedPath))
			replaced = true
		} else {
			args = append(args, token)
		}
	}
	if !replaced {
		args = append(args, resolvedPath)
	}

	cmdCtx, cancel := context.WithTimeout(ctx, editorTimeout)
	defer cancel()

	if _, err := runner.Run(cmdCtx, "", executable, args...); err != nil {
		return fmt.Errorf("launch editor %s: %w", executable, err)
	}
	return nil
}

// ArchiveTicket moves tickets/<key> into tickets/archive/<key> atomically without overwriting.
func ArchiveTicket(homeRoot string, config workspace.Config, ticketKey string) (string, error) {
	if err := validateSingleSegment(ticketKey); err != nil {
		return "", err
	}
	ticketsRoot := filepath.Join(homeRoot, config.TicketsDir)
	sourceDir := filepath.Join(ticketsRoot, ticketKey)
	destDir := filepath.Join(ticketsRoot, "archive", ticketKey)
	return moveWithinRoot(homeRoot, sourceDir, destDir, true)
}

// RestoreTicket moves tickets/archive/<key> back to tickets/<key> without overwriting.
func RestoreTicket(homeRoot string, config workspace.Config, ticketKey string) (string, error) {
	if err := validateSingleSegment(ticketKey); err != nil {
		return "", err
	}
	ticketsRoot := filepath.Join(homeRoot, config.TicketsDir)
	sourceDir := filepath.Join(ticketsRoot, "archive", ticketKey)
	destDir := filepath.Join(ticketsRoot, ticketKey)
	return moveWithinRoot(homeRoot, sourceDir, destDir, true)
}

// ArchiveHandoff moves handoffs/<filename> into handoffs/archive/<filename> without overwriting.
func ArchiveHandoff(homeRoot string, config workspace.Config, filename string) (string, error) {
	if err := validateSingleSegment(filename); err != nil {
		return "", err
	}
	handoffsRoot := filepath.Join(homeRoot, config.HandoffsDir)
	sourceFile := filepath.Join(handoffsRoot, filename)
	destFile := filepath.Join(handoffsRoot, "archive", filename)
	return moveWithinRoot(homeRoot, sourceFile, destFile, false)
}

// RestoreHandoff moves handoffs/archive/<filename> back to handoffs/<filename> without overwriting.
func RestoreHandoff(homeRoot string, config workspace.Config, filename string) (string, error) {
	if err := validateSingleSegment(filename); err != nil {
		return "", err
	}
	handoffsRoot := filepath.Join(homeRoot, config.HandoffsDir)
	sourceFile := filepath.Join(handoffsRoot, "archive", filename)
	destFile := filepath.Join(handoffsRoot, filename)
	return moveWithinRoot(homeRoot, sourceFile, destFile, false)
}

func validateSingleSegment(name string) error {
	trimmed := strings.TrimSpace(name)
	if trimmed == "" || trimmed == "." || trimmed == ".." || strings.EqualFold(trimmed, "archive") {
		return fmt.Errorf("%w: %q", ErrInvalidItemName, name)
	}
	if strings.ContainsAny(trimmed, `/\`) {
		return fmt.Errorf("%w: %q", ErrInvalidItemName, name)
	}
	return nil
}

func moveWithinRoot(homeRoot string, sourcePath string, destPath string, expectDir bool) (string, error) {
	resolvedSrc, err := ResolveWithinAllowedRoots(sourcePath, []string{homeRoot})
	if err != nil {
		return "", err
	}
	resolvedDst, err := ResolveWithinAllowedRoots(destPath, []string{homeRoot})
	if err != nil {
		return "", err
	}

	srcInfo, err := os.Stat(resolvedSrc)
	if err != nil {
		return "", fmt.Errorf("stat source %s: %w", resolvedSrc, err)
	}
	if expectDir && !srcInfo.IsDir() {
		return "", fmt.Errorf("expected directory at %s", resolvedSrc)
	}
	if !expectDir && srcInfo.IsDir() {
		return "", fmt.Errorf("expected file at %s", resolvedSrc)
	}

	if _, statErr := os.Stat(resolvedDst); statErr == nil {
		return "", fmt.Errorf("%w: %s", ErrAlreadyExists, resolvedDst)
	}

	if err := os.MkdirAll(filepath.Dir(resolvedDst), 0o755); err != nil {
		return "", fmt.Errorf("create destination parent %s: %w", filepath.Dir(resolvedDst), err)
	}

	if err := os.Rename(resolvedSrc, resolvedDst); err != nil {
		return "", fmt.Errorf("move %s to %s: %w", resolvedSrc, resolvedDst, err)
	}

	relDst, relErr := filepath.Rel(homeRoot, resolvedDst)
	if relErr != nil {
		return resolvedDst, nil
	}
	return filepath.ToSlash(relDst), nil
}

// RemoveCleanMergedWorktree runs `git worktree remove` only when the live worktree is clean, attached, and merged.
func RemoveCleanMergedWorktree(
	ctx context.Context,
	runner gitinfo.CommandRunner,
	repoPath string,
	worktreePath string,
	liveStatus gitinfo.WorktreeStatus,
	prMerged bool,
) error {
	if liveStatus.IsDetached {
		return fmt.Errorf("%w: detached HEAD worktrees (pool/gate slots) are protected", ErrUnsafeWorktree)
	}
	if !liveStatus.IsClean {
		return fmt.Errorf("%w: worktree has %d uncommitted changes", ErrUnsafeWorktree, liveStatus.DirtyCount)
	}
	if !liveStatus.IsMerged && !prMerged {
		return fmt.Errorf("%w: branch %q is neither git-merged nor PR-merged", ErrUnsafeWorktree, liveStatus.Branch)
	}

	cmdCtx, cancel := context.WithTimeout(ctx, editorTimeout)
	defer cancel()

	output, err := runner.Run(cmdCtx, repoPath, "git", "worktree", "remove", worktreePath)
	if err != nil {
		return fmt.Errorf("git worktree remove %s: %w (%s)", worktreePath, err, strings.TrimSpace(string(output)))
	}
	return nil
}

const remotePushTimeout = 15 * time.Second

// IsProtectedBranch reports whether branch must never be deleted on origin.
func IsProtectedBranch(branch string, defaultBranch string) bool {
	trimmed := strings.TrimSpace(branch)
	if trimmed == "" || trimmed == "HEAD" || trimmed == "HEAD (detached)" {
		return true
	}
	if defaultBranch != "" && strings.EqualFold(trimmed, strings.TrimSpace(defaultBranch)) {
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

// RemoteBranchFailure describes one remote branch sweep error.
type RemoteBranchFailure struct {
	Branch string
	Err    error
}

func isMissingRemoteRefError(output string) bool {
	return strings.Contains(strings.ToLower(output), "remote ref does not exist")
}

// PruneStaleRemoteTrackingRef removes a stale local origin/<branch> tracking ref when it is already gone upstream.
func PruneStaleRemoteTrackingRef(
	ctx context.Context,
	runner gitinfo.CommandRunner,
	repoPath string,
	branch string,
) error {
	trimmed := strings.TrimPrefix(strings.TrimSpace(branch), "origin/")
	if trimmed == "" {
		return fmt.Errorf("%w: remote branch name is empty", ErrUnsafeRemoteBranch)
	}

	cmdCtx, cancel := context.WithTimeout(ctx, editorTimeout)
	defer cancel()

	output, err := runner.Run(cmdCtx, repoPath, "git", "branch", "-dr", "origin/"+trimmed)
	if err != nil {
		if strings.Contains(strings.ToLower(string(output)), "not found") {
			return nil
		}
		return fmt.Errorf("git branch -dr origin/%s: %w (%s)", trimmed, err, strings.TrimSpace(string(output)))
	}
	return nil
}

// DeleteMergedRemoteBranch runs `git push origin --delete <branch>` only when merged and non-protected.
func DeleteMergedRemoteBranch(
	ctx context.Context,
	runner gitinfo.CommandRunner,
	repoPath string,
	branch string,
	defaultBranch string,
	isMerged bool,
) error {
	trimmed := strings.TrimPrefix(strings.TrimSpace(branch), "origin/")
	if IsProtectedBranch(trimmed, defaultBranch) {
		return fmt.Errorf("%w: %q is a protected branch", ErrUnsafeRemoteBranch, trimmed)
	}
	if !isMerged {
		return fmt.Errorf("%w: %q is not merged", ErrUnsafeRemoteBranch, trimmed)
	}

	cmdCtx, cancel := context.WithTimeout(ctx, remotePushTimeout)
	defer cancel()

	output, err := runner.Run(cmdCtx, repoPath, "git", "push", "origin", "--delete", trimmed)
	if err != nil {
		if isMissingRemoteRefError(string(output)) {
			return PruneStaleRemoteTrackingRef(ctx, runner, repoPath, trimmed)
		}
		return fmt.Errorf("git push origin --delete %s: %w (%s)", trimmed, err, strings.TrimSpace(string(output)))
	}
	return nil
}

// ListLiveOriginBranches queries live branch heads on origin via `git ls-remote --heads origin`.
func ListLiveOriginBranches(ctx context.Context, runner gitinfo.CommandRunner, repoPath string) (map[string]bool, error) {
	cmdCtx, cancel := context.WithTimeout(ctx, remotePushTimeout)
	defer cancel()

	output, err := runner.Run(cmdCtx, repoPath, "git", "ls-remote", "--heads", "origin")
	if err != nil {
		return nil, fmt.Errorf("git ls-remote --heads origin: %w (%s)", err, strings.TrimSpace(string(output)))
	}

	liveHeads := make(map[string]bool)
	for _, rawLine := range strings.Split(strings.ReplaceAll(string(output), "\r\n", "\n"), "\n") {
		line := strings.TrimSpace(rawLine)
		if line == "" {
			continue
		}
		parts := strings.SplitN(line, "\t", 2)
		if len(parts) != 2 {
			continue
		}
		refName := strings.TrimSpace(parts[1])
		if strings.HasPrefix(refName, "refs/heads/") {
			branchName := strings.TrimPrefix(refName, "refs/heads/")
			if branchName != "" {
				liveHeads[branchName] = true
			}
		}
	}
	return liveHeads, nil
}

// DeleteMergedRemoteBranchesBatch deletes live merged remote branches in one batched push and prunes stale local refs.
func DeleteMergedRemoteBranchesBatch(
	ctx context.Context,
	runner gitinfo.CommandRunner,
	repoPath string,
	branches []string,
	defaultBranch string,
	mergedSet map[string]bool,
) ([]string, []RemoteBranchFailure) {
	var (
		succeeded []string
		failed    []RemoteBranchFailure
		eligible  []string
		seen      = make(map[string]bool, len(branches))
	)

	for _, rawBranch := range branches {
		cleanBranch := strings.TrimPrefix(strings.TrimSpace(rawBranch), "origin/")
		if seen[cleanBranch] {
			continue
		}
		seen[cleanBranch] = true

		if IsProtectedBranch(cleanBranch, defaultBranch) {
			failed = append(failed, RemoteBranchFailure{
				Branch: cleanBranch,
				Err:    fmt.Errorf("%w: %q is a protected branch", ErrUnsafeRemoteBranch, cleanBranch),
			})
			continue
		}
		if !mergedSet[cleanBranch] {
			failed = append(failed, RemoteBranchFailure{
				Branch: cleanBranch,
				Err:    fmt.Errorf("%w: %q is not merged", ErrUnsafeRemoteBranch, cleanBranch),
			})
			continue
		}
		eligible = append(eligible, cleanBranch)
	}

	if len(eligible) == 0 {
		return succeeded, failed
	}

	liveHeads, lsErr := ListLiveOriginBranches(ctx, runner, repoPath)
	if lsErr != nil {
		for _, branch := range eligible {
			if err := DeleteMergedRemoteBranch(ctx, runner, repoPath, branch, defaultBranch, true); err != nil {
				failed = append(failed, RemoteBranchFailure{Branch: branch, Err: err})
			} else {
				succeeded = append(succeeded, branch)
			}
		}
		return succeeded, failed
	}

	var staleLocal []string
	var liveOnOrigin []string
	for _, branch := range eligible {
		if liveHeads[branch] {
			liveOnOrigin = append(liveOnOrigin, branch)
		} else {
			staleLocal = append(staleLocal, branch)
		}
	}

	for _, branch := range staleLocal {
		if err := PruneStaleRemoteTrackingRef(ctx, runner, repoPath, branch); err != nil {
			failed = append(failed, RemoteBranchFailure{Branch: branch, Err: err})
		} else {
			succeeded = append(succeeded, branch)
		}
	}

	if len(liveOnOrigin) == 0 {
		return succeeded, failed
	}

	batchTimeout := remotePushTimeout + time.Duration(len(liveOnOrigin))*2*time.Second
	if batchTimeout > 60*time.Second {
		batchTimeout = 60 * time.Second
	}
	cmdCtx, cancel := context.WithTimeout(ctx, batchTimeout)
	defer cancel()

	pushArgs := append([]string{"push", "origin", "--delete"}, liveOnOrigin...)
	if _, err := runner.Run(cmdCtx, repoPath, "git", pushArgs...); err == nil {
		succeeded = append(succeeded, liveOnOrigin...)
		return succeeded, failed
	}

	for _, branch := range liveOnOrigin {
		if err := DeleteMergedRemoteBranch(ctx, runner, repoPath, branch, defaultBranch, true); err != nil {
			failed = append(failed, RemoteBranchFailure{Branch: branch, Err: err})
		} else {
			succeeded = append(succeeded, branch)
		}
	}
	return succeeded, failed
}
