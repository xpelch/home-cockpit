package server

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"testing/fstest"
	"time"

	"github.com/xpelch/home-cockpit/internal/actions"

	"github.com/xpelch/home-cockpit/internal/decisions"
	"github.com/xpelch/home-cockpit/internal/gitinfo"
	"github.com/xpelch/home-cockpit/internal/prstatus"
	"github.com/xpelch/home-cockpit/internal/radar"
	"github.com/xpelch/home-cockpit/internal/workspace"
)

type stubRunner struct {
	editorCalls           int
	terminalCalls         int
	gitFetchCalls         int
	worktreeAddCalls      int
	worktreeRemoveCalls   int
	remotePruneCalls      int
	remotePushDeleteCalls int
	compactCalls          int
	lastCompactExe        string
	lastCompactArgs       []string
	compactErr            error
	worktreeListOutput    string
	worktreeDirtyOutput   string
	branchMergedOutput    string
	ghOutput              string
	pickOutput            string
	pickErr               error
}

func (runner *stubRunner) Run(_ context.Context, _ string, name string, args ...string) ([]byte, error) {
	joined := strings.Join(args, " ")
	switch name {
	case "pwsh", "powershell", "zenity", "kdialog":
		if strings.Contains(joined, "FolderBrowserDialog") || (name != "powershell" && name != "pwsh") {
			return []byte(runner.pickOutput), runner.pickErr
		}
	case "code":
		runner.editorCalls++
	case "claude", "codex", "agy":
		runner.compactCalls++
		runner.lastCompactExe = name
		runner.lastCompactArgs = append([]string(nil), args...)
		if runner.compactErr != nil {
			return []byte("permission denied by policy"), runner.compactErr
		}
		return []byte("Compacted conversation\n"), nil
	case "wt.exe", "cmd", "open", "osascript", "x-terminal-emulator":
		if name == "osascript" && strings.Contains(joined, "choose folder") {
			return []byte(runner.pickOutput), runner.pickErr
		}
		runner.terminalCalls++
	case "gh":
		if strings.HasPrefix(joined, "pr view") {
			return []byte(`{"number":12,"title":"Demo PR","state":"OPEN","isDraft":false,"url":"https://github.com/xpelch/demo/pull/12","baseRefName":"main","headRefName":"feat/demo","reviewDecision":"APPROVED","mergeable":"MERGEABLE","additions":8,"deletions":2,"changedFiles":1,"statusCheckRollup":[{"name":"go-test","status":"COMPLETED","conclusion":"SUCCESS","detailsUrl":"https://ci.example/1"}],"comments":[],"reviews":[]}`), nil
		}
		if runner.ghOutput != "" {
			return []byte(runner.ghOutput), nil
		}
		return []byte("[]"), nil
	case "git":
		switch {
		case strings.HasPrefix(joined, "worktree list --porcelain"):
			return []byte(runner.worktreeListOutput), nil
		case strings.HasPrefix(joined, "worktree add"):
			runner.worktreeAddCalls++
			return []byte(""), nil
		case strings.HasPrefix(joined, "worktree remove"):
			runner.worktreeRemoveCalls++
			return []byte(""), nil
		case strings.HasPrefix(joined, "rev-parse --verify"):
			return nil, errors.New("branch missing")
		case strings.HasPrefix(joined, "ls-remote --heads origin"):
			return []byte("111111\trefs/heads/main\n222222\trefs/heads/feat/done\n"), nil
		case strings.HasPrefix(joined, "branch -dr"):
			runner.remotePruneCalls++
			return []byte(""), nil
		case strings.HasPrefix(joined, "push origin --delete"):
			runner.remotePushDeleteCalls++
			return []byte(""), nil
		case strings.HasPrefix(joined, "fetch "):
			runner.gitFetchCalls++
			return []byte(""), nil
		case strings.HasPrefix(joined, "symbolic-ref --short refs/remotes/origin/HEAD"):
			return []byte("origin/main\n"), nil
		case strings.HasPrefix(joined, "for-each-ref"):
			return []byte("origin/main\norigin/feat/done\norigin/feat/stale-gone\n"), nil
		case strings.HasPrefix(joined, "branch -r --merged"):
			return []byte("  origin/main\n  origin/feat/done\n  origin/feat/stale-gone\n"), nil
		case strings.HasPrefix(joined, "branch --merged"):
			return []byte(runner.branchMergedOutput), nil
		case strings.HasPrefix(joined, "status --porcelain=v1 -b"):
			if runner.worktreeDirtyOutput != "" {
				return []byte("## feat/demo...origin/feat/demo [ahead 1]\n" + runner.worktreeDirtyOutput), nil
			}
			return []byte("## main...origin/main\n"), nil
		case strings.HasPrefix(joined, "status --porcelain=v1"):
			return []byte(runner.worktreeDirtyOutput), nil
		case strings.HasPrefix(joined, "log "):
			return []byte("aaaa1111\x1faaaa111\x1ffeat: sample commit\x1fXavier\x1f10 minutes ago\n"), nil
		case strings.HasPrefix(joined, "diff --stat"):
			return []byte(" dirty.txt | 2 +-\n"), nil
		case strings.HasPrefix(joined, "diff "):
			return []byte("diff --git a/dirty.txt b/dirty.txt\n+changed content\n"), nil
		case strings.HasPrefix(joined, "show -s"):
			return []byte("aaaa1111bbbb\x1faaaa111\x1fXavier\x1f10 minutes ago\x1f00001111 22223333\x1fMerge branch fix/demo\x1fFull commit notes"), nil
		case strings.HasPrefix(joined, "show -m --first-parent --format= --name-status"):
			return []byte("M\tdirty.txt\n"), nil
		case strings.HasPrefix(joined, "show -m --first-parent --format= --numstat"):
			return []byte("3\t1\tdirty.txt\n"), nil
		case strings.HasPrefix(joined, "show -m --first-parent --format= --patch"):
			return []byte("diff --git a/dirty.txt b/dirty.txt\n+commit change\n"), nil
		}
	}
	return []byte(""), nil
}

