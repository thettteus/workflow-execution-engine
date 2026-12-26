package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/thettteus/workflow-execution-engine/core/author"
	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/model"
	"github.com/thettteus/workflow-execution-engine/core/settings"
)

const draftJSON = `{"workflow":{"id":"triage","version":"0.1.0","nodes":[{"id":"read","tool":{"toolName":"filesystem","input":{"op":"read","path":"${input:file}"}}},{"id":"classify","worker":"classifier@0.1.0"}],"edges":[{"from":"read","to":"classify"}],"inputs":[{"name":"file","required":true}],"budget":{"maxCostUsd":0.05,"maxTokens":8000,"maxDurationMs":60000,"maxRetriesPerNode":1}},"workers":[{"id":"classifier","version":"0.1.0","objective":"Classify the issue.","contextPolicy":{"mode":"parent-only"},"contract":{"goal":"A label.","outputSchema":{"type":"object","required":["label"],"properties":{"label":{"type":"string"}}}},"model":{"provider":"openai","model":"gpt-4.1-mini"}}]}`

type replyModel struct{ reply *string }

func (m replyModel) Complete(context.Context, []model.Message, model.Params) (model.Response, error) {
	return model.Response{Content: *m.reply, InputTokens: 100, OutputTokens: 50}, nil
}

