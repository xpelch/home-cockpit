package workspace

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

func TestRegistry_RegisterAndMerge(t *testing.T) {
	base := t.TempDir()
	registryPath := filepath.Join(base, "config", "workspaces.json")

	homeMain := filepath.Join(base, "home-repo")
	homeSibling := filepath.Join(base, "home-repo-work")
	for _, dir := range []string{
		filepath.Join(homeMain, "tickets"),
		filepath.Join(homeSibling, "tickets"),
	} {
		if err := os.MkdirAll(dir, 0o755); err != nil {
			t.Fatalf("mkdir %s: %v", dir, err)
		}
	}
	if err := os.WriteFile(filepath.Join(homeMain, "AGENTS.md"), []byte("# Main"), 0o644); err != nil {
		t.Fatalf("write AGENTS.md: %v", err)
	}
	if err := os.WriteFile(filepath.Join(homeSibling, "AGENTS.md"), []byte("# Work"), 0o644); err != nil {
		t.Fatalf("write sibling AGENTS.md: %v", err)
	}

	emptyReg, err := LoadRegistry(registryPath)
	if err != nil || len(emptyReg.Entries) != 0 {
		t.Fatalf("LoadRegistry missing = (%+v, %v), want empty", emptyReg, err)
	}

	now := time.Date(2026, 11, 26, 17, 0, 0, 0, time.UTC)
	if _, err := RegisterWorkspace(registryPath, homeMain, "home-repo", now); err != nil {
		t.Fatalf("RegisterWorkspace main: %v", err)
	}
	reg, err := RegisterWorkspace(registryPath, homeMain, "home-repo", now.Add(time.Minute))
	if err != nil {
		t.Fatalf("RegisterWorkspace dedupe: %v", err)
	}
	if len(reg.Entries) != 1 {
		t.Fatalf("len(Entries) = %d, want 1 after dedupe", len(reg.Entries))
	}

	siblings := DiscoverSiblingWorkspaces(homeMain)
	if len(siblings) != 1 || siblings[0].Name != "home-repo-work" {
		t.Fatalf("DiscoverSiblingWorkspaces = %+v, want [home-repo-work]", siblings)
	}

	merged := MergeWorkspaceChoices(
		WorkspaceEntry{Name: "home-repo", Root: homeMain},
		reg,
		siblings,
	)
	if len(merged) != 2 {
		t.Fatalf("MergeWorkspaceChoices len = %d, want 2", len(merged))
	}
}
