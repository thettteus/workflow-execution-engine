// Package filesystem is a Tool that reads, writes, lists and searches files, confined to
// a single workspace root (REQ-TOOL-03, PRIN-10). Every path is resolved and
// checked before use: absolute paths, "..", and symlinks that would escape the
// root are all rejected with a distinct error — never silently followed.
package filesystem

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"

	"github.com/thettteus/workflow-execution-engine/core/tool"
)

// Tool reads/writes/lists/searches within root. root is treated as the sandbox boundary.
type Tool struct {
	root   string
	models SearchModels
}

// New returns a filesystem tool confined to root.
func New(root string) *Tool { return &Tool{root: root} }

// compile-time check that Tool satisfies the interface.
var _ tool.Tool = (*Tool)(nil)
var _ tool.MutationDescriber = (*Tool)(nil)

func (t *Tool) Name() string    { return "filesystem" }
func (t *Tool) Version() string { return "1.0.0" }

func (t *Tool) InputSchema() []byte {
	return []byte(`{
  "type": "object",
  "additionalProperties": false,
  "required": ["op", "path"],
  "properties": {
    "op": { "enum": ["read", "write", "list", "contents", "search"] },
    "path": { "type": "string" },
    "content": { "type": "string" },
    "query": { "type": ["string", "array"], "items": { "type": ["string", "array"], "items": { "type": "string" } } },
    "sections": { "type": ["string", "array"], "items": { "type": ["string", "array"], "items": { "type": "string" } } },
    "skip": { "type": "string" },
    "embedding": { "type": "string" },
    "questionPrefix": { "type": "string" },
    "reranker": { "type": "string" },
    "maxCharacters": { "type": "integer", "minimum": 1 }
  }
}`)
}

func (t *Tool) OutputSchema() []byte {
	return []byte(`{
  "type": "object",
  "additionalProperties": true,
  "properties": {
    "content": { "type": "string" },
    "contentBase64": { "type": "string" },
    "contentType": { "type": "string" },
    "bytesWritten": { "type": "integer" },
    "matches": { "type": "integer" },
    "warning": { "type": "string" },
    "entries": {
      "type": "array",
      "items": {
        "type": "object",
        "required": ["name", "isDir", "size"],
        "properties": {
          "name": { "type": "string" },
          "isDir": { "type": "boolean" },
          "size": { "type": "integer" }
        }
      }
    }
  }
}`)
}

type request struct {
	Op       string `json:"op"`
	Path     string `json:"path"`
	Content  string `json:"content"`
	Query    any    `json:"query"`         // a text, or a list: the question first, then texts that could be the answer
	Sections any    `json:"sections"`      // that a search gives before what it finds: a text, or a list
	Skip     string `json:"skip"`          // the content of an earlier search: its passages are left out
	Limit    int    `json:"maxCharacters"` // of the passages that a search gives, or of the contents
	// The models of this computer that help a search, each as "server:model", and
	// what the first one gets before the question.
	Embedding      string `json:"embedding"`
	QuestionPrefix string `json:"questionPrefix"`
	Reranker       string `json:"reranker"`
}

type entry struct {
	Name  string `json:"name"`
	IsDir bool   `json:"isDir"`
	Size  int64  `json:"size"`
}

// Execute dispatches on op. Every op resolves its path through Resolve first,
// so a traversal or escape fails before any I/O.
func (t *Tool) Execute(ctx context.Context, input json.RawMessage) (json.RawMessage, error) {
	var req request
	if err := json.Unmarshal(input, &req); err != nil {
		return nil, fmt.Errorf("filesystem: decode input: %w", err)
	}
	abs, err := t.Resolve(req.Path)
	if err != nil {
		return nil, err
	}

	switch req.Op {
	case "read":
		data, err := os.ReadFile(abs)
		if err != nil {
			return nil, fmt.Errorf("filesystem: read %q: %w", req.Path, err)
		}
		if encoded, contentType, ok := tool.Binary(data, ""); ok {
			return marshal(map[string]any{"contentBase64": encoded, "contentType": contentType})
		}
		return marshal(map[string]any{"content": string(data)})
	case "write":
		if err := os.MkdirAll(filepath.Dir(abs), 0o755); err != nil {
			return nil, fmt.Errorf("filesystem: create parent of %q: %w", req.Path, err)
		}
		if err := os.WriteFile(abs, []byte(req.Content), 0o644); err != nil {
			return nil, fmt.Errorf("filesystem: write %q: %w", req.Path, err)
		}
		return marshal(map[string]any{"bytesWritten": len(req.Content)})
	case "list":
		des, err := os.ReadDir(abs)
		if err != nil {
			return nil, fmt.Errorf("filesystem: list %q: %w", req.Path, err)
		}
		entries := make([]entry, 0, len(des))
		for _, de := range des {
			info, err := de.Info()
			var size int64
			if err == nil {
				size = info.Size()
			}
			entries = append(entries, entry{Name: de.Name(), IsDir: de.IsDir(), Size: size})
		}
		sort.Slice(entries, func(i, j int) bool { return entries[i].Name < entries[j].Name })
		return marshal(map[string]any{"entries": entries})
	case "contents":
		found, err := t.contents(ctx, abs, req.Path, req.Limit)
		if err != nil {
			return nil, err
		}
		return marshal(found)
	case "search":
		found, err := t.search(ctx, abs, req.Path, wanted{
			query: texts(req.Query), sections: texts(req.Sections), skip: req.Skip, limit: req.Limit,
			embedding: strings.TrimSpace(req.Embedding), reranker: strings.TrimSpace(req.Reranker), questionPrefix: req.QuestionPrefix,
		})
		if err != nil {
			return nil, err
		}
		return marshal(found)
	default:
		return nil, fmt.Errorf("filesystem: unknown op %q", req.Op)
	}
}

