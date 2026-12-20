package cmd

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/signal"
	"path/filepath"
	"sort"
	"text/tabwriter"

	"github.com/spf13/cobra"

	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/eval"
	"github.com/thettteus/workflow-execution-engine/core/model/providers"
	"github.com/thettteus/workflow-execution-engine/core/settings"
)

type evalFlags struct {
	reference     string
	executions    []string
	candidates    []string
	agree         []string
	maxCost       float64
	minPass       float64
	minAgree      float64
	json          bool
	workspace     string
	annotations   string
	labeledReport string
	rubricVersion string
	dataset       string
	split         string
}

// newEvalCmd implements `wee eval <worker@version>` (REQ-ROUTE-09): a thin
// caller of core/eval that runs a Worker's recorded inputs on candidate models
// and prints the scorecard. It exits 2 when the spend cap left cases unrun and
// 130 on Ctrl+C, after keeping and printing the partial report.
func newEvalCmd() *cobra.Command {
	var f evalFlags
	cmd := &cobra.Command{
		Use:   "eval <worker@version>",
		Short: "Run an AI step's recorded inputs on other models and compare",
		Long: "Eval finds every recorded run of the AI step, rebuilds the input it saw,\n" +
			"and runs it on each candidate model with the step otherwise unchanged. It\n" +
			"reports Contract pass rate, agreement with the recorded output on the\n" +
			"--agree fields (with a 95% interval), cost, and latency, keeps the report\n" +
			"in the workspace, and proposes a model without changing anything.\n" +
			"Exit codes: 0 done, 2 stopped at --max-cost, 3 invalid arguments, 130 SIGINT.",
		Args: cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			return runEval(cmd, args[0], f)
		},
	}
	fl := cmd.Flags()
	fl.StringArrayVar(&f.candidates, "candidate", nil, "a model to try, as provider:model (repeatable)")
	fl.StringVar(&f.reference, "reference", "", "compare only with runs this model answered, as provider:model (needed when runs used more than one)")
	fl.StringArrayVar(&f.executions, "execution", nil, "evaluate only this recorded execution, by id (repeatable)")
	fl.StringSliceVar(&f.agree, "agree", nil, "output field to compare with the recorded output, such as verdict (repeatable)")
	fl.Float64Var(&f.maxCost, "max-cost", eval.DefaultMaxCostUSD, "stop starting calls once spend reaches this many USD")
	fl.Float64Var(&f.minPass, "min-pass", eval.DefaultMinPassRate, "Contract pass rate a proposed model must reach (0-1)")
	fl.Float64Var(&f.minAgree, "min-agree", eval.DefaultMinAgreement, "agreement a proposed model must show with 95% confidence (0-1)")
	fl.BoolVar(&f.json, "json", false, "print the report as JSON")
	fl.StringVar(&f.workspace, "workspace", workspaceDir, "workspace state directory")
	fl.StringVar(&f.annotations, "annotations", "", "JSON file of independent Evaluations annotations")
	fl.StringVar(&f.labeledReport, "labeled-report", "", "write an Evaluations-compatible labeled report to this path")
	fl.StringVar(&f.rubricVersion, "rubric-version", "", "version of the independent annotation rubric")
	fl.StringVar(&f.dataset, "dataset", "", "evaluate only one split of a frozen dataset version, as <id>@v<N>")
	fl.StringVar(&f.split, "split", "", "split of --dataset to evaluate: train, validation, or test")
	cmd.AddCommand(newEvalAnnotateCmd())
	return cmd
}

