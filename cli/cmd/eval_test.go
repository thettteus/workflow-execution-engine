package cmd

import (
	"encoding/json"
	"os"
	"strings"
	"testing"

	"github.com/thettteus/workflow-execution-engine/core/eval"
	"github.com/thettteus/workflow-execution-engine/core/settings"
)

func TestEvalLabeledReportFlagsRequireAnAnnotationCohort(t *testing.T) {
	_, err := execCLI(t, "eval", "reviewer@1.0.0", "--labeled-report", "report.json")
	if err == nil || !strings.Contains(err.Error(), "--annotations and --rubric-version") {
		t.Fatalf("error = %v, want labeled report flag validation", err)
	}
}

func TestAnnotationLabelUsesReviewLanguage(t *testing.T) {
	for _, test := range []struct {
		input, want string
	}{
		{"approve", "A"}, {"comment", "B"}, {"request-changes", "C"}, {"A", "A"},
	} {
		got, err := annotationLabel(test.input)
		if err != nil || got != test.want {
			t.Errorf("annotationLabel(%q) = %q, %v; want %q", test.input, got, err, test.want)
		}
	}
}

// TestEvalFromTheTerminal is REQ-ROUTE-09: `wee eval` runs a recorded input on
// a candidate, prints the scorecard, keeps the report, and exits 2 when the
// spend cap leaves calls unstarted.
func TestEvalFromTheTerminal(t *testing.T) {
	srv, calls := startLocalModel(t)
	wf := setupLocalModelRun(t, srv.URL+"/v1")
	if out, err := execCLI(t, "run", wf, "--json"); err != nil {
		t.Fatalf("record a run: %v\n%s", err, out)
	}

	out, err := execCLI(t, "eval", "writer@1.0.0", "--candidate", "local:other-model", "--agree", "text")
	if err != nil {
		t.Fatalf("eval: %v\n%s", err, out)
	}
	if got := calls(); len(got) != 2 || got[1] != "other-model" {
		t.Errorf("local endpoint saw %v, want the recorded call then other-model", got)
	}
	// One case at 100% has an interval of 21%–100%: not enough to propose at 80%.
	for _, want := range []string{"writer@1.0.0: 1 cases compared with local:tiny-local-model", "local:other-model", "100% (21%–100%)", "cases for 80%", "16",
		"local:other-model agrees on 100% of 1 cases; at that rate, 16 cases would show it.", "report: "} {
		if !strings.Contains(out, want) {
			t.Errorf("output lacks %q:\n%s", want, out)
		}
	}
	out, err = execCLI(t, "eval", "writer@1.0.0", "--candidate", "local:other-model", "--agree", "text", "--min-agree", "0.2")
	if err != nil || !strings.Contains(out, "Proposed, not applied: writer@1.1.0") || !strings.Contains(out, "enough") {
		t.Errorf("at --min-agree 0.2 one case is enough: %v\n%s", err, out)
	}

	out, err = execCLI(t, "eval", "writer@1.0.0", "--candidate", "local:other-model", "--agree", "text", "--json")
	if err != nil {
		t.Fatalf("eval --json: %v", err)
	}
	var rep eval.Report
	if err := json.Unmarshal([]byte(out), &rep); err != nil {
		t.Fatalf("--json output: %v\n%s", err, out)
	}
	if rep.Cases != 1 || rep.Scores[0].Agreement != 1 || rep.Partial {
		t.Errorf("report = %+v", rep)
	}
	if _, err := os.Stat(eval.Dir(workspaceDir) + "/" + rep.ID + ".json"); err != nil {
		t.Errorf("report not kept: %v", err)
	}

	// A paid candidate's first call reaches a tiny cap, so the second is not started.
	t.Setenv("OPENAI_API_KEY", "test")
	set, _ := settings.New(workspaceDir).Load()
	set.ProviderBaseURLs = map[string]string{"openai": srv.URL + "/v1"}
	if err := settings.New(workspaceDir).Save(set); err != nil {
		t.Fatal(err)
	}
	_, err = execCLI(t, "eval", "writer@1.0.0", "--candidate", "openai:gpt-4.1", "--candidate", "local:other-model",
		"--agree", "text", "--max-cost", "0.00001")
	assertExit(t, err, ExitBudget)

	// A second recorded run on another model: eval asks which one to compare with.
	if out, err := execCLI(t, "run", wf, "--json", "--model", "local:bigger-model"); err != nil {
		t.Fatalf("record on another model: %v\n%s", err, out)
	}
	_, err = execCLI(t, "eval", "writer@1.0.0", "--candidate", "local:other-model", "--agree", "text")
	assertExit(t, err, ExitValidation)
	if !strings.Contains(err.Error(), "local:bigger-model, local:tiny-local-model; choose one with --reference") {
		t.Errorf("mixed references: %v", err)
	}
	out, err = execCLI(t, "eval", "writer@1.0.0", "--reference", "local:bigger-model", "--candidate", "local:other-model", "--agree", "text")
	if err != nil || !strings.Contains(out, "1 cases compared with local:bigger-model") {
		t.Errorf("--reference local:bigger-model: %v\n%s", err, out)
	}

	_, err = execCLI(t, "eval", "writer@1.0.0", "--candidate", "local:other-model")
	assertExit(t, err, ExitValidation)
	_, err = execCLI(t, "eval", "writer@1.0.0", "--candidate", "other-model", "--agree", "text")
	assertExit(t, err, ExitValidation)
}
