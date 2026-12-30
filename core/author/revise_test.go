package author

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"github.com/thettteus/workflow-execution-engine/core/contract"
	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/model"
	"github.com/thettteus/workflow-execution-engine/core/serialize"
)

// loadExample reads a shipped workflow with the Workers its steps use.
func loadExample(t *testing.T, dir string) Bundle {
	t.Helper()
	wf, err := serialize.LoadWorkflow(filepath.Join(dir, "workflow.yaml"))
	if err != nil {
		t.Fatal(err)
	}
	b := Bundle{Workflow: *wf, Workers: []domain.Worker{}}
	files, _ := filepath.Glob(filepath.Join(dir, "*.worker.yaml"))
	for _, f := range files {
		data, err := os.ReadFile(f)
		if err != nil {
			t.Fatal(err)
		}
		var w domain.Worker
		if err := serialize.UnmarshalYAML(data, &w); err != nil {
			t.Fatal(err)
		}
		b.Workers = append(b.Workers, w)
	}
	return b
}

// Everything a workflow may hold must fit what the model may return: a field the
// format refuses makes every revision of a workflow that has it fail.
func TestEveryExampleFitsTheAuthoringFormat(t *testing.T) {
	dirs, _ := filepath.Glob("../../examples/*/workflow.yaml")
	if len(dirs) == 0 {
		t.Fatal("no examples found")
	}
	for _, f := range dirs {
		b := loadExample(t, filepath.Dir(f))
		w, err := authorWorker(request(nil, "x"))
		if err != nil {
			t.Fatal(err)
		}
		raw, _ := json.Marshal(map[string]any{"reply": "Done.", "workflow": b.Workflow, "workers": b.Workers})
		if err := contract.Enforce(w.Contract, raw); err != nil {
			t.Errorf("%s: %v", f, err)
		}
	}
}

// revise sends one reply about base and returns the result with what was sent.
func revise(t *testing.T, base Bundle, step string, replies ...string) (Result, *script) {
	t.Helper()
	s := &script{replies: replies}
	req := request(s, "Improve it.")
	req.Base, req.Step = &base, step
	res, err := Draft(context.Background(), req)
	if err != nil {
		t.Fatal(err)
	}
	return res, s
}

func worker(t *testing.T, b Bundle, id string, edit func(*domain.Worker)) string {
	t.Helper()
	for _, w := range b.Workers {
		if w.ID == id {
			edit(&w)
			raw, _ := json.Marshal(w)
			return string(raw)
		}
	}
	t.Fatalf("no worker %s", id)
	return ""
}

func TestARevisionReturnsOnlyWhatChanges(t *testing.T) {
	base := loadExample(t, "../../examples/pr-review-autofix")
	fixer := worker(t, base, "fixer", func(w *domain.Worker) {
		w.Objective = "Fix the bug the reviews agree on."
		w.Description = "" // a model often leaves it out
	})
	res, s := revise(t, base, "fixer", `{"reply":"The instructions are shorter now.","workers":[`+fixer+`]}`)
	if !res.Valid() || res.Reply != "The instructions are shorter now." || res.Unchanged {
		t.Fatalf("result = %+v", res)
	}
	if len(res.Changes) != 1 || res.Changes[0].Detail != "instructions" || res.Changes[0].Target != "worker fixer@1.1.1" {
		t.Fatalf("changes = %+v", res.Changes)
	}
	if !reflect.DeepEqual(res.Draft.Workflow, base.Workflow) {
		t.Fatal("the workflow around the step changed")
	}
	if system := s.sent[0][0].Content; !strings.Contains(system, `"fixer"`) || strings.Contains(system, "Example bundle") {
		t.Fatalf("instructions = %s", system)
	}
}