func runEval(cmd *cobra.Command, worker string, f evalFlags) error {
	if f.labeledReport != "" && (f.annotations == "" || f.rubricVersion == "") {
		return coded(ExitValidation, errors.New("--labeled-report requires --annotations and --rubric-version"))
	}
	if f.labeledReport == "" && (f.annotations != "" || f.rubricVersion != "") {
		return coded(ExitValidation, errors.New("--annotations and --rubric-version require --labeled-report"))
	}
	var dataset *eval.DatasetSplit
	if f.dataset != "" || f.split != "" {
		id, version, err := parseDatasetVersion(f.dataset)
		if err != nil {
			return coded(ExitValidation, err)
		}
		dataset = &eval.DatasetSplit{ID: id, Version: version, Split: eval.Split(f.split)}
	}
	var cands []domain.ModelConfig
	for _, c := range f.candidates {
		m, err := parseModelFlag(c)
		if err != nil {
			return coded(ExitValidation, fmt.Errorf("--candidate wants provider:model, for example openai:gpt-4o-mini"))
		}
		cands = append(cands, *m)
	}
	set, _ := settings.New(f.workspace).Load()
	cfg := providerConfig(set)
	asWorkers := map[string]domain.Worker{}
	for i, c := range cands {
		asWorkers[fmt.Sprint(i)] = domain.Worker{Model: c}
	}
	if err := providers.CheckLocalModels(cmd.Context(), cfg, asWorkers); err != nil {
		return coded(ExitValidation, err)
	}

	// Ctrl+C stops starting calls; the partial report is still kept and shown.
	ctx, stop := signal.NotifyContext(cmd.Context(), os.Interrupt)
	defer stop()
	rep, err := eval.Run(ctx, f.workspace, providers.Configured(cfg), eval.Options{
		Worker: worker, Reference: f.reference, Executions: f.executions, Candidates: cands, Agree: f.agree,
		MaxCostUSD: f.maxCost, MinPassRate: f.minPass, MinAgreement: f.minAgree, Dataset: dataset,
	})
	if errors.Is(err, eval.ErrMixedReferences) {
		return coded(ExitValidation, fmt.Errorf("%w; choose one with --reference", err))
	}
	if err != nil && !(rep != nil && errors.Is(err, context.Canceled)) {
		return coded(ExitValidation, err)
	}

	out := cmd.OutOrStdout()
	if f.json {
		b, _ := json.MarshalIndent(rep, "", "  ")
		fmt.Fprintln(out, string(b))
	} else {
		printReport(cmd, f.workspace, rep)
	}
	if f.labeledReport != "" {
		data, readErr := os.ReadFile(f.annotations)
		if readErr != nil {
			return coded(ExitValidation, fmt.Errorf("read --annotations: %w", readErr))
		}
		var annotations []eval.LabeledAnnotation
		if err := json.Unmarshal(data, &annotations); err != nil {
			return coded(ExitValidation, fmt.Errorf("decode --annotations: %w", err))
		}
		opts := eval.LabeledReportOptions{RubricVersion: f.rubricVersion, Annotations: annotations}
		if rep.Dataset != nil {
			m, err := eval.LoadDatasetVersion(f.workspace, rep.Dataset.ID, rep.Dataset.Version)
			if err != nil {
				return coded(ExitValidation, err)
			}
			opts.Dataset = m.Labeled()
		}
		var buf bytes.Buffer
		if err := eval.ExportLabeledReport(&buf, rep, opts); err != nil {
			return coded(ExitValidation, err)
		}
		if err := os.WriteFile(f.labeledReport, buf.Bytes(), 0o644); err != nil {
			return coded(ExitValidation, fmt.Errorf("write --labeled-report: %w", err))
		}
		fmt.Fprintf(cmd.ErrOrStderr(), "labeled report: %s\n", f.labeledReport)
	}
	if rep.Cancelled {
		return coded(ExitCancelled, fmt.Errorf("cancelled with %d calls not run", rep.NotRun))
	}
	if rep.Partial {
		return coded(ExitBudget, fmt.Errorf("stopped at --max-cost %.2f with %d calls not started", rep.MaxCostUSD, rep.NotRun))
	}
	return nil
}

func printReport(cmd *cobra.Command, workspace string, rep *eval.Report) {
	out := cmd.OutOrStdout()
	fmt.Fprintf(out, "%s: %d cases compared with %s, US$ %.4f spent of US$ %.2f\n", rep.Worker, rep.Cases, rep.Reference, rep.SpentUSD, rep.MaxCostUSD)
	if d := rep.Dataset; d != nil {
		fmt.Fprintf(out, "  measured on %s@v%d %s split (digest %s)\n", d.ID, d.Version, d.Split, d.Digest)
	}
	if len(rep.Skipped) > 0 {
		reasons := map[string]int{}
		for _, s := range rep.Skipped {
			reasons[s.Reason]++
		}
		keys := make([]string, 0, len(reasons))
		for r := range reasons {
			keys = append(keys, r)
		}
		sort.Strings(keys)
		for _, r := range keys {
			fmt.Fprintf(out, "  skipped %d: %s\n", reasons[r], r)
		}
	}
	fmt.Fprintln(out)
	tw := tabwriter.NewWriter(out, 0, 4, 2, ' ', 0)
	fmt.Fprintf(tw, "candidate\tcases\tcontract\tagreement (95%% interval)\tcases for %.0f%%\tmean cost\tmean latency\terrors\n", rep.MinAgreement*100)
	for _, s := range rep.Scores {
		needed := fmt.Sprint(s.CasesNeeded)
		switch {
		case s.N == 0:
			needed = "no cases"
		case s.CasesNeeded == 0:
			needed = "enough"
		case s.CasesNeeded == -1:
			needed = "rate too low"
		}
		fmt.Fprintf(tw, "%s:%s\t%d\t%.0f%%\t%.0f%% (%.0f%%–%.0f%%)\t%s\tUS$ %.4f\t%.1fs\t%d\n",
			s.Provider, s.Model, s.N, s.PassRate*100, s.Agreement*100, s.AgreementLow*100, s.AgreementHigh*100,
			needed, s.MeanCostUSD, s.MeanLatencyMs/1000, s.Errors)
	}
	_ = tw.Flush()
	fmt.Fprintln(out)
	fmt.Fprintln(out, rep.Recommendation)
	fmt.Fprintf(out, "report: %s\n", filepath.Join(eval.Dir(workspace), rep.ID+".json"))
}
