package server

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/thettteus/workflow-execution-engine/core/author"
	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/serialize"
	"github.com/thettteus/workflow-execution-engine/core/settings"
)

// AI authoring in the Editor (REQ-AUTHOR-01..11, ADR 0024, ADR 0025, ADR 0032). POST
// /api/author drafts and writes nothing. POST /api/author/accept saves a
// reviewed draft as a library version and records how it was made beside that
// version. When the saved workflow changed since the draft was made, both keep
// those edits and refuse only a part that both changed. Neither route runs
// anything.

// ndjson is the type of a draft reported while it is made: one JSON object per
// line, each an authorLine.
const ndjson = "application/x-ndjson"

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
	// made from; newer edits to the saved workflow are kept.
	Draft    *author.Bundle `json:"draft,omitempty"`
	BaseHash string         `json:"baseHash,omitempty"`
	// Step limits the change to one step.
	Step string `json:"step,omitempty"`
	// Edits are AI steps changed on screen and not saved yet. The model starts
	// from them, so it changes what the person sees.
	Edits []stepEdit `json:"edits,omitempty"`
	// Context is what else the person is looking at.
	Context []author.Note `json:"context,omitempty"`
	// Look lets the model read the project first. It takes the person's saved
	// permission for this provider too (settings.AssistantReads).
	Look bool `json:"look,omitempty"`
	// Known is what earlier requests of the conversation opened.
	Known []author.Look `json:"known,omitempty"`
	// Talks means that a person reads the answer and can choose or keep something.
	Talks bool `json:"talks,omitempty"`
}

type stepEdit struct {
	Step   string        `json:"step"`
	Worker domain.Worker `json:"worker"`
}

type authorResponse struct {
	author.Result
	Base     *author.Bundle `json:"base,omitempty"`     // the saved version the draft changes
	BaseHash string         `json:"baseHash,omitempty"` // the library hash to send back on accept
}

// authorLine is one line of a draft reported while it is made: progress until
// the last line, which is the result or the error.
type authorLine struct {
	Progress *author.Progress `json:"progress,omitempty"`
	Result   *authorResponse  `json:"result,omitempty"`
	Error    string           `json:"error,omitempty"`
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
		Secrets:        s.secretNames(),
		ExecutionModel: req.ExecutionModel,
		MaxTokens:      req.MaxTokens,
		MaxCostUSD:     req.MaxCostUSD,
		Current:        req.Draft,
		Step:           req.Step,
		Context:        req.Context,
		Known:          req.Known,
		Talks:          req.Talks,
	}
	var baseHash string
	var entry *LibraryEntry
	if req.LibraryID != "" {
		s.libraryMu.Lock()
		e, err := s.readLibraryEntry(req.LibraryID)
		var saved author.Bundle
		if err == nil {
			saved, err = s.libraryBundle(e.ID, "")
		}
		if err == nil && req.Draft != nil {
			var moved author.Bundle
			moved, err = s.rebase(e, req.BaseHash, *req.Draft, saved)
			areq.Current = &moved
		}
		s.libraryMu.Unlock()
		if err != nil {
			libraryError(w, err)
			return
		}
		areq.Base, baseHash, entry = &saved, e.Hash, &e
	}
	if len(req.Edits) > 0 {
		from := areq.Current
		if from == nil {
			from = areq.Base
		}
		if from == nil {
			http.Error(w, "edits need a workflow to change", http.StatusBadRequest)
			return
		}
		edited := *from
		for _, e := range req.Edits {
			edited = edited.WithWorker(e.Step, e.Worker)
		}
		areq.Current = &edited
	}
	if req.Look {
		if set, _ := s.settings.Load(); !slices.Contains(set.AssistantReads, req.Provider) {
			http.Error(w, "the assistant may not send what it opens in this project to "+req.Provider+": allow it in the assistant first", http.StatusForbidden)
			return
		}
		areq.Look = s.look(entry)
	}

	if !strings.Contains(r.Header.Get("Accept"), ndjson) {
		res, err := author.Draft(r.Context(), areq)
		if err != nil {
			status := http.StatusBadGateway
			if res.Provenance.Attempts == 0 {
				status = http.StatusBadRequest
			}
			http.Error(w, err.Error(), status)
			return
		}
		writeJSON(w, http.StatusOK, authorResponse{Result: res, Base: areq.Base, BaseHash: baseHash})
		return
	}
	w.Header().Set("Content-Type", ndjson)
	lines, out := json.NewEncoder(w), http.NewResponseController(w)
	send := func(l authorLine) {
		// The person may have left: the request's context ends the work then.
		_ = lines.Encode(l)
		_ = out.Flush()
	}
	areq.Progress = func(p author.Progress) { send(authorLine{Progress: &p}) }
	res, err := author.Draft(r.Context(), areq)
	if err != nil {
		send(authorLine{Error: err.Error()})
		return
	}
	send(authorLine{Result: &authorResponse{Result: res, Base: areq.Base, BaseHash: baseHash}})
}

