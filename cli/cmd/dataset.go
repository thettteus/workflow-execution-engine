package cmd

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"strconv"
	"strings"

	"github.com/spf13/cobra"

	"github.com/thettteus/workflow-execution-engine/core/eval"
)

// newDatasetCmd implements `wee dataset` (REQ-ROUTE-09, REQ-DATA-09). Every
// subcommand is a thin caller of core/eval.
func newDatasetCmd() *cobra.Command {
	var workspace string
	root := &cobra.Command{Use: "dataset", Short: "Build, review, and export datasets"}
	root.PersistentFlags().StringVar(&workspace, "workspace", workspaceDir, "workspace state directory")
	root.AddCommand(
		newDatasetExportCmd(&workspace),
		newDatasetCreateCmd(&workspace),
		newDatasetExamplesCmd(&workspace),
		newDatasetReviewCmd(&workspace),
		newDatasetFreezeCmd(&workspace),
		newDatasetVersionsCmd(&workspace),
	)
	return root
}

func newDatasetExportCmd(workspace *string) *cobra.Command {
	var output, dataset, split string
	var includeContent bool
	export := &cobra.Command{
		Use:   "export [<worker@version>]",
		Short: "Export recorded Worker invocations, or a frozen dataset split, as JSONL",
		Long: "With a Worker ref, export one JSON row per production invocation and counterfactual\n" +
			"evaluation result. Artifact content is excluded by default; use --include-content only\n" +
			"when the dataset destination is trusted.\n" +
			"With --dataset <id>@v<N> --split <split>, export the frozen version's rows of that split\n" +
			"for training, with input and reviewed output content checked against their hashes.",
		Args: cobra.MaximumNArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			var buf bytes.Buffer
			var err error
			switch {
			case dataset == "" && split == "" && len(args) == 1:
				err = eval.ExportDataset(&buf, eval.DatasetOptions{Workspace: *workspace, Worker: args[0], IncludeContent: includeContent})
			case dataset != "" && len(args) == 0 && !includeContent:
				id, version, perr := parseDatasetVersion(dataset)
				if perr != nil {
					return coded(ExitValidation, perr)
				}
				err = eval.ExportDatasetVersion(&buf, *workspace, id, version, eval.Split(split))
			default:
				return coded(ExitValidation, errors.New("give either a Worker ref or --dataset <id>@v<N> --split <split>; --dataset always includes content"))
			}
			if err != nil {
				return coded(ExitValidation, err)
			}
			if output == "" {
				_, err := cmd.OutOrStdout().Write(buf.Bytes())
				return err
			}
			// Written only after the whole export succeeded and every hash checked out.
			if err := os.WriteFile(output, buf.Bytes(), 0o644); err != nil {
				return fmt.Errorf("write dataset output: %w", err)
			}
			fmt.Fprintf(cmd.OutOrStdout(), "exported dataset → %s\n", output)
			return nil
		},
	}
	export.Flags().StringVarP(&output, "output", "o", "", "JSONL output path (default stdout)")
	export.Flags().BoolVar(&includeContent, "include-content", false, "include input and output artifact content")
	export.Flags().StringVar(&dataset, "dataset", "", "frozen dataset version to export, as <id>@v<N>")
	export.Flags().StringVar(&split, "split", "", "split of --dataset to export: train, validation, or test")
	return export
}

func newDatasetCreateCmd(workspace *string) *cobra.Command {
	var d eval.Dataset
	cmd := &cobra.Command{
		Use:   "create <id> --worker <worker@version>",
		Short: "Create a dataset of one Worker's recorded invocations",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			d.ID = args[0]
			if err := eval.CreateDataset(*workspace, d); err != nil {
				return coded(ExitValidation, err)
			}
			fmt.Fprintf(cmd.OutOrStdout(), "created dataset %s for %s\n", d.ID, d.Worker)
			return nil
		},
	}
	cmd.Flags().StringVar(&d.Worker, "worker", "", "Worker ref, as name@version (required)")
	cmd.Flags().StringVar(&d.GroupInput, "group-input", "", "workflow input that groups related runs (default: each run is its own group)")
	_ = cmd.MarkFlagRequired("worker")
	return cmd
}