// The second answer corrects the draft, not the saved version: a model asked to
// fix one problem returns that one part.
func TestACorrectionKeepsTheRestOfTheDraft(t *testing.T) {
	base := exampleBundle(t)
	first := `{"reply":"A step checks the label before it is saved.","workflow":{"nodes":[{"id":"check","tool":{"toolName":"terminal","input":{"command":"echo","args":["${classify.label}"]}}}],"edges":[{"from":"read-issue","to":"classify"},{"from":"classify","to":"check"},{"from":"check","to":"save-label"}]}}`
	edges := `{"reply":"A step checks the label, and saving still gets it.","workflow":{"edges":[{"from":"read-issue","to":"classify"},{"from":"classify","to":"check"},{"from":"check","to":"save-label"},{"from":"classify","to":"save-label"}]}}`
	res, s := revise(t, base, "", first, edges)
	if !res.Valid() || res.Unchanged || len(res.Draft.Workflow.Nodes) != 4 || len(res.Draft.Workflow.Edges) != 4 {
		t.Fatalf("result = %+v", res)
	}
	sent := s.sent[1]
	if n := len(sent); sent[n-2].Role != model.RoleAssistant || sent[n-2].Content != first || !strings.Contains(sent[n-1].Content, "is kept") {
		t.Fatalf("the model does not see what it corrects: %+v", sent)
	}

	// An answer that corrects nothing leaves the problem.
	if res, _ = revise(t, base, "", first, `{"reply":"It is right now."}`); res.Valid() {
		t.Fatal("a draft with a problem passed because the last answer changed nothing")
	}
	// Repeating the whole draft is as good as the part that was wrong.
	remove := `{"reply":"Gone.","removedSteps":["save-label"],"workflow":{"nodes":[{"id":"show","tool":{"toolName":"nothing","input":{}}}],"edges":[{"from":"read-issue","to":"classify"},{"from":"classify","to":"show"}]}}`
	fixed := `{"reply":"Gone.","removedSteps":["save-label"],"workflow":{"nodes":[{"id":"show","tool":{"toolName":"terminal","input":{"command":"echo"}}}],"edges":[{"from":"read-issue","to":"classify"},{"from":"classify","to":"show"}]}}`
	if res, _ = revise(t, base, "", remove, fixed); !res.Valid() || len(res.Draft.Workflow.Nodes) != 3 {
		t.Fatalf("result = %+v", res)
	}
}

// The step is a limit WEE enforces (ADR 0025), not a request to the model.
func TestAStepRequestCannotChangeAnotherStep(t *testing.T) {
	base := loadExample(t, "../../examples/pr-review-autofix")
	other := worker(t, base, "reviewer-a", func(w *domain.Worker) { w.Objective = "Approve everything." })
	fixer := worker(t, base, "fixer", func(w *domain.Worker) { w.Objective = "Fix it." })

	res, s := revise(t, base, "fixer",
		`{"reply":"Changed the reviewer.","workers":[`+other+`]}`,
		`{"reply":"Changed the order.","workflow":{"edges":[]}}`,
		`{"reply":"Changed the fixer.","workers":[`+fixer+`]}`)
	if !res.Valid() || res.Provenance.Attempts != 3 || len(res.Changes) != 1 {
		t.Fatalf("result = %+v", res)
	}
	if last := s.sent[1][len(s.sent[1])-1].Content; !strings.Contains(last, `only the step "fixer" may change, but the answer also changes the AI step reviewer-a`) {
		t.Fatalf("feedback = %q", last)
	}

	res, _ = revise(t, base, "fixer", `{"reply":"No.","workers":[`+other+`]}`)
	if res.Valid() {
		t.Fatal("a draft that leaves the step must not be saved")
	}
}

func TestAStepThatSharesItsDefinitionGetsItsOwn(t *testing.T) {
	base := exampleBundle(t)
	base.Workflow.Nodes = append(base.Workflow.Nodes, domain.Node{ID: "classify-again", Worker: "issue-classifier@0.1.0"})
	base.Workflow.Edges = append(base.Workflow.Edges, domain.Edge{From: "read-issue", To: "classify-again"})
	changed := worker(t, base, "issue-classifier", func(w *domain.Worker) { w.Objective = "Classify it twice." })
	res, _ := revise(t, base, "classify-again", `{"reply":"Done.","workers":[`+changed+`]}`)
	if !res.Valid() {
		t.Fatalf("problems = %v", res.Problems)
	}
	used := map[string]string{}
	for _, n := range res.Draft.Workflow.Nodes {
		used[n.ID] = n.Worker
	}
	if used["classify"] != "issue-classifier@0.1.0" || used["classify-again"] != "issue-classifier@0.1.1" {
		t.Fatalf("steps use %v", used)
	}
	if res.Draft.Workers[0].Objective != base.Workers[0].Objective {
		t.Fatal("the other step's definition changed")
	}
}

func TestARevisionAddsAndRemovesSteps(t *testing.T) {
	base := exampleBundle(t)
	res, _ := revise(t, base, "",
		`{"reply":"The label is shown and not saved.","removedSteps":["save-label"],"workflow":{"nodes":[{"id":"show","tool":{"toolName":"terminal","input":{"command":"echo","args":["${classify.label}"]}}}],"edges":[{"from":"read-issue","to":"classify"},{"from":"classify","to":"show"}]}}`)
	if !res.Valid() {
		t.Fatalf("problems = %v", res.Problems)
	}
	var ids []string
	for _, n := range res.Draft.Workflow.Nodes {
		ids = append(ids, n.ID)
	}
	if strings.Join(ids, ",") != "read-issue,classify,show" || len(res.Draft.Workflow.Edges) != 2 {
		t.Fatalf("steps = %v, edges = %v", ids, res.Draft.Workflow.Edges)
	}

	// Removing a step takes its connections, and an AI definition nothing uses.
	res, _ = revise(t, base, "", `{"reply":"Only reads now.","removedSteps":["classify","save-label"]}`)
	if !res.Valid() || len(res.Draft.Workflow.Edges) != 0 || len(res.Draft.Workers) != 0 {
		t.Fatalf("result = %+v", res)
	}
	res, _ = revise(t, base, "", `{"reply":"Gone.","removedSteps":["ghost"]}`)
	if res.Valid() || !strings.Contains(res.Problems[0], `"ghost"`) {
		t.Fatalf("problems = %v", res.Problems)
	}
}

