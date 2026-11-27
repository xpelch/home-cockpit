package prstatus

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os/exec"
	"strings"
	"time"

	"github.com/xpelch/home-cockpit/internal/workspace"
)

const (
	detailsTimeout   = 8 * time.Second
	maxCommentsLimit = 15
	maxCommentRunes  = 1200
)

// PRCheck summarizes one CI status check on a pull request or merge request.
type PRCheck struct {
	Name       string          `json:"name"`
	Status     string          `json:"status"`
	Conclusion CheckConclusion `json:"conclusion"`
	DetailsURL string          `json:"detailsUrl,omitempty"`
}

// PRComment represents one PR comment or submitted review body.
type PRComment struct {
	Author    string `json:"author"`
	Body      string `json:"body"`
	CreatedAt string `json:"createdAt"`
	Path      string `json:"path,omitempty"`
	URL       string `json:"url,omitempty"`
}

// PRDetails captures live CI checks, review state, and discussion metadata for a PR/MR.
type PRDetails struct {
	Number         int         `json:"number"`
	Title          string      `json:"title"`
	State          string      `json:"state"`
	Draft          bool        `json:"draft"`
	URL            string      `json:"url"`
	BaseBranch     string      `json:"baseBranch"`
	HeadBranch     string      `json:"headBranch"`
	ReviewDecision string      `json:"reviewDecision,omitempty"`
	Mergeable      string      `json:"mergeable,omitempty"`
	Additions      int         `json:"additions"`
	Deletions      int         `json:"deletions"`
	ChangedFiles   int         `json:"changedFiles"`
	Checks         []PRCheck   `json:"checks"`
	Comments       []PRComment `json:"comments"`
	Notice         string      `json:"notice,omitempty"`
}

type githubPRDetailsPayload struct {
	Number            int                       `json:"number"`
	Title             string                    `json:"title"`
	State             string                    `json:"state"`
	IsDraft           bool                      `json:"isDraft"`
	URL               string                    `json:"url"`
	BaseRefName       string                    `json:"baseRefName"`
	HeadRefName       string                    `json:"headRefName"`
	ReviewDecision    string                    `json:"reviewDecision"`
	Mergeable         string                    `json:"mergeable"`
	Additions         int                       `json:"additions"`
	Deletions         int                       `json:"deletions"`
	ChangedFiles      int                       `json:"changedFiles"`
	StatusCheckRollup []githubRollupDetailEntry `json:"statusCheckRollup"`
	Comments          []githubCommentPayload    `json:"comments"`
	Reviews           []githubReviewPayload     `json:"reviews"`
}

type githubRollupDetailEntry struct {
	Name       string `json:"name"`
	Context    string `json:"context"`
	Status     string `json:"status"`
	Conclusion string `json:"conclusion"`
	State      string `json:"state"`
	DetailsURL string `json:"detailsUrl"`
	TargetURL  string `json:"targetUrl"`
}

type githubAuthorPayload struct {
	Login string `json:"login"`
}

type githubCommentPayload struct {
	Author    githubAuthorPayload `json:"author"`
	Body      string              `json:"body"`
	CreatedAt string              `json:"createdAt"`
	URL       string              `json:"url"`
}

type githubReviewPayload struct {
	Author      githubAuthorPayload `json:"author"`
	Body        string              `json:"body"`
	State       string              `json:"state"`
	SubmittedAt string              `json:"submittedAt"`
}

// ParseGitHubPRDetails decodes `gh pr view --json ...` output.
func ParseGitHubPRDetails(raw []byte) (PRDetails, error) {
	var payload githubPRDetailsPayload
	if err := json.Unmarshal(raw, &payload); err != nil {
		return PRDetails{}, fmt.Errorf("decode github PR details: %w", err)
	}

	checks := make([]PRCheck, 0, len(payload.StatusCheckRollup))
	for _, entry := range payload.StatusCheckRollup {
		name := strings.TrimSpace(entry.Name)
		if name == "" {
			name = strings.TrimSpace(entry.Context)
		}
		if name == "" {
			name = "Unnamed check"
		}
		detailsURL := strings.TrimSpace(entry.DetailsURL)
		if detailsURL == "" {
			detailsURL = strings.TrimSpace(entry.TargetURL)
		}
		checks = append(checks, PRCheck{
			Name:       name,
			Status:     strings.ToLower(strings.TrimSpace(entry.Status)),
			Conclusion: normalizeCheckConclusion(entry.Status, entry.Conclusion, entry.State),
			DetailsURL: detailsURL,
		})
	}

	comments := make([]PRComment, 0)
	for _, comment := range payload.Comments {
		body := clipRunes(strings.TrimSpace(comment.Body), maxCommentRunes)
		if body == "" {
			continue
		}
		author := strings.TrimSpace(comment.Author.Login)
		if author == "" {
			author = "unknown"
		}
		comments = append(comments, PRComment{
			Author:    author,
			Body:      body,
			CreatedAt: comment.CreatedAt,
			URL:       comment.URL,
		})
	}
	for _, review := range payload.Reviews {
		body := clipRunes(strings.TrimSpace(review.Body), maxCommentRunes)
		if body == "" {
			continue
		}
		author := strings.TrimSpace(review.Author.Login)
		if author == "" {
			author = "reviewer"
		}
		comments = append(comments, PRComment{
			Author:    author,
			Body:      body,
			CreatedAt: review.SubmittedAt,
		})
	}

	if len(comments) > maxCommentsLimit {
		comments = comments[len(comments)-maxCommentsLimit:]
	}

	return PRDetails{
		Number:         payload.Number,
		Title:          payload.Title,
		State:          strings.ToUpper(strings.TrimSpace(payload.State)),
		Draft:          payload.IsDraft,
		URL:            payload.URL,
		BaseBranch:     payload.BaseRefName,
		HeadBranch:     payload.HeadRefName,
		ReviewDecision: payload.ReviewDecision,
		Mergeable:      payload.Mergeable,
		Additions:      payload.Additions,
		Deletions:      payload.Deletions,
		ChangedFiles:   payload.ChangedFiles,
		Checks:         checks,
		Comments:       comments,
	}, nil
}

