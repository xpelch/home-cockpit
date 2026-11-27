package prstatus

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os/exec"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/xpelch/home-cockpit/internal/gitinfo"
	"github.com/xpelch/home-cockpit/internal/scanner"
	"github.com/xpelch/home-cockpit/internal/workspace"
)

const (
	defaultCacheTTL = 60 * time.Second
	prTimeout       = 5 * time.Second
)

// CheckConclusion summarizes CI check state for an open PR or MR.
type CheckConclusion string

const (
	CheckNone    CheckConclusion = "none"
	CheckPass    CheckConclusion = "pass"
	CheckFail    CheckConclusion = "fail"
	CheckPending CheckConclusion = "pending"
)

// PullRequest describes an open or merged PR/MR returned by gh/glab.
type PullRequest struct {
	Number        int             `json:"number"`
	Title         string          `json:"title"`
	State         string          `json:"state"`
	Draft         bool            `json:"draft"`
	Branch        string          `json:"branch"`
	HeadRefOid    string          `json:"headRefOid,omitempty"`
	URL           string          `json:"url"`
	MergedAt      string          `json:"mergedAt,omitempty"`
	ClosingIssues []int           `json:"closingIssues,omitempty"`
	Checks        CheckConclusion `json:"checks"`
	Provider      string          `json:"provider"`
}

// FetchResult holds PRs grouped by mapped repo name plus any non-fatal notice.
type FetchResult struct {
	ByRepo map[string][]PullRequest `json:"byRepo"`
	Notice string                   `json:"notice,omitempty"`
}

// Clock provides the current time for cache expiry.
type Clock interface {
	Now() time.Time
}

type realClock struct{}

func (realClock) Now() time.Time {
	return time.Now()
}

// Fetcher loads open and merged PR/MR metadata via gh/glab with a short TTL cache.
type Fetcher struct {
	runner gitinfo.CommandRunner
	clock  Clock
	ttl    time.Duration

	mu        sync.Mutex
	cachedAt  time.Time
	hasCached bool
	cached    FetchResult
}

// NewFetcher constructs a Fetcher with a 60s TTL cache.
func NewFetcher(runner gitinfo.CommandRunner) *Fetcher {
	return NewFetcherWithClock(runner, realClock{}, defaultCacheTTL)
}

// NewFetcherWithClock constructs a Fetcher with explicit Clock and TTL (useful in tests).
func NewFetcherWithClock(runner gitinfo.CommandRunner, clock Clock, ttl time.Duration) *Fetcher {
	return &Fetcher{
		runner: runner,
		clock:  clock,
		ttl:    ttl,
	}
}

// FetchAll queries gh/glab in read-only mode across repos, gracefully degrading if unavailable.
func (fetcher *Fetcher) FetchAll(ctx context.Context, repos []workspace.RepoMapping, forceRefresh bool) FetchResult {
	fetcher.mu.Lock()
	if !forceRefresh && fetcher.hasCached && fetcher.clock.Now().Sub(fetcher.cachedAt) < fetcher.ttl {
		snapshot := cloneFetchResult(fetcher.cached)
		fetcher.mu.Unlock()
		return snapshot
	}
	fetcher.mu.Unlock()

	result := FetchResult{
		ByRepo: make(map[string][]PullRequest, len(repos)),
	}
	notices := make([]string, 0)

	for _, repo := range repos {
		if strings.TrimSpace(repo.Remote) == "" {
			continue
		}

		provider, ownerRepo := parseRemote(repo.Remote)
		switch provider {
		case "github":
			prs, notice := fetcher.fetchGitHub(ctx, repo.ResolvedPath, ownerRepo)
			if notice != "" {
				notices = appendUnique(notices, notice)
			}
			if len(prs) > 0 {
				result.ByRepo[repo.Name] = prs
			}
		case "gitlab":
			prs, notice := fetcher.fetchGitLab(ctx, repo.ResolvedPath)
			if notice != "" {
				notices = appendUnique(notices, notice)
			}
			if len(prs) > 0 {
				result.ByRepo[repo.Name] = prs
			}
		}
	}

	if len(notices) > 0 {
		result.Notice = strings.Join(notices, " · ")
	}

	fetcher.mu.Lock()
	fetcher.cached = cloneFetchResult(result)
	fetcher.cachedAt = fetcher.clock.Now()
	fetcher.hasCached = true
	fetcher.mu.Unlock()

	return result
}