func newTestServer(t *testing.T) (*Server, *stubRunner, string, string) {
	t.Helper()
	base := t.TempDir()
	homeRoot := filepath.Join(base, "home-repo")
	otherHome := filepath.Join(base, "other-home")
	repoDir := filepath.Join(base, "demo")
	wtCleanDir := filepath.Join(base, "demo-wt")
	fakeUserHome := filepath.Join(base, "userhome")

	for _, dir := range []string{
		filepath.Join(homeRoot, "tickets", "demo-1"),
		filepath.Join(homeRoot, "handoffs"),
		filepath.Join(otherHome, "tickets"),
		repoDir,
		wtCleanDir,
		filepath.Join(fakeUserHome, ".claude", "projects", "demo"),
	} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatalf("mkdir %s: %v", dir, err)
		}
	}

	agents := "| Repo | Path | Remote | Entry docs | Scope |\n| --- | --- | --- | --- | --- |\n| `demo` | `../demo` | `https://github.com/xpelch/demo.git` | `AGENTS.md` | Demo |\n"
	if err := os.WriteFile(filepath.Join(homeRoot, "AGENTS.md"), []byte(agents), 0o644); err != nil {
		t.Fatalf("write AGENTS.md: %v", err)
	}
	if err := os.WriteFile(filepath.Join(otherHome, "AGENTS.md"), []byte("# Other\n"), 0o644); err != nil {
		t.Fatalf("write other AGENTS.md: %v", err)
	}
	if err := os.WriteFile(filepath.Join(homeRoot, "tickets", "demo-1", "EXPLAIN.md"), []byte("# Demo ticket\n"), 0o644); err != nil {
		t.Fatalf("write EXPLAIN.md: %v", err)
	}
	if err := os.WriteFile(filepath.Join(homeRoot, "handoffs", "2026-11-22-resume-abc123.md"), []byte("# Resume\n\nWritten by the session-budget hook.\n"), 0o644); err != nil {
		t.Fatalf("write handoff: %v", err)
	}
	if err := os.WriteFile(filepath.Join(homeRoot, "handoffs", "2026-11-25-decisions.md"), []byte("# Batch\n\n## Decisions\n1. **Keep pack.** Split or merge?\n"), 0o644); err != nil {
		t.Fatalf("write decision handoff: %v", err)
	}

	config, err := workspace.LoadConfig(homeRoot)
	if err != nil {
		t.Fatalf("LoadConfig: %v", err)
	}

	runner := &stubRunner{
		worktreeListOutput: "worktree " + filepath.ToSlash(repoDir) + "\nbranch refs/heads/main\n\nworktree " + filepath.ToSlash(wtCleanDir) + "\nbranch refs/heads/feat/done\n",
		branchMergedOutput: "* main\n  feat/done\n",
	}
	staticFS := fstest.MapFS{
		"index.html": {Data: []byte("<html><head><title>Test</title></head><body>ok</body></html>")},
	}

	srv, err := New(Options{
		HomeRoot:     homeRoot,
		Config:       config,
		RegistryPath: filepath.Join(base, "workspaces.json"),
		Inspector:    gitinfo.NewInspector(runner),
		PRFetcher:    prstatus.NewFetcher(runner),
		Radar:        radar.NewScannerWithHome(fakeUserHome, 24*time.Hour, nil),
		Runner:       runner,
		PickFolderFn: func(ctx context.Context, initialDir string) (string, bool, error) {
			return actions.PickFolderWithOptions(ctx, runner, initialDir, "windows", func(string) (string, error) {
				return "", errors.New("not found")
			})
		},
		StaticFS: staticFS,
		Token:    "test-session-token",
	})
	if err != nil {
		t.Fatalf("server.New: %v", err)
	}

	return srv, runner, homeRoot, otherHome
}

func authedPost(path string, body string, token string) *http.Request {
	req := httptest.NewRequest(http.MethodPost, path, bytes.NewBufferString(body))
	req.Host = "127.0.0.1:4318"
	if token != "" {
		req.Header.Set(tokenHeaderName, token)
	}
	req.Header.Set("Origin", "http://127.0.0.1:4318")
	return req
}

func TestServer_SnapshotAndIndexInjection(t *testing.T) {
	srv, _, _, _ := newTestServer(t)

	snapshotReq := httptest.NewRequest(http.MethodGet, "/api/snapshot", nil)
	snapshotRes := httptest.NewRecorder()
	srv.ServeHTTP(snapshotRes, snapshotReq)

	if snapshotRes.Code != http.StatusOK {
		t.Fatalf("GET /api/snapshot status = %d, want 200", snapshotRes.Code)
	}
	var payload SnapshotResponse
	if err := json.Unmarshal(snapshotRes.Body.Bytes(), &payload); err != nil {
		t.Fatalf("decode snapshot: %v", err)
	}
	if len(payload.Tickets) != 1 || payload.Tickets[0].Key != "demo-1" {
		t.Fatalf("unexpected tickets in snapshot: %+v", payload.Tickets)
	}
	if len(payload.Decisions) != 1 || payload.Decisions[0].SourceID != "2026-11-25-decisions.md" {
		t.Fatalf("unexpected decisions in snapshot: %+v", payload.Decisions)
	}
	if len(payload.Repos) != 1 || len(payload.Repos[0].Worktrees) != 1 || !payload.Repos[0].Worktrees[0].CanSafelyRemove {
		t.Fatalf("expected removable clean merged worktree: %+v", payload.Repos)
	}

	indexReq := httptest.NewRequest(http.MethodGet, "/", nil)
	indexRes := httptest.NewRecorder()
	srv.ServeHTTP(indexRes, indexReq)
	if !strings.Contains(indexRes.Body.String(), `<meta name="cockpit-token" content="test-session-token" />`) {
		t.Fatalf("expected injected token meta in index.html, got %q", indexRes.Body.String())
	}
}

func TestServer_FilePreviewContainment(t *testing.T) {
	srv, _, _, _ := newTestServer(t)

	validReq := httptest.NewRequest(http.MethodGet, "/api/file?path=tickets/demo-1/EXPLAIN.md", nil)
	validRes := httptest.NewRecorder()
	srv.ServeHTTP(validRes, validReq)
	if validRes.Code != http.StatusOK {
		t.Fatalf("GET valid file status = %d, want 200", validRes.Code)
	}

	traversalReq := httptest.NewRequest(http.MethodGet, "/api/file?path=../../secret.txt", nil)
	traversalRes := httptest.NewRecorder()
	srv.ServeHTTP(traversalRes, traversalReq)
	if traversalRes.Code != http.StatusForbidden {
		t.Fatalf("GET traversal file status = %d, want 403", traversalRes.Code)
	}
}

