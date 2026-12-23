package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strings"

	"github.com/thettteus/workflow-execution-engine/core/author"
	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/serialize"
)

// AI authoring in the Editor (REQ-AUTHOR-01..05, ADR 0024). POST /api/author
// drafts and writes nothing. POST /api/author/accept saves a reviewed draft as
// a library version with the library's stale-version check, and records how
// it was made beside that version. Neither route runs anything.

const newerVersion = "A newer version is saved on the server. Draft again from the saved workflow."

type authorRequest struct {
	Description    string              `json:"description"`
	Provider       string              `json:"provider"`
	Model          string              `json:"model"`
	ExecutionModel *domain.ModelConfig `json:"executionModel,omitempty"`
	MaxTokens      int64               `json:"maxTokens"`
	MaxCostUSD     float64             `json:"maxCostUsd"`
	// LibraryID revises that saved workflow's current version.
	LibraryID string `json:"libraryId,omitempty"`
	// Draft continues an unsaved draft. BaseHash is the saved version it was
	// made from: a draft of an older version is refused, so saving it later
	// cannot undo a newer edit.
	Draft    *author.Bundle `json:"draft,omitempty"`
	BaseHash string         `json:"baseHash,omitempty"`
}

type authorResponse struct {
	author.Result
	BaseHash string `json:"baseHash,omitempty"` // the library hash to send back on accept
}

func (s *Server) handleAuthor(w http.ResponseWriter, r *http.Request) {
	var req authorRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid request body", http.StatusBadRequest)
		return
	}
	if s.evalProviders == nil {
		http.Error(w, "this server has no model connections", http.StatusNotImplemented)
		return
	}
	m := domain.ModelConfig{Provider: req.Provider, Model: req.Model}
	reg, err := s.evalProviders(r.Context(), []domain.ModelConfig{m})
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	client, err := reg.Get(req.Provider)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	areq := author.Request{
		Description:    req.Description,
		Connection:     req.Provider,
		Model:          m,
		Client:         client,
		Tools:          author.Builtin(),
		ExecutionModel: req.ExecutionModel,
		MaxTokens:      req.MaxTokens,
		MaxCostUSD:     req.MaxCostUSD,
		Current:        req.Draft,
	}
	var baseHash string
	if req.LibraryID != "" {
		s.libraryMu.Lock()
		e, err := s.readLibraryEntry(req.LibraryID)
		var b author.Bundle
		if err == nil {
			b, err = s.libraryBundle(e.ID)
		}
		s.libraryMu.Unlock()
		if err != nil {
			libraryError(w, err)
			return
		}
		if req.Draft != nil && req.BaseHash != e.Hash {
			http.Error(w, newerVersion, http.StatusConflict)
			return
		}
		areq.Base, baseHash = &b, e.Hash
	}
	res, err := author.Draft(r.Context(), areq)
	if err != nil {
		status := http.StatusBadGateway
		if res.Provenance.Attempts == 0 {
			status = http.StatusBadRequest
		}
		http.Error(w, err.Error(), status)
		return
	}
	writeJSON(w, http.StatusOK, authorResponse{Result: res, BaseHash: baseHash})
}

type acceptRequest struct {
	Draft      author.Bundle     `json:"draft"`
	Provenance author.Provenance `json:"provenance"`
	// LibraryID and ExpectedHash save over a saved workflow, refused if it
	// changed since the draft was made. Empty LibraryID creates an entry.
	LibraryID    string `json:"libraryId,omitempty"`
	ExpectedHash string `json:"expectedHash,omitempty"`
	Name         string `json:"name,omitempty"`
}

