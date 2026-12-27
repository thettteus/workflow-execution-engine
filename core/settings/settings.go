// Package settings persists the durable, non-secret configuration of a local
// wee serve control plane (M2.2, REQ-CTRL-05): provider references and base
// URLs, the default budget, cache mode, workspace root, and template paths. It
// lives in the workspace as settings.json (ADR 0012 — in-workspace, no OS
// config dir) and is written crash-safe (temp file + rename, NFR-CTRL-01) so an
// ill-timed kill never leaves a truncated file.
//
// It never holds a secret value. Provider keys and Connection secrets stay
// env/keychain references (PRIN-10): ProviderKeyEnv / Connection.SecretEnv
// record the *name* of the environment variable a secret comes from, never the
// secret itself. Nothing in the Settings struct can carry key material by
// construction.
package settings

import (
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"os"
	"path/filepath"
	"sync"
)

const settingsFile = "settings.json"

// Settings is the persisted, non-secret control-plane configuration. Every
// field is omitempty so a never-configured service serializes to "{}", and an
// old file gains new fields as zero values without a migration.
type Settings struct {
	// ProviderBaseURLs maps a provider name ("openai", "anthropic") to the API
	// root a run should target, so a self-hosted OpenAI-compatible endpoint
	// (Ollama, vLLM, llama.cpp) survives a restart without re-flagging
	// (REQ-MODEL-04).
	ProviderBaseURLs map[string]string `json:"providerBaseUrls,omitempty"`
	// ProviderKeyEnv maps a provider name to the environment variable NAME that
	// holds its API key — never the value (PRIN-10). It lets the Settings panel
	// remember which env var each provider reads across restarts and show its
	// presence, without a secret ever being written to disk.
	ProviderKeyEnv map[string]string `json:"providerKeyEnv,omitempty"`
	// DefaultBudgetUSD is the max cost applied to a run that does not override it.
	DefaultBudgetUSD float64 `json:"defaultBudgetUsd,omitempty"`
	// CacheMode is the default cache mode ("on"|"off"|"readonly") for started runs.
	CacheMode string `json:"cacheMode,omitempty"`
	// WorkspaceRoot is the tool sandbox / working-directory root remembered for
	// the service.
	WorkspaceRoot string `json:"workspaceRoot,omitempty"`
	// TemplatePaths are directories of `wee export` bundles the gallery lists.
	TemplatePaths []string `json:"templatePaths,omitempty"`
	// Connections are named, reusable, non-secret reference bundles for model
	// providers and change sources (M2.9, ADR 0013). SecretEnv is an env-var
	// NAME, never the secret value.
	Connections []Connection `json:"connections,omitempty"`
	// Notifications are local UI/browser preferences only (M2.11, ADR 0014).
	// They contain toggles, thresholds, and quiet hours; never payloads,
	// artifacts, or delivery secrets.
	Notifications NotificationSettings `json:"notifications,omitempty"`
	// AssistantReads names the model providers the person lets the assistant send
	// what it opens in this project to (ADR 0032). None by default.
	AssistantReads []string `json:"assistantReads,omitempty"`
}

// NotificationSettings persists non-secret local notification preferences.
type NotificationSettings struct {
	Enabled        bool                   `json:"enabled,omitempty"`
	BrowserEnabled bool                   `json:"browserEnabled,omitempty"`
	Events         map[string]bool        `json:"events,omitempty"`
	Thresholds     NotificationThresholds `json:"thresholds,omitempty"`
	QuietHours     NotificationQuietHours `json:"quietHours,omitempty"`
}

type NotificationThresholds struct {
	MinCostUSD     float64 `json:"minCostUsd,omitempty"`
	MinDurationSec int     `json:"minDurationSec,omitempty"`
	OnFailureOnly  bool    `json:"onFailureOnly,omitempty"`
}

type NotificationQuietHours struct {
	Enabled bool   `json:"enabled,omitempty"`
	Start   string `json:"start,omitempty"`
	End     string `json:"end,omitempty"`
}

// ConnectionKind describes the two connection families M2.9 introduces.
type ConnectionKind string

const (
	ConnectionKindModelProvider ConnectionKind = "model-provider"
	ConnectionKindChangeSource  ConnectionKind = "change-source"
)

// Connection is a persisted non-secret reference bundle. Type is intentionally
// data, not behavior: provider types are bound only by core/model/providers;
// source types stay workflow/tool metadata and never become engine concepts.
type Connection struct {
	ID        string            `json:"id"`
	Label     string            `json:"label"`
	Kind      ConnectionKind    `json:"kind"`
	Type      string            `json:"type"`
	BaseURL   string            `json:"baseUrl,omitempty"`
	SecretEnv string            `json:"secretEnv,omitempty"`
	Defaults  map[string]string `json:"defaults,omitempty"`
}

// Store reads and writes a workspace's settings.json. Safe for concurrent use.
type Store struct {
	path string
	mu   sync.Mutex
}

// New returns a Store over <baseDir>/settings.json. baseDir is the workspace
// state directory (the same root core/store, core/eventlog, and core/cache use).
func New(baseDir string) *Store {
	return &Store{path: filepath.Join(baseDir, settingsFile)}
}

// Load reads the persisted settings. A missing file is the zero Settings, not an
// error — a service that has never been configured starts blank.
func (s *Store) Load() (Settings, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	data, err := os.ReadFile(s.path)
	if err != nil {
		if errors.Is(err, fs.ErrNotExist) {
			return Settings{}, nil
		}
		return Settings{}, fmt.Errorf("settings: read %s: %w", s.path, err)
	}
	var v Settings
	if err := json.Unmarshal(data, &v); err != nil {
		return Settings{}, fmt.Errorf("settings: decode %s: %w", s.path, err)
	}
	return v, nil
}

// Save persists v atomically: a temp file in the same directory, then rename, so
// a crash mid-write leaves the previous settings intact (NFR-CTRL-01). It never
// writes secret values — the Settings type has no field that can hold one.
func (s *Store) Save(v Settings) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	dir := filepath.Dir(s.path)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return fmt.Errorf("settings: create dir: %w", err)
	}
	data, err := json.MarshalIndent(v, "", "  ")
	if err != nil {
		return fmt.Errorf("settings: encode: %w", err)
	}
	tmp, err := os.CreateTemp(dir, settingsFile+".*.tmp")
	if err != nil {
		return fmt.Errorf("settings: temp file: %w", err)
	}
	tmpName := tmp.Name()
	defer os.Remove(tmpName)
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return fmt.Errorf("settings: write: %w", err)
	}
	if err := tmp.Close(); err != nil {
		return fmt.Errorf("settings: close: %w", err)
	}
	if err := os.Rename(tmpName, s.path); err != nil {
		return fmt.Errorf("settings: commit: %w", err)
	}
	return nil
}