// DescribeMutation classifies writes as mutating; everything else is non-mutating.
func (t *Tool) DescribeMutation(input json.RawMessage) (tool.Mutation, error) {
	var req request
	if err := json.Unmarshal(input, &req); err != nil {
		return tool.Mutation{}, fmt.Errorf("filesystem: decode mutation input: %w", err)
	}
	if req.Op != "write" {
		return tool.Mutation{Mutating: false, Operation: req.Op, Paths: []string{req.Path}}, nil
	}
	return tool.Mutation{
		Mutating:  true,
		Operation: "filesystem.write",
		Summary:   fmt.Sprintf("write %d bytes to %s", len(req.Content), req.Path),
		Paths:     []string{req.Path},
		Diff:      t.writeDiff(req.Path, req.Content),
		Text:      "content",
	}, nil
}

// writeDiff is the review diff of a write against the file as it is now, or ""
// when the path is unsafe, unreadable, binary, or too large to show.
func (t *Tool) writeDiff(rel, content string) string {
	path, err := t.Resolve(rel)
	if err != nil || len(content) > maxDiffBytes || strings.ContainsRune(content, 0) {
		return ""
	}
	before, err := os.ReadFile(path)
	if err != nil && !os.IsNotExist(err) || len(before) > maxDiffBytes || strings.ContainsRune(string(before), 0) {
		return ""
	}
	return unifiedDiff(rel, string(before), content)
}

// Resolve resolves rel against the root and rejects anything that would escape
// it. It rejects absolute inputs outright (the tool's contract is
// workspace-relative paths), neutralizes "." / ".." via Clean, and follows
// symlinks on the longest existing prefix so a symlink pointing outside the root
// cannot be used as an escape hatch. The assistant reads the project through it too
// (ADR 0032).
func (t *Tool) Resolve(rel string) (string, error) {
	if filepath.IsAbs(rel) {
		return "", fmt.Errorf("filesystem: path %q must be relative to the workspace root", rel)
	}

	rootReal := t.realRoot()
	target := filepath.Join(rootReal, rel) // Join cleans embedded "." and ".."

	// Resolve symlinks on the longest existing ancestor of target, then re-append
	// the not-yet-existing suffix, so a symlinked ancestor can't smuggle us out.
	real := resolveExisting(target)

	relToRoot, err := filepath.Rel(rootReal, real)
	if err != nil || relToRoot == ".." || strings.HasPrefix(relToRoot, ".."+string(os.PathSeparator)) {
		return "", fmt.Errorf("filesystem: path %q escapes the workspace root", rel)
	}
	return real, nil
}

// realRoot returns the symlink-resolved absolute root (falling back to a plain
// clean if the root itself can't be resolved, e.g. before it exists).
func (t *Tool) realRoot() string {
	if r, err := filepath.EvalSymlinks(t.root); err == nil {
		return r
	}
	abs, err := filepath.Abs(t.root)
	if err != nil {
		return filepath.Clean(t.root)
	}
	return abs
}

// resolveExisting returns p with symlinks resolved on its longest existing
// prefix; the remaining (not-yet-created) suffix is appended verbatim.
func resolveExisting(p string) string {
	if real, err := filepath.EvalSymlinks(p); err == nil {
		return real
	}
	parent := filepath.Dir(p)
	if parent == p {
		return p
	}
	return filepath.Join(resolveExisting(parent), filepath.Base(p))
}

func marshal(v any) (json.RawMessage, error) {
	b, err := json.Marshal(v)
	if err != nil {
		return nil, fmt.Errorf("filesystem: encode output: %w", err)
	}
	return b, nil
}
