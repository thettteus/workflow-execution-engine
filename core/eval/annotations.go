package eval

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
)

// ErrNoSavedAnnotations means a scorecard has no canonical verdicts to export.
var ErrNoSavedAnnotations = errors.New("eval: at least one independent annotation is required")

// AnnotationFile returns the canonical, workspace-owned annotation store for
// a saved evaluation. Annotations are independent evidence; they never alter
// the original execution or the model outputs.
func AnnotationFile(workspace, reportID string) string {
	return filepath.Join(Dir(workspace), "annotations", reportID+".json")
}

// LoadAnnotations reads the annotations recorded for a report. A missing file
// means that no cases have been reviewed yet.
func LoadAnnotations(workspace, reportID string) ([]LabeledAnnotation, error) {
	if !validReportID(reportID) {
		return nil, errors.New("eval: invalid report id")
	}
	b, err := os.ReadFile(AnnotationFile(workspace, reportID))
	if errors.Is(err, os.ErrNotExist) {
		return []LabeledAnnotation{}, nil
	}
	if err != nil {
		return nil, fmt.Errorf("eval: read annotations: %w", err)
	}
	var out []LabeledAnnotation
	if err := json.Unmarshal(b, &out); err != nil {
		return nil, fmt.Errorf("eval: decode annotations: %w", err)
	}
	for _, a := range out {
		if err := validateAnnotation(a); err != nil {
			return nil, err
		}
	}
	return out, nil
}

// SaveAnnotation upserts one independently reviewed case and writes the
// complete annotation set atomically enough for a local workspace UI/CLI.
func SaveAnnotation(workspace, reportID string, annotation LabeledAnnotation) ([]LabeledAnnotation, error) {
	if !validReportID(reportID) {
		return nil, errors.New("eval: invalid report id")
	}
	if err := validateAnnotation(annotation); err != nil {
		return nil, err
	}
	report, err := loadReport(workspace, reportID)
	if err != nil {
		return nil, err
	}
	// A label for a case the report never evaluated would make every later
	// export of this report fail, and nothing removes it.
	if !slices.ContainsFunc(report.Rows, func(r Row) bool {
		return r.ExecutionID == annotation.ExecutionID && r.Node == annotation.Node
	}) {
		return nil, fmt.Errorf("eval: report %s has no case %s/%s", reportID, annotation.ExecutionID, annotation.Node)
	}
	all, err := LoadAnnotations(workspace, reportID)
	if err != nil {
		return nil, err
	}
	key := annotation.ExecutionID + "\x00" + annotation.Node
	found := false
	for i := range all {
		if all[i].ExecutionID+"\x00"+all[i].Node == key {
			all[i] = annotation
			found = true
			break
		}
	}
	if !found {
		all = append(all, annotation)
	}
	if err := os.MkdirAll(filepath.Dir(AnnotationFile(workspace, reportID)), 0o755); err != nil {
		return nil, fmt.Errorf("eval: create annotations directory: %w", err)
	}
	b, err := json.MarshalIndent(all, "", "  ")
	if err != nil {
		return nil, err
	}
	if err := os.WriteFile(AnnotationFile(workspace, reportID), append(b, '\n'), 0o644); err != nil {
		return nil, fmt.Errorf("eval: write annotations: %w", err)
	}
	return all, nil
}

// ExportSavedLabeledReport exports an existing report using its persisted
// independent annotations. It never evaluates a model.
func ExportSavedLabeledReport(workspace, reportID, rubricVersion, output string) error {
	var buf bytes.Buffer
	if err := WriteSavedLabeledReport(&buf, workspace, reportID, rubricVersion); err != nil {
		return err
	}
	if output == "" {
		output = filepath.Join(Dir(workspace), reportID+".labeled.json")
	}
	if err := os.WriteFile(output, buf.Bytes(), 0o644); err != nil {
		return fmt.Errorf("eval: write labeled report: %w", err)
	}
	return nil
}

// WriteSavedLabeledReport renders the current canonical verdicts into an export.
func WriteSavedLabeledReport(w io.Writer, workspace, reportID, rubricVersion string) error {
	if !validReportID(reportID) {
		return errors.New("eval: invalid report id")
	}
	report, err := loadReport(workspace, reportID)
	if err != nil {
		return err
	}
	annotations, err := LoadAnnotations(workspace, reportID)
	if err != nil {
		return err
	}
	if len(annotations) == 0 {
		return ErrNoSavedAnnotations
	}
	return ExportLabeledReport(w, report, LabeledReportOptions{RubricVersion: rubricVersion, Annotations: annotations})
}

func loadReport(workspace, reportID string) (*Report, error) {
	b, err := os.ReadFile(filepath.Join(Dir(workspace), reportID+".json"))
	if err != nil {
		return nil, fmt.Errorf("eval: read report: %w", err)
	}
	var report Report
	if err := json.Unmarshal(b, &report); err != nil {
		return nil, fmt.Errorf("eval: decode report: %w", err)
	}
	return &report, nil
}

func validReportID(id string) bool {
	return id != "" && filepath.Base(id) == id && id != "." && id != ".."
}

// SaveAndExportAnnotation is the one-step local API used by the CLI and SDK
// integrations: persist a review and refresh the UI-compatible labeled file.
func SaveAndExportAnnotation(workspace, reportID string, annotation LabeledAnnotation, rubricVersion string) error {
	if _, err := SaveAnnotation(workspace, reportID, annotation); err != nil {
		return err
	}
	return ExportSavedLabeledReport(workspace, reportID, rubricVersion, "")
}
