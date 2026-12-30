package examples_test

import (
	"context"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/thettteus/workflow-execution-engine/core/canonical"
	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/engine"
	"github.com/thettteus/workflow-execution-engine/core/registry"
	"github.com/thettteus/workflow-execution-engine/core/replay"
	"github.com/thettteus/workflow-execution-engine/core/serialize"
	"github.com/thettteus/workflow-execution-engine/core/tool/filesystem"
	"github.com/thettteus/workflow-execution-engine/core/validate"
)

// TestExamplesAreValid loads every shipped example and validates it against the
// domain schemas, so an example can never drift from the model (REQ-CONTRACT-04
// verification: the shipped templates are real, well-formed definitions).
func TestExamplesAreValid(t *testing.T) {
	v, err := validate.NewValidator()
	if err != nil {
		t.Fatalf("NewValidator: %v", err)
	}

	workflow := readWorkflow(t, "pr-review/workflow.yaml")
	if err := v.Validate(validate.KindWorkflow, workflow, nil); err != nil {
		t.Errorf("workflow.yaml failed schema validation:\n%v", err)
	}
	if err := validate.Graph(&workflow, nil); err != nil {
		t.Errorf("workflow.yaml failed graph validation:\n%v", err)
	}
	if len(workflow.Nodes) != 2 || workflow.Nodes[0].Tool == nil || workflow.Nodes[1].Worker == "" {
		t.Error("pr-review should stay a two-node, one-model-call remote review path")
	}
	for _, node := range workflow.Nodes {
		if node.Tool != nil && node.Tool.ToolName != "http" {
			t.Errorf("pr-review must be read-only; found tool %q", node.Tool.ToolName)
		}
	}

	worker := readWorker(t, "pr-review/reviewer.worker.yaml")
	if err := v.Validate(validate.KindWorker, worker, nil); err != nil {
		t.Errorf("reviewer.worker.yaml failed schema validation:\n%v", err)
	}

	// The Worker's output contract must be a compilable JSON Schema.
	if _, err := validate.CompileSchema(worker.Contract.OutputSchema); err != nil {
		t.Errorf("reviewer output schema does not compile: %v", err)
	}
	if worker.Model.Provider != "openai" || worker.Model.Model != "gpt-4o-mini" || len(worker.Model.Cascade) != 1 ||
		worker.Model.Cascade[0].Provider != "openai" || worker.Model.Cascade[0].Model != "gpt-4.1" {
		t.Errorf("pr-review must declare cheap-first gpt-4o-mini -> gpt-4.1 cascade: %+v", worker.Model)
	}

	ghWorkflow := readWorkflow(t, "github-pr-review/workflow.yaml")
	if err := v.Validate(validate.KindWorkflow, ghWorkflow, nil); err != nil {
		t.Errorf("github-pr-review/workflow.yaml failed schema validation:\n%v", err)
	}
	if err := validate.Graph(&ghWorkflow, nil); err != nil {
		t.Errorf("github-pr-review/workflow.yaml failed graph validation:\n%v", err)
	}
	for _, n := range ghWorkflow.Nodes {
		if n.Tool == nil {
			t.Errorf("github-pr-review node %q should be tool-backed", n.ID)
		}
	}
}

