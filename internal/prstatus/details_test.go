package prstatus

import "testing"

func TestParseGitHubPRDetails(t *testing.T) {
	raw := []byte(`{
		"number": 42,
		"title": "feat: real ticket workspace",
		"state": "open",
		"isDraft": false,
		"url": "https://github.com/xpelch/demo/pull/42",
		"baseRefName": "main",
		"headRefName": "feat/workspace",
		"reviewDecision": "CHANGES_REQUESTED",
		"mergeable": "MERGEABLE",
		"additions": 120,
		"deletions": 14,
		"changedFiles": 5,
		"statusCheckRollup": [
			{"name": "unit-tests", "status": "COMPLETED", "conclusion": "SUCCESS", "detailsUrl": "https://ci.example/1"},
			{"name": "e2e", "status": "COMPLETED", "conclusion": "FAILURE", "detailsUrl": "https://ci.example/2"},
			{"context": "lint", "state": "PENDING", "targetUrl": "https://ci.example/3"}
		],
		"comments": [
			{"author": {"login": "alice"}, "body": "Looks promising", "createdAt": "2026-11-26T10:00:00Z", "url": "https://github.com/xpelch/demo/pull/42#issuecomment-1"}
		],
		"reviews": [
			{"author": {"login": "bob"}, "body": "Please rename helper", "state": "CHANGES_REQUESTED", "submittedAt": "2026-11-26T11:00:00Z"},
			{"author": {"login": "charlie"}, "body": "", "state": "APPROVED", "submittedAt": "2026-11-26T11:30:00Z"}
		]
	}`)

	details, err := ParseGitHubPRDetails(raw)
	if err != nil {
		t.Fatalf("ParseGitHubPRDetails: %v", err)
	}
	if details.Number != 42 || details.State != "OPEN" || details.ReviewDecision != "CHANGES_REQUESTED" {
		t.Fatalf("unexpected metadata: %+v", details)
	}
	if len(details.Checks) != 3 {
		t.Fatalf("expected 3 checks, got %d", len(details.Checks))
	}
	if details.Checks[0].Conclusion != CheckPass || details.Checks[1].Conclusion != CheckFail || details.Checks[2].Conclusion != CheckPending {
		t.Fatalf("unexpected check conclusions: %+v", details.Checks)
	}
	if len(details.Comments) != 2 || details.Comments[0].Author != "alice" || details.Comments[1].Author != "bob" {
		t.Fatalf("unexpected comments: %+v", details.Comments)
	}
}

func TestParseGitLabMRDetails(t *testing.T) {
	raw := []byte(`{
		"iid": 9,
		"title": "Add combat rules",
		"state": "opened",
		"draft": true,
		"web_url": "https://gitlab.com/xpelch/damier/-/merge_requests/9",
		"target_branch": "main",
		"source_branch": "feat/combat",
		"merge_status": "can_be_merged"
	}`)

	details, err := ParseGitLabMRDetails(raw)
	if err != nil {
		t.Fatalf("ParseGitLabMRDetails: %v", err)
	}
	if details.Number != 9 || details.State != "OPEN" || !details.Draft || details.HeadBranch != "feat/combat" {
		t.Fatalf("unexpected GitLab MR details: %+v", details)
	}
}
