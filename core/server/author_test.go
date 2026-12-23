package server

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/thettteus/workflow-execution-engine/core/author"
	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/model"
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
	if revision.BaseHash != saved.Hash || len(revision.Changes) != 1 || revision.Changes[0].Concern != "model" {
		t.Fatalf("revision = %+v", revision)
	}

	// Someone saves a newer version while the revision is under review.
	wf := draft.Draft.Workflow
	wf.Version = "0.2.0"
	var newer LibraryEntry
	libraryCall(t, ts, "PUT", "/api/workflows/"+saved.ID, librarySaveRequest{Workflow: wf}, http.StatusOK, &newer)
	libraryCall(t, ts, "POST", "/api/author/accept", acceptRequest{Draft: *revision.Draft, Provenance: revision.Provenance, LibraryID: saved.ID, ExpectedHash: revision.BaseHash}, http.StatusConflict, nil)
	libraryCall(t, ts, "POST", "/api/author", authorRequest{Description: "Keep going.", Provider: "local", Model: "qwen", MaxTokens: 10000, LibraryID: saved.ID, Draft: revision.Draft, BaseHash: revision.BaseHash}, http.StatusConflict, nil)
	if _, err := os.Stat(filepath.Join(entryDir, "classifier@0.1.1.worker.yaml")); !os.IsNotExist(err) {
		t.Fatal("a refused accept wrote a Worker")
	}

	var accepted LibraryEntry
	libraryCall(t, ts, "POST", "/api/author/accept", acceptRequest{Draft: *revision.Draft, Provenance: revision.Provenance, LibraryID: saved.ID, ExpectedHash: newer.Hash}, http.StatusOK, &accepted)
	var got libraryWorkflowResponse
	libraryCall(t, ts, "GET", "/api/workflows/"+saved.ID, nil, http.StatusOK, &got)
	if got.Workflow.Nodes[1].Worker != "classifier@0.1.1" {
		t.Fatalf("the changed Worker must be a new version, got %s", got.Workflow.Nodes[1].Worker)
	}
	if old, _ := os.ReadFile(filepath.Join(entryDir, "classifier@0.1.0.worker.yaml")); !strings.Contains(string(old), "gpt-4.1-mini") {
		t.Fatal("the saved Worker version changed")
	}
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
