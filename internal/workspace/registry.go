package workspace

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

// WorkspaceEntry describes a known home-repo workspace on this machine.
type WorkspaceEntry struct {
	Name         string `json:"name"`
	Root         string `json:"root"`
	LastOpenedAt string `json:"lastOpenedAt,omitempty"`
}

// Registry stores known home-repo workspaces in user config.
type Registry struct {
	Entries []WorkspaceEntry `json:"entries"`
}

// DefaultRegistryPath returns <UserConfigDir>/home-cockpit/workspaces.json.
func DefaultRegistryPath() (string, error) {
	configDir, err := os.UserConfigDir()
	if err != nil {
		return "", fmt.Errorf("resolve user config dir: %w", err)
	}
	return filepath.Join(configDir, "home-cockpit", "workspaces.json"), nil
}

// LoadRegistry reads workspaces.json, returning an empty registry if missing.
func LoadRegistry(registryPath string) (Registry, error) {
	if strings.TrimSpace(registryPath) == "" {
		return Registry{Entries: []WorkspaceEntry{}}, nil
	}

	raw, err := os.ReadFile(registryPath)
	if errors.Is(err, os.ErrNotExist) {
		return Registry{Entries: []WorkspaceEntry{}}, nil
	}
	if err != nil {
		return Registry{}, fmt.Errorf("read registry %s: %w", registryPath, err)
	}

	var registry Registry
	if err := json.Unmarshal(raw, &registry); err != nil {
		return Registry{}, fmt.Errorf("parse registry %s: %w", registryPath, err)
	}
	if registry.Entries == nil {
		registry.Entries = []WorkspaceEntry{}
	}
	return registry, nil
}

// RegisterWorkspace records or refreshes a workspace entry in registryPath, sorted most recent first.
func RegisterWorkspace(registryPath string, homeRoot string, name string, now time.Time) (Registry, error) {
	registry, err := LoadRegistry(registryPath)
	if err != nil {
		return Registry{}, err
	}

	cleanRoot := filepath.Clean(homeRoot)
	entryName := strings.TrimSpace(name)
	if entryName == "" {
		entryName = filepath.Base(cleanRoot)
	}
	updated := WorkspaceEntry{
		Name:         entryName,
		Root:         cleanRoot,
		LastOpenedAt: now.UTC().Format(time.RFC3339),
	}

	filtered := make([]WorkspaceEntry, 0, len(registry.Entries)+1)
	filtered = append(filtered, updated)
	for _, existing := range registry.Entries {
		if strings.EqualFold(filepath.Clean(existing.Root), cleanRoot) {
			continue
		}
		filtered = append(filtered, existing)
	}

	sort.SliceStable(filtered, func(leftIdx int, rightIdx int) bool {
		return filtered[leftIdx].LastOpenedAt > filtered[rightIdx].LastOpenedAt
	})

	registry.Entries = filtered

	if strings.TrimSpace(registryPath) != "" {
		if err := os.MkdirAll(filepath.Dir(registryPath), 0o755); err != nil {
			return Registry{}, fmt.Errorf("create registry dir: %w", err)
		}
		encoded, err := json.MarshalIndent(registry, "", "  ")
		if err != nil {
			return Registry{}, fmt.Errorf("encode registry: %w", err)
		}
		if err := os.WriteFile(registryPath, encoded, 0o644); err != nil {
			return Registry{}, fmt.Errorf("write registry %s: %w", registryPath, err)
		}
	}

	return registry, nil
}

// DiscoverSiblingWorkspaces checks immediate sibling directories of homeRoot for other home-repos.
func DiscoverSiblingWorkspaces(homeRoot string) []WorkspaceEntry {
	cleanHome := filepath.Clean(homeRoot)
	parentDir := filepath.Dir(cleanHome)
	if parentDir == "" || parentDir == cleanHome {
		return nil
	}

	entries, err := os.ReadDir(parentDir)
	if err != nil {
		return nil
	}

	siblings := make([]WorkspaceEntry, 0)
	for _, entry := range entries {
		if !entry.IsDir() {
			continue
		}
		candidate := filepath.Join(parentDir, entry.Name())
		if strings.EqualFold(filepath.Clean(candidate), cleanHome) {
			continue
		}
		if !isHomeRepoRoot(candidate) {
			continue
		}

		config, loadErr := LoadConfig(candidate)
		wsName := entry.Name()
		if loadErr == nil && strings.TrimSpace(config.Name) != "" {
			wsName = config.Name
		}
		siblings = append(siblings, WorkspaceEntry{
			Name: wsName,
			Root: candidate,
		})
	}

	sort.Slice(siblings, func(leftIdx int, rightIdx int) bool {
		return siblings[leftIdx].Name < siblings[rightIdx].Name
	})
	return siblings
}

// MergeWorkspaceChoices combines active, registered, and sibling workspaces without duplicates.
func MergeWorkspaceChoices(active WorkspaceEntry, registry Registry, siblings []WorkspaceEntry) []WorkspaceEntry {
	merged := make([]WorkspaceEntry, 0, 1+len(registry.Entries)+len(siblings))
	seen := make(map[string]bool)

	addUnique := func(entry WorkspaceEntry) {
		if strings.TrimSpace(entry.Root) == "" {
			return
		}
		key := strings.ToLower(filepath.Clean(entry.Root))
		if seen[key] {
			return
		}
		if !dirExists(entry.Root) {
			return
		}
		seen[key] = true
		merged = append(merged, WorkspaceEntry{
			Name:         entry.Name,
			Root:         filepath.Clean(entry.Root),
			LastOpenedAt: entry.LastOpenedAt,
		})
	}

	addUnique(active)
	for _, entry := range registry.Entries {
		addUnique(entry)
	}
	for _, entry := range siblings {
		addUnique(entry)
	}

	return merged
}