func TestServer_OpenEditorSecurity(t *testing.T) {
	srv, runner, _, _ := newTestServer(t)

	cases := []struct {
		name       string
		token      string
		origin     string
		body       string
		wantStatus int
		wantCalls  int
	}{
		{
			name:       "rejects missing token",
			token:      "",
			origin:     "http://127.0.0.1:4318",
			body:       `{"path":"tickets/demo-1"}`,
			wantStatus: http.StatusForbidden,
		},
		{
			name:       "rejects external origin",
			token:      "test-session-token",
			origin:     "https://evil.example.com",
			body:       `{"path":"tickets/demo-1"}`,
			wantStatus: http.StatusForbidden,
		},
		{
			name:       "allows valid token and loopback origin",
			token:      "test-session-token",
			origin:     "http://127.0.0.1:4318",
			body:       `{"path":"tickets/demo-1"}`,
			wantStatus: http.StatusOK,
			wantCalls:  1,
		},
	}

	for _, testCase := range cases {
		t.Run(testCase.name, func(t *testing.T) {
			runner.editorCalls = 0
			req := httptest.NewRequest(http.MethodPost, "/api/actions/open-editor", bytes.NewBufferString(testCase.body))
			req.Host = "127.0.0.1:4318"
			if testCase.token != "" {
				req.Header.Set(tokenHeaderName, testCase.token)
			}
			if testCase.origin != "" {
				req.Header.Set("Origin", testCase.origin)
			}

			rec := httptest.NewRecorder()
			srv.ServeHTTP(rec, req)

			if rec.Code != testCase.wantStatus {
				t.Fatalf("status = %d, want %d (%s)", rec.Code, testCase.wantStatus, rec.Body.String())
			}
			if runner.editorCalls != testCase.wantCalls {
				t.Fatalf("editorCalls = %d, want %d", runner.editorCalls, testCase.wantCalls)
			}
		})
	}
}

func TestServer_ArchiveRestoreSweepAndWorktreeSafety(t *testing.T) {
	srv, runner, homeRoot, _ := newTestServer(t)

	unauthRec := httptest.NewRecorder()
	srv.ServeHTTP(unauthRec, authedPost("/api/actions/archive", `{"kind":"ticket","id":"demo-1"}`, ""))
	if unauthRec.Code != http.StatusForbidden {
		t.Fatalf("unauth archive status = %d, want 403", unauthRec.Code)
	}

	sweepRec := httptest.NewRecorder()
	srv.ServeHTTP(sweepRec, authedPost("/api/actions/sweep", `{"items":[{"kind":"ticket","id":"demo-1"},{"kind":"handoff","id":"2026-11-22-resume-abc123.md"}]}`, "test-session-token"))
	if sweepRec.Code != http.StatusOK {
		t.Fatalf("sweep status = %d, body = %s", sweepRec.Code, sweepRec.Body.String())
	}
	var sweepRes sweepResponse
	if err := json.Unmarshal(sweepRec.Body.Bytes(), &sweepRes); err != nil {
		t.Fatalf("decode sweep: %v", err)
	}
	if len(sweepRes.Succeeded) != 2 || len(sweepRes.Failed) != 0 {
		t.Fatalf("unexpected sweep result: %+v", sweepRes)
	}

	restoreRec := httptest.NewRecorder()
	srv.ServeHTTP(restoreRec, authedPost("/api/actions/restore", `{"kind":"ticket","id":"demo-1"}`, "test-session-token"))
	if restoreRec.Code != http.StatusOK {
		t.Fatalf("restore status = %d, body = %s", restoreRec.Code, restoreRec.Body.String())
	}

	wtPath := filepath.Join(filepath.Dir(homeRoot), "demo-wt")
	runner.worktreeDirtyOutput = " M dirty.txt\n"
	dirtyRec := httptest.NewRecorder()
	srv.ServeHTTP(dirtyRec, authedPost("/api/actions/remove-worktree", `{"repoName":"demo","worktreePath":"`+filepath.ToSlash(wtPath)+`"}`, "test-session-token"))
	if dirtyRec.Code != http.StatusConflict {
		t.Fatalf("dirty remove-worktree status = %d, want 409 (%s)", dirtyRec.Code, dirtyRec.Body.String())
	}

	runner.worktreeDirtyOutput = ""
	cleanRec := httptest.NewRecorder()
	srv.ServeHTTP(cleanRec, authedPost("/api/actions/remove-worktree", `{"repoName":"demo","worktreePath":"`+filepath.ToSlash(wtPath)+`"}`, "test-session-token"))
	if cleanRec.Code != http.StatusOK || runner.worktreeRemoveCalls != 1 {
		t.Fatalf("clean remove-worktree status = %d, calls = %d (%s)", cleanRec.Code, runner.worktreeRemoveCalls, cleanRec.Body.String())
	}
}

func TestServer_RadarDecideAndWorkspaceSwitch(t *testing.T) {
	srv, _, _, otherHome := newTestServer(t)

	radarRes := httptest.NewRecorder()
	srv.ServeHTTP(radarRes, httptest.NewRequest(http.MethodGet, "/api/radar", nil))
	if radarRes.Code != http.StatusOK {
		t.Fatalf("GET /api/radar status = %d, want 200", radarRes.Code)
	}

	decideUnauth := httptest.NewRecorder()
	srv.ServeHTTP(decideUnauth, authedPost("/api/actions/decide", `{"sourceKind":"handoff","sourceId":"2026-11-25-decisions.md","itemIndex":1,"choice":"approve","note":"Go"}`, ""))
	if decideUnauth.Code != http.StatusForbidden {
		t.Fatalf("unauth decide status = %d, want 403", decideUnauth.Code)
	}

	decideRec := httptest.NewRecorder()
	srv.ServeHTTP(decideRec, authedPost("/api/actions/decide", `{"sourceKind":"handoff","sourceId":"2026-11-25-decisions.md","itemIndex":1,"choice":"approve","note":"Merge pack"}`, "test-session-token"))
	if decideRec.Code != http.StatusOK {
		t.Fatalf("decide status = %d, body = %s", decideRec.Code, decideRec.Body.String())
	}
	var updated decisions.DecisionGroup
	if err := json.Unmarshal(decideRec.Body.Bytes(), &updated); err != nil {
		t.Fatalf("decode decide response: %v", err)
	}
	if updated.DecidedCount != 1 || !strings.Contains(updated.DispatchPrompt, "[APPROVE] (Merge pack)") {
		t.Fatalf("unexpected decide response: %+v", updated)
	}

	switchRec := httptest.NewRecorder()
	srv.ServeHTTP(switchRec, authedPost("/api/workspace/switch", `{"path":"`+filepath.ToSlash(otherHome)+`"}`, "test-session-token"))
	if switchRec.Code != http.StatusOK {
		t.Fatalf("workspace switch status = %d, body = %s", switchRec.Code, switchRec.Body.String())
	}

	snapAfter := httptest.NewRecorder()
	srv.ServeHTTP(snapAfter, httptest.NewRequest(http.MethodGet, "/api/snapshot", nil))
	var snap SnapshotResponse
	if err := json.Unmarshal(snapAfter.Body.Bytes(), &snap); err != nil {
		t.Fatalf("decode switched snapshot: %v", err)
	}
	if snap.Workspace.Name != "other-home" {
		t.Fatalf("switched workspace = %q, want other-home", snap.Workspace.Name)
	}
}