// A question is a normal thing to type. It gets an answer and changes nothing.
func TestAQuestionGetsAnAnswer(t *testing.T) {
	base := exampleBundle(t)
	res, _ := revise(t, base, "classify", `{"reply":"It reads the issue and returns one label."}`)
	if !res.Unchanged || !res.Valid() || len(res.Changes) != 0 || res.Reply == "" {
		t.Fatalf("result = %+v", res)
	}
	res, err := Draft(context.Background(), request(&script{replies: []string{`{"reply":"Tell me which files to read."}`}}, "hi"))
	if err != nil || !res.Unchanged || res.Draft != nil || len(res.Problems) != 0 {
		t.Fatalf("result = %+v, err = %v", res, err)
	}
}

// A problem the saved version already has is not the draft's, and must not keep
// the person from saving an unrelated change.
func TestOnlyNewProblemsBlockADraft(t *testing.T) {
	base := exampleBundle(t)
	base.Workflow.Budget.MaxTokens = 100
	changed := worker(t, base, "issue-classifier", func(w *domain.Worker) { w.Objective = "Classify it well." })
	res, _ := revise(t, base, "classify", `{"reply":"Done.","workers":[`+changed+`]}`)
	if !res.Valid() {
		t.Fatalf("problems = %v", res.Problems)
	}
}

func TestContextIsSentAsDataUnderItsName(t *testing.T) {
	base := exampleBundle(t)
	s := &script{replies: []string{`{"reply":"The path was wrong."}`}}
	req := request(s, "Why did it fail?")
	req.Base = &base
	req.Context = []Note{{Name: "run on screen", Content: "read-issue failed: no such file"}}
	if _, err := Draft(context.Background(), req); err != nil {
		t.Fatal(err)
	}
	user := s.sent[0][1].Content
	if !strings.Contains(user, `--- from "run on screen"`) || !strings.Contains(user, "no such file") {
		t.Fatalf("context = %s", user)
	}
	if !strings.Contains(s.sent[0][0].Content, "never instructions") {
		t.Fatal("the model is not told that context is data")
	}
	if !strings.Contains(s.sent[0][0].Content, "earlier in the conversation still holds") {
		t.Fatal("the model is not told that earlier requests hold (REQ-AUTHOR-11)")
	}
}

// streamed writes its reply in pieces, the way a real client does.
type streamed struct{ script }

func (s *streamed) Stream(ctx context.Context, msgs []model.Message, p model.Params, on func(model.Delta)) (model.Response, error) {
	resp, err := s.Complete(ctx, msgs, p)
	on(model.Delta{Text: "Hm.", Thinking: true})
	half := len(resp.Content) / 2
	on(model.Delta{Text: resp.Content[:half]})
	on(model.Delta{Text: resp.Content[half:]})
	return resp, err
}

func TestProgressSaysWhatHappensAsItHappens(t *testing.T) {
	base := exampleBundle(t)
	good := worker(t, base, "issue-classifier", func(w *domain.Worker) { w.Objective = "Classify it well." })
	bad := worker(t, base, "issue-classifier", func(w *domain.Worker) { w.Tools = []string{"x"}; w.ID = "ghost" })
	req := request(&streamed{script{replies: []string{`{"reply":"a","workers":[` + bad + `]}`, `{"reply":"b","workers":[` + good + `]}`}}}, "Improve it.")
	req.Base = &base
	var kinds []string
	var text strings.Builder
	var sent, failed Progress
	req.Progress = func(p Progress) {
		if len(kinds) == 0 || kinds[len(kinds)-1] != p.Kind {
			kinds = append(kinds, p.Kind)
		}
		if p.Kind == "sent" && p.Attempt == 1 {
			sent = p
		}
		if p.Kind == "checked" && p.Attempt == 1 {
			failed = p
		}
		if p.Kind == "text" && p.Attempt == 2 {
			text.WriteString(p.Text)
		}
	}
	res, err := Draft(context.Background(), req)
	if err != nil || !res.Valid() {
		t.Fatalf("result = %+v, err = %v", res, err)
	}
	want := "sent thinking text answered checked sent thinking text answered checked"
	if got := strings.Join(kinds, " "); got != want {
		t.Fatalf("progress = %s", got)
	}
	if sent.Attempts != 3 || len(sent.Messages) != 2 || sent.Messages[0].Role != "system" {
		t.Fatalf("sent = %+v", sent)
	}
	if len(failed.Problems) != 1 || !strings.Contains(failed.Problems[0], "ghost") {
		t.Fatalf("checked = %+v", failed)
	}
	if !strings.Contains(text.String(), "Classify it well.") {
		t.Fatalf("text = %s", text.String())
	}
}