func newDatasetExamplesCmd(workspace *string) *cobra.Command {
	return &cobra.Command{
		Use:   "examples <id>",
		Short: "List a dataset's examples and their current review",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			examples, err := eval.Examples(*workspace, args[0])
			if err != nil {
				return coded(ExitValidation, err)
			}
			out := cmd.OutOrStdout()
			for _, ex := range examples {
				review := "unreviewed"
				if ex.Review != nil {
					review = ex.Review.Decision
				}
				fmt.Fprintf(out, "%s  %-10s  group=%s  %s/%s  %s:%s  duplicates=%d\n",
					ex.ID, review, ex.Group, ex.ExecutionID, ex.Node, ex.Provider, ex.Model, len(ex.Duplicates))
			}
			return nil
		},
	}
}

func newDatasetReviewCmd(workspace *string) *cobra.Command {
	var reason, corrected string
	cmd := &cobra.Command{
		Use:   "review <id> <example-id> approve|reject|correct",
		Short: "Record a review decision for one example",
		Long: "Append a decision to the dataset's review history; earlier decisions and the\n" +
			"recorded run are never changed. reject and correct need --reason; correct also\n" +
			"needs --corrected, a file with the output the Worker should have produced.",
		Args: cobra.ExactArgs(3),
		RunE: func(cmd *cobra.Command, args []string) error {
			var content []byte
			if corrected != "" {
				var err error
				if content, err = os.ReadFile(corrected); err != nil {
					return coded(ExitValidation, fmt.Errorf("read --corrected: %w", err))
				}
			}
			r, err := eval.ReviewExample(*workspace, args[0], args[1], args[2], reason, content)
			if err != nil {
				return coded(ExitValidation, err)
			}
			fmt.Fprintf(cmd.OutOrStdout(), "%s %s\n", r.Decision, r.ExampleID)
			return nil
		},
	}
	cmd.Flags().StringVar(&reason, "reason", "", "why the example is rejected or corrected")
	cmd.Flags().StringVar(&corrected, "corrected", "", "file with the corrected output")
	return cmd
}

func newDatasetFreezeCmd(workspace *string) *cobra.Command {
	var ratios eval.SplitRatios
	cmd := &cobra.Command{
		Use:   "freeze <id>",
		Short: "Freeze approved and corrected examples into the next immutable version",
		Long: "Whole groups go to one split: the newest groups form test, the next newest\n" +
			"validation, and the rest train. Rejected and unreviewed examples are left out.",
		Args: cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			m, err := eval.FreezeDataset(*workspace, args[0], ratios)
			if err != nil {
				return coded(ExitValidation, err)
			}
			printDatasetVersion(cmd, m)
			return nil
		},
	}
	cmd.Flags().Float64Var(&ratios.Validation, "validation", 0, "share of groups for validation (0-1)")
	cmd.Flags().Float64Var(&ratios.Test, "test", 0, "share of groups for test (0-1)")
	return cmd
}

func newDatasetVersionsCmd(workspace *string) *cobra.Command {
	return &cobra.Command{
		Use:   "versions <id>",
		Short: "List a dataset's frozen versions",
		Args:  cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			versions, err := eval.DatasetVersions(*workspace, args[0])
			if err != nil {
				return coded(ExitValidation, err)
			}
			for _, m := range versions {
				printDatasetVersion(cmd, m)
			}
			return nil
		},
	}
}

func printDatasetVersion(cmd *cobra.Command, m eval.DatasetVersion) {
	counts := map[eval.Split]int{}
	for _, r := range m.Rows {
		counts[r.Split]++
	}
	fmt.Fprintf(cmd.OutOrStdout(), "%s@v%d  %s  train=%d validation=%d test=%d  excluded: rejected=%d unreviewed=%d  digest=%s\n",
		m.DatasetID, m.Version, m.CreatedAt.Format("2006-01-02 15:04"), counts[eval.SplitTrain], counts[eval.SplitValidation],
		counts[eval.SplitTest], m.Excluded.Rejected, m.Excluded.Unreviewed, m.Digest)
}

// parseDatasetVersion reads <id>@v<N>.
func parseDatasetVersion(s string) (string, int, error) {
	id, v, ok := strings.Cut(s, "@v")
	n, err := strconv.Atoi(v)
	if !ok || id == "" || err != nil || n < 1 {
		return "", 0, fmt.Errorf("--dataset %q must be <id>@v<N>, for example reviews@v1", s)
	}
	return id, n, nil
}