// TestRefactorPlanIsReadOnlyLocalGitDiffShape locks in M2.3's non-GitHub
// change-source shape: refactor-plan mirrors pr-review's two-node,
// one-model-call shape exactly, but node 1 is a read-only `git diff` instead
// of `http` — proof the change source is workflow configuration, not Core.
func TestRefactorPlanIsReadOnlyLocalGitDiffShape(t *testing.T) {
	v, err := validate.NewValidator()
	if err != nil {
		t.Fatalf("NewValidator: %v", err)
	}

	wf := readWorkflow(t, "refactor-plan/workflow.yaml")
	if err := v.Validate(validate.KindWorkflow, wf, nil); err != nil {
		t.Errorf("workflow.yaml failed schema validation:\n%v", err)
	}
	if err := validate.Graph(&wf, nil); err != nil {
		t.Errorf("workflow.yaml failed graph validation:\n%v", err)
	}
	if len(wf.Nodes) != 2 || wf.Nodes[0].Tool == nil || wf.Nodes[1].Worker == "" {
		t.Fatal("refactor-plan should stay a two-node, one-model-call local-diff path (same shape as pr-review)")
	}
	if wf.Nodes[0].Tool.ToolName != "git" {
		t.Errorf("fetch node tool = %q, want git (the local-diff change source)", wf.Nodes[0].Tool.ToolName)
	}
	if op, _ := wf.Nodes[0].Tool.Input["op"].(string); op != "diff" {
		t.Errorf("fetch node git op = %q, want diff (read-only)", op)
	}
	if facts := registry.DeriveTemplateFacts(wf); facts.WriteCapable {
		t.Error("refactor-plan must be read-only (WriteCapable == false) to be gallery-eligible without the M2.5 approval gate")
	}

	worker := readWorker(t, "refactor-plan/plan.worker.yaml")
	if err := v.Validate(validate.KindWorker, worker, nil); err != nil {
		t.Errorf("plan.worker.yaml failed schema validation:\n%v", err)
	}
	if _, err := validate.CompileSchema(worker.Contract.OutputSchema); err != nil {
		t.Errorf("plan output schema does not compile: %v", err)
	}
}

// TestReleaseNotesIsReadOnlyGenericPatchURLShape locks in M2.3's generic
// public-patch/diff-URL change-source shape: a plain http GET with no
// urlRewrite and no GitHub-API media type — distinct from pr-review/
// change-risk's api.github.com JSON dance, and gallery-eligible (read-only)
// without waiting on M2.5.
func TestReleaseNotesIsReadOnlyGenericPatchURLShape(t *testing.T) {
	v, err := validate.NewValidator()
	if err != nil {
		t.Fatalf("NewValidator: %v", err)
	}

	wf := readWorkflow(t, "release-notes/workflow.yaml")
	if err := v.Validate(validate.KindWorkflow, wf, nil); err != nil {
		t.Errorf("workflow.yaml failed schema validation:\n%v", err)
	}
	if err := validate.Graph(&wf, nil); err != nil {
		t.Errorf("workflow.yaml failed graph validation:\n%v", err)
	}
	if len(wf.Nodes) != 2 || wf.Nodes[0].Tool == nil || wf.Nodes[1].Worker == "" {
		t.Fatal("release-notes should stay a two-node, one-model-call patch-URL path")
	}
	if wf.Nodes[0].Tool.ToolName != "http" {
		t.Errorf("fetch node tool = %q, want http", wf.Nodes[0].Tool.ToolName)
	}
	if _, hasRewrite := wf.Nodes[0].Tool.Input["urlRewrite"]; hasRewrite {
		t.Error("release-notes should need no urlRewrite — that's the point of the generic patch-URL shape")
	}
	if method, _ := wf.Nodes[0].Tool.Input["method"].(string); method != "GET" {
		t.Errorf("fetch node http method = %q, want GET (read-only)", method)
	}
	if facts := registry.DeriveTemplateFacts(wf); facts.WriteCapable {
		t.Error("release-notes must be read-only (WriteCapable == false) to be gallery-eligible without the M2.5 approval gate")
	}

	worker := readWorker(t, "release-notes/notes.worker.yaml")
	if err := v.Validate(validate.KindWorker, worker, nil); err != nil {
		t.Errorf("notes.worker.yaml failed schema validation:\n%v", err)
	}
	if _, err := validate.CompileSchema(worker.Contract.OutputSchema); err != nil {
		t.Errorf("notes output schema does not compile: %v", err)
	}
}