func TestServer_SweepRemoteBranchAndSessions(t *testing.T) {
	srv, runner, homeRoot, _ := newTestServer(t)
	userHome := srv.radar.UserHomeDir()
	claudeProjectDir := filepath.Join(userHome, ".claude", "projects", "demo")

	staleArchivePath := filepath.Join(claudeProjectDir, "stale-archive.jsonl")
	staleDeletePath := filepath.Join(claudeProjectDir, "stale-delete.jsonl")
	activePath := filepath.Join(claudeProjectDir, "active-now.jsonl")
	staleTime := time.Now().UTC().Add(-5 * 24 * time.Hour)
	staleLine, err := json.Marshal(map[string]any{
		"type":      "user",
		"cwd":       homeRoot,
		"timestamp": staleTime.Format(time.RFC3339),
	})
	if err != nil {
		t.Fatalf("marshal stale session line: %v", err)
	}
	activeLine, err := json.Marshal(map[string]any{
		"type":      "user",
		"cwd":       homeRoot,
		"timestamp": time.Now().UTC().Format(time.RFC3339),
	})
	if err != nil {
		t.Fatalf("marshal active session line: %v", err)
	}
	stalePayload := append(staleLine, '\n')
	for _, path := range []string{staleArchivePath, staleDeletePath} {
		if err := os.WriteFile(path, stalePayload, 0o644); err != nil {
			t.Fatalf("write %s: %v", path, err)
		}
		if err := os.Chtimes(path, staleTime, staleTime); err != nil {
			t.Fatalf("chtimes %s: %v", path, err)
		}
	}
	if err := os.WriteFile(activePath, append(activeLine, '\n'), 0o644); err != nil {
		t.Fatalf("write %s: %v", activePath, err)
	}

	sessionsRec := httptest.NewRecorder()
	srv.ServeHTTP(sessionsRec, httptest.NewRequest(http.MethodGet, "/api/sweep/sessions", nil))
	if sessionsRec.Code != http.StatusOK {
		t.Fatalf("GET /api/sweep/sessions status = %d, want 200 (%s)", sessionsRec.Code, sessionsRec.Body.String())
	}
	var sessionsRes sweepSessionsResponse
	if err := json.Unmarshal(sessionsRec.Body.Bytes(), &sessionsRes); err != nil {
		t.Fatalf("decode sweep sessions: %v", err)
	}
	if len(sessionsRes.Sessions) != 2 || sessionsRes.StaleDays != 3 {
		t.Fatalf("unexpected sweep sessions response: %+v", sessionsRes)
	}

	sweepBody := struct {
		Items []sweepItemRequest `json:"items"`
	}{
		Items: []sweepItemRequest{
			{Kind: "remote-branch", ID: "feat/done", RepoName: "demo"},
			{Kind: "remote-branch", ID: "feat/stale-gone", RepoName: "demo"},
			{Kind: "remote-branch", ID: "main", RepoName: "demo"},
			{Kind: "session", ID: staleArchivePath, Harness: "claude", Mode: "archive"},
			{Kind: "session", ID: staleDeletePath, Harness: "claude", Mode: "delete"},
			{Kind: "session", ID: activePath, Harness: "claude", Mode: "delete"},
		},
	}
	encodedBody, err := json.Marshal(sweepBody)
	if err != nil {
		t.Fatalf("marshal sweep body: %v", err)
	}

	sweepRec := httptest.NewRecorder()
	srv.ServeHTTP(sweepRec, authedPost("/api/actions/sweep", string(encodedBody), "test-session-token"))
	if sweepRec.Code != http.StatusOK {
		t.Fatalf("POST /api/actions/sweep status = %d, body = %s", sweepRec.Code, sweepRec.Body.String())
	}
	var sweepRes sweepResponse
	if err := json.Unmarshal(sweepRec.Body.Bytes(), &sweepRes); err != nil {
		t.Fatalf("decode sweep response: %v", err)
	}
	if len(sweepRes.Succeeded) != 4 || len(sweepRes.Failed) != 2 {
		t.Fatalf("expected 4 succeeded and 2 failed, got %+v", sweepRes)
	}
	if runner.remotePushDeleteCalls != 1 || runner.remotePruneCalls != 1 {
		t.Fatalf("expected 1 push delete and 1 local prune call, got push=%d prune=%d", runner.remotePushDeleteCalls, runner.remotePruneCalls)
	}

	archivedPath := filepath.Join(userHome, ".claude", "archived_projects", "demo", "stale-archive.jsonl")
	if _, err := os.Stat(archivedPath); err != nil {
		t.Fatalf("expected archived session at %s: %v", archivedPath, err)
	}
	if _, err := os.Stat(staleDeletePath); !os.IsNotExist(err) {
		t.Fatalf("expected deleted session %s to be removed, err = %v", staleDeletePath, err)
	}
	if _, err := os.Stat(activePath); err != nil {
		t.Fatalf("expected active session %s to remain intact: %v", activePath, err)
	}
}

