package server

import (
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"unicode/utf8"

	"github.com/thettteus/workflow-execution-engine/core/canonical"
)

// What the assistant keeps in the project (REQ-AUTHOR-12, REQ-AUTHOR-15, ADR
// 0033): its conversations and the person's notes, one file each, as the editor
// wrote them. A file is written against the version it was read at, so two
// windows cannot overwrite each other.

const (
	mostNotes     = 20
	mostNoteChars = 300
)

// keptKinds are the folders, with the most one file of each may have.
var keptKinds = map[string]int64{"conversations": 16 << 20, "notes": 8 << 10}

var keptID = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,63}$`)

type kept struct {
	ID    string          `json:"id"`
	Rev   string          `json:"rev"` // of the file; "" when it is new
	Value json.RawMessage `json:"value"`
}

// note is the part of a note's file that the server reads.
type note struct {
	Text string `json:"text"`
}

func (s *Server) keptDir(kind string) string {
	return filepath.Join(s.workspace, "assistant", kind)
}

// keptFiles reads a folder. A file that is not JSON is left where it is and out
// of the list.
func (s *Server) keptFiles(kind string) ([]kept, error) {
	entries, err := os.ReadDir(s.keptDir(kind))
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	files := []kept{}
	for _, e := range entries {
		id, ok := strings.CutSuffix(e.Name(), ".json")
		if !ok || !keptID.MatchString(id) {
			continue
		}
		data, err := os.ReadFile(filepath.Join(s.keptDir(kind), e.Name()))
		if err != nil || !json.Valid(data) {
			continue
		}
		files = append(files, kept{ID: id, Rev: canonical.HashBytes(data), Value: data})
	}
	return files, nil
}

// shortcut: every conversation goes whole, so the editor can search the words of
// all of them. List them by name and search here once a project has thousands.
func (s *Server) handleKeptList(w http.ResponseWriter, r *http.Request) {
	kind := r.PathValue("kind")
	if keptKinds[kind] == 0 {
		http.NotFound(w, r)
		return
	}
	files, err := s.keptFiles(kind)
	if err != nil {
		http.Error(w, "cannot read what the assistant keeps in this project", http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, files)
}

func (s *Server) handleKeptSave(w http.ResponseWriter, r *http.Request) {
	kind, id := r.PathValue("kind"), r.PathValue("id")
	if keptKinds[kind] == 0 || !keptID.MatchString(id) {
		http.NotFound(w, r)
		return
	}
	var req kept
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, keptKinds[kind])).Decode(&req); err != nil {
		if tooLong := (*http.MaxBytesError)(nil); errors.As(err, &tooLong) {
			http.Error(w, "it is too long to keep", http.StatusRequestEntityTooLarge)
			return
		}
		http.Error(w, "invalid request body", http.StatusBadRequest)
		return
	}
	if len(req.Value) == 0 || req.Value[0] != '{' {
		http.Error(w, "value must be an object", http.StatusBadRequest)
		return
	}
	s.keptMu.Lock()
	defer s.keptMu.Unlock()
	path := filepath.Join(s.keptDir(kind), id+".json")
	old, err := os.ReadFile(path)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		http.Error(w, "cannot read what the assistant keeps in this project", http.StatusInternalServerError)
		return
	}
	// One deleted in another window comes back when this one goes on with it.
	if err == nil && canonical.HashBytes(old) != req.Rev {
		http.Error(w, "it changed in another window", http.StatusConflict)
		return
	}
	if kind == "notes" {
		if problem := s.noteProblem(req.Value, err != nil); problem != "" {
			http.Error(w, problem, http.StatusBadRequest)
			return
		}
	}
	if err = os.MkdirAll(s.keptDir(kind), 0o700); err == nil {
		err = atomicWrite(path, req.Value)
	}
	if err != nil {
		http.Error(w, "cannot write in the workspace folder of this project", http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"rev": canonical.HashBytes(req.Value)})
}

// noteProblem says why a note cannot be kept, "" when it can.
func (s *Server) noteProblem(value json.RawMessage, added bool) string {
	var n note
	if json.Unmarshal(value, &n) != nil || strings.TrimSpace(n.Text) == "" {
		return "a note needs some text"
	}
	if utf8.RuneCountInString(n.Text) > mostNoteChars {
		return "a note has at most 300 characters"
	}
	if files, _ := s.keptFiles("notes"); added && len(files) >= mostNotes {
		return "there are 20 notes already: delete one first"
	}
	return ""
}

func (s *Server) handleKeptDelete(w http.ResponseWriter, r *http.Request) {
	kind, id := r.PathValue("kind"), r.PathValue("id")
	if keptKinds[kind] == 0 || !keptID.MatchString(id) {
		http.NotFound(w, r)
		return
	}
	s.keptMu.Lock()
	defer s.keptMu.Unlock()
	if err := os.Remove(filepath.Join(s.keptDir(kind), id+".json")); err != nil && !errors.Is(err, os.ErrNotExist) {
		http.Error(w, "cannot delete it from the workspace folder of this project", http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}
