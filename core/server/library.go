package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
	"time"

	"github.com/thettteus/workflow-execution-engine/core/author"
	"github.com/thettteus/workflow-execution-engine/core/canonical"
	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/engine"
	"github.com/thettteus/workflow-execution-engine/core/serialize"
	"github.com/thettteus/workflow-execution-engine/core/validate"
)

// The workflow library (REQ-CTRL-08) keeps UI-authored and imported workflows in
// the workspace as ordinary runnable directories:
//
//	workflows/<id>/workflow.yaml          current version, what POST /api/run loads
//	workflows/<id>/*.worker.yaml          Workers, versioned per file as before
//	workflows/<id>/versions/<hash>.yaml   every saved version, content-addressed
//	workflows/<id>/meta.json              display name, version history, and
//	                                      the approvals that stand (ADR 0027)
//
// Every file is written temp-then-rename (NFR-CTRL-01). Executions live apart
// from the library, so deleting an entry never deletes a recorded run.

const (
	libraryDir  = "workflows"
	libraryMeta = "meta.json"
)

var (
	libraryIDPattern   = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,62}$`)
	versionHashPattern = regexp.MustCompile(`^[0-9a-f]{64}$`)
	errUnknownWorkflow = errors.New("unknown workflow")
)

// LibraryVersion is one saved version of a library workflow.
type LibraryVersion struct {
	Hash    string    `json:"hash"`
	Version string    `json:"version"`
	SavedAt time.Time `json:"savedAt"`
	// AI is set for a draft of the assistant that a person saved.
	AI *AIChange `json:"ai,omitempty"`
	// Restored means that a person went back to an earlier version with this hash.
	Restored bool `json:"restored,omitempty"`
}

// AIChange says why a draft was made, for a person who reads the history.
type AIChange struct {
	Request string `json:"request,omitempty"`
	Summary string `json:"summary,omitempty"`
	Model   string `json:"model,omitempty"`
	// Edited means a person corrected the draft before saving it.
	Edited bool `json:"edited,omitempty"`
}

// mostChangeText is kept of a request and of a summary, in characters.
const mostChangeText = 2000

func cutText(text string) string {
	if r := []rune(strings.TrimSpace(text)); len(r) > mostChangeText {
		return string(r[:mostChangeText]) + "…"
	}
	return strings.TrimSpace(text)
}

// LibraryEntry describes a saved workflow. Path is relative to the server's
// Dir: the value POST /api/run takes, and the directory Worker saves target.
type LibraryEntry struct {
	ID         string           `json:"id"`
	Name       string           `json:"name"`
	Path       string           `json:"path"`
	WorkflowID string           `json:"workflowId"`
	Version    string           `json:"version"`
	Hash       string           `json:"hash"`
	CreatedAt  time.Time        `json:"createdAt"`
	UpdatedAt  time.Time        `json:"updatedAt"`
	Versions   []LibraryVersion `json:"versions,omitempty"`
	RunSetup   *LibraryRunSetup `json:"runSetup,omitempty"`
	// Standing lists the approvals that also answer in later runs (ADR 0027).
	// They are kept here and not in the workflow: a file that is shared or
	// copied must not bring a permission along.
	Standing []LibraryStanding `json:"standing,omitempty"`
}

// LibraryStanding is one approval a person let stand for a step. Mutation is
// what they approved, without its diff.
type LibraryStanding struct {
	Key      string         `json:"key"`
	NodeID   string         `json:"nodeId"`
	Mutation map[string]any `json:"mutation,omitempty"`
	engine.Standing
}

// LibraryRunSetup stores reusable, non-secret run inputs (REQ-INPUT-01).
// A null model explicitly selects the models from the workflow steps.
type LibraryRunSetup struct {
	Model  *RunModel         `json:"model"`
	Inputs map[string]string `json:"inputs,omitempty"`
}

type libraryWorkflowResponse struct {
	Entry    LibraryEntry    `json:"entry"`
	Workflow domain.Workflow `json:"workflow"`
	Access   *ToolAccess     `json:"access,omitempty"`
}

type librarySaveRequest struct {
	Name         string          `json:"name"`
	Workflow     domain.Workflow `json:"workflow"`
	ExpectedHash string          `json:"expectedHash,omitempty"`
}

type libraryNameRequest struct {
	Name string `json:"name"`
}

func (s *Server) libraryRoot() string { return filepath.Join(s.workspace, libraryDir) }

func (s *Server) libraryEntryDir(id string) string { return filepath.Join(s.libraryRoot(), id) }

func (s *Server) readLibraryEntry(id string) (LibraryEntry, error) {
	if !libraryIDPattern.MatchString(id) {
		return LibraryEntry{}, errUnknownWorkflow
	}
	data, err := os.ReadFile(filepath.Join(s.libraryEntryDir(id), libraryMeta))
	if os.IsNotExist(err) {
		return LibraryEntry{}, errUnknownWorkflow
	}
	if err != nil {
		return LibraryEntry{}, err
	}
	var e LibraryEntry
	if err := json.Unmarshal(data, &e); err != nil {
		return LibraryEntry{}, fmt.Errorf("server: decode %s meta: %w", id, err)
	}
	return e, nil
}

func (s *Server) writeLibraryEntry(e LibraryEntry) error {
	data, err := json.MarshalIndent(e, "", "  ")
	if err != nil {
		return fmt.Errorf("server: encode library entry: %w", err)
	}
	return atomicWrite(filepath.Join(s.libraryEntryDir(e.ID), libraryMeta), data)
}

// reserveLibraryID creates a fresh entry directory named after base, adding a
// numeric suffix on collision so an import or duplicate never overwrites edits.
func (s *Server) reserveLibraryID(base string) (string, error) {
	slug := slugify(base)
	if err := os.MkdirAll(s.libraryRoot(), 0o755); err != nil {
		return "", fmt.Errorf("server: create library: %w", err)
	}
	for n := 1; n < 1000; n++ {
		id := slug
		if n > 1 {
			id = slug + "-" + strconv.Itoa(n)
		}
		err := os.Mkdir(s.libraryEntryDir(id), 0o755)
		if err == nil {
			return id, nil
		}
		if !os.IsExist(err) {
			return "", fmt.Errorf("server: create library entry: %w", err)
		}
	}
	return "", fmt.Errorf("server: no free library id for %q", base)
}

func slugify(name string) string {
	var b strings.Builder
	dash := false
	for _, r := range strings.ToLower(name) {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9':
			b.WriteRune(r)
			dash = false
		case b.Len() > 0 && !dash:
			b.WriteByte('-')
			dash = true
		}
	}
	slug := strings.Trim(b.String(), "-")
	if len(slug) > 56 {
		slug = strings.Trim(slug[:56], "-")
	}
	if slug == "" {
		return "workflow"
	}
	return slug
}

func (s *Server) validateLibraryWorkflow(wf *domain.Workflow) error {
	if err := s.validator.Validate(validate.KindWorkflow, wf, nil); err != nil {
		return err
	}
	return validate.Graph(wf, nil)
}

// saveLibraryVersion makes wf the entry's current version. An unchanged
// definition records no new version. about says where the version comes from.
func (s *Server) saveLibraryVersion(e *LibraryEntry, wf domain.Workflow, about LibraryVersion) error {
	hash, err := canonical.Hash(wf)
	if err != nil {
		return fmt.Errorf("server: hash workflow: %w", err)
	}
	now := time.Now().UTC()
	if e.CreatedAt.IsZero() {
		e.CreatedAt = now
	}
	if hash != e.Hash {
		data, err := serialize.MarshalYAML(wf)
		if err != nil {
			return fmt.Errorf("server: marshal workflow: %w", err)
		}
		dir := s.libraryEntryDir(e.ID)
		var before domain.Workflow // stays empty for a new entry
		if wf, err := serialize.LoadWorkflow(filepath.Join(dir, "workflow.yaml")); err == nil {
			before = *wf
		}
		if err := os.MkdirAll(filepath.Join(dir, "versions"), 0o755); err != nil {
			return fmt.Errorf("server: create versions dir: %w", err)
		}
		if err := atomicWrite(filepath.Join(dir, "versions", hash+".yaml"), data); err != nil {
			return err
		}
		if err := atomicWrite(filepath.Join(dir, "workflow.yaml"), data); err != nil {
			return err
		}
		about.Hash, about.Version, about.SavedAt = hash, wf.Version, now
		e.Versions = append(e.Versions, about)
		e.Hash = hash
		e.UpdatedAt = now
		if e.RunSetup != nil {
			inputs := make(map[string]string)
			for _, input := range wf.Inputs {
				if value, ok := e.RunSetup.Inputs[input.Name]; ok {
					inputs[input.Name] = value
				}
			}
			e.RunSetup.Inputs = inputs
		}
		// An approval was for what its step did: one that is gone, or that does
		// something else now, asks again (ADR 0027).
		e.Standing = slices.DeleteFunc(e.Standing, func(st LibraryStanding) bool {
			does := toolCallHash(wf, st.NodeID)
			return does == "" || does != toolCallHash(before, st.NodeID)
		})
	}
	e.WorkflowID = wf.ID
	e.Version = wf.Version
	path, err := filepath.Rel(s.dir, filepath.Join(s.libraryEntryDir(e.ID), "workflow.yaml"))
	if err != nil {
		return fmt.Errorf("server: resolve workflow path: %w", err)
	}
	e.Path = path
	return s.writeLibraryEntry(*e)
}

// toolCallHash identifies what the step id does in wf, or is "" when wf has no
// such tool step.
func toolCallHash(wf domain.Workflow, id string) string {
	for _, n := range wf.Nodes {
		if n.ID == id && n.Tool != nil {
			hash, _ := canonical.Hash(n.Tool)
			return hash
		}
	}
	return ""
}

func (s *Server) handleLibraryList(w http.ResponseWriter, _ *http.Request) {
	dirs, err := os.ReadDir(s.libraryRoot())
	if err != nil && !os.IsNotExist(err) {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	out := []LibraryEntry{}
	for _, d := range dirs {
		e, err := s.readLibraryEntry(d.Name())
		if err != nil {
			continue // a half-created or foreign directory is not an entry
		}
		e.Versions = nil
		out = append(out, e)
	}
	sort.Slice(out, func(i, j int) bool { return out[i].UpdatedAt.After(out[j].UpdatedAt) })
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) handleLibraryGet(w http.ResponseWriter, r *http.Request) {
	s.libraryMu.Lock()
	defer s.libraryMu.Unlock()
	e, err := s.readLibraryEntry(r.PathValue("id"))
	if err != nil {
		libraryError(w, err)
		return
	}
	s.nameOldAIChanges(&e)
	s.writeLibraryWorkflow(w, e, filepath.Join(s.libraryEntryDir(e.ID), "workflow.yaml"))
}

// nameOldAIChanges marks the drafts saved before a version said where it came
// from. Their model is in the provenance beside the first version with that hash.
func (s *Server) nameOldAIChanges(e *LibraryEntry) {
	seen := map[string]bool{}
	for i, v := range e.Versions {
		if seen[v.Hash] {
			continue
		}
		seen[v.Hash] = true
		if v.AI != nil || v.Restored {
			continue
		}
		data, err := os.ReadFile(filepath.Join(s.libraryEntryDir(e.ID), "versions", v.Hash+".authoring.json"))
		var p author.Provenance
		if err == nil && json.Unmarshal(data, &p) == nil {
			e.Versions[i].AI = &AIChange{Model: p.Model, Edited: p.Edited}
		}
	}
}

// handleLibraryRestore is POST /api/workflows/{id}/versions/{hash}/restore: an
// earlier version becomes the current one, as a new entry of the history, so
// going back can itself be taken back. The AI steps come with it: a workflow
// names the exact version of each, and those files never change.
func (s *Server) handleLibraryRestore(w http.ResponseWriter, r *http.Request) {
	var req struct {
		ExpectedHash string `json:"expectedHash"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.ExpectedHash == "" {
		http.Error(w, "expectedHash is required: the version that is replaced", http.StatusBadRequest)
		return
	}
	s.libraryMu.Lock()
	defer s.libraryMu.Unlock()
	e, err := s.readLibraryEntry(r.PathValue("id"))
	if err != nil {
		libraryError(w, err)
		return
	}
	hash := r.PathValue("hash")
	if !slices.ContainsFunc(e.Versions, func(v LibraryVersion) bool { return v.Hash == hash }) {
		http.Error(w, "unknown version", http.StatusNotFound)
		return
	}
	if e.Hash != req.ExpectedHash {
		libraryError(w, conflictError("The workflow was saved again since. Read what changed, then go back."))
		return
	}
	old, err := s.libraryBundle(e.ID, hash)
	if err != nil {
		http.Error(w, "read the version: "+err.Error(), http.StatusInternalServerError)
		return
	}
	if err := s.validateLibraryWorkflow(&old.Workflow); err != nil {
		http.Error(w, "this version is not valid any more: "+err.Error(), http.StatusBadRequest)
		return
	}
	if err := s.saveLibraryVersion(&e, old.Workflow, LibraryVersion{Restored: true}); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	s.nameOldAIChanges(&e)
	writeJSON(w, http.StatusOK, e)
}