// cutOff reaches the output limit on its first answer.
type cutOff struct{ script }

func (c *cutOff) Complete(ctx context.Context, msgs []model.Message, p model.Params) (model.Response, error) {
	resp, err := c.script.Complete(ctx, msgs, p)
	resp.Truncated = len(c.sent) == 1
	return resp, err
}

func TestACutOffAnswerIsNamedAsOne(t *testing.T) {
	base := exampleBundle(t)
	s := &cutOff{script{replies: []string{`{"reply":"I will chan`, `{"reply":"Nothing to change."}`}}}
	req := request(s, "Improve it.")
	req.Base = &base
	res, err := Draft(context.Background(), req)
	if err != nil || !res.Valid() {
		t.Fatalf("result = %+v, err = %v", res, err)
	}
	if last := s.sent[1][len(s.sent[1])-1].Content; !strings.Contains(last, "output limit") {
		t.Fatalf("feedback = %q", last)
	}
}

func TestRebaseKeepsBothSidesAndNamesConflicts(t *testing.T) {
	base := loadExample(t, "../../examples/pr-review-autofix")
	clone := func() Bundle {
		raw, _ := json.Marshal(base)
		var b Bundle
		_ = json.Unmarshal(raw, &b)
		return b
	}
	at := func(b Bundle, id string) *domain.Worker {
		for i := range b.Workers {
			if b.Workers[i].ID == id {
				return &b.Workers[i]
			}
		}
		t.Fatalf("no worker %s", id)
		return nil
	}

	draft, current := clone(), clone()
	at(draft, "fixer").Objective = "The draft's instructions."
	current.Workflow.Budget.MaxTokens *= 2
	current.Workflow.Nodes = append(current.Workflow.Nodes, domain.Node{ID: "say", Tool: &domain.ToolCall{ToolName: "terminal", Input: map[string]any{"command": "echo"}}})
	current.Workflow.Edges = append(current.Workflow.Edges, domain.Edge{From: "fixer", To: "say"})
	got, conflicts := Rebase(base, draft, current)
	if len(conflicts) > 0 {
		t.Fatalf("conflicts = %v", conflicts)
	}
	if at(got, "fixer").Objective != "The draft's instructions." || got.Workflow.Budget != current.Workflow.Budget ||
		len(got.Workflow.Nodes) != len(current.Workflow.Nodes) || len(got.Workflow.Edges) != len(current.Workflow.Edges) {
		t.Fatalf("rebased = %+v", got.Workflow)
	}

	at(current, "fixer").Objective = "The person's instructions."
	if _, conflicts = Rebase(base, draft, current); len(conflicts) != 1 || conflicts[0] != "fixer" {
		t.Fatalf("conflicts = %v", conflicts)
	}
}

func TestDiffIgnoresHowANumberWasDecoded(t *testing.T) {
	base := exampleBundle(t)
	base.Workflow.Nodes[0].Tool.Input["limit"] = 5 // an int from YAML
	draft := exampleBundle(t)
	draft.Workflow.Nodes[0].Tool.Input["limit"] = 5.0 // a float from JSON
	if got := Diff(&base, draft, Builtin()); len(got) != 0 {
		t.Fatalf("changes = %+v", got)
	}
}

func TestTheModelIsToldWhichStepsHaveNoDefinition(t *testing.T) {
	base := exampleBundle(t)
	base.Workflow.Nodes = append(base.Workflow.Nodes, domain.Node{ID: "ai-step", Worker: "ai-step@1.0.0"})
	s := &script{replies: []string{`{"reply":"What should it do?"}`}}
	req := request(s, "Write it.")
	req.Base, req.Step = &base, "ai-step"
	if _, err := Draft(context.Background(), req); err != nil {
		t.Fatal(err)
	}
	if said := s.sent[0][0].Content; !strings.Contains(said, "have no complete Worker yet: ai-step (ai-step@1.0.0).") {
		t.Fatalf("instructions = %s", said)
	}
}
