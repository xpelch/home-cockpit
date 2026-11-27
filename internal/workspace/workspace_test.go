package workspace

import (
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func TestDiscoverRoot(t *testing.T) {
	t.Run("discovers root walking up from nested directory", func(t *testing.T) {
		base := t.TempDir()
		homeRoot := filepath.Join(base, "my-home")
		nestedDir := filepath.Join(homeRoot, "tickets", "ABC-123")
		if err := os.MkdirAll(nestedDir, 0o755); err != nil {
			t.Fatalf("mkdir nested: %v", err)
		}
		if err := os.WriteFile(filepath.Join(homeRoot, "AGENTS.md"), []byte("# Home"), 0o644); err != nil {
			t.Fatalf("write AGENTS.md: %v", err)
		}

		found, err := DiscoverRoot(nestedDir)
		if err != nil {
			t.Fatalf("DiscoverRoot error = %v", err)
		}
		if found != homeRoot {
			t.Fatalf("DiscoverRoot = %q, want %q", found, homeRoot)
		}
	})

	t.Run("discovers root via .cockpit.json alone", func(t *testing.T) {
		homeRoot := t.TempDir()
		if err := os.WriteFile(filepath.Join(homeRoot, ".cockpit.json"), []byte(`{"name":"custom"}`), 0o644); err != nil {
			t.Fatalf("write config: %v", err)
		}

		found, err := DiscoverRoot(homeRoot)
		if err != nil {
			t.Fatalf("DiscoverRoot error = %v", err)
		}
		if found != homeRoot {
			t.Fatalf("DiscoverRoot = %q, want %q", found, homeRoot)
		}
	})

	t.Run("returns ErrRootNotFound outside a home-repo", func(t *testing.T) {
		plainDir := t.TempDir()

		_, err := DiscoverRoot(plainDir)
		if !errors.Is(err, ErrRootNotFound) {
			t.Fatalf("DiscoverRoot error = %v, want %v", err, ErrRootNotFound)
		}
	})
}

func TestLoadConfig(t *testing.T) {
	t.Run("returns defaults when .cockpit.json is absent", func(t *testing.T) {
		homeRoot := t.TempDir()

		config, err := LoadConfig(homeRoot)
		if err != nil {
			t.Fatalf("LoadConfig error = %v", err)
		}
		if config.TicketsDir != "tickets" || config.StaleDays.Ticket != 7 || len(config.Editor) != 3 {
			t.Fatalf("unexpected default config: %+v", config)
		}
	})

	t.Run("applies overrides from .cockpit.json", func(t *testing.T) {
		homeRoot := t.TempDir()
		raw := `{
  "name": "acme-home",
  "ticketsDir": "work-tickets",
  "staleDays": { "ticket": 14, "handoff": 5 },
  "editor": "cursor -g {path}",
  "trackers": { "api": "https://jira.example.com/browse/{id}" }
}`
		if err := os.WriteFile(filepath.Join(homeRoot, ".cockpit.json"), []byte(raw), 0o644); err != nil {
			t.Fatalf("write config: %v", err)
		}

		config, err := LoadConfig(homeRoot)
		if err != nil {
			t.Fatalf("LoadConfig error = %v", err)
		}
		if config.Name != "acme-home" || config.TicketsDir != "work-tickets" || config.StaleDays.Ticket != 14 {
			t.Fatalf("unexpected overrides: %+v", config)
		}
		if len(config.Editor) != 3 || config.Editor[0] != "cursor" {
			t.Fatalf("Editor = %v, want [cursor -g {path}]", config.Editor)
		}
	})
}

func TestParseRepositories(t *testing.T) {
	base := t.TempDir()
	homeRoot := filepath.Join(base, "home-repo")
	if err := os.MkdirAll(filepath.Join(homeRoot, "repos"), 0o755); err != nil {
		t.Fatalf("mkdir repos: %v", err)
	}

	agentsContent := `# Home Repo

## Repositories

| Repo | Path | Remote | Entry docs | Scope |
| --- | --- | --- | --- | --- |
| ` + "`damier`" + ` | ` + "`../damier`" + ` | ` + "`https://gitlab.com/xpelch/damier.git`" + ` | ` + "`CLAUDE.md`" + ` | Tactical grid MMO. |
| ` + "`gen3-engine`" + ` | ` + "`D:/Games/fire_red_project`" + ` | ` + "`https://github.com/xpelch/gen3-engine.git`" + ` | ` + "`AGENTS.md`" + ` | Native FireRed port. |
`
	if err := os.WriteFile(filepath.Join(homeRoot, "AGENTS.md"), []byte(agentsContent), 0o644); err != nil {
		t.Fatalf("write AGENTS.md: %v", err)
	}

	splitContent := `| Repo | Path | Remote | Entry docs | Scope |
| --- | --- | --- | --- | --- |
| ` + "`billing`" + ` | ` + "`../billing`" + ` | ` + "`https://github.com/acme/billing.git`" + ` | ` + "`AGENTS.md`" + ` | Billing service. |
`
	if err := os.WriteFile(filepath.Join(homeRoot, "repos", "work.md"), []byte(splitContent), 0o644); err != nil {
		t.Fatalf("write repos/work.md: %v", err)
	}

	config := Config{
		ExtraRepos: []RepoOverride{
			{Name: "custom", Path: "../custom", Remote: "https://example.com/custom.git", Scope: "Extra"},
		},
	}

	repos, err := ParseRepositories(homeRoot, config)
	if err != nil {
		t.Fatalf("ParseRepositories error = %v", err)
	}
	if len(repos) != 4 {
		t.Fatalf("len(repos) = %d, want 4 (%+v)", len(repos), repos)
	}
	if repos[0].Name != "damier" || repos[0].ResolvedPath != filepath.Join(base, "damier") {
		t.Fatalf("unexpected first repo: %+v", repos[0])
	}
	if repos[1].Name != "gen3-engine" || repos[1].RawPath != "D:/Games/fire_red_project" {
		t.Fatalf("unexpected second repo: %+v", repos[1])
	}
	if repos[2].Name != "billing" || repos[3].Name != "custom" {
		t.Fatalf("unexpected split/extra repos: %+v", repos[2:])
	}
}