// TestDependencyAuditIsReadOnlyLocalFileShape locks in M2.3's local-file
// change-source shape: a read-only filesystem read, no network anywhere in
// the graph — the only non-HTTP, non-git shape in this gallery — and
// gallery-eligible (read-only) without waiting on M2.5.
func TestDependencyAuditIsReadOnlyLocalFileShape(t *testing.T) {
	v, err := validate.NewValidator()
	if err != nil {
		t.Fatalf("NewValidator: %v", err)
	}

	wf := readWorkflow(t, "dependency-audit/workflow.yaml")
	if err := v.Validate(validate.KindWorkflow, wf, nil); err != nil {
		t.Errorf("workflow.yaml failed schema validation:\n%v", err)
	}
	if err := validate.Graph(&wf, nil); err != nil {
		t.Errorf("workflow.yaml failed graph validation:\n%v", err)
	}
	if len(wf.Nodes) != 2 || wf.Nodes[0].Tool == nil || wf.Nodes[1].Worker == "" {
		t.Fatal("dependency-audit should stay a two-node, one-model-call local-file path")
	}
	if wf.Nodes[0].Tool.ToolName != "filesystem" {
		t.Errorf("read node tool = %q, want filesystem", wf.Nodes[0].Tool.ToolName)
	}
	if op, _ := wf.Nodes[0].Tool.Input["op"].(string); op != "read" {
		t.Errorf("read node filesystem op = %q, want read (read-only)", op)
	}
	if facts := registry.DeriveTemplateFacts(wf); facts.WriteCapable {
		t.Error("dependency-audit must be read-only (WriteCapable == false) to be gallery-eligible without the M2.5 approval gate")
	}

	worker := readWorker(t, "dependency-audit/audit.worker.yaml")
	if err := v.Validate(validate.KindWorker, worker, nil); err != nil {
		t.Errorf("audit.worker.yaml failed schema validation:\n%v", err)
	}
	if _, err := validate.CompileSchema(worker.Contract.OutputSchema); err != nil {
		t.Errorf("audit output schema does not compile: %v", err)
	}
}

// TestPublishedTemplateCatalog verifies the starter workflows and the explicit advanced template (REQ-UI-36).
func TestPublishedTemplateCatalog(t *testing.T) {
	expected := map[string]bool{
		"change-risk": false, "first-review": false, "issue-triage": false, "pr-review": false,
		"deep-research": false,
		"ask-your-docs": false, "api-security-review": false, "three-ways": true,
		"pr-review-autofix": true,
	}
	entries, err := filepath.Glob("templates/*.tar")
	if err != nil {
		t.Fatal(err)
	}
	for _, path := range entries {
		data, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		reg, err := registry.Import(data)
		if err != nil {
			t.Fatalf("import %s: %v", path, err)
		}
		_, wf, ok := reg.SoleWorkflow()
		wantWrite, known := expected[wf.ID]
		if !ok || !known {
			t.Fatalf("%s: unexpected workflow %q", path, wf.ID)
		}
		delete(expected, wf.ID)
		facts := registry.DeriveTemplateFacts(wf)
		if facts.WriteCapable != wantWrite {
			t.Errorf("%s write-capable = %t, want %t", path, facts.WriteCapable, wantWrite)
		}
		if wf.ID == "pr-review-autofix" {
			if len(facts.Inputs) != 1 || facts.Inputs[0].Name != "prUrl" || !facts.Inputs[0].Required {
				t.Errorf("%s inputs = %+v, want required prUrl", path, facts.Inputs)
			}
			if workers := reg.Workers(wf); len(workers) != 7 {
				t.Errorf("%s AI steps = %d, want 7", path, len(workers))
			}
		}
	}
	if len(expected) != 0 {
		t.Fatalf("missing gallery templates: %v", expected)
	}
}