func (s *Server) handleLibraryVersion(w http.ResponseWriter, r *http.Request) {
	e, err := s.readLibraryEntry(r.PathValue("id"))
	if err != nil {
		libraryError(w, err)
		return
	}
	hash := r.PathValue("hash")
	if !versionHashPattern.MatchString(hash) {
		http.Error(w, "unknown version", http.StatusNotFound)
		return
	}
	s.writeLibraryWorkflow(w, e, filepath.Join(s.libraryEntryDir(e.ID), "versions", hash+".yaml"))
}

func (s *Server) writeLibraryWorkflow(w http.ResponseWriter, e LibraryEntry, path string) {
	data, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		http.Error(w, "unknown version", http.StatusNotFound)
		return
	}
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	var wf domain.Workflow
	if err := serialize.UnmarshalYAML(data, &wf); err != nil {
		http.Error(w, "decode workflow: "+err.Error(), http.StatusInternalServerError)
		return
	}
	resp := libraryWorkflowResponse{Entry: e, Workflow: wf}
	if s.toolAccess != nil {
		// Best effort: an unreadable wee.yaml surfaces when the run starts.
		if access, err := s.toolAccess(e.Path); err == nil {
			resp.Access = &access
		}
	}
	writeJSON(w, http.StatusOK, resp)
}