func (fetcher *Fetcher) fetchGitHub(ctx context.Context, repoDir string, ownerRepo string) ([]PullRequest, string) {
	if ownerRepo == "" {
		return nil, ""
	}
	cmdCtx, cancel := context.WithTimeout(ctx, prTimeout)
	defer cancel()

	raw, err := fetcher.runner.Run(
		cmdCtx,
		repoDir,
		"gh",
		"pr",
		"list",
		"--repo",
		ownerRepo,
		"--state",
		"all",
		"--json",
		"number,title,state,isDraft,headRefName,headRefOid,url,mergedAt,closingIssuesReferences,statusCheckRollup",
		"--limit",
		"60",
	)
	if err != nil {
		if errors.Is(err, exec.ErrNotFound) {
			return nil, "gh CLI not installed (PR status skipped)"
		}
		return nil, "gh PR lookup unavailable for some repos"
	}

	prs, parseErr := ParseGitHubPRs(raw)
	if parseErr != nil {
		return nil, "gh PR response parse warning"
	}
	return prs, ""
}

func (fetcher *Fetcher) fetchGitLab(ctx context.Context, repoDir string) ([]PullRequest, string) {
	cmdCtx, cancel := context.WithTimeout(ctx, prTimeout)
	defer cancel()

	raw, err := fetcher.runner.Run(cmdCtx, repoDir, "glab", "mr", "list", "--all", "--output", "json")
	if err != nil {
		if errors.Is(err, exec.ErrNotFound) {
			return nil, "glab CLI not installed (MR status skipped)"
		}
		return nil, "glab MR lookup unavailable for some repos"
	}

	prs, parseErr := ParseGitLabMRs(raw)
	if parseErr != nil {
		return nil, "glab MR response parse warning"
	}
	return prs, ""
}

type githubPRPayload struct {
	Number            int                  `json:"number"`
	Title             string               `json:"title"`
	State             string               `json:"state"`
	IsDraft           bool                 `json:"isDraft"`
	HeadRefName       string               `json:"headRefName"`
	HeadRefOid        string               `json:"headRefOid"`
	URL               string               `json:"url"`
	MergedAt          string               `json:"mergedAt"`
	ClosingIssues     []githubClosingIssue `json:"closingIssuesReferences"`
	StatusCheckRollup []githubCheckItem    `json:"statusCheckRollup"`
}

type githubClosingIssue struct {
	Number int `json:"number"`
}

type githubCheckItem struct {
	State      string `json:"state"`
	Status     string `json:"status"`
	Conclusion string `json:"conclusion"`
}

// ParseGitHubPRs decodes `gh pr list --json ...` output.
func ParseGitHubPRs(raw []byte) ([]PullRequest, error) {
	var items []githubPRPayload
	if err := json.Unmarshal(raw, &items); err != nil {
		return nil, fmt.Errorf("decode github PR list: %w", err)
	}

	result := make([]PullRequest, 0, len(items))
	for _, item := range items {
		state := strings.ToUpper(strings.TrimSpace(item.State))
		if state == "" {
			if item.MergedAt != "" {
				state = "MERGED"
			} else {
				state = "OPEN"
			}
		}

		closing := make([]int, 0, len(item.ClosingIssues))
		for _, issueRef := range item.ClosingIssues {
			if issueRef.Number > 0 {
				closing = append(closing, issueRef.Number)
			}
		}

		result = append(result, PullRequest{
			Number:        item.Number,
			Title:         item.Title,
			State:         state,
			Draft:         item.IsDraft,
			Branch:        item.HeadRefName,
			HeadRefOid:    item.HeadRefOid,
			URL:           item.URL,
			MergedAt:      item.MergedAt,
			ClosingIssues: closing,
			Checks:        summarizeGitHubChecks(item.StatusCheckRollup),
			Provider:      "github",
		})
	}
	return result, nil
}