// TestCatalogTemplatesCanBeMeasured: each gallery template names, in its README,
// a discrete output field to compare, where independent labels come from, and
// what starts it (REQ-ROUTE-17). The field and the trigger must exist.
func TestCatalogTemplatesCanBeMeasured(t *testing.T) {
	events := []string{"merge", "pull_request", "issue", "workflow_failure"}

	bundles, _ := filepath.Glob("templates/*.tar")
	for _, bundle := range bundles {
		name := strings.TrimSuffix(filepath.Base(bundle), ".tar")
		readme, err := os.ReadFile(name + "/README.md")
		if err != nil {
			t.Fatal(err)
		}
		line := func(label string) string {
			m := regexp.MustCompile(`(?m)^- \*\*` + label + `:\*\* (.+)$`).FindSubmatch(readme)
			if m == nil {
				t.Errorf("%s: README does not state its %q", name, label)
				return ""
			}
			return string(m[1])
		}
		code := regexp.MustCompile("`([^`]+)`")

		line("Label source")

		wf := readWorkflow(t, name+"/workflow.yaml")
		inputs := map[string]bool{}
		for _, in := range wf.Inputs {
			inputs[in.Name] = true
		}
		triggers := code.FindAllStringSubmatch(line("Trigger"), -1)
		if len(triggers) == 0 {
			t.Errorf("%s: README names no trigger", name)
		}
		for _, m := range triggers {
			if !inputs[m[1]] && !slices.Contains(events, m[1]) {
				t.Errorf("%s: %q is neither a watch event nor an input of the workflow", name, m[1])
			}
		}

		fields := code.FindAllStringSubmatch(line("Compare"), -1)
		if len(fields) == 0 {
			t.Errorf("%s: README names no field to compare", name)
		}
		for _, m := range fields {
			workerID, field, _ := strings.Cut(m[1], ".")
			worker := readWorker(t, name+"/"+workerID+".worker.yaml")
			props, _ := worker.Contract.OutputSchema["properties"].(map[string]any)
			prop, _ := props[field].(map[string]any)
			required, _ := worker.Contract.OutputSchema["required"].([]any)
			if _, enum := prop["enum"]; (!enum && prop["type"] != "boolean") || !slices.Contains(required, any(field)) {
				t.Errorf("%s: %s must be a required field with a fixed set of values", name, m[1])
			}
		}
	}
}

// TestIssueTriageNeverSeesTheAnswer: the read keeps only the opening text, the AI
// step sees nothing else, and no step writes (REQ-OPT-01).
func TestIssueTriageNeverSeesTheAnswer(t *testing.T) {
	v, err := validate.NewValidator()
	if err != nil {
		t.Fatal(err)
	}
	wf := readWorkflow(t, "issue-triage/workflow.yaml")
	worker := readWorker(t, "issue-triage/classify-issue.worker.yaml")
	if err := v.Validate(validate.KindWorkflow, wf, nil); err != nil {
		t.Error(err)
	}
	if err := v.Validate(validate.KindWorker, worker, nil); err != nil {
		t.Error(err)
	}
	if err := validate.Graph(&wf, nil); err != nil {
		t.Error(err)
	}
	if len(wf.Nodes) != 2 || wf.Nodes[0].Tool == nil || wf.Nodes[0].Tool.Input["method"] != "GET" {
		t.Fatalf("want one GET and one AI step, got %+v", wf.Nodes)
	}
	if got := fmt.Sprint(wf.Nodes[0].Tool.Input["responseFields"]); got != "[title body]" {
		t.Errorf("responseFields = %s, want only the opening title and body", got)
	}
	if p := worker.ContextPolicy; p.Mode != domain.ContextArtifacts || p.Params == nil || !slices.Equal(p.Params.Artifacts, []string{"read-issue"}) {
		t.Errorf("context policy = %+v", p)
	}
}

