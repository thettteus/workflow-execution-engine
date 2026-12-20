package server

import (
	"net/http"
	"strings"
	"testing"

	"github.com/thettteus/workflow-execution-engine/core/eval"
)

// TestDatasetFromTheWorkspace is REQ-DATA-10's API: create, read examples with
// their content, review, freeze, and list versions, each through core/eval.
func TestDatasetFromTheWorkspace(t *testing.T) {
	ws := t.TempDir()
	m := &evalModels{}
	recordEvalRuns(t, ws, m, 0, 1)
	ts := evalServer(t, ws, m)
	api := ts.URL + "/api/datasets"

	if code := call(t, "POST", api, eval.Dataset{ID: "reviews", Worker: "reviewer@1.0.0"}, nil); code != http.StatusCreated {
		t.Fatalf("create = %d", code)
	}
	if code := call(t, "POST", api, eval.Dataset{ID: "reviews", Worker: "reviewer@1.0.0"}, nil); code != http.StatusBadRequest {
		t.Errorf("duplicate create = %d", code)
	}
	if code := call(t, "POST", api, map[string]any{"id": "x", "worker": "reviewer@1.0.0", "extra": 1}, nil); code != http.StatusBadRequest {
		t.Errorf("unknown field = %d", code)
	}
	var list []eval.Dataset
	if code := call(t, "GET", api, nil, &list); code != http.StatusOK || len(list) != 1 || list[0].ID != "reviews" {
		t.Fatalf("list = %d %+v", code, list)
	}

	var examples []datasetExample
	if code := call(t, "GET", api+"/reviews/examples", nil, &examples); code != http.StatusOK || len(examples) != 2 {
		t.Fatalf("examples = %d %+v", code, examples)
	}
	first, second := examples[0], examples[1]
	if first.ExecutionID != "pr-00" || len(first.InputContent) == 0 || !strings.Contains(string(first.OutputContent), "verdict") {
		t.Fatalf("example content = %+v", first)
	}

	review := api + "/reviews/examples/"
	if code := call(t, "POST", review+first.ID+"/review", map[string]any{"decision": "approve"}, nil); code != http.StatusOK {
		t.Errorf("approve = %d", code)
	}
	if code := call(t, "POST", review+second.ID+"/review", map[string]any{"decision": "reject"}, nil); code != http.StatusBadRequest {
		t.Errorf("reject without a reason = %d", code)
	}
	corrected := `{"verdict":"request-changes"}`
	if code := call(t, "POST", review+second.ID+"/review", map[string]any{"decision": "correct", "reason": "missed a defect", "corrected": corrected}, nil); code != http.StatusOK {
		t.Errorf("correct = %d", code)
	}
	if code := call(t, "POST", review+second.ID+"/review", map[string]any{"decision": "correct", "reason": "bad", "corrected": `{"verdict":"maybe"}`}, nil); code != http.StatusBadRequest {
		t.Errorf("correction breaking the Contract = %d", code)
	}
	call(t, "GET", api+"/reviews/examples", nil, &examples)
	if examples[0].Review.Decision != "approve" || examples[1].Review.Decision != "correct" || string(examples[1].CorrectedContent) != corrected {
		t.Fatalf("reviewed examples = %+v", examples)
	}

	if code := call(t, "POST", api+"/reviews/versions", eval.SplitRatios{Test: 1}, nil); code != http.StatusBadRequest {
		t.Errorf("invalid ratios = %d", code)
	}
	var v eval.DatasetVersion
	if code := call(t, "POST", api+"/reviews/versions", eval.SplitRatios{Test: .5}, &v); code != http.StatusCreated || v.Version != 1 || len(v.Rows) != 2 {
		t.Fatalf("freeze = %d %+v", code, v)
	}
	var versions []eval.DatasetVersion
	if code := call(t, "GET", api+"/reviews/versions", nil, &versions); code != http.StatusOK || len(versions) != 1 || versions[0].Digest != v.Digest {
		t.Fatalf("versions = %d %+v", code, versions)
	}
	if code := call(t, "GET", api+"/missing/examples", nil, nil); code != http.StatusBadRequest {
		t.Errorf("unknown dataset = %d", code)
	}
}