func summarizeGitHubChecks(checks []githubCheckItem) CheckConclusion {
	if len(checks) == 0 {
		return CheckNone
	}
	hasPending := false
	for _, check := range checks {
		conclusion := strings.ToUpper(check.Conclusion)
		state := strings.ToUpper(check.State)
		status := strings.ToUpper(check.Status)
		if conclusion == "FAILURE" || conclusion == "TIMED_OUT" || conclusion == "CANCELLED" || state == "FAILURE" || state == "ERROR" {
			return CheckFail
		}
		if status != "" && status != "COMPLETED" {
			hasPending = true
		}
		if state == "PENDING" || state == "EXPECTED" {
			hasPending = true
		}
	}
	if hasPending {
		return CheckPending
	}
	return CheckPass
}

type gitlabMRPayload struct {
	IID          int    `json:"iid"`
	Title        string `json:"title"`
	State        string `json:"state"`
	Draft        bool   `json:"draft"`
	WorkInProg   bool   `json:"work_in_progress"`
	SourceBranch string `json:"source_branch"`
	WebURL       string `json:"web_url"`
	MergedAt     string `json:"merged_at"`
}

// ParseGitLabMRs decodes `glab mr list --all --output json` output.
func ParseGitLabMRs(raw []byte) ([]PullRequest, error) {
	var items []gitlabMRPayload
	if err := json.Unmarshal(raw, &items); err != nil {
		return nil, fmt.Errorf("decode gitlab MR list: %w", err)
	}

	result := make([]PullRequest, 0, len(items))
	for _, item := range items {
		state := "OPEN"
		switch strings.ToLower(strings.TrimSpace(item.State)) {
		case "merged":
			state = "MERGED"
		case "closed":
			state = "CLOSED"
		}

		result = append(result, PullRequest{
			Number:   item.IID,
			Title:    item.Title,
			State:    state,
			Draft:    item.Draft || item.WorkInProg,
			Branch:   item.SourceBranch,
			URL:      item.WebURL,
			MergedAt: item.MergedAt,
			Checks:   CheckNone,
			Provider: "gitlab",
		})
	}
	return result, nil
}

var trailingNumberPattern = regexp.MustCompile(`-(\d+)$`)

// MatchTicketPR finds the best matching PR/MR for a ticket using URL, review SHA, branch, closing issues, or slug tokens.
func MatchTicketPR(ticket scanner.Ticket, repoPRs []PullRequest) *PullRequest {
	if len(repoPRs) == 0 {
		return nil
	}

	// 1. Exact PR URL from STATE.md.
	if ticket.PRURL != "" {
		for index := range repoPRs {
			if strings.EqualFold(repoPRs[index].URL, ticket.PRURL) {
				copyPR := repoPRs[index]
				return &copyPR
			}
		}
	}

	// 2. Review head SHA prefix match.
	if len(ticket.ReviewHead) >= 7 {
		lowerHead := strings.ToLower(ticket.ReviewHead)
		for index := range repoPRs {
			lowerOid := strings.ToLower(repoPRs[index].HeadRefOid)
			if lowerOid != "" && (strings.HasPrefix(lowerOid, lowerHead) || strings.HasPrefix(lowerHead, lowerOid)) {
				copyPR := repoPRs[index]
				return &copyPR
			}
		}
	}

	// 3. Exact branch name match.
	if ticket.Branch != "" {
		for index := range repoPRs {
			if repoPRs[index].Branch == ticket.Branch {
				copyPR := repoPRs[index]
				return &copyPR
			}
		}
	}

	// 4. Explicit closingIssuesReferences match.
	issueNum := 0
	issueToken := ""
	if match := trailingNumberPattern.FindStringSubmatch(ticket.Key); len(match) == 2 {
		issueToken = match[1]
		issueNum, _ = strconv.Atoi(issueToken)
	}
	if issueNum > 0 {
		for index := range repoPRs {
			for _, closing := range repoPRs[index].ClosingIssues {
				if closing == issueNum {
					copyPR := repoPRs[index]
					return &copyPR
				}
			}
		}
	}

	// 5. Non-repo slug tokens (e.g. "portraits", "logo-symbols").
	slugTokens := extractNonRepoSlugTokens(ticket.Key, ticket.Repo)
	if len(slugTokens) > 0 {
		for index := range repoPRs {
			haystack := strings.ToLower(repoPRs[index].Branch + " " + repoPRs[index].Title)
			if containsAllTokens(haystack, slugTokens) {
				copyPR := repoPRs[index]
				return &copyPR
			}
		}
	}

	// 6. Trailing issue number token in branch name or #num in title.
	if issueToken != "" {
		numToken := regexp.MustCompile(`(^|[^0-9])` + regexp.QuoteMeta(issueToken) + `([^0-9]|$)`)
		for index := range repoPRs {
			if numToken.MatchString(repoPRs[index].Branch) || strings.Contains(repoPRs[index].Title, "#"+issueToken) {
				copyPR := repoPRs[index]
				return &copyPR
			}
		}
	}

	return nil
}