// TestEditorAuthoringDraftsReviewsAndSaves covers REQ-AUTHOR-01..05 through the
// Editor's API: drafting writes nothing, accepting saves a version with its
// provenance, a revision lists only what changed, and a stale accept is
// refused with the saved version untouched.
func TestEditorAuthoringDraftsReviewsAndSaves(t *testing.T) {
	ws, dir := t.TempDir(), t.TempDir()
	reply := draftJSON
	ts := httptest.NewServer(New(Config{Workspace: ws, Dir: dir,
		EvalProviders: func(context.Context, []domain.ModelConfig) (*model.Registry, error) {
			reg := model.NewRegistry()
			reg.Register("local", replyModel{&reply})
			return reg, nil
		},
	}).Handler())
	defer ts.Close()

	var draft authorResponse
	libraryCall(t, ts, "POST", "/api/author", authorRequest{Description: "Run now: triage an issue file.", Provider: "local", Model: "qwen", MaxTokens: 10000}, http.StatusOK, &draft)
	if !draft.Valid() {
		t.Fatalf("problems: %v", draft.Problems)
	}
	if _, err := os.Stat(filepath.Join(ws, libraryDir)); !os.IsNotExist(err) {
		t.Fatalf("drafting wrote to the library: %v", err)
	}
	if _, err := os.Stat(filepath.Join(ws, "executions")); !os.IsNotExist(err) {
		t.Fatalf("drafting recorded an execution: %v", err)
	}

	var saved LibraryEntry
	libraryCall(t, ts, "POST", "/api/author/accept", acceptRequest{Draft: *draft.Draft, Provenance: draft.Provenance}, http.StatusOK, &saved)
	entryDir := filepath.Join(ws, libraryDir, saved.ID)
	for _, f := range []string{"classifier@0.1.0.worker.yaml", "versions/" + saved.Hash + ".authoring.json"} {
		if _, err := os.Stat(filepath.Join(entryDir, f)); err != nil {
			t.Errorf("%s not saved: %v", f, err)
		}
	}
	if raw, _ := os.ReadFile(filepath.Join(entryDir, "versions", saved.Hash+".authoring.json")); !strings.Contains(string(raw), `"model": "qwen"`) || strings.Contains(string(raw), "Run now") {
		t.Errorf("provenance = %s", raw)
	}

	reply = strings.Replace(draftJSON, `"model":"gpt-4.1-mini"`, `"model":"gpt-4.1"`, 1)
	var revision authorResponse
	libraryCall(t, ts, "POST", "/api/author", authorRequest{Description: "Use gpt-4.1.", Provider: "local", Model: "qwen", MaxTokens: 10000, LibraryID: saved.ID}, http.StatusOK, &revision)
	if b := revision.Base; b == nil || len(b.Workers) != 1 || b.Workers[0].Model.Model != "gpt-4.1-mini" {
		t.Fatalf("base = %+v, want the saved version to compare the draft with", b)
	}
	if revision.BaseHash != saved.Hash || len(revision.Changes) != 1 || revision.Changes[0].Concern != "model" {
		t.Fatalf("revision = %+v", revision)
	}

	// Someone saves another part while the revision is under review. Accepting
	// keeps both, instead of refusing a draft the person already read.
	wf := draft.Draft.Workflow
	wf.Budget.MaxTokens = 9000
	var newer LibraryEntry
	libraryCall(t, ts, "PUT", "/api/workflows/"+saved.ID, librarySaveRequest{Workflow: wf}, http.StatusOK, &newer)

	var accepted LibraryEntry
	libraryCall(t, ts, "POST", "/api/author/accept", acceptRequest{Draft: *revision.Draft, Provenance: revision.Provenance, LibraryID: saved.ID, ExpectedHash: revision.BaseHash}, http.StatusOK, &accepted)
	var got libraryWorkflowResponse
	libraryCall(t, ts, "GET", "/api/workflows/"+saved.ID, nil, http.StatusOK, &got)
	if got.Workflow.Nodes[1].Worker != "classifier@0.1.1" {
		t.Fatalf("the changed Worker must be a new version, got %s", got.Workflow.Nodes[1].Worker)
	}
	if got.Workflow.Budget.MaxTokens != 9000 {
		t.Fatalf("accepting dropped the newer edit: %+v", got.Workflow.Budget)
	}
	if old, _ := os.ReadFile(filepath.Join(entryDir, "classifier@0.1.0.worker.yaml")); !strings.Contains(string(old), "gpt-4.1-mini") {
		t.Fatal("the saved Worker version changed")
	}

	// The same part changed on both sides: refused, and the saved one stays.
	stale := *revision.Draft
	stale.Workers = append([]domain.Worker(nil), stale.Workers...)
	stale.Workers[0].Objective = "Classify it another way."
	libraryCall(t, ts, "POST", "/api/author/accept", acceptRequest{Draft: stale, Provenance: revision.Provenance, LibraryID: saved.ID, ExpectedHash: saved.Hash}, http.StatusConflict, nil)
	libraryCall(t, ts, "POST", "/api/author", authorRequest{Description: "Keep going.", Provider: "local", Model: "qwen", MaxTokens: 10000, LibraryID: saved.ID, Draft: &stale, BaseHash: saved.Hash}, http.StatusConflict, nil)
	if _, err := os.Stat(filepath.Join(entryDir, "classifier@0.1.2.worker.yaml")); !os.IsNotExist(err) {
		t.Fatal("a refused accept wrote a Worker")
	}
}