func TestServer_GitInspectAndPRDetails(t *testing.T) {
	srv, runner, homeRoot, _ := newTestServer(t)
	demoPath := filepath.Join(filepath.Dir(homeRoot), "demo")
	runner.worktreeDirtyOutput = " M dirty.txt\n"

	forbiddenRec := httptest.NewRecorder()
	srv.ServeHTTP(forbiddenRec, httptest.NewRequest(http.MethodGet, "/api/git/inspect?path=../../outside", nil))
	if forbiddenRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 for outside path, got %d", forbiddenRec.Code)
	}

	inspectRec := httptest.NewRecorder()
	srv.ServeHTTP(inspectRec, httptest.NewRequest(http.MethodGet, "/api/git/inspect?path="+filepath.ToSlash(demoPath), nil))
	if inspectRec.Code != http.StatusOK {
		t.Fatalf("GET /api/git/inspect status = %d, body = %s", inspectRec.Code, inspectRec.Body.String())
	}
	var inspection gitinfo.WorkingTreeInspection
	if err := json.Unmarshal(inspectRec.Body.Bytes(), &inspection); err != nil {
		t.Fatalf("decode inspection: %v", err)
	}
	if len(inspection.Files) != 1 || inspection.Files[0].Path != "dirty.txt" || len(inspection.Commits) != 1 {
		t.Fatalf("unexpected working tree inspection: %+v", inspection)
	}

	fileDiffRec := httptest.NewRecorder()
	srv.ServeHTTP(fileDiffRec, httptest.NewRequest(http.MethodGet, "/api/git/inspect?path="+filepath.ToSlash(demoPath)+"&file=dirty.txt", nil))
	if fileDiffRec.Code != http.StatusOK {
		t.Fatalf("GET file diff status = %d, body = %s", fileDiffRec.Code, fileDiffRec.Body.String())
	}
	var fileDiff fileDiffResponse
	if err := json.Unmarshal(fileDiffRec.Body.Bytes(), &fileDiff); err != nil {
		t.Fatalf("decode file diff: %v", err)
	}
	if !strings.Contains(fileDiff.Diff, "+changed content") {
		t.Fatalf("unexpected file diff payload: %+v", fileDiff)
	}

	prRec := httptest.NewRecorder()
	srv.ServeHTTP(prRec, httptest.NewRequest(http.MethodGet, "/api/pr/details?repo=demo&number=12", nil))
	if prRec.Code != http.StatusOK {
		t.Fatalf("GET /api/pr/details status = %d, body = %s", prRec.Code, prRec.Body.String())
	}
	var details prstatus.PRDetails
	if err := json.Unmarshal(prRec.Body.Bytes(), &details); err != nil {
		t.Fatalf("decode PR details: %v", err)
	}
	if details.Number != 12 || len(details.Checks) != 1 || details.Checks[0].Name != "go-test" {
		t.Fatalf("unexpected PR details: %+v", details)
	}
}

func TestServer_OpenTerminalAndGitFetch(t *testing.T) {
	srv, runner, homeRoot, _ := newTestServer(t)
	demoPath := filepath.Join(filepath.Dir(homeRoot), "demo")

	unauthRec := httptest.NewRecorder()
	srv.ServeHTTP(unauthRec, authedPost("/api/actions/open-terminal", `{"path":"tickets/demo-1"}`, ""))
	if unauthRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 unauth open-terminal, got %d", unauthRec.Code)
	}

	outsideRec := httptest.NewRecorder()
	srv.ServeHTTP(outsideRec, authedPost("/api/actions/open-terminal", `{"path":"../../outside"}`, "test-session-token"))
	if outsideRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 outside open-terminal, got %d", outsideRec.Code)
	}

	badSessionRec := httptest.NewRecorder()
	srv.ServeHTTP(badSessionRec, authedPost("/api/actions/open-terminal", `{"path":"`+filepath.ToSlash(demoPath)+`","harness":"claude","sessionId":"bad;whoami"}`, "test-session-token"))
	if badSessionRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 injection sessionId, got %d", badSessionRec.Code)
	}

	termRec := httptest.NewRecorder()
	srv.ServeHTTP(termRec, authedPost("/api/actions/open-terminal", `{"path":"`+filepath.ToSlash(demoPath)+`","harness":"claude","sessionId":"abc-123"}`, "test-session-token"))
	if termRec.Code != http.StatusOK || runner.terminalCalls != 1 {
		t.Fatalf("expected 200 and 1 terminal call, got status=%d calls=%d body=%s", termRec.Code, runner.terminalCalls, termRec.Body.String())
	}

	fetchRec := httptest.NewRecorder()
	srv.ServeHTTP(fetchRec, authedPost("/api/actions/git-fetch", `{"repoName":"demo"}`, "test-session-token"))
	if fetchRec.Code != http.StatusOK || runner.gitFetchCalls != 1 {
		t.Fatalf("expected 200 and 1 git fetch call, got status=%d calls=%d body=%s", fetchRec.Code, runner.gitFetchCalls, fetchRec.Body.String())
	}
}

func TestServer_SpawnLane(t *testing.T) {
	srv, runner, homeRoot, _ := newTestServer(t)

	unauthRec := httptest.NewRecorder()
	srv.ServeHTTP(unauthRec, authedPost("/api/actions/spawn-lane", `{"repoName":"demo","ticketKey":"demo-77"}`, ""))
	if unauthRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 unauth spawn-lane, got %d", unauthRec.Code)
	}

	spawnRec := httptest.NewRecorder()
	srv.ServeHTTP(
		spawnRec,
		authedPost(
			"/api/actions/spawn-lane",
			`{"repoName":"demo","ticketKey":"demo-77","branch":"feat/demo-77","harness":"claude","prompt":"Kick off work"}`,
			"test-session-token",
		),
	)
	if spawnRec.Code != http.StatusCreated {
		t.Fatalf("expected 201 created, got %d (%s)", spawnRec.Code, spawnRec.Body.String())
	}

	var created actions.SpawnLaneResult
	if err := json.Unmarshal(spawnRec.Body.Bytes(), &created); err != nil {
		t.Fatalf("decode spawn response: %v", err)
	}
	if created.TicketKey != "demo-77" || created.Branch != "feat/demo-77" || !created.TerminalLaunched {
		t.Fatalf("unexpected spawn result: %+v", created)
	}
	if runner.worktreeAddCalls != 1 || runner.terminalCalls != 1 {
		t.Fatalf("expected 1 worktree add and 1 terminal call, got wt=%d term=%d", runner.worktreeAddCalls, runner.terminalCalls)
	}

	stateBytes, err := os.ReadFile(filepath.Join(homeRoot, "tickets", "demo-77", "state.md"))
	if err != nil || !strings.Contains(string(stateBytes), "Kick off work") {
		t.Fatalf("expected state.md to exist with prompt (%v): %s", err, string(stateBytes))
	}

	dupRec := httptest.NewRecorder()
	srv.ServeHTTP(
		dupRec,
		authedPost("/api/actions/spawn-lane", `{"repoName":"demo","ticketKey":"demo-77"}`, "test-session-token"),
	)
	if dupRec.Code != http.StatusConflict {
		t.Fatalf("expected 409 conflict on duplicate ticket, got %d (%s)", dupRec.Code, dupRec.Body.String())
	}
}

