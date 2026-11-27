package scanner

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/xpelch/home-cockpit/internal/workspace"
)

func TestScanTickets(t *testing.T) {
	homeRoot := t.TempDir()
	now := time.Date(2026, 11, 26, 12, 0, 0, 0, time.UTC)

	config := workspace.Config{
		TicketsDir:  "tickets",
		HandoffsDir: "handoffs",
		NotesDir:    "notes",
		StaleDays:   workspace.StaleThresholds{Ticket: 7, Handoff: 3},
	}

	repos := []workspace.RepoMapping{
		{Name: "gen3-engine"},
		{Name: "gen3-engine-enhanced"},
		{Name: "glace-vive"},
	}

	// Archived ticket must be ignored
	writeTestFile(t, filepath.Join(homeRoot, "tickets", "archive", "glace-vive-100", "EXPLAIN.md"), "# Archived", now)

	// Open blocker ticket
	writeTestFile(
		t,
		filepath.Join(homeRoot, "tickets", "glace-vive-211", "REVIEW-glace-vive-211.md"),
		"Verdict: blocked\nHead: 54d90ab\n\nBlockers\n- F1 [correctness]: shootout odds double-counted\n",
		now.Add(-24*time.Hour),
	)

	// Ready review with historical fixed items & (none) must NOT be treated as blocked
	writeTestFile(
		t,
		filepath.Join(homeRoot, "tickets", "glace-vive-portraits", "REVIEW-glace-vive-portraits.md"),
		"Verdict: ready after should-fixes\nHead: 4410ba52bee\n\nBlockers\n- (none)\n- none open. F1 [tests]: fixed (added coverage)\n",
		now.Add(-12*time.Hour),
	)

	// PR-ready ticket matching longest repo prefix + STATE metadata
	writeTestFile(
		t,
		filepath.Join(homeRoot, "tickets", "gen3-engine-enhanced-11", "STATE.md"),
		"# Lane state: gen3-engine-enhanced #11\n\n- Worktree: C:/Programming/gen3-engine-enhanced-11, branch feat/gen4\n- PR: https://github.com/xpelch/gen3-engine-enhanced/pull/28 (merged)\n\n## Left\n- waiting on ADR call\n",
		now.Add(-2*time.Hour),
	)
	writeTestFile(
		t,
		filepath.Join(homeRoot, "tickets", "gen3-engine-enhanced-11", "PR-BODY.md"),
		"Refs #11",
		now.Add(-1*time.Hour),
	)

	// Stale explain-only ticket
	writeTestFile(
		t,
		filepath.Join(homeRoot, "tickets", "damier-48", "explain-damier-48.md"),
		"# Grid pathfinding obstacle mask\n",
		now.Add(-9*24*time.Hour),
	)

	tickets, err := ScanTickets(homeRoot, config, repos, now)
	if err != nil {
		t.Fatalf("ScanTickets error = %v", err)
	}
	if len(tickets) != 4 {
		t.Fatalf("len(tickets) = %d, want 4", len(tickets))
	}

	byKey := make(map[string]Ticket, len(tickets))
	for _, ticket := range tickets {
		byKey[ticket.Key] = ticket
	}

	enhanced := byKey["gen3-engine-enhanced-11"]
	if enhanced.Repo != "gen3-engine-enhanced" {
		t.Fatalf("Repo = %q, want gen3-engine-enhanced", enhanced.Repo)
	}
	if enhanced.Stage != StagePRReady {
		t.Fatalf("Stage = %q, want %q", enhanced.Stage, StagePRReady)
	}
	if enhanced.Branch != "feat/gen4" || enhanced.PRURL != "https://github.com/xpelch/gen3-engine-enhanced/pull/28" {
		t.Fatalf("unexpected STATE metadata: %+v", enhanced)
	}

	blocked := byKey["glace-vive-211"]
	if blocked.Stage != StageBlocker || !blocked.HasBlockers || len(blocked.OpenBlockers) != 1 || blocked.ReviewHead != "54d90ab" {
		t.Fatalf("blocked = %+v, want stage=blocker, 1 openBlocker, head=54d90ab", blocked)
	}

	readyPortraits := byKey["glace-vive-portraits"]
	if readyPortraits.HasBlockers || readyPortraits.Stage != StageReview || readyPortraits.ReviewHead != "4410ba52bee" {
		t.Fatalf("readyPortraits = %+v, expected HasBlockers=false and StageReview", readyPortraits)
	}

	stale := byKey["damier-48"]
	if stale.Stage != StageExplain || !stale.IsStale || stale.Repo != "damier" {
		t.Fatalf("unexpected stale ticket: %+v", stale)
	}
}

