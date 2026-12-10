package eval

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"sort"
	"strings"
)

// LabeledReportOptions supplies the independent annotations required to turn
// an evaluation scorecard into the v1 report consumed by the Evaluations UI.
// Expected labels never come from Report.Rows: those rows contain model
// decisions, not ground truth.
type LabeledReportOptions struct {
	RubricVersion string
	Annotations   []LabeledAnnotation
	Dataset       *LabeledDataset
}

// LabeledAnnotation is an independently reviewed case. Expected and Observed
// use the A/B/C labels defined by the Evaluations report schema. An absent
// annotation is deliberately not a labeled case.
type LabeledAnnotation struct {
	ExecutionID string            `json:"executionId"`
	Node        string            `json:"node"`
	CaseID      string            `json:"caseId,omitempty"`
	Group       string            `json:"group"`
	Cohort      string            `json:"cohort"`
	Expected    string            `json:"expected"`
	Source      string            `json:"source"`
	Reason      string            `json:"reason"`
	Finding     string            `json:"finding,omitempty"`
	DiffHunk    string            `json:"diffHunk,omitempty"`
	Observed    map[string]string `json:"observed,omitempty"` // provider:model -> A/B/C
}

// LabeledDataset carries lineage only when the caller has independently
// computed and verified the dataset identity and split counts.
type LabeledDataset struct {
	ID             string
	Digest         string
	Train          int
	Validation     int
	Test           int
	GroupOverlap   *int
	DuplicateInput *int
	Excluded       *int
	TestFrozen     bool
}

type labeledReport struct {
	SchemaVersion int             `json:"schemaVersion"`
	ExperimentID  string          `json:"experimentId"`
	Task          string          `json:"task"`
	RubricVersion string          `json:"rubricVersion"`
	Source        string          `json:"source"`
	Models        []labeledModel  `json:"models"`
	Cases         []labeledCase   `json:"cases"`
	Dataset       *labeledDataset `json:"dataset,omitempty"`
}

type labeledModel struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Ref  string `json:"ref"`
	Kind string `json:"kind"`
}

type labeledCase struct {
	ID         string            `json:"id"`
	Group      string            `json:"group"`
	Cohort     string            `json:"cohort"`
	Expected   string            `json:"expected"`
	Finding    string            `json:"finding,omitempty"`
	DiffHunk   string            `json:"diffHunk,omitempty"`
	Annotation labeledAnnotation `json:"annotation"`
	Trace      labeledTrace      `json:"trace"`
	Results    []labeledResult   `json:"results"`
}

type labeledAnnotation struct {
	Source string `json:"source"`
	Reason string `json:"reason"`
}

type labeledTrace struct {
	ExecutionID string `json:"executionId"`
	NodeID      string `json:"nodeId"`
	ArtifactSHA string `json:"artifactSha256,omitempty"`
}

type labeledResult struct {
	ModelID string  `json:"modelId"`
	Status  string  `json:"status"`
	Label   string  `json:"label,omitempty"`
	Latency int64   `json:"latencyMs,omitempty"`
	CostUSD float64 `json:"costUsd,omitempty"`
	Tokens  int64   `json:"tokens,omitempty"`
	Detail  string  `json:"detail,omitempty"`
}

type labeledDataset struct {
	ID             string        `json:"id"`
	Digest         string        `json:"digest"`
	Splits         labeledSplits `json:"splits"`
	GroupOverlap   *int          `json:"groupOverlap,omitempty"`
	DuplicateInput *int          `json:"duplicateInputs,omitempty"`
	Excluded       *int          `json:"excluded,omitempty"`
	TestFrozen     bool          `json:"testFrozen,omitempty"`
}

type labeledSplits struct {
	Train      int `json:"train"`
	Validation int `json:"validation"`
	Test       int `json:"test"`
}