func TestServer_WorkspacePick(t *testing.T) {
	srv, runner, _, otherHome := newTestServer(t)

	unauthRec := httptest.NewRecorder()
	srv.ServeHTTP(unauthRec, authedPost("/api/workspace/pick", `{}`, ""))
	if unauthRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 unauth pick, got %d", unauthRec.Code)
	}

	runner.pickOutput = otherHome + "\n"
	selectedRec := httptest.NewRecorder()
	srv.ServeHTTP(selectedRec, authedPost("/api/workspace/pick", `{}`, "test-session-token"))
	if selectedRec.Code != http.StatusOK {
		t.Fatalf("expected 200 pick, got %d (%s)", selectedRec.Code, selectedRec.Body.String())
	}
	var selectedPayload struct {
		Path      string `json:"path"`
		Cancelled bool   `json:"cancelled"`
	}
	if err := json.Unmarshal(selectedRec.Body.Bytes(), &selectedPayload); err != nil {
		t.Fatalf("decode pick response: %v", err)
	}
	if selectedPayload.Cancelled || selectedPayload.Path != otherHome {
		t.Fatalf("unexpected pick response: %+v", selectedPayload)
	}

	runner.pickOutput = ""
	cancelRec := httptest.NewRecorder()
	srv.ServeHTTP(cancelRec, authedPost("/api/workspace/pick", `{}`, "test-session-token"))
	if cancelRec.Code != http.StatusOK {
		t.Fatalf("expected 200 cancelled pick, got %d", cancelRec.Code)
	}
	if err := json.Unmarshal(cancelRec.Body.Bytes(), &selectedPayload); err != nil {
		t.Fatalf("decode cancelled pick: %v", err)
	}
	if !selectedPayload.Cancelled || selectedPayload.Path != "" {
		t.Fatalf("expected cancelled=true, got %+v", selectedPayload)
	}
}

func TestServer_SpawnLaneAntigravityAndCompactEndpoints(t *testing.T) {
	srv, runner, homeRoot, _ := newTestServer(t)
	demoPath := filepath.Join(filepath.Dir(homeRoot), "demo")

	spawnRec := httptest.NewRecorder()
	srv.ServeHTTP(
		spawnRec,
		authedPost(
			"/api/actions/spawn-lane",
			`{"repoName":"demo","ticketKey":"demo-agy","harness":"antigravity","prompt":"Explore repo"}`,
			"test-session-token",
		),
	)
	if spawnRec.Code != http.StatusCreated {
		t.Fatalf("expected 201 for antigravity spawn-lane, got %d (%s)", spawnRec.Code, spawnRec.Body.String())
	}

	unauthCompact := httptest.NewRecorder()
	srv.ServeHTTP(unauthCompact, authedPost("/api/actions/compact-session", `{"harness":"claude","sessionId":"abc-123"}`, ""))
	if unauthCompact.Code != http.StatusForbidden {
		t.Fatalf("expected 403 unauth compact-session, got %d", unauthCompact.Code)
	}

	compactRec := httptest.NewRecorder()
	srv.ServeHTTP(
		compactRec,
		authedPost(
			"/api/actions/compact-session",
			`{"harness":"antigravity","sessionId":"328df99f-ff86","path":"`+filepath.ToSlash(demoPath)+`"}`,
			"test-session-token",
		),
	)
	if compactRec.Code != http.StatusOK || runner.compactCalls != 1 || runner.lastCompactExe != "agy" {
		t.Fatalf("expected 200 and agy compact call, got status=%d calls=%d exe=%q body=%s", compactRec.Code, runner.compactCalls, runner.lastCompactExe, compactRec.Body.String())
	}

	autoRec := httptest.NewRecorder()
	srv.ServeHTTP(
		autoRec,
		authedPost(
			"/api/actions/auto-compact",
			`{"harness":"antigravity","percent":75,"contextWindow":1000000}`,
			"test-session-token",
		),
	)
	if autoRec.Code != http.StatusOK {
		t.Fatalf("expected 200 auto-compact, got %d (%s)", autoRec.Code, autoRec.Body.String())
	}
	var autoPayload struct {
		Harness         string `json:"harness"`
		Percent         int    `json:"percent"`
		CompactionLimit int    `json:"compactionLimit"`
	}
	if err := json.Unmarshal(autoRec.Body.Bytes(), &autoPayload); err != nil {
		t.Fatalf("decode auto-compact response: %v", err)
	}
	if autoPayload.Harness != "antigravity" || autoPayload.Percent != 75 || autoPayload.CompactionLimit != 750000 {
		t.Fatalf("unexpected auto-compact payload: %+v", autoPayload)
	}
	if gotPct := actions.LoadAntigravityAutoCompactPct(srv.autoCompactConfigPath()); gotPct != 75 {
		t.Fatalf("persisted antigravityPct = %d, want 75", gotPct)
	}

	appRejectRec := httptest.NewRecorder()
	srv.ServeHTTP(
		appRejectRec,
		authedPost(
			"/api/actions/compact-session",
			`{"harness":"antigravity","surface":"app","sessionId":"328df99f-ff86"}`,
			"test-session-token",
		),
	)
	if appRejectRec.Code != http.StatusBadRequest || !strings.Contains(appRejectRec.Body.String(), "inside the app with /compact") {
		t.Fatalf("expected 400 rejecting antigravity app compact, got %d (%s)", appRejectRec.Code, appRejectRec.Body.String())
	}
}

func TestServer_TimelineAndEventsSSE(t *testing.T) {
	srv, _, _, _ := newTestServer(t)

	sessID := "claude-live-1"
	transcriptPath := filepath.Join(srv.radar.UserHomeDir(), ".claude", "projects", "demo", sessID+".jsonl")
	transcriptLines := strings.Join([]string{
		`{"type":"user","timestamp":"2026-11-27T11:00:00Z","message":{"role":"user","content":"Check timeline"}}`,
		`{"type":"assistant","timestamp":"2026-11-27T11:00:05Z","message":{"role":"assistant","content":[{"type":"tool_use","name":"Read","input":{"file_path":"server.go"}}],"usage":{"input_tokens":10000}}}`,
	}, "\n") + "\n"
	if err := os.WriteFile(transcriptPath, []byte(transcriptLines), 0o644); err != nil {
		t.Fatalf("write transcript: %v", err)
	}

	timelineRec := httptest.NewRecorder()
	srv.ServeHTTP(timelineRec, httptest.NewRequest(http.MethodGet, "/api/radar/timeline?harness=claude&sessionId="+sessID+"&limit=10", nil))
	if timelineRec.Code != http.StatusOK {
		t.Fatalf("GET /api/radar/timeline status = %d (%s)", timelineRec.Code, timelineRec.Body.String())
	}
	var timeline radar.SessionTimeline
	if err := json.Unmarshal(timelineRec.Body.Bytes(), &timeline); err != nil {
		t.Fatalf("decode timeline: %v", err)
	}
	if len(timeline.Events) != 2 || timeline.Events[0].Kind != "tool" || timeline.Events[0].ToolName != "Read" {
		t.Fatalf("unexpected timeline payload: %+v", timeline)
	}

	missingRec := httptest.NewRecorder()
	srv.ServeHTTP(missingRec, httptest.NewRequest(http.MethodGet, "/api/radar/timeline?harness=claude&sessionId=nope", nil))
	if missingRec.Code != http.StatusNotFound {
		t.Fatalf("expected 404 for missing session timeline, got %d", missingRec.Code)
	}

	testServer := httptest.NewServer(srv)
	defer testServer.Close()

	streamCtx, cancelStream := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancelStream()

	req, err := http.NewRequestWithContext(streamCtx, http.MethodGet, testServer.URL+"/api/events", nil)
	if err != nil {
		t.Fatalf("new SSE request: %v", err)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatalf("GET /api/events: %v", err)
	}
	defer resp.Body.Close()

	if !strings.Contains(resp.Header.Get("Content-Type"), "text/event-stream") {
		t.Fatalf("unexpected Content-Type: %q", resp.Header.Get("Content-Type"))
	}

	scanner := bufio.NewScanner(resp.Body)
	sawEvent := false
	sawData := false
	for scanner.Scan() {
		line := scanner.Text()
		if line == "event: radar" {
			sawEvent = true
		} else if strings.HasPrefix(line, "data: ") && strings.Contains(line, `"sessions"`) {
			sawData = true
			break
		}
	}
	cancelStream()

	if !sawEvent || !sawData {
		t.Fatalf("expected SSE event: radar and data payload, sawEvent=%v sawData=%v err=%v", sawEvent, sawData, scanner.Err())
	}
}

