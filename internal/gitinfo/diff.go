package gitinfo

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const (
	inspectTimeout    = 10 * time.Second
	maxDiffBytes      = 256 * 1024
	maxUntrackedBytes = 128 * 1024
)

// ChangedFile represents a modified, staged, or untracked file from git status.
type ChangedFile struct {
	Path           string `json:"path"`
	IndexStatus    string `json:"indexStatus"`
	WorktreeStatus string `json:"worktreeStatus"`
	Kind           string `json:"kind"`
	Staged         bool   `json:"staged"`
	Unstaged       bool   `json:"unstaged"`
}

// CommitSummary represents a single commit entry from git log.
type CommitSummary struct {
	Hash         string `json:"hash"`
	ShortHash    string `json:"shortHash"`
	Subject      string `json:"subject"`
	Author       string `json:"author"`
	RelativeTime string `json:"relativeTime"`
}

// WorkingTreeInspection holds live status, diff, and commit history for a repo or worktree.
type WorkingTreeInspection struct {
	Path          string          `json:"path"`
	Branch        string          `json:"branch"`
	BaseBranch    string          `json:"baseBranch,omitempty"`
	Ahead         int             `json:"ahead"`
	Behind        int             `json:"behind"`
	Files         []ChangedFile   `json:"files"`
	Commits       []CommitSummary `json:"commits"`
	DiffStat      string          `json:"diffStat"`
	Diff          string          `json:"diff"`
	DiffTruncated bool            `json:"diffTruncated"`
}

// ParseChangedFiles parses `git status --porcelain=v1` entries into structured ChangedFile values.
func ParseChangedFiles(porcelainOutput string) []ChangedFile {
	files := make([]ChangedFile, 0)
	lines := strings.Split(strings.ReplaceAll(porcelainOutput, "\r\n", "\n"), "\n")
	for _, rawLine := range lines {
		line := strings.TrimRight(rawLine, "\r")
		if len(line) < 4 || strings.HasPrefix(line, "## ") {
			continue
		}

		indexCode := string(line[0])
		worktreeCode := string(line[1])
		pathPart := strings.TrimSpace(line[3:])
		if pathPart == "" {
			continue
		}
		if (indexCode == "R" || worktreeCode == "R" || indexCode == "C") && strings.Contains(pathPart, " -> ") {
			segments := strings.SplitN(pathPart, " -> ", 2)
			pathPart = strings.TrimSpace(segments[1])
		}
		pathPart = strings.Trim(pathPart, `"`)

		kind := classifyFileKind(indexCode, worktreeCode)
		files = append(files, ChangedFile{
			Path:           filepath.ToSlash(pathPart),
			IndexStatus:    indexCode,
			WorktreeStatus: worktreeCode,
			Kind:           kind,
			Staged:         indexCode != " " && indexCode != "?",
			Unstaged:       worktreeCode != " ",
		})
	}
	return files
}

func classifyFileKind(indexCode string, worktreeCode string) string {
	pair := indexCode + worktreeCode
	if pair == "??" {
		return "untracked"
	}
	if pair == "UU" || pair == "AA" || pair == "DD" || indexCode == "U" || worktreeCode == "U" {
		return "conflicted"
	}
	if indexCode == "R" || worktreeCode == "R" {
		return "renamed"
	}
	if indexCode == "A" || worktreeCode == "A" {
		return "added"
	}
	if indexCode == "D" || worktreeCode == "D" {
		return "deleted"
	}
	return "modified"
}

// ParseCommitLog parses unit-separator-delimited `git log` lines into CommitSummary slices.
func ParseCommitLog(logOutput string) []CommitSummary {
	commits := make([]CommitSummary, 0)
	lines := strings.Split(strings.ReplaceAll(logOutput, "\r\n", "\n"), "\n")
	for _, rawLine := range lines {
		trimmed := strings.TrimSpace(rawLine)
		if trimmed == "" {
			continue
		}
		fields := strings.SplitN(trimmed, "\x1f", 5)
		if len(fields) < 5 {
			continue
		}
		commits = append(commits, CommitSummary{
			Hash:         fields[0],
			ShortHash:    fields[1],
			Subject:      fields[2],
			Author:       fields[3],
			RelativeTime: fields[4],
		})
	}
	return commits
}