func (s *Server) handleAuthorAccept(w http.ResponseWriter, r *http.Request) {
	var req acceptRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid request body", http.StatusBadRequest)
		return
	}
	if problems := author.Check(req.Draft, author.Builtin()); len(problems) > 0 {
		http.Error(w, "the draft is not valid: "+strings.Join(problems, "; "), http.StatusBadRequest)
		return
	}
	s.libraryMu.Lock()
	defer s.libraryMu.Unlock()

	var e LibraryEntry
	if req.LibraryID != "" {
		var err error
		if e, err = s.readLibraryEntry(req.LibraryID); err != nil {
			libraryError(w, err)
			return
		}
		if e.Hash != req.ExpectedHash {
			http.Error(w, newerVersion, http.StatusConflict)
			return
		}
	} else {
		name := strings.TrimSpace(req.Name)
		if name == "" {
			name = req.Draft.Workflow.ID
		}
		id, err := s.reserveLibraryID(name)
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		e = LibraryEntry{ID: id, Name: name}
	}

	wf, err := s.saveDraftWorkers(e.ID, req.Draft)
	if err == nil {
		err = s.saveLibraryVersion(&e, wf)
	}
	if err == nil {
		err = s.writeAuthoring(e, req.Provenance)
	}
	if err != nil {
		if req.LibraryID == "" {
			_ = os.RemoveAll(s.libraryEntryDir(e.ID))
		}
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, e)
}

// libraryBundle is a saved workflow with the Workers its nodes use.
func (s *Server) libraryBundle(id string) (author.Bundle, error) {
	dir := s.libraryEntryDir(id)
	wf, err := serialize.LoadWorkflow(filepath.Join(dir, "workflow.yaml"))
	if err != nil {
		return author.Bundle{}, err
	}
	b := author.Bundle{Workflow: *wf, Workers: []domain.Worker{}}
	seen := map[string]bool{}
	for _, n := range wf.Nodes {
		if n.Worker == "" || seen[n.Worker] {
			continue
		}
		seen[n.Worker] = true
		wid, _, _ := strings.Cut(n.Worker, "@")
		versions, err := scanWorkerVersions(dir, wid)
		if err != nil {
			return author.Bundle{}, err
		}
		found := false
		for _, v := range versions {
			if v.ID+"@"+v.Version == n.Worker {
				b.Workers, found = append(b.Workers, v), true
				break
			}
		}
		if !found {
			return author.Bundle{}, fmt.Errorf("node %s: worker %s is not saved with this workflow", n.ID, n.Worker)
		}
	}
	return b, nil
}

// saveDraftWorkers writes the draft's Workers beside the workflow. A Worker
// identical to a saved version reuses it; a changed one gets the next patch
// version, so saved versions are never overwritten. Node references follow.
func (s *Server) saveDraftWorkers(entryID string, d author.Bundle) (domain.Workflow, error) {
	dir := s.libraryEntryDir(entryID)
	refs := map[string]string{}
	for _, w := range d.Workers {
		old := w.ID + "@" + w.Version
		existing, err := scanWorkerVersions(dir, w.ID)
		if err != nil {
			return domain.Workflow{}, err
		}
		if same, ok := sameWorkerVersion(existing, w); ok {
			refs[old] = same.ID + "@" + same.Version
			continue
		}
		for _, e := range existing {
			if e.Version == w.Version {
				w.Version = nextPatchVersion(existing)
				break
			}
		}
		data, err := serialize.MarshalYAML(w)
		if err != nil {
			return domain.Workflow{}, err
		}
		name := w.ID + "@" + w.Version + ".worker.yaml"
		if err := atomicCreate(filepath.Join(dir, name), data); err != nil {
			return domain.Workflow{}, fmt.Errorf("write %s: %w", name, err)
		}
		refs[old] = w.ID + "@" + w.Version
	}
	wf := d.Workflow
	wf.Nodes = append([]domain.Node(nil), wf.Nodes...)
	for i, n := range wf.Nodes {
		if ref, ok := refs[n.Worker]; ok {
			wf.Nodes[i].Worker = ref
		}
	}
	return wf, nil
}

// writeAuthoring records how the current version was drafted, next to it.
func (s *Server) writeAuthoring(e LibraryEntry, p author.Provenance) error {
	if e.Hash == "" {
		return errors.New("server: saved draft has no version hash")
	}
	data, err := json.MarshalIndent(p, "", "  ")
	if err != nil {
		return err
	}
	return atomicWrite(filepath.Join(s.libraryEntryDir(e.ID), "versions", e.Hash+".authoring.json"), data)
}