// TestFlagshipIsValid is the M1.14/M1.15 flagship (pulled forward so the
// Template gallery has a real bundle) — same schema/graph validation as the
// other examples, plus a check that the parallel-reviewer shape VISION.md
// describes is actually present.
func TestFlagshipIsValid(t *testing.T) {
	v, err := validate.NewValidator()
	if err != nil {
		t.Fatalf("NewValidator: %v", err)
	}

	wf := readWorkflow(t, "pr-review-autofix/workflow.yaml")
	if err := v.Validate(validate.KindWorkflow, wf, nil); err != nil {
		t.Errorf("pr-review-autofix/workflow.yaml failed schema validation:\n%v", err)
	}
	if err := validate.Graph(&wf, nil); err != nil {
		t.Errorf("pr-review-autofix/workflow.yaml failed graph validation:\n%v", err)
	}

	parallel := map[string]bool{"reviewer-a": false, "reviewer-b": false, "security-reviewer": false}
	for _, e := range wf.Edges {
		if e.From == "fetch-diff" {
			if _, ok := parallel[e.To]; ok {
				parallel[e.To] = true
			}
		}
	}
	for id, fedByDiff := range parallel {
		if !fedByDiff {
			t.Errorf("%s should be a direct child of fetch-diff (the parallel-reviewer shape VISION.md describes)", id)
		}
	}

	// M2.13's real run proved that artifact placeholders resolve only from a
	// direct parent: each mutating node that reads fixer fields must retain its
	// own data edge, independently of the ordering/gating edges.
	fixerDataEdges := map[string]bool{"apply-fix": false, "stage": false, "commit": false, "push-plan": false, "create-blob": false, "create-tree": false, "create-commit": false}
	for _, e := range wf.Edges {
		if e.From == "fixer" {
			if _, ok := fixerDataEdges[e.To]; ok {
				fixerDataEdges[e.To] = true
			}
		}
	}
	for id, fedByFixer := range fixerDataEdges {
		if !fedByFixer {
			t.Errorf("%s references a fixer artifact and must remain a direct child of fixer", id)
		}
	}

	for _, rel := range []string{"reviewer-a.worker.yaml", "reviewer-b.worker.yaml", "security-reviewer.worker.yaml", "locate-file.worker.yaml", "fixer.worker.yaml", "verify-fix.worker.yaml", "push-plan.worker.yaml"} {
		w := readWorker(t, "pr-review-autofix/"+rel)
		if err := v.Validate(validate.KindWorker, w, nil); err != nil {
			t.Errorf("%s failed schema validation:\n%v", rel, err)
		}
		if _, err := validate.CompileSchema(w.Contract.OutputSchema); err != nil {
			t.Errorf("%s output schema does not compile: %v", rel, err)
		}
		if w.Description == "" {
			t.Errorf("%s has no human-facing description (REQ-WORKER-08)", rel)
		}
	}

	var modelNodes, deterministicNodes int
	for _, node := range wf.Nodes {
		if node.Worker != "" {
			modelNodes++
		}
		if node.Tool != nil {
			deterministicNodes++
		}
	}
	if modelNodes != 7 || deterministicNodes != 14 {
		t.Errorf("model/deterministic split = %d/%d, want 7/14 (push-plan + the GitHub push/PR tail)", modelNodes, deterministicNodes)
	}
	if facts := registry.DeriveTemplateFacts(wf); !facts.WriteCapable {
		t.Error("pr-review-autofix must remain visibly write-capable; approval checkpoints guard its mutations")
	}

	// ADR 0019: a change request at a write step re-runs the Worker that
	// produced what the step writes.
	revise := map[string]string{
		"checkout-branch": "push-plan", "apply-fix": "fixer", "stage": "fixer", "commit": "fixer",
		"create-blob": "fixer", "create-tree": "fixer", "create-commit": "fixer",
		"create-branch": "push-plan", "open-pr": "push-plan",
	}
	for node, want := range revise {
		if got, _ := engine.RevisionTarget(&wf, node); got != want {
			t.Errorf("%s revises %q, want %q", node, got, want)
		}
	}
	if got, ok := engine.RevisionTarget(&wf, "test"); ok {
		t.Errorf("test revises %q; its fixed command has no producer to revise", got)
	}
}