// secretNames lists what the connections that steps use call their keys. A model
// provider's key is not for steps.
func (s *Server) secretNames() []string {
	set, _ := s.settings.Load()
	var names []string
	for _, c := range set.Connections {
		if c.Kind == settings.ConnectionKindChangeSource && c.SecretEnv != "" {
			names = append(names, c.SecretEnv)
		}
	}
	return names
}

// rebase returns a draft of the version base with the edits saved since. It is
// a conflict only when both changed the same part, or no longer fit together.
func (s *Server) rebase(e LibraryEntry, base string, draft, saved author.Bundle) (author.Bundle, error) {
	if base == e.Hash {
		return draft, nil
	}
	if !versionHashPattern.MatchString(base) {
		return author.Bundle{}, conflictError("This draft does not say which saved version it changes. Ask again, and AI starts from the saved version.")
	}
	from, err := s.libraryBundle(e.ID, base)
	if err != nil {
		return author.Bundle{}, err
	}
	moved, conflicts := author.Rebase(from, draft, saved)
	if len(conflicts) > 0 {
		return author.Bundle{}, conflictError(fmt.Sprintf("Changed since this draft was made: %s. Ask again, and AI starts from the saved version.", strings.Join(conflicts, ", ")))
	}
	if problems := author.NewProblems(&saved, moved, author.Builtin()); len(problems) > 0 {
		return author.Bundle{}, conflictError("This draft no longer fits the saved version: " + strings.Join(problems, "; ") + ". Ask again, and AI starts from the saved version.")
	}
	return moved, nil
}

// conflictError is a save the saved version refuses.
type conflictError string

func (e conflictError) Error() string { return string(e) }

type acceptRequest struct {
	Draft      author.Bundle     `json:"draft"`
	Provenance author.Provenance `json:"provenance"`
	// LibraryID and ExpectedHash, the version the draft was made from, save over
	// a saved workflow. Empty LibraryID creates an entry.
	LibraryID    string `json:"libraryId,omitempty"`
	ExpectedHash string `json:"expectedHash,omitempty"`
	Name         string `json:"name,omitempty"`
	// Request is what the person asked for and Summary what the model said about
	// the draft. Both are kept with the version, for its history.
	Request string `json:"request,omitempty"`
	Summary string `json:"summary,omitempty"`
}

func (s *Server) handleAuthorAccept(w http.ResponseWriter, r *http.Request) {
	var req acceptRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid request body", http.StatusBadRequest)
		return
	}
	s.libraryMu.Lock()
	defer s.libraryMu.Unlock()

	var e LibraryEntry
	var base *author.Bundle
	if req.LibraryID != "" {
		var err error
		if e, err = s.readLibraryEntry(req.LibraryID); err != nil {
			libraryError(w, err)
			return
		}
		saved, err := s.libraryBundle(e.ID, "")
		if err == nil {
			req.Draft, err = s.rebase(e, req.ExpectedHash, req.Draft, saved)
		}
		if err != nil {
			libraryError(w, err)
			return
		}
		base = &saved
	}
	if problems := author.NewProblems(base, req.Draft, author.Builtin()); len(problems) > 0 {
		http.Error(w, "the draft is not valid: "+strings.Join(problems, "; "), http.StatusBadRequest)
		return
	}
	if req.LibraryID == "" {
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
		err = s.saveLibraryVersion(&e, wf, LibraryVersion{AI: &AIChange{
			Request: cutText(req.Request), Summary: cutText(req.Summary),
			Model: req.Provenance.Model, Edited: req.Provenance.Edited,
		}})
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

// libraryBundle is a saved workflow with the Workers its nodes use: its current
// version, or the one with this hash. An AI step a person just added has no
// Worker yet, so the bundle has none for it either.
func (s *Server) libraryBundle(id, hash string) (author.Bundle, error) {
	dir := s.libraryEntryDir(id)
	file := filepath.Join(dir, "workflow.yaml")
	if hash != "" {
		file = filepath.Join(dir, "versions", hash+".yaml")
	}
	wf, err := serialize.LoadWorkflow(file)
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
		for _, v := range versions {
			if v.ID+"@"+v.Version == n.Worker {
				b.Workers = append(b.Workers, v)
				break
			}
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
