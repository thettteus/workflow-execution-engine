package cmd

import (
	"errors"
	"fmt"
	"strings"

	"github.com/spf13/cobra"
	"github.com/thettteus/workflow-execution-engine/core/eval"
)

func newEvalAnnotateCmd() *cobra.Command {
	var workspace, execution, node, expected, source, group, cohort, reason, rubric string
	cmd := &cobra.Command{
		Use:   "annotate <report-id>",
		Short: "Record independent ground truth for one evaluation case",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			if strings.TrimSpace(execution) == "" || strings.TrimSpace(reason) == "" {
				return coded(ExitValidation, errors.New("--execution and --reason are required"))
			}
			label, err := annotationLabel(expected)
			if err != nil {
				return coded(ExitValidation, err)
			}
			if err := eval.SaveAndExportAnnotation(workspace, args[0], eval.LabeledAnnotation{
				ExecutionID: execution, Node: node, Group: group, Cohort: cohort,
				Expected: label, Source: source, Reason: reason,
			}, rubric); err != nil {
				return coded(ExitValidation, err)
			}
			fmt.Fprintf(cmd.OutOrStdout(), "saved independent ground truth for %s/%s\n", execution, node)
			return nil
		},
	}
	fl := cmd.Flags()
	fl.StringVar(&workspace, "workspace", workspaceDir, "workspace state directory")
	fl.StringVar(&execution, "execution", "", "recorded execution id")
	fl.StringVar(&node, "node", "review", "AI node id")
	fl.StringVar(&expected, "expected", "", "ground truth: approve, comment, request-changes, or A/B/C")
	fl.StringVar(&source, "source", "human", "annotation source")
	fl.StringVar(&group, "group", "pr-review", "dataset group")
	fl.StringVar(&cohort, "cohort", "test", "dataset cohort")
	fl.StringVar(&reason, "reason", "", "auditable reason for the label")
	fl.StringVar(&rubric, "rubric-version", "pr-review-verdict-v1", "rubric version used by the reviewer")
	return cmd
}

func annotationLabel(value string) (string, error) {
	switch strings.ToLower(strings.TrimSpace(value)) {
	case "a", "approve":
		return "A", nil
	case "b", "comment":
		return "B", nil
	case "c", "request-changes", "request_changes":
		return "C", nil
	default:
		return "", fmt.Errorf("--expected must be approve, comment, request-changes, or A/B/C")
	}
}