// TestSecondaryDemosAreValid covers the three secondary demos (VISION.md,
// M1.14's template gallery): bug-investigation, prd-generation,
// architecture-review — every workflow validates against schema+graph rules,
// and every sibling Worker's Contract compiles.
func TestSecondaryDemosAreValid(t *testing.T) {
	v, err := validate.NewValidator()
	if err != nil {
		t.Fatalf("NewValidator: %v", err)
	}
	for _, dir := range []string{"bug-investigation", "prd-generation", "architecture-review", "test-generator", "change-risk", "refactor-plan", "release-notes", "dependency-audit",
		"ask-your-docs", "deep-research", "api-security-review", "three-ways"} {
		validateExampleDir(t, v, dir)
	}
}

// TestAPISecurityReviewSendsNothing: the review reads files, and never calls the
// API, runs a command or writes.
func TestAPISecurityReviewSendsNothing(t *testing.T) {
	for _, n := range readWorkflow(t, "api-security-review/workflow.yaml").Nodes {
		if n.Tool != nil && (n.Tool.ToolName != "filesystem" || n.Tool.Input["op"] != "read") {
			t.Errorf("%s uses %s %v, want only file reads", n.ID, n.Tool.ToolName, n.Tool.Input["op"])
		}
	}
}

// TestThreeWaysAreIndependent: no way reads another one, only what the person
// asked (REQ-INPUT-06).
func TestThreeWaysAreIndependent(t *testing.T) {
	wf := readWorkflow(t, "three-ways/workflow.yaml")
	seen := 0
	for _, n := range wf.Nodes {
		if n.ID != "smallest-change" && n.ID != "usual-way" && n.ID != "rethink" {
			continue
		}
		seen++
		p := n.ContextPolicy
		if p == nil || p.Mode != domain.ContextNone || p.Params == nil || !slices.Equal(p.Params.Inputs, []string{"problem", "criteria"}) {
			t.Errorf("%s context policy = %+v, want only the problem and the criteria", n.ID, p)
		}
	}
	if seen != 3 {
		t.Errorf("ways = %d, want 3", seen)
	}
}

// TestAskYourDocsSearch searches the example documents: the right section comes
// first, with the lines it has in the file (REQ-TOOL-11).
func TestAskYourDocsSearch(t *testing.T) {
	raw, err := filesystem.New("ask-your-docs/project").Execute(context.Background(),
		json.RawMessage(`{"op":"search","path":"docs","query":"requests minute rate limit 429"}`))
	if err != nil {
		t.Fatal(err)
	}
	var out struct{ Content string }
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatal(err)
	}
	first := strings.Split(out.Content, "\n\n")[1]
	line := strings.Split(string(readFile(t, "ask-your-docs/project/docs/limits.md")), "\n")[4]
	if !strings.Contains(first, "\ndocs/limits.md:5-9\n"+line) {
		t.Errorf("the first passage should be the one about limits, with its lines in its place:\n%s", out.Content)
	}
}

// TestBugInvestigationHasVerifierNode locks in REQ-CONTRACT-05: verify-patch
// is a distinct Worker from patch (the producer it judges), gating a
// conditional edge — never the producer gating itself.
func TestBugInvestigationHasVerifierNode(t *testing.T) {
	wf := readWorkflow(t, "bug-investigation/workflow.yaml")
	var gate *domain.Edge
	for i, e := range wf.Edges {
		if e.To == "apply-patch" {
			gate = &wf.Edges[i]
		}
	}
	if gate == nil || gate.Condition == nil {
		t.Fatal("apply-patch should be gated by a conditional edge")
	}
	if gate.From == "patch" {
		t.Error("the gate should come from verify-patch (a separate judge), not from patch (the producer) itself")
	}
	if gate.From != "verify-patch" {
		t.Errorf("gate.From = %q, want verify-patch", gate.From)
	}
}

