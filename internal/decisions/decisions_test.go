package decisions

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/xpelch/home-cockpit/internal/scanner"
	"github.com/xpelch/home-cockpit/internal/workspace"
)

func TestDecisions_CollectSaveAndReload(t *testing.T) {
	homeRoot := t.TempDir()
	now := time.Date(2026, 11, 26, 17, 0, 0, 0, time.UTC)
	config := workspace.Config{TicketsDir: "tickets", HandoffsDir: "handoffs", NotesDir: "notes"}

	if err := os.MkdirAll(filepath.Join(homeRoot, "handoffs"), 0o755); err != nil {
		t.Fatalf("mkdir handoffs: %v", err)
	}
	if err := os.MkdirAll(filepath.Join(homeRoot, "tickets", "damier-48"), 0o755); err != nil {
		t.Fatalf("mkdir ticket: %v", err)
	}

	handoffBody := `# Gen 4 fork: overnight run

## Decisions waiting for Xavier

1. **Fork ADR for declared gaps.** No ADR written yet.
   - Leaf Guard stops Rest
2. **ABI storage limit.** Option A raises constant to 61440; Option B stores class elsewhere.
`
	if err := os.WriteFile(filepath.Join(homeRoot, "handoffs", "2026-11-25-overnight.md"), []byte(handoffBody), 0o644); err != nil {
		t.Fatalf("write handoff: %v", err)
	}

	explainBody := `# Explain damier-48

## À trancher
- **bloquant** Faut-il bloquer les cases diagonales ?
`
	if err := os.WriteFile(filepath.Join(homeRoot, "tickets", "damier-48", "EXPLAIN-damier-48.md"), []byte(explainBody), 0o644); err != nil {
		t.Fatalf("write explain: %v", err)
	}

	handoffs, err := scanner.ScanHandoffs(homeRoot, config, now)
	if err != nil {
		t.Fatalf("ScanHandoffs: %v", err)
	}
	tickets, err := scanner.ScanTickets(homeRoot, config, nil, now)
	if err != nil {
		t.Fatalf("ScanTickets: %v", err)
	}

	groups, err := CollectDecisionGroups(homeRoot, config, handoffs, tickets)
	if err != nil {
		t.Fatalf("CollectDecisionGroups: %v", err)
	}
	if len(groups) != 2 {
		t.Fatalf("len(groups) = %d, want 2 (%+v)", len(groups), groups)
	}
	if len(groups[0].Items) != 2 || len(groups[0].Items[1].Options) != 2 {
		t.Fatalf("expected Option A/B detection on item 2: %+v", groups[0].Items)
	}

	updated, err := SaveDecisionAnswer(homeRoot, config, handoffs, tickets, SaveAnswerRequest{
		SourceKind: "handoff",
		SourceID:   "2026-11-25-overnight.md",
		ItemIndex:  2,
		Choice:     ChoiceOptionA,
		Note:       "Use 61440",
	})
	if err != nil {
		t.Fatalf("SaveDecisionAnswer: %v", err)
	}
	if updated.DecidedCount != 1 || !strings.Contains(updated.DispatchPrompt, "[OPTION A] (Use 61440)") {
		t.Fatalf("unexpected updated group: %+v", updated)
	}

	// Reload from disk and verify persistence + handoff scanner ignoring .decisions.md
	handoffsAfter, err := scanner.ScanHandoffs(homeRoot, config, now)
	if err != nil || len(handoffsAfter) != 1 {
		t.Fatalf("ScanHandoffs after sidecar write = %d (want 1): %v", len(handoffsAfter), err)
	}
	reloaded, err := CollectDecisionGroups(homeRoot, config, handoffsAfter, tickets)
	if err != nil {
		t.Fatalf("reload CollectDecisionGroups: %v", err)
	}
	if reloaded[0].Items[1].Choice != ChoiceOptionA || reloaded[0].Items[1].Note != "Use 61440" {
		t.Fatalf("reloaded answer mismatch: %+v", reloaded[0].Items[1])
	}
}

func TestDecisions_PreservesLongDetailsAndBackticks(t *testing.T) {
	homeRoot := t.TempDir()
	now := time.Date(2026, 11, 28, 10, 0, 0, 0, time.UTC)
	config := workspace.Config{TicketsDir: "tickets", HandoffsDir: "handoffs", NotesDir: "notes"}

	if err := os.MkdirAll(filepath.Join(homeRoot, "handoffs"), 0o755); err != nil {
		t.Fatalf("mkdir handoffs: %v", err)
	}
	if err := os.MkdirAll(filepath.Join(homeRoot, "tickets", "gen3-99"), 0o755); err != nil {
		t.Fatalf("mkdir ticket: %v", err)
	}

	handoffBody := `# Long decisions

## Decisions waiting for Xavier

1. **Preserve full detail without 220-char cutoff for \` + "`hp_power_bands`" + ` validation** and keep the follow-up explanation complete across multiple clauses so the UI can render inline code and expand cleanly: Option A keeps strict bounds checks for every slot in the table while Option B relaxes bounds only for legacy saves imported before milestone 4.
`
	if err := os.WriteFile(filepath.Join(homeRoot, "handoffs", "2026-11-28-long.md"), []byte(handoffBody), 0o644); err != nil {
		t.Fatalf("write handoff: %v", err)
	}

	explainBody := `# Explain gen3-99

## À trancher
- Check \` + "`vanilla_session`" + ` parity when replay buffer overflows during rapid battle transitions across linked warps and validate that every deterministic seed check remains intact without dropping diagnostics.
`
	if err := os.WriteFile(filepath.Join(homeRoot, "tickets", "gen3-99", "EXPLAIN-gen3-99.md"), []byte(explainBody), 0o644); err != nil {
		t.Fatalf("write explain: %v", err)
	}

	handoffs, err := scanner.ScanHandoffs(homeRoot, config, now)
	if err != nil {
		t.Fatalf("ScanHandoffs: %v", err)
	}
	tickets, err := scanner.ScanTickets(homeRoot, config, nil, now)
	if err != nil {
		t.Fatalf("ScanTickets: %v", err)
	}

	groups, err := CollectDecisionGroups(homeRoot, config, handoffs, tickets)
	if err != nil {
		t.Fatalf("CollectDecisionGroups: %v", err)
	}
	if len(groups) != 2 {
		t.Fatalf("len(groups) = %d, want 2", len(groups))
	}

	handoffItem := groups[0].Items[0]
	combinedHandoff := handoffItem.Title + " " + handoffItem.Detail
	if strings.Contains(combinedHandoff, "...") {
		t.Fatalf("unexpected truncation in handoff decision: %q", combinedHandoff)
	}
	if !strings.Contains(combinedHandoff, "`hp_power_bands`") {
		t.Fatalf("missing backtick token in handoff decision: %q", combinedHandoff)
	}
	if !strings.Contains(handoffItem.Detail, "milestone 4.") {
		t.Fatalf("detail was cut early: %q", handoffItem.Detail)
	}
	if len(handoffItem.Options) != 2 {
		t.Fatalf("expected Option A/B detected in long detail, got %+v", handoffItem.Options)
	}

	explainItem := groups[1].Items[0]
	combinedExplain := explainItem.Title + " " + explainItem.Detail
	if strings.Contains(combinedExplain, "...") {
		t.Fatalf("unexpected truncation in explain decision: %q", combinedExplain)
	}
	if !strings.Contains(combinedExplain, "without dropping diagnostics.") {
		t.Fatalf("explain tail lost: %q", combinedExplain)
	}
}