func TestScanHandoffsNotesAndArchive(t *testing.T) {
	homeRoot := t.TempDir()
	now := time.Date(2026, 11, 26, 12, 0, 0, 0, time.UTC)

	config := workspace.Config{
		TicketsDir:  "tickets",
		HandoffsDir: "handoffs",
		NotesDir:    "notes",
		StaleDays:   workspace.StaleThresholds{Ticket: 7, Handoff: 3},
	}

	writeTestFile(t, filepath.Join(homeRoot, "handoffs", "archive", "2026-11-10-old.md"), "# Archived Handoff", now)
	writeTestFile(t, filepath.Join(homeRoot, "tickets", "archive", "damier-1", "EXPLAIN.md"), "# Archived Ticket", now)

	writeTestFile(
		t,
		filepath.Join(homeRoot, "handoffs", "2026-11-25-gen4-overnight.md"),
		"# Gen 4 overnight\n\nSummary line.\n\n## Decisions waiting for Xavier\n1. **Fork ADR for declared gaps.** Pick later.\n   - sub-detail skipped\n2. **Gen 4 pack layout.** Keep 8 mods or merge?\n",
		now,
	)
	writeTestFile(
		t,
		filepath.Join(homeRoot, "handoffs", "2026-11-22-resume-30269e29.md"),
		"# Resume session 30269e29\n\nWritten by the session-budget hook: held back.\n",
		now,
	)
	writeTestFile(
		t,
		filepath.Join(homeRoot, "notes", "2026-11-26-cockpit.md"),
		"# Cockpit Spec\n\nLocal-first cockpit.\n",
		now,
	)

	handoffs, err := ScanHandoffs(homeRoot, config, now)
	if err != nil {
		t.Fatalf("ScanHandoffs error = %v", err)
	}
	if len(handoffs) != 2 {
		t.Fatalf("len(handoffs) = %d, want 2", len(handoffs))
	}
	if handoffs[0].Kind != HandoffKindHuman || !handoffs[0].HasDecisions || len(handoffs[0].Decisions) != 2 {
		t.Fatalf("unexpected human decisions handoff: %+v", handoffs[0])
	}
	if handoffs[1].Kind != HandoffKindAutoResume || !handoffs[1].IsStale {
		t.Fatalf("unexpected auto-resume handoff: %+v", handoffs[1])
	}

	notes, err := ScanNotes(homeRoot, config)
	if err != nil {
		t.Fatalf("ScanNotes error = %v", err)
	}
	if len(notes) != 1 || notes[0].Title != "Cockpit Spec" {
		t.Fatalf("unexpected notes: %+v", notes)
	}

	archived, err := ScanArchive(homeRoot, config)
	if err != nil {
		t.Fatalf("ScanArchive error = %v", err)
	}
	if len(archived) != 2 {
		t.Fatalf("len(archived) = %d, want 2 (%+v)", len(archived), archived)
	}
}

func writeTestFile(t *testing.T, path string, content string, modTime time.Time) {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatalf("mkdir %s: %v", path, err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatalf("write %s: %v", path, err)
	}
	if err := os.Chtimes(path, modTime, modTime); err != nil {
		t.Fatalf("chtimes %s: %v", path, err)
	}
}