// validateExampleDir validates dir's workflow.yaml (schema + graph) plus
// every sibling *.worker.yaml (schema + compilable output Contract) — the
// same checks TestExamplesAreValid/TestFlagshipIsValid apply by hand, kept
// here as a helper so a new example directory is one line to cover.
func validateExampleDir(t *testing.T, v *validate.Validator, dir string) {
	t.Helper()
	wf := readWorkflow(t, filepath.Join(dir, "workflow.yaml"))
	if err := v.Validate(validate.KindWorkflow, wf, nil); err != nil {
		t.Errorf("%s/workflow.yaml failed schema validation:\n%v", dir, err)
	}
	if err := validate.Graph(&wf, nil); err != nil {
		t.Errorf("%s/workflow.yaml failed graph validation:\n%v", dir, err)
	}

	entries, err := os.ReadDir(dir)
	if err != nil {
		t.Fatalf("read dir %s: %v", dir, err)
	}
	found := 0
	for _, e := range entries {
		if e.IsDir() || !strings.HasSuffix(e.Name(), ".worker.yaml") {
			continue
		}
		found++
		rel := filepath.Join(dir, e.Name())
		w := readWorker(t, rel)
		if err := v.Validate(validate.KindWorker, w, nil); err != nil {
			t.Errorf("%s failed schema validation:\n%v", rel, err)
		}
		if _, err := validate.CompileSchema(w.Contract.OutputSchema); err != nil {
			t.Errorf("%s output schema does not compile: %v", rel, err)
		}
	}
	if found == 0 {
		t.Errorf("%s: no *.worker.yaml files found", dir)
	}
}

// TestExampleContractsAreTight locks in REQ-CONTRACT-04: the flagship example's
// output schema uses bounded arrays, bounded strings, and enums — the anti-slop
// shape templates inherit. A future example that drops these bounds fails here.
func TestExampleContractsAreTight(t *testing.T) {
	worker := readWorker(t, "pr-review/reviewer.worker.yaml")
	raw, err := serialize.MarshalYAML(worker.Contract.OutputSchema)
	if err != nil {
		t.Fatalf("marshal schema: %v", err)
	}
	schema := string(raw)
	for _, marker := range []string{"maxItems", "maxLength", "enum"} {
		if !strings.Contains(schema, marker) {
			t.Errorf("tight-contract marker %q missing from the reviewer output schema (anti-slop, REQ-CONTRACT-04)", marker)
		}
	}
}

// TestSDKFlagshipUnder100Lines is the REQ-SDK-03 acceptance test: the flagship
// PR-review demo authored via the SDK fits in at most 100 lines.
func TestSDKFlagshipUnder100Lines(t *testing.T) {
	data := readFile(t, "sdk-pr-review/main.go")
	lines := strings.Count(string(data), "\n")
	if lines > 100 {
		t.Errorf("sdk-pr-review/main.go is %d lines, want ≤ 100 (REQ-SDK-03)", lines)
	}
	t.Logf("flagship SDK demo: %d lines", lines)
}

func readWorkflow(t *testing.T, rel string) domain.Workflow {
	t.Helper()
	var wf domain.Workflow
	if err := serialize.UnmarshalYAML(readFile(t, rel), &wf); err != nil {
		t.Fatalf("decode %s: %v", rel, err)
	}
	return wf
}

func readWorker(t *testing.T, rel string) domain.Worker {
	t.Helper()
	var w domain.Worker
	if err := serialize.UnmarshalYAML(readFile(t, rel), &w); err != nil {
		t.Fatalf("decode %s: %v", rel, err)
	}
	return w
}

func readFile(t *testing.T, rel string) []byte {
	t.Helper()
	data, err := os.ReadFile(filepath.FromSlash(rel))
	if err != nil {
		t.Fatalf("read %s: %v", rel, err)
	}
	return data
}