func TestServer_SteerSession(t *testing.T) {
	srv, runner, homeRoot, otherHome := newTestServer(t)
	demoPath := filepath.Join(filepath.Dir(homeRoot), "demo")

	unauthRec := httptest.NewRecorder()
	srv.ServeHTTP(unauthRec, authedPost("/api/actions/steer-session", `{"harness":"claude","sessionId":"abc-123","prompt":"Continue"}`, ""))
	if unauthRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 unauth steer-session, got %d", unauthRec.Code)
	}

	appRec := httptest.NewRecorder()
	srv.ServeHTTP(appRec, authedPost("/api/actions/steer-session", `{"harness":"antigravity","surface":"app","sessionId":"328df99f-ff86","prompt":"Continue"}`, "test-session-token"))
	if appRec.Code != http.StatusBadRequest || !strings.Contains(appRec.Body.String(), "inside the app") {
		t.Fatalf("expected 400 rejecting antigravity app steer, got %d (%s)", appRec.Code, appRec.Body.String())
	}

	outsideRec := httptest.NewRecorder()
	srv.ServeHTTP(outsideRec, authedPost("/api/actions/steer-session", `{"harness":"claude","sessionId":"abc-123","path":"`+filepath.ToSlash(otherHome)+`","prompt":"Continue"}`, "test-session-token"))
	if outsideRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 outside root steer, got %d (%s)", outsideRec.Code, outsideRec.Body.String())
	}

	okRec := httptest.NewRecorder()
	srv.ServeHTTP(
		okRec,
		authedPost(
			"/api/actions/steer-session",
			`{"harness":"codex","sessionId":"01a1faac-9999","path":"`+filepath.ToSlash(demoPath)+`","prompt":"Run tests"}`,
			"test-session-token",
		),
	)
	if okRec.Code != http.StatusOK || runner.lastCompactExe != "codex" {
		t.Fatalf("expected 200 codex steer, got status=%d exe=%q body=%s", okRec.Code, runner.lastCompactExe, okRec.Body.String())
	}
	if strings.Join(runner.lastCompactArgs, "|") != `exec|resume|-c|approval_policy="never"|01a1faac-9999|Run tests` {
		t.Fatalf("unexpected codex steer args: %v", runner.lastCompactArgs)
	}

	bypassRec := httptest.NewRecorder()
	srv.ServeHTTP(
		bypassRec,
		authedPost(
			"/api/actions/steer-session",
			`{"harness":"claude","sessionId":"abc-123","path":"`+filepath.ToSlash(demoPath)+`","prompt":"Merge PR","permissionMode":"bypass"}`,
			"test-session-token",
		),
	)
	if bypassRec.Code != http.StatusOK || runner.lastCompactExe != "claude" {
		t.Fatalf("expected 200 claude bypass steer, got status=%d exe=%q body=%s", bypassRec.Code, runner.lastCompactExe, bypassRec.Body.String())
	}
	if strings.Join(runner.lastCompactArgs, "|") != "--resume|abc-123|--permission-mode|bypassPermissions|-p|Merge PR" {
		t.Fatalf("unexpected claude bypass steer args: %v", runner.lastCompactArgs)
	}

	badModeRec := httptest.NewRecorder()
	srv.ServeHTTP(
		badModeRec,
		authedPost(
			"/api/actions/steer-session",
			`{"harness":"claude","sessionId":"abc-123","path":"`+filepath.ToSlash(demoPath)+`","prompt":"Continue","permissionMode":"unknown"}`,
			"test-session-token",
		),
	)
	if badModeRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 invalid permissionMode, got %d (%s)", badModeRec.Code, badModeRec.Body.String())
	}

	transcriptPath := filepath.Join(srv.radar.UserHomeDir(), ".claude", "projects", "demo", "steer-track-1.jsonl")
	transcriptLine := `{"type":"assistant","timestamp":"` + time.Now().UTC().Format(time.RFC3339) + `","cwd":"` + filepath.ToSlash(demoPath) + `","customTitle":"Tracked steer","message":{"role":"assistant","content":[{"type":"text","text":"Ready"}],"usage":{"input_tokens":1000}}}` + "\n"
	if err := os.WriteFile(transcriptPath, []byte(transcriptLine), 0o644); err != nil {
		t.Fatalf("write tracked transcript: %v", err)
	}

	beforeSig := radarSnapshotSignature(srv.buildRadarSnapshot(context.Background()))
	doneRec := httptest.NewRecorder()
	srv.ServeHTTP(
		doneRec,
		authedPost(
			"/api/actions/steer-session",
			`{"harness":"claude","sessionId":"steer-track-1","path":"`+filepath.ToSlash(demoPath)+`","prompt":"Merge PR","permissionMode":"bypass"}`,
			"test-session-token",
		),
	)
	if doneRec.Code != http.StatusOK {
		t.Fatalf("expected 200 tracked steer, got %d (%s)", doneRec.Code, doneRec.Body.String())
	}
	doneSnapshot := srv.buildRadarSnapshot(context.Background())
	afterSig := radarSnapshotSignature(doneSnapshot)
	if beforeSig == afterSig {
		t.Fatalf("expected radarSnapshotSignature to change after steer state update")
	}

	var tracked *radar.AgentSession
	for index := range doneSnapshot.Sessions {
		if doneSnapshot.Sessions[index].SessionID == "steer-track-1" {
			tracked = &doneSnapshot.Sessions[index]
			break
		}
	}
	if tracked == nil || tracked.LastSteer == nil {
		t.Fatalf("expected LastSteer attached to session, got %+v", tracked)
	}
	if tracked.LastSteer.Status != "done" || tracked.LastSteer.Prompt != "Merge PR" || tracked.LastSteer.PermissionMode != "bypass" || tracked.LastSteer.Output != "Compacted conversation" || tracked.LastSteer.FinishedAt == nil {
		t.Fatalf("unexpected done LastSteer: %+v", tracked.LastSteer)
	}

	runner.compactErr = errors.New("exit status 1")
	errRec := httptest.NewRecorder()
	srv.ServeHTTP(
		errRec,
		authedPost(
			"/api/actions/steer-session",
			`{"harness":"claude","sessionId":"steer-track-1","path":"`+filepath.ToSlash(demoPath)+`","prompt":"Retry merge","permissionMode":"auto"}`,
			"test-session-token",
		),
	)
	if errRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 on failed steer, got %d", errRec.Code)
	}
	errSnapshot := srv.buildRadarSnapshot(context.Background())
	for index := range errSnapshot.Sessions {
		if errSnapshot.Sessions[index].SessionID == "steer-track-1" {
			tracked = &errSnapshot.Sessions[index]
			break
		}
	}
	if tracked.LastSteer == nil || tracked.LastSteer.Status != "error" || !strings.Contains(tracked.LastSteer.Error, "permission denied by policy") {
		t.Fatalf("unexpected error LastSteer: %+v", tracked.LastSteer)
	}
}

