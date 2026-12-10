package cmd

import (
	"fmt"
	"io"
	"os"

	"github.com/spf13/cobra"

	"github.com/thettteus/workflow-execution-engine/core/eval"
)

// newDatasetCmd implements `wee dataset export <worker@version>` (REQ-ROUTE-09).
// It is a thin CLI surface over core/eval and writes JSONL to stdout unless an
// output path is provided.
func newDatasetCmd() *cobra.Command {
	var workspace, output string
	var includeContent bool

	export := &cobra.Command{
		Use:   "export <worker@version>",
		Short: "Export recorded Worker invocations and evaluation results as JSONL",
		Long: "Export one JSON row per production invocation and counterfactual evaluation result.\n" +
			"Artifact content is excluded by default; use --include-content only when the\n" +
			"dataset destination is trusted.",
		Args: cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			return runDatasetExport(cmd, args[0], workspace, output, includeContent)
		},
	}
	export.Flags().StringVar(&workspace, "workspace", workspaceDir, "workspace state directory")
	export.Flags().StringVarP(&output, "output", "o", "", "JSONL output path (default stdout)")
	export.Flags().BoolVar(&includeContent, "include-content", false, "include input and output artifact content")

	root := &cobra.Command{Use: "dataset", Short: "Work with evaluation datasets"}
	root.AddCommand(export)
	return root
}

func runDatasetExport(cmd *cobra.Command, worker, workspace, output string, includeContent bool) error {
	var out io.Writer = cmd.OutOrStdout()
	var file *os.File
	if output != "" {
		var err error
		file, err = os.Create(output)
		if err != nil {
			return fmt.Errorf("create dataset output: %w", err)
		}
		defer file.Close()
		out = file
	}
	if err := eval.ExportDataset(out, eval.DatasetOptions{
		Workspace:      workspace,
		Worker:         worker,
		IncludeContent: includeContent,
	}); err != nil {
		return coded(ExitValidation, err)
	}
	if output != "" {
		fmt.Fprintf(cmd.OutOrStdout(), "exported dataset for %s → %s\n", worker, output)
	}
	return nil
}