// handleLibraryCreate is POST /api/workflows: a new entry from a workflow
// definition. The id derives from the name (or the workflow id).
func (s *Server) handleLibraryCreate(w http.ResponseWriter, r *http.Request) {
	var req librarySaveRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid request body", http.StatusBadRequest)
		return
	}
	if err := s.validateLibraryWorkflow(&req.Workflow); err != nil {
		http.Error(w, "workflow failed validation: "+err.Error(), http.StatusBadRequest)
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		name = req.Workflow.ID
	}
	s.libraryMu.Lock()
	defer s.libraryMu.Unlock()
	id, err := s.reserveLibraryID(name)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	e := LibraryEntry{ID: id, Name: name}
	if err := s.saveLibraryVersion(&e, req.Workflow, LibraryVersion{}); err != nil {
		_ = os.RemoveAll(s.libraryEntryDir(id))
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusCreated, e)
}

// handleLibrarySave is PUT /api/workflows/{id}: save a new current version.
func (s *Server) handleLibrarySave(w http.ResponseWriter, r *http.Request) {
	var req librarySaveRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid request body", http.StatusBadRequest)
		return
	}
	if err := s.validateLibraryWorkflow(&req.Workflow); err != nil {
		http.Error(w, "workflow failed validation: "+err.Error(), http.StatusBadRequest)
		return
	}
	s.libraryMu.Lock()
	defer s.libraryMu.Unlock()
	e, err := s.readLibraryEntry(r.PathValue("id"))
	if err != nil {
		libraryError(w, err)
		return
	}
	if req.ExpectedHash != "" && e.Hash != req.ExpectedHash {
		hash, err := canonical.Hash(req.Workflow)
		if err != nil || hash != e.Hash {
			http.Error(w, "A newer version is saved on the server. Export your edits, then reopen the saved workflow.", http.StatusConflict)
			return
		}
	}
	if err := s.saveLibraryVersion(&e, req.Workflow, LibraryVersion{}); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, e)
}

