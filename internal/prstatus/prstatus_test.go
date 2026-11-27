package prstatus

import (
	"context"
	"os/exec"
	"strings"
	"testing"
	"time"

	"github.com/xpelch/home-cockpit/internal/scanner"
	"github.com/xpelch/home-cockpit/internal/workspace"
)

type fakeClock struct {
	now time.Time
}

func (clock *fakeClock) Now() time.Time {
	return clock.now
}

type fakeCommandRunner struct {
	calls   int
	handler func(dir, name string, args ...string) ([]byte, error)
}

func (runner *fakeCommandRunner) Run(_ context.Context, dir string, name string, args ...string) ([]byte, error) {
	runner.calls++
	return runner.handler(dir, name, args...)
}

func TestParseGitHubPRs(t *testing.T) {
	raw := []byte(`[
  {
    "number": 275,
    "title": "feat(portraits): draw players from traced face drawings",
    "state": "MERGED",
    "isDraft": false,
    "headRefName": "feat/traced-portraits",
    "headRefOid": "8725b109a0d4aa3e4c7888c7c23a00d7116d3dc1",
    "url": "https://github.com/ririllz/glace-vive/pull/275",
    "mergedAt": "2026-11-25T21:55:31Z",
    "closingIssuesReferences": [{"number": 224}],
    "statusCheckRollup": [{"status": "COMPLETED", "conclusion": "SUCCESS"}]
  },
  {
    "number": 215,
    "title": "Calibration #211",
    "state": "OPEN",
    "isDraft": true,
    "headRefName": "feat/shooter-odds",
    "headRefOid": "abcdef123456",
    "url": "https://github.com/ririllz/glace-vive/pull/215",
    "mergedAt": "",
    "closingIssuesReferences": [],
    "statusCheckRollup": [{"status": "COMPLETED", "conclusion": "FAILURE"}]
  }
]`)

	prs, err := ParseGitHubPRs(raw)
	if err != nil {
		t.Fatalf("ParseGitHubPRs error = %v", err)
	}
	if len(prs) != 2 {
		t.Fatalf("len(prs) = %d, want 2", len(prs))
	}
	if prs[0].State != "MERGED" || prs[0].MergedAt == "" || len(prs[0].ClosingIssues) != 1 || prs[0].ClosingIssues[0] != 224 {
		t.Fatalf("unexpected merged PR: %+v", prs[0])
	}
	if prs[1].State != "OPEN" || prs[1].Checks != CheckFail || !prs[1].Draft {
		t.Fatalf("unexpected open PR: %+v", prs[1])
	}
}

func TestFetcher_CacheAndGracefulDegradation(t *testing.T) {
	clock := &fakeClock{now: time.Date(2026, 11, 26, 12, 0, 0, 0, time.UTC)}
	runner := &fakeCommandRunner{
		handler: func(dir, name string, args ...string) ([]byte, error) {
			if name == "gh" {
				return []byte(`[{"number":30,"title":"Sync","state":"OPEN","isDraft":false,"headRefName":"feat/11","url":"https://github.com/xpelch/repo/pull/30","statusCheckRollup":[]}]`), nil
			}
			return nil, exec.ErrNotFound
		},
	}

	fetcher := NewFetcherWithClock(runner, clock, 60*time.Second)
	repos := []workspace.RepoMapping{
		{Name: "repo", ResolvedPath: t.TempDir(), Remote: "https://github.com/xpelch/repo.git"},
		{Name: "damier", ResolvedPath: t.TempDir(), Remote: "https://gitlab.com/xpelch/damier.git"},
	}

	first := fetcher.FetchAll(context.Background(), repos, false)
	if len(first.ByRepo["repo"]) != 1 || !strings.Contains(first.Notice, "glab CLI not installed") {
		t.Fatalf("unexpected first fetch result: %+v", first)
	}
	callsAfterFirst := runner.calls

	clock.now = clock.now.Add(30 * time.Second)
	_ = fetcher.FetchAll(context.Background(), repos, false)
	if runner.calls != callsAfterFirst {
		t.Fatalf("expected cache hit: calls went from %d to %d", callsAfterFirst, runner.calls)
	}

	_ = fetcher.FetchAll(context.Background(), repos, true)
	if runner.calls == callsAfterFirst {
		t.Fatalf("expected forceRefresh to bypass cache")
	}
}

func TestMatchTicketPR_AndWorktree(t *testing.T) {
	prs := []PullRequest{
		{
			Number:        275,
			Title:         "feat(portraits): draw players from traced face drawings",
			State:         "MERGED",
			Branch:        "feat/traced-portraits",
			HeadRefOid:    "8725b109a0d4aa3e",
			URL:           "https://github.com/ririllz/glace-vive/pull/275",
			ClosingIssues: []int{224},
		},
	}

	bySlug := MatchTicketPR(scanner.Ticket{Key: "glace-vive-portraits", Repo: "glace-vive"}, prs)
	if bySlug == nil || bySlug.Number != 275 {
		t.Fatalf("slug match = %+v, want PR #275", bySlug)
	}

	byClosing := MatchTicketPR(scanner.Ticket{Key: "glace-vive-224", Repo: "glace-vive"}, prs)
	if byClosing == nil || byClosing.Number != 275 {
		t.Fatalf("closing issue match = %+v, want PR #275", byClosing)
	}

	bySha := MatchTicketPR(scanner.Ticket{Key: "other", Repo: "glace-vive", ReviewHead: "8725b10"}, prs)
	if bySha == nil || bySha.Number != 275 {
		t.Fatalf("head SHA match = %+v, want PR #275", bySha)
	}

	wtMatch := MatchWorktreeMergedPR("feat/traced-portraits", prs)
	if wtMatch == nil || wtMatch.Number != 275 {
		t.Fatalf("worktree match = %+v, want PR #275", wtMatch)
	}

	if MatchWorktreeMergedPR("HEAD (detached)", prs) != nil {
		t.Fatalf("detached HEAD must never match a merged PR")
	}
}
