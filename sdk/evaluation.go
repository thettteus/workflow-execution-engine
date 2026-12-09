package sdk

import "github.com/thettteus/workflow-execution-engine/core/eval"

// EvaluationAnnotation is the SDK representation of independent ground truth
// for one saved evaluation case. Expected uses A/B/C: approve, comment, and
// request-changes respectively.
type EvaluationAnnotation = eval.LabeledAnnotation

// SaveEvaluationAnnotation records independent evidence and refreshes the
// Evaluations-compatible labeled report without invoking a model.
func SaveEvaluationAnnotation(workspace, reportID string, annotation EvaluationAnnotation, rubricVersion string) error {
	return eval.SaveAndExportAnnotation(workspace, reportID, annotation, rubricVersion)
}
