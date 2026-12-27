package runner

import (
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"github.com/thettteus/workflow-execution-engine/core/cache"
	"github.com/thettteus/workflow-execution-engine/core/serialize"
	"github.com/thettteus/workflow-execution-engine/core/server"
)

// config is the optional wee.yaml a workflow directory may carry to configure
// tool sandboxing. Everything is optional; an absent file yields safe,
// deny-first defaults (empty allowlists, workspace root = current directory).
//
//	# wee.yaml
//	workspaceRoot: .
//	terminal:
//	  allow: [go, git]
//	  timeoutMs: 30000
//	  env: [NPM_TOKEN]    # credentials a command may read; none by default
//	http:
//	  allow: [api.github.com]
type config struct {
	WorkspaceRoot string `yaml:"workspaceRoot"`
	Terminal      struct {
		Allow     []string `yaml:"allow"`
		TimeoutMs int64    `yaml:"timeoutMs"`
		Env       []string `yaml:"env"`
	} `yaml:"terminal"`
	HTTP struct {
		Allow []string `yaml:"allow"`
	} `yaml:"http"`
}

// RootEnv is the variable a wee.yaml names to let the person choose the folder.
const RootEnv = "WEE_WORKSPACE_ROOT"

// loadConfig reads wee.yaml from dir if present. A missing file is not an error
// — it returns the defaults. WorkspaceRoot defaults to "." (the current
// directory), preserving the original no-config behavior. When wee.yaml exists,
// relative workspaceRoot values are resolved beside that file, so an imported
// template carries its tool sandbox with it instead of depending on where
// `wee serve` happened to start. root, when set, is the value of RootEnv: a
// wee.yaml that does not name the variable keeps its own folder (ADR 0030).
func loadConfig(dir, root string) (*config, error) {
	var c config
	configPath := filepath.Join(dir, "wee.yaml")
	hasConfig := false
	data, err := os.ReadFile(configPath)
	switch {
	case err == nil:
		hasConfig = true
		if err := serialize.UnmarshalYAML(data, &c); err != nil {
			return nil, err
		}
	case os.IsNotExist(err):
		// keep defaults
	default:
		return nil, err
	}
	if c.WorkspaceRoot == "" {
		c.WorkspaceRoot = "."
	}
	expanded, err := expandRequiredEnv(c.WorkspaceRoot, root)
	if err != nil {
		return nil, fmt.Errorf("workspaceRoot: %w", err)
	}
	c.WorkspaceRoot = expanded
	if hasConfig && !filepath.IsAbs(c.WorkspaceRoot) {
		c.WorkspaceRoot = filepath.Join(dir, c.WorkspaceRoot)
	}
	return &c, nil
}

var envDefaultRe = regexp.MustCompile(`\$\{([A-Za-z_][A-Za-z0-9_]*):-([^}]*)\}`)

func expandRequiredEnv(s, root string) (string, error) {
	lookup := func(name string) (string, bool) {
		if name == RootEnv && root != "" {
			return root, true
		}
		return os.LookupEnv(name)
	}
	s = envDefaultRe.ReplaceAllStringFunc(s, func(match string) string {
		parts := envDefaultRe.FindStringSubmatch(match)
		if len(parts) != 3 {
			return match
		}
		if v, ok := lookup(parts[1]); ok {
			return v
		}
		return parts[2]
	})
	var missing []string
	out := os.Expand(s, func(name string) string {
		v, ok := lookup(name)
		if !ok {
			missing = append(missing, name)
		}
		return v
	})
	if len(missing) > 0 {
		return "", fmt.Errorf("environment variable %q is not set", strings.Join(missing, ", "))
	}
	return out, nil
}

// cacheFor builds the node cache rooted at baseDir.
func cacheFor(baseDir string) *cache.Cache {
	return cache.New(baseDir)
}

// ToolAccess is what the tools of the workflow at workflowPath may reach,
// resolved exactly as a run resolves it. root is loadConfig's.
func ToolAccess(workflowPath, root string) (server.ToolAccess, error) {
	dir := filepath.Dir(workflowPath)
	cfg, err := loadConfig(dir, root)
	if err != nil {
		return server.ToolAccess{}, err
	}
	folder, err := filepath.Abs(cfg.WorkspaceRoot)
	if err != nil {
		return server.ToolAccess{}, err
	}
	file, err := filepath.Abs(filepath.Join(dir, "wee.yaml"))
	if err != nil {
		return server.ToolAccess{}, err
	}
	return server.ToolAccess{
		WorkspaceRoot: folder,
		ConfigFile:    file,
		Commands:      append([]string{}, cfg.Terminal.Allow...),
		Hosts:         append([]string{}, cfg.HTTP.Allow...),
		TimeoutMs:     cfg.terminalTimeout().Milliseconds(),
	}, nil
}