func normalizeCheckConclusion(status string, conclusion string, state string) CheckConclusion {
	upperConclusion := strings.ToUpper(strings.TrimSpace(conclusion))
	upperState := strings.ToUpper(strings.TrimSpace(state))
	upperStatus := strings.ToUpper(strings.TrimSpace(status))

	switch {
	case upperConclusion == "FAILURE" || upperConclusion == "TIMED_OUT" || upperConclusion == "CANCELLED" || upperState == "FAILURE" || upperState == "ERROR":
		return CheckFail
	case upperStatus != "" && upperStatus != "COMPLETED":
		return CheckPending
	case upperState == "PENDING" || upperState == "EXPECTED":
		return CheckPending
	case upperConclusion == "SUCCESS" || upperConclusion == "NEUTRAL" || upperConclusion == "SKIPPED" || upperState == "SUCCESS":
		return CheckPass
	default:
		return CheckNone
	}
}

type gitlabMRDetailsPayload struct {
	IID          int    `json:"iid"`
	Title        string `json:"title"`
	State        string `json:"state"`
	Draft        bool   `json:"draft"`
	WorkInProg   bool   `json:"work_in_progress"`
	WebURL       string `json:"web_url"`
	TargetBranch string `json:"target_branch"`
	SourceBranch string `json:"source_branch"`
	MergeStatus  string `json:"merge_status"`
}

// ParseGitLabMRDetails decodes `glab mr view --output json` output.
func ParseGitLabMRDetails(raw []byte) (PRDetails, error) {
	var payload gitlabMRDetailsPayload
	if err := json.Unmarshal(raw, &payload); err != nil {
		return PRDetails{}, fmt.Errorf("decode gitlab MR details: %w", err)
	}
	state := "OPEN"
	switch strings.ToLower(strings.TrimSpace(payload.State)) {
	case "merged":
		state = "MERGED"
	case "closed":
		state = "CLOSED"
	}

	return PRDetails{
		Number:     payload.IID,
		Title:      payload.Title,
		State:      state,
		Draft:      payload.Draft || payload.WorkInProg,
		URL:        payload.WebURL,
		BaseBranch: payload.TargetBranch,
		HeadBranch: payload.SourceBranch,
		Mergeable:  payload.MergeStatus,
		Checks:     []PRCheck{},
		Comments:   []PRComment{},
	}, nil
}

// FetchPRDetails queries live checks and comments for one PR/MR via gh or glab.
func (fetcher *Fetcher) FetchPRDetails(
	ctx context.Context,
	repo workspace.RepoMapping,
	prNumber int,
) (PRDetails, error) {
	if prNumber <= 0 {
		return PRDetails{}, fmt.Errorf("PR number must be positive")
	}

	cmdCtx, cancel := context.WithTimeout(ctx, detailsTimeout)
	defer cancel()

	provider, ownerRepo := parseRemote(repo.Remote)
	switch provider {
	case "github":
		args := []string{
			"pr", "view", fmt.Sprintf("%d", prNumber),
		}
		if ownerRepo != "" {
			args = append(args, "--repo", ownerRepo)
		}
		args = append(args,
			"--json",
			"number,title,state,isDraft,url,baseRefName,headRefName,reviewDecision,mergeable,additions,deletions,changedFiles,statusCheckRollup,comments,reviews",
		)
		raw, err := fetcher.runner.Run(cmdCtx, repo.ResolvedPath, "gh", args...)
		if err != nil {
			if errors.Is(err, exec.ErrNotFound) {
				return PRDetails{Number: prNumber, Notice: "gh CLI not installed"}, nil
			}
			return PRDetails{Number: prNumber, Notice: fmt.Sprintf("gh pr view unavailable: %s", strings.TrimSpace(string(raw)))}, nil
		}
		return ParseGitHubPRDetails(raw)

	case "gitlab":
		raw, err := fetcher.runner.Run(cmdCtx, repo.ResolvedPath, "glab", "mr", "view", fmt.Sprintf("%d", prNumber), "--output", "json")
		if err != nil {
			if errors.Is(err, exec.ErrNotFound) {
				return PRDetails{Number: prNumber, Notice: "glab CLI not installed"}, nil
			}
			return PRDetails{Number: prNumber, Notice: fmt.Sprintf("glab mr view unavailable: %s", strings.TrimSpace(string(raw)))}, nil
		}
		return ParseGitLabMRDetails(raw)

	default:
		return PRDetails{Number: prNumber, Notice: "Unsupported PR host for live details"}, nil
	}
}

func clipRunes(value string, maxLen int) string {
	runes := []rune(value)
	if len(runes) <= maxLen {
		return value
	}
	return string(runes[:maxLen]) + "..."
}