func (s *Server) handleLibraryRunSetup(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Model  *RunModel          `json:"model"`
		Inputs *map[string]string `json:"inputs"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid run setup", http.StatusBadRequest)
		return
	}
	if req.Model != nil {
		cfg := req.Model.config()
		if cfg.Provider == "" || cfg.Model == "" {
			http.Error(w, "provider and model are required", http.StatusBadRequest)
			return
		}
		req.Model = &RunModel{Provider: cfg.Provider, Model: cfg.Model}
	}
	s.libraryMu.Lock()
	defer s.libraryMu.Unlock()
	e, err := s.readLibraryEntry(r.PathValue("id"))
	if err != nil {
		libraryError(w, err)
		return
	}
	setup := LibraryRunSetup{Model: req.Model}
	if e.RunSetup != nil {
		setup.Inputs = e.RunSetup.Inputs
	}
	if req.Inputs != nil {
		wf, err := serialize.LoadWorkflow(filepath.Join(s.libraryEntryDir(e.ID), "workflow.yaml"))
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		declared := make(map[string]bool, len(wf.Inputs))
		for _, input := range wf.Inputs {
			declared[input.Name] = true
		}
		for name := range *req.Inputs {
			if !declared[name] {
				http.Error(w, "undeclared workflow input: "+name, http.StatusBadRequest)
				return
			}
		}
		setup.Inputs = *req.Inputs
	}
	e.RunSetup = &setup
	e.UpdatedAt = time.Now().UTC()
	if err := s.writeLibraryEntry(e); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, e)
}

// handleLibraryStandingDelete takes a standing approval back: the next run asks
// (ADR 0027).
func (s *Server) handleLibraryStandingDelete(w http.ResponseWriter, r *http.Request) {
	s.libraryMu.Lock()
	defer s.libraryMu.Unlock()
	e, err := s.readLibraryEntry(r.PathValue("id"))
	if err != nil {
		libraryError(w, err)
		return
	}
	key := r.PathValue("key")
	e.Standing = slices.DeleteFunc(e.Standing, func(st LibraryStanding) bool { return st.Key == key })
	if err := s.writeLibraryEntry(e); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, e)
}

// handleLibraryRename changes the display name only: the id, the path a run
// recorded, and the canonical definition stay the same.
func (s *Server) handleLibraryRename(w http.ResponseWriter, r *http.Request) {
	var req libraryNameRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || strings.TrimSpace(req.Name) == "" {
		http.Error(w, "name is required", http.StatusBadRequest)
		return
	}
	s.libraryMu.Lock()
	defer s.libraryMu.Unlock()
	e, err := s.readLibraryEntry(r.PathValue("id"))
	if err != nil {
		libraryError(w, err)
		return
	}
	e.Name = strings.TrimSpace(req.Name)
	e.UpdatedAt = time.Now().UTC()
	if err := s.writeLibraryEntry(e); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, e)
}

// handleLibraryDuplicate copies an entry with its Workers, tool config, and
// version history under a new id.
func (s *Server) handleLibraryDuplicate(w http.ResponseWriter, r *http.Request) {
	var req libraryNameRequest
	_ = json.NewDecoder(r.Body).Decode(&req) // the name is optional
	s.libraryMu.Lock()
	defer s.libraryMu.Unlock()
	src, err := s.readLibraryEntry(r.PathValue("id"))
	if err != nil {
		libraryError(w, err)
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		name = src.Name + " copy"
	}
	id, err := s.reserveLibraryID(name)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	dst := s.libraryEntryDir(id)
	// CopyFS writes into the empty reserved directory; the source meta.json is
	// overwritten below with the new identity.
	if err := os.CopyFS(dst, os.DirFS(s.libraryEntryDir(src.ID))); err != nil {
		_ = os.RemoveAll(dst)
		http.Error(w, "copy workflow: "+err.Error(), http.StatusInternalServerError)
		return
	}
	now := time.Now().UTC()
	e := src
	e.ID, e.Name, e.CreatedAt, e.UpdatedAt = id, name, now, now
	e.Standing = nil // nobody approved anything in the copy
	if e.Path, err = filepath.Rel(s.dir, filepath.Join(dst, "workflow.yaml")); err == nil {
		err = s.writeLibraryEntry(e)
	}
	if err != nil {
		_ = os.RemoveAll(dst)
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusCreated, e)
}

// handleLibraryDelete removes the entry's files. Recorded executions stay in
// the event log; their audit and bundle export read the frozen snapshot.
func (s *Server) handleLibraryDelete(w http.ResponseWriter, r *http.Request) {
	s.libraryMu.Lock()
	defer s.libraryMu.Unlock()
	e, err := s.readLibraryEntry(r.PathValue("id"))
	if err != nil {
		libraryError(w, err)
		return
	}
	if err := os.RemoveAll(s.libraryEntryDir(e.ID)); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func libraryError(w http.ResponseWriter, err error) {
	if errors.Is(err, errUnknownWorkflow) {
		http.Error(w, err.Error(), http.StatusNotFound)
		return
	}
	if conflict := conflictError(""); errors.As(err, &conflict) {
		http.Error(w, err.Error(), http.StatusConflict)
		return
	}
	http.Error(w, err.Error(), http.StatusInternalServerError)
}