// An AI step a person just added has no definition yet (REQ-AUTHOR-09). The
// assistant can write it, and it keeps nobody from changing another step.
func TestAuthoringWritesAStepThatHasNoDefinitionYet(t *testing.T) {
	ws, dir := t.TempDir(), t.TempDir()
	reply := draftJSON
	ts := httptest.NewServer(New(Config{Workspace: ws, Dir: dir,
		EvalProviders: func(context.Context, []domain.ModelConfig) (*model.Registry, error) {
			reg := model.NewRegistry()
			reg.Register("local", replyModel{&reply})
			return reg, nil
		},
	}).Handler())
	defer ts.Close()

	ask := authorRequest{Description: "Triage.", Provider: "local", Model: "qwen", MaxTokens: 10000}
	var draft authorResponse
	libraryCall(t, ts, "POST", "/api/author", ask, http.StatusOK, &draft)
	wf := draft.Draft.Workflow
	wf.Nodes = append(wf.Nodes, domain.Node{ID: "ai-step", Worker: "ai-step@1.0.0"})
	wf.Edges = append(wf.Edges, domain.Edge{From: "classify", To: "ai-step"})
	var saved LibraryEntry
	libraryCall(t, ts, "POST", "/api/author/accept", acceptRequest{Draft: *draft.Draft, Provenance: draft.Provenance}, http.StatusOK, &saved)
	libraryCall(t, ts, "PUT", "/api/workflows/"+saved.ID, librarySaveRequest{Workflow: wf}, http.StatusOK, &saved)
	ask.LibraryID = saved.ID

	// Another step: the blank one stays as it is.
	reply = `{"reply":"Shorter.","workers":[` + strings.Replace(workerOf(draftJSON), "Classify the issue.", "Classify it.", 1) + `]}`
	ask.Step = "classify"
	var other authorResponse
	libraryCall(t, ts, "POST", "/api/author", ask, http.StatusOK, &other)
	if !other.Valid() || len(other.Draft.Workers) != 1 {
		t.Fatalf("problems = %v, workers = %v", other.Problems, other.Draft.Workers)
	}

	reply = `{"reply":"It sums up the label.","workers":[` + strings.Replace(workerOf(draftJSON), `"id":"classifier","version":"0.1.0"`, `"id":"ai-step","version":"1.0.0"`, 1) + `]}`
	ask.Step = "ai-step"
	var written authorResponse
	libraryCall(t, ts, "POST", "/api/author", ask, http.StatusOK, &written)
	if !written.Valid() || len(written.Draft.Workers) != 2 {
		t.Fatalf("problems = %v, workers = %v", written.Problems, written.Draft.Workers)
	}
	libraryCall(t, ts, "POST", "/api/author/accept", acceptRequest{Draft: *written.Draft, Provenance: written.Provenance, LibraryID: saved.ID, ExpectedHash: written.BaseHash}, http.StatusOK, &saved)
	if _, err := os.Stat(filepath.Join(ws, libraryDir, saved.ID, "ai-step@1.0.0.worker.yaml")); err != nil {
		t.Fatal(err)
	}
}

// workerOf is the one Worker of a bundle.
func workerOf(bundle string) string {
	_, rest, _ := strings.Cut(bundle, `"workers":[`)
	return strings.TrimSuffix(rest, "]}")
}