// InspectWorkingTree inspects changed files, commit history, and unified diff inside targetDir.
func (inspector *Inspector) InspectWorkingTree(
	ctx context.Context,
	targetDir string,
	baseBranch string,
) (WorkingTreeInspection, error) {
	info, err := os.Stat(targetDir)
	if err != nil || !info.IsDir() {
		return WorkingTreeInspection{}, fmt.Errorf("target directory unavailable: %s", targetDir)
	}

	cmdCtx, cancel := context.WithTimeout(ctx, inspectTimeout)
	defer cancel()

	rawStatus, err := inspector.runner.Run(cmdCtx, targetDir, "git", "status", "--porcelain=v1", "-b")
	if err != nil {
		return WorkingTreeInspection{}, fmt.Errorf("git status in %s: %w (%s)", targetDir, err, strings.TrimSpace(string(rawStatus)))
	}

	branch, ahead, behind, _ := ParsePorcelainStatus(string(rawStatus))
	files := ParseChangedFiles(string(rawStatus))

	resolvedBase := strings.TrimSpace(baseBranch)
	if resolvedBase == "" {
		resolvedBase = inspector.readDefaultBranch(cmdCtx, targetDir)
	}
	if resolvedBase == "" {
		resolvedBase = "main"
	}

	commits := inspector.readCommits(cmdCtx, targetDir, resolvedBase, ahead)
	diffStat := inspector.readDiffStat(cmdCtx, targetDir)
	diffText, truncated := inspector.readWorkingDiff(cmdCtx, targetDir)

	return WorkingTreeInspection{
		Path:          targetDir,
		Branch:        branch,
		BaseBranch:    resolvedBase,
		Ahead:         ahead,
		Behind:        behind,
		Files:         files,
		Commits:       commits,
		DiffStat:      diffStat,
		Diff:          diffText,
		DiffTruncated: truncated,
	}, nil
}

func (inspector *Inspector) readCommits(
	ctx context.Context,
	targetDir string,
	baseBranch string,
	ahead int,
) []CommitSummary {
	const logFormat = "--format=%H\x1f%h\x1f%s\x1f%an\x1f%ar"
	if baseBranch != "" {
		rangeSpec := "origin/" + strings.TrimPrefix(baseBranch, "origin/") + "..HEAD"
		if rawLog, err := inspector.runner.Run(ctx, targetDir, "git", "log", logFormat, "-n", "25", rangeSpec); err == nil {
			parsed := ParseCommitLog(string(rawLog))
			if len(parsed) > 0 || ahead > 0 {
				return parsed
			}
		}
	}

	rawRecent, err := inspector.runner.Run(ctx, targetDir, "git", "log", logFormat, "-n", "10", "HEAD")
	if err != nil {
		return []CommitSummary{}
	}
	return ParseCommitLog(string(rawRecent))
}

func (inspector *Inspector) readDiffStat(ctx context.Context, targetDir string) string {
	rawStat, err := inspector.runner.Run(ctx, targetDir, "git", "diff", "--stat", "HEAD")
	if err != nil {
		rawStat, err = inspector.runner.Run(ctx, targetDir, "git", "diff", "--stat")
		if err != nil {
			return ""
		}
	}
	return strings.TrimSpace(string(rawStat))
}

func (inspector *Inspector) readWorkingDiff(ctx context.Context, targetDir string) (string, bool) {
	rawDiff, err := inspector.runner.Run(ctx, targetDir, "git", "diff", "HEAD")
	if err != nil {
		rawDiff, err = inspector.runner.Run(ctx, targetDir, "git", "diff")
		if err != nil {
			return "", false
		}
	}
	return truncateUTF8(string(rawDiff), maxDiffBytes)
}