func TestServer_RadarTelemetry(t *testing.T) {
	srv, _, homeRoot, _ := newTestServer(t)
	demoDir := filepath.Join(filepath.Dir(homeRoot), "demo")

	transcriptPath := filepath.Join(srv.radar.UserHomeDir(), ".claude", "projects", "demo", "cost-sess-1.jsonl")
	lines := `{"type":"assistant","timestamp":"` + time.Now().UTC().Format(time.RFC3339) + `","cwd":"` + filepath.ToSlash(demoDir) + `","customTitle":"Cost check","message":{"id":"msg-cost-1","model":"claude-sonnet-5-5","usage":{"input_tokens":5000,"cache_read_input_tokens":20000,"output_tokens":1000}}}` + "\n"
	if err := os.WriteFile(transcriptPath, []byte(lines), 0o644); err != nil {
		t.Fatalf("write transcript: %v", err)
	}

	badRec := httptest.NewRecorder()
	srv.ServeHTTP(badRec, httptest.NewRequest(http.MethodGet, "/api/radar/telemetry?days=99", nil))
	if badRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 on out-of-range days, got %d", badRec.Code)
	}

	rec := httptest.NewRecorder()
	srv.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/radar/telemetry?days=7&refresh=1", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("GET /api/radar/telemetry status = %d (%s)", rec.Code, rec.Body.String())
	}

	var payload radar.TelemetrySnapshot
	if err := json.Unmarshal(rec.Body.Bytes(), &payload); err != nil {
		t.Fatalf("decode telemetry: %v", err)
	}
	if payload.Days != 7 || len(payload.Daily) != 7 || payload.SessionsCount == 0 || payload.TotalCostUSD <= 0 || len(payload.ByRepo) == 0 {
		t.Fatalf("unexpected telemetry payload: %+v", payload)
	}
}

func TestServer_SaveNote(t *testing.T) {
	srv, _, homeRoot, _ := newTestServer(t)

	unauthRec := httptest.NewRecorder()
	srv.ServeHTTP(unauthRec, authedPost("/api/actions/save-note", `{"filename":"2026-11-27-daily-digest.md","content":"# Digest\n"}`, "wrong-token"))
	if unauthRec.Code != http.StatusForbidden {
		t.Fatalf("expected 403 on bad token, got %d", unauthRec.Code)
	}

	traversalRec := httptest.NewRecorder()
	srv.ServeHTTP(traversalRec, authedPost("/api/actions/save-note", `{"filename":"../evil.md","content":"# Nope"}`, "test-session-token"))
	if traversalRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 on path traversal filename, got %d (%s)", traversalRec.Code, traversalRec.Body.String())
	}

	okRec := httptest.NewRecorder()
	srv.ServeHTTP(okRec, authedPost("/api/actions/save-note", `{"filename":"2026-11-27-daily-digest.md","content":"# Daily Digest\n\nAll green.\n"}`, "test-session-token"))
	if okRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on save-note, got %d (%s)", okRec.Code, okRec.Body.String())
	}

	written, err := os.ReadFile(filepath.Join(homeRoot, "notes", "2026-11-27-daily-digest.md"))
	if err != nil {
		t.Fatalf("read saved note: %v", err)
	}
	if !strings.Contains(string(written), "# Daily Digest") {
		t.Fatalf("unexpected saved note contents: %s", string(written))
	}
}

func TestServer_GitInspectCommit(t *testing.T) {
	srv, _, homeRoot, _ := newTestServer(t)
	demoDir := filepath.Join(filepath.Dir(homeRoot), "demo")

	badRec := httptest.NewRecorder()
	srv.ServeHTTP(badRec, httptest.NewRequest(http.MethodGet, "/api/git/inspect?path="+filepath.ToSlash(demoDir)+"&commit=bad-ref", nil))
	if badRec.Code != http.StatusBadRequest {
		t.Fatalf("expected 400 on invalid commit hash, got %d", badRec.Code)
	}

	okRec := httptest.NewRecorder()
	srv.ServeHTTP(okRec, httptest.NewRequest(http.MethodGet, "/api/git/inspect?path="+filepath.ToSlash(demoDir)+"&commit=aaaa1111", nil))
	if okRec.Code != http.StatusOK {
		t.Fatalf("expected 200 on commit inspect, got %d (%s)", okRec.Code, okRec.Body.String())
	}

	var details gitinfo.CommitDetails
	if err := json.Unmarshal(okRec.Body.Bytes(), &details); err != nil {
		t.Fatalf("decode CommitDetails: %v", err)
	}
	if details.ShortHash != "aaaa111" || len(details.Parents) != 2 || len(details.Files) != 1 || !strings.Contains(details.Diff, "+commit change") {
		t.Fatalf("unexpected commit details payload: %+v", details)
	}
}