// TestAuthoringReportsItsProgress covers REQ-AUTHOR-06 to 08 over HTTP: each
// thing arrives as it happens, a step request starts from the edits on screen,
// and the model reads the context the person can see.
func TestAuthoringReportsItsProgress(t *testing.T) {
	m := &pacedModel{next: make(chan string)}
	ts := httptest.NewServer(New(Config{Workspace: t.TempDir(), Dir: t.TempDir(),
		EvalProviders: func(context.Context, []domain.ModelConfig) (*model.Registry, error) {
			reg := model.NewRegistry()
			reg.Register("local", m)
			return reg, nil
		},
	}).Handler())
	defer ts.Close()
	var saved LibraryEntry
	full := strings.NewReplacer(`"contextPolicy"`, `"constraints":[],"tools":[],"contextPolicy"`, `"goal":"A label."`, `"goal":"A label.","rules":[],"successCriteria":[]`).Replace(draftJSON)
	libraryCall(t, ts, "POST", "/api/author/accept", acceptRequest{Draft: authorBundle(t, full)}, http.StatusOK, &saved)
	libraryCall(t, ts, "PUT", "/api/settings", settings.Settings{Connections: []settings.Connection{
		{ID: "github", Kind: settings.ConnectionKindChangeSource, SecretEnv: "GITHUB_AUTH_HEADER"},
		{ID: "openai", Kind: settings.ConnectionKindModelProvider, SecretEnv: "OPENAI_API_KEY"},
	}}, http.StatusOK, nil)

	edited := authorBundle(t, full).Workers[0]
	edited.Objective = "Not saved yet."
	body, _ := json.Marshal(authorRequest{Description: "Shorter.", Provider: "local", Model: "qwen", MaxTokens: 10000, LibraryID: saved.ID,
		Step: "classify", Edits: []stepEdit{{Step: "classify", Worker: edited}}, Context: []author.Note{{Name: "run on screen", Content: "it failed"}}})
	req, _ := http.NewRequest("POST", ts.URL+"/api/author", strings.NewReader(string(body)))
	req.Header.Set("Accept", ndjson)
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK || resp.Header.Get("Content-Type") != ndjson {
		t.Fatalf("status = %d, type = %q", resp.StatusCode, resp.Header.Get("Content-Type"))
	}
	lines := json.NewDecoder(resp.Body)
	read := func(kind string) authorLine {
		t.Helper()
		var l authorLine
		if err := lines.Decode(&l); err != nil {
			t.Fatal(err)
		}
		if kind != "" && (l.Progress == nil || l.Progress.Kind != kind) {
			t.Fatalf("line = %+v, want %s", l, kind)
		}
		return l
	}
	messages := read("sent").Progress.Messages
	sent := messages[1].Content
	if !strings.Contains(sent, "Not saved yet.") || !strings.Contains(sent, "it failed") {
		t.Fatalf("the model did not get what is on screen: %s", sent)
	}
	// It uses the key names Settings has, or it invents one nothing can set.
	if all := messages[0].Content + sent; !strings.Contains(all, "GITHUB_AUTH_HEADER") || strings.Contains(all, "OPENAI_API_KEY") {
		t.Error("the model must get the names of the keys a step can use, and no other")
	}
	// Each piece is read before the model writes the next one, so nothing waits
	// for the end.
	changed := `{"reply":"Done.","workers":[` + strings.Replace(full[strings.Index(full, `{"id":"classifier"`):len(full)-2], "Classify the issue.", "Classify.", 1) + `]}`
	for _, piece := range []string{changed[:20], changed[20:]} {
		m.next <- piece
		if got := read("text").Progress.Text; got != piece {
			t.Fatalf("text = %q", got)
		}
	}
	close(m.next)
	if p := read("answered").Progress; p.OutputTokens != 50 {
		t.Fatalf("answered = %+v", p)
	}
	read("checked")
	res := read("").Result
	if res == nil || !res.Valid() || res.Reply != "Done." || res.BaseHash != saved.Hash || len(res.Changes) != 1 {
		t.Fatalf("result = %+v", res)
	}
	if b := res.Changes[0].Before; len(b) != 1 || b[0] != "Classify the issue." {
		t.Fatalf("the change must compare with the saved version: %+v", res.Changes)
	}
}

// pacedModel writes a piece of its answer each time the test hands it one.
type pacedModel struct{ next chan string }

func (m *pacedModel) Complete(context.Context, []model.Message, model.Params) (model.Response, error) {
	return model.Response{}, errors.New("not used")
}

func (m *pacedModel) Stream(_ context.Context, _ []model.Message, _ model.Params, on func(model.Delta)) (model.Response, error) {
	var text strings.Builder
	for piece := range m.next {
		text.WriteString(piece)
		on(model.Delta{Text: piece})
	}
	return model.Response{Content: text.String(), InputTokens: 100, OutputTokens: 50}, nil
}

func TestAcceptRejectsAnInvalidDraft(t *testing.T) {
	ts := httptest.NewServer(New(Config{Workspace: t.TempDir(), Dir: t.TempDir()}).Handler())
	defer ts.Close()
	bad := acceptRequest{Draft: authorBundle(t, strings.Replace(draftJSON, `"toolName":"filesystem"`, `"toolName":"tool"`, 1))}
	libraryCall(t, ts, "POST", "/api/author/accept", bad, http.StatusBadRequest, nil)
}

func authorBundle(t *testing.T, raw string) (b author.Bundle) {
	t.Helper()
	if err := json.Unmarshal([]byte(raw), &b); err != nil {
		t.Fatal(err)
	}
	return b
}