// InspectFileDiff returns the unified diff for relativeFile, or synthesizes an added-file preview for untracked files.
func (inspector *Inspector) InspectFileDiff(
	ctx context.Context,
	targetDir string,
	relativeFile string,
) (string, bool, error) {
	trimmed := strings.TrimSpace(relativeFile)
	if trimmed == "" || filepath.IsAbs(filepath.FromSlash(trimmed)) {
		return "", false, fmt.Errorf("invalid relative file path")
	}
	cleaned := filepath.ToSlash(filepath.Clean(filepath.FromSlash(trimmed)))
	if cleaned == "." || cleaned == ".." || strings.HasPrefix(cleaned, "../") {
		return "", false, fmt.Errorf("file path escapes target repository")
	}

	cmdCtx, cancel := context.WithTimeout(ctx, inspectTimeout)
	defer cancel()

	rawDiff, err := inspector.runner.Run(cmdCtx, targetDir, "git", "diff", "HEAD", "--", cleaned)
	if err != nil {
		rawDiff, _ = inspector.runner.Run(cmdCtx, targetDir, "git", "diff", "--", cleaned)
	}
	if len(bytes.TrimSpace(rawDiff)) > 0 {
		diffText, truncated := truncateUTF8(string(rawDiff), maxDiffBytes)
		return diffText, truncated, nil
	}

	return readUntrackedFileDiff(targetDir, cleaned)
}

func readUntrackedFileDiff(targetDir string, cleanRelPath string) (string, bool, error) {
	absRoot, err := filepath.Abs(targetDir)
	if err != nil {
		return "", false, fmt.Errorf("resolve repository root: %w", err)
	}
	candidate := filepath.Join(absRoot, filepath.FromSlash(cleanRelPath))
	absCandidate, err := filepath.Abs(candidate)
	if err != nil {
		return "", false, fmt.Errorf("resolve target file: %w", err)
	}
	rel, err := filepath.Rel(absRoot, absCandidate)
	if err != nil || rel == ".." || strings.HasPrefix(rel, ".."+string(filepath.Separator)) {
		return "", false, fmt.Errorf("file path escapes repository root")
	}

	fileHandle, err := os.Open(absCandidate)
	if err != nil {
		return "", false, fmt.Errorf("open untracked file %s: %w", cleanRelPath, err)
	}
	defer fileHandle.Close()

	info, err := fileHandle.Stat()
	if err != nil || info.IsDir() {
		return "", false, fmt.Errorf("cannot diff directory %s", cleanRelPath)
	}

	rawBytes, err := io.ReadAll(io.LimitReader(fileHandle, maxUntrackedBytes+1))
	if err != nil {
		return "", false, fmt.Errorf("read %s: %w", cleanRelPath, err)
	}
	if bytes.IndexByte(rawBytes, 0) >= 0 {
		return fmt.Sprintf("--- /dev/null\n+++ b/%s\n@@ -0,0 +1 @@\n+Binary file (preview unavailable)\n", cleanRelPath), false, nil
	}

	truncated := len(rawBytes) > maxUntrackedBytes
	if truncated {
		rawBytes = rawBytes[:maxUntrackedBytes]
	}

	content := strings.ReplaceAll(string(rawBytes), "\r\n", "\n")
	lines := strings.Split(strings.TrimSuffix(content, "\n"), "\n")
	var builder strings.Builder
	fmt.Fprintf(&builder, "--- /dev/null\n+++ b/%s\n@@ -0,0 +1,%d @@\n", cleanRelPath, len(lines))
	for _, line := range lines {
		builder.WriteByte('+')
		builder.WriteString(line)
		builder.WriteByte('\n')
	}
	return builder.String(), truncated, nil
}

func truncateUTF8(value string, limit int) (string, bool) {
	if len(value) <= limit {
		return value, false
	}
	cut := limit
	for cut > 0 && (value[cut]&0xC0) == 0x80 {
		cut--
	}
	return value[:cut], true
}