// MatchWorktreeMergedPR returns a MERGED PR matching branch (never matching empty or detached branches).
func MatchWorktreeMergedPR(branch string, repoPRs []PullRequest) *PullRequest {
	trimmed := strings.TrimSpace(branch)
	if trimmed == "" || strings.HasPrefix(trimmed, "HEAD ") {
		return nil
	}
	for index := range repoPRs {
		if strings.EqualFold(repoPRs[index].State, "MERGED") && repoPRs[index].Branch == trimmed {
			copyPR := repoPRs[index]
			return &copyPR
		}
	}
	return nil
}

func extractNonRepoSlugTokens(ticketKey string, repoName string) []string {
	lowerKey := strings.ToLower(ticketKey)
	lowerRepo := strings.ToLower(repoName)
	remainder := strings.TrimPrefix(lowerKey, lowerRepo)
	remainder = strings.Trim(remainder, "-")
	if remainder == "" {
		return nil
	}
	// If remainder is purely numeric, issue-number matching handles it.
	if _, err := strconv.Atoi(remainder); err == nil {
		return nil
	}
	rawParts := strings.Split(remainder, "-")
	tokens := make([]string, 0, len(rawParts))
	for _, part := range rawParts {
		if len(part) >= 3 {
			tokens = append(tokens, part)
		}
	}
	return tokens
}

func containsAllTokens(haystack string, tokens []string) bool {
	for _, token := range tokens {
		if !strings.Contains(haystack, token) {
			return false
		}
	}
	return len(tokens) > 0
}

func parseRemote(remote string) (provider string, ownerRepo string) {
	trimmed := strings.TrimSpace(remote)
	trimmed = strings.TrimSuffix(trimmed, ".git")

	switch {
	case strings.Contains(trimmed, "github.com"):
		provider = "github"
		if idx := strings.Index(trimmed, "github.com/"); idx >= 0 {
			ownerRepo = trimmed[idx+len("github.com/"):]
		} else if idx := strings.Index(trimmed, "github.com:"); idx >= 0 {
			ownerRepo = trimmed[idx+len("github.com:"):]
		}
	case strings.Contains(trimmed, "gitlab"):
		provider = "gitlab"
	}
	return provider, ownerRepo
}

func appendUnique(items []string, candidate string) []string {
	for _, existing := range items {
		if existing == candidate {
			return items
		}
	}
	return append(items, candidate)
}

func cloneFetchResult(source FetchResult) FetchResult {
	cloned := FetchResult{
		ByRepo: make(map[string][]PullRequest, len(source.ByRepo)),
		Notice: source.Notice,
	}
	for repoName, prs := range source.ByRepo {
		copied := make([]PullRequest, len(prs))
		copy(copied, prs)
		cloned.ByRepo[repoName] = copied
	}
	return cloned
}

// ClearCache drops cached PR metadata (used after switching workspaces).
func (fetcher *Fetcher) ClearCache() {
	fetcher.mu.Lock()
	fetcher.hasCached = false
	fetcher.cached = FetchResult{}
	fetcher.mu.Unlock()
}