// TestPRTemplatesAcceptABrowserPRURL: every node that fetches the prUrl input
// of a PR template rewrites the link a person copies from the browser to the
// API URL, the only GitHub host the templates allow.
func TestPRTemplatesAcceptABrowserPRURL(t *testing.T) {
	const browser, api = "https://github.com/o/r/pull/7/files", "https://api.github.com/repos/o/r/pulls/7"
	for _, rel := range []string{"pr-review/workflow.yaml", "pr-review-autofix/workflow.yaml"} {
		wf := readWorkflow(t, rel)
		fetches := 0
		for _, n := range wf.Nodes {
			if n.Tool == nil || n.Tool.Input["url"] != "${input:prUrl}" {
				continue
			}
			fetches++
			rules, _ := n.Tool.Input["urlRewrite"].([]any)
			got := ""
			for _, r := range rules {
				rule, _ := r.(map[string]any)
				re := regexp.MustCompile(rule["match"].(string))
				if re.MatchString(browser) {
					got = re.ReplaceAllString(browser, rule["replace"].(string))
					break
				}
			}
			if got != api {
				t.Errorf("%s %s rewrites %s to %q, want %s", rel, n.ID, browser, got, api)
			}
		}
		if fetches == 0 {
			t.Errorf("%s: no node fetches prUrl", rel)
		}
	}
}

// TestTemplateBundlesMatchTheirSources: each gallery bundle carries exactly the
// workflow and Workers of its example directory, so a change to an example
// cannot ship to the gallery without its bundle.
func TestTemplateBundlesMatchTheirSources(t *testing.T) {
	bundles, err := filepath.Glob("templates/*.tar")
	if err != nil || len(bundles) == 0 {
		t.Fatalf("no bundles: %v", err)
	}
	for _, bundle := range bundles {
		name := strings.TrimSuffix(filepath.Base(bundle), ".tar")
		fix := "regenerate it: go run ./cli export examples/" + name + "/workflow.yaml -o examples/templates/" + name + ".tar"
		data, err := os.ReadFile(bundle)
		if err != nil {
			t.Fatal(err)
		}
		reg, err := registry.Import(data)
		if err != nil {
			t.Fatalf("import %s: %v", bundle, err)
		}
		_, wf, ok := reg.SoleWorkflow()
		if !ok {
			t.Fatalf("%s: expected one workflow", bundle)
		}
		if got, want := mustHash(t, wf), mustHash(t, readWorkflow(t, name+"/workflow.yaml")); got != want {
			t.Errorf("%s workflow differs from examples/%s/workflow.yaml; %s", bundle, name, fix)
		}
		sources := map[string]domain.Worker{}
		files, _ := filepath.Glob(filepath.Join(name, "*.worker.yaml"))
		for _, f := range files {
			w := readWorker(t, f)
			sources[w.ID+"@"+w.Version] = w
		}
		for ref, w := range reg.Workers(wf) {
			src, ok := sources[ref]
			if !ok {
				t.Errorf("%s Worker %s has no source in examples/%s; %s", bundle, ref, name, fix)
				continue
			}
			if mustHash(t, w) != mustHash(t, src) {
				t.Errorf("%s Worker %s differs from its source; %s", bundle, ref, fix)
			}
		}
	}
}

func mustHash(t *testing.T, v any) string {
	t.Helper()
	h, err := canonical.Hash(v)
	if err != nil {
		t.Fatal(err)
	}
	return h
}

// TestTheRecordedRunIsOfItsTemplate: the run that plays without a model is one of
// the workflow the gallery opens, and it carries nothing of the computer that
// recorded it (REQ-UI-27).
func TestTheRecordedRunIsOfItsTemplate(t *testing.T) {
	const fix = "record it again: examples/first-review/README.md"
	archive := readFile(t, "first-review/recorded.tar")
	run, err := replay.ReadBundle(archive)
	if err != nil {
		t.Fatal(err)
	}
	if mustHash(t, run.Workflow) != mustHash(t, readWorkflow(t, "first-review/workflow.yaml")) {
		t.Errorf("the workflow changed after the recording; %s", fix)
	}
	for _, w := range run.Workers {
		now := readWorker(t, "first-review/"+w.ID+".worker.yaml")
		now.Model = w.Model // the recording may use another model
		if mustHash(t, w) != mustHash(t, now) {
			t.Errorf("%s changed after the recording; %s", w.ID, fix)
		}
	}
	if private := regexp.MustCompile(`/Users/|/home/|[\w.]+@[\w-]+\.[a-z]{2,}`).Find(archive); private != nil {
		t.Errorf("the recording has %q", private)
	}
}