// ExportLabeledReport writes the v1 JSON report accepted by the Evaluations
// workspace. Cases without an independent annotation are omitted, so an
// absent annotation can never become a quality claim. Candidate results remain
// present when they are skipped or fail.
func ExportLabeledReport(out io.Writer, report *Report, opts LabeledReportOptions) error {
	if report == nil {
		return errors.New("eval: labeled report is required")
	}
	if strings.TrimSpace(opts.RubricVersion) == "" {
		return errors.New("eval: rubric version is required")
	}
	annotations := make(map[string]LabeledAnnotation, len(opts.Annotations))
	for _, a := range opts.Annotations {
		if err := validateAnnotation(a); err != nil {
			return err
		}
		key := a.ExecutionID + "\x00" + a.Node
		if _, exists := annotations[key]; exists {
			return fmt.Errorf("eval: duplicate annotation for %s/%s", a.ExecutionID, a.Node)
		}
		annotations[key] = a
	}
	if len(annotations) == 0 {
		return errors.New("eval: at least one independent annotation is required")
	}

	refs := map[string]bool{}
	for _, row := range report.Rows {
		refs[row.Provider+":"+row.Model] = true
		if row.Reference != "" {
			refs[row.Reference] = true
		}
	}
	modelRefs := make([]string, 0, len(refs))
	for ref := range refs {
		if ref != ":" {
			modelRefs = append(modelRefs, ref)
		}
	}
	sort.Strings(modelRefs)
	models := make([]labeledModel, 0, len(modelRefs))
	for _, ref := range modelRefs {
		kind := "base"
		if ref == report.Reference {
			kind = "reference"
		}
		models = append(models, labeledModel{ID: modelID(ref), Name: ref, Ref: ref, Kind: kind})
	}

	byCase := make(map[string][]Row)
	for _, row := range report.Rows {
		byCase[row.ExecutionID+"\x00"+row.Node] = append(byCase[row.ExecutionID+"\x00"+row.Node], row)
	}
	keys := make([]string, 0, len(annotations))
	for key := range annotations {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	cases := make([]labeledCase, 0, len(keys))
	for _, key := range keys {
		a := annotations[key]
		rows := byCase[key]
		if len(rows) == 0 {
			return fmt.Errorf("eval: annotation %s/%s has no evaluation rows", a.ExecutionID, a.Node)
		}
		results := make([]labeledResult, 0, len(rows))
		for _, row := range rows {
			ref := row.Provider + ":" + row.Model
			var status string
			switch row.Status {
			case StatusPassed:
				status = "ok"
			case StatusContractViolation:
				status = "invalid"
			case StatusError:
				status = "error"
			default:
				status = "skipped"
			}
			results = append(results, labeledResult{ModelID: modelID(ref), Status: status,
				Label: a.Observed[ref], Latency: row.LatencyMs, CostUSD: row.CostUSD,
				Tokens: row.Tokens, Detail: row.Error})
		}
		id := a.CaseID
		if id == "" {
			id = a.ExecutionID + "/" + a.Node
		}
		refHash := rows[0].ReferenceHash
		cases = append(cases, labeledCase{ID: id, Group: a.Group, Cohort: a.Cohort, Expected: a.Expected,
			Finding: a.Finding, DiffHunk: a.DiffHunk, Annotation: labeledAnnotation{Source: a.Source, Reason: a.Reason},
			Trace: labeledTrace{ExecutionID: a.ExecutionID, NodeID: a.Node, ArtifactSHA: refHash}, Results: results})
	}

	result := labeledReport{SchemaVersion: 1, ExperimentID: report.ID, Task: report.Worker,
		RubricVersion: opts.RubricVersion, Source: "recorded", Models: models, Cases: cases}
	if opts.Dataset != nil {
		d := opts.Dataset
		result.Dataset = &labeledDataset{ID: d.ID, Digest: d.Digest,
			Splits:       labeledSplits{Train: d.Train, Validation: d.Validation, Test: d.Test},
			GroupOverlap: d.GroupOverlap, DuplicateInput: d.DuplicateInput, Excluded: d.Excluded, TestFrozen: d.TestFrozen}
	}
	enc := json.NewEncoder(out)
	enc.SetIndent("", "  ")
	if err := enc.Encode(result); err != nil {
		return fmt.Errorf("eval: write labeled report: %w", err)
	}
	return nil
}

func validateAnnotation(a LabeledAnnotation) error {
	if strings.TrimSpace(a.ExecutionID) == "" || strings.TrimSpace(a.Node) == "" {
		return errors.New("eval: annotation needs executionId and node")
	}
	if a.Group == "" || a.Cohort == "" || a.Reason == "" {
		return fmt.Errorf("eval: annotation %s/%s needs group, cohort, and reason", a.ExecutionID, a.Node)
	}
	if a.Source != "human" && a.Source != "fixture" && a.Source != "reviewed-teacher" {
		return fmt.Errorf("eval: annotation %s/%s has invalid source %q", a.ExecutionID, a.Node, a.Source)
	}
	if !validLabel(a.Expected) {
		return fmt.Errorf("eval: annotation %s/%s has invalid expected label %q", a.ExecutionID, a.Node, a.Expected)
	}
	for ref, label := range a.Observed {
		if ref == "" || !validLabel(label) {
			return fmt.Errorf("eval: annotation %s/%s has invalid observed label for %q", a.ExecutionID, a.Node, ref)
		}
	}
	return nil
}

func validLabel(label string) bool { return label == "A" || label == "B" || label == "C" }

func modelID(ref string) string {
	return strings.NewReplacer(":", "-", "/", "-", " ", "-").Replace(ref)
}
