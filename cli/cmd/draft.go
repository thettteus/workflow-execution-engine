package cmd

import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"

	"github.com/spf13/cobra"

	"github.com/thettteus/workflow-execution-engine/cli/internal/runner"
	"github.com/thettteus/workflow-execution-engine/core/author"
	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/model/providers"
	"github.com/thettteus/workflow-execution-engine/core/registry"
	"github.com/thettteus/workflow-execution-engine/core/serialize"
	"github.com/thettteus/workflow-execution-engine/core/settings"
)

type draftFlags struct {
	model, runModel, base, out, workspace string
	maxTokens                             int64
	maxCost                               float64
}

// newDraftCmd implements `wee draft` (REQ-AUTHOR-01..05, ADR 0024): a model
// drafts a workflow, or revises --base, into a new directory. Nothing runs, and
// existing files are never overwritten: accepting a draft is copying it.
func newDraftCmd() *cobra.Command {
	var f draftFlags
	cmd := &cobra.Command{
		Use:   "draft <description> --model provider:model -o <dir>",
		Short: "Draft or revise a workflow from a description, without running it",
		Long: "Draft asks a model for a workflow and its Workers, checks them like any\n" +
			"workflow file, and writes them to a new directory with the changes and\n" +
			"problems listed. It never runs the workflow, calls its tools, or approves\n" +
			"anything. Review the files, then run them with wee run. Exit code 3 means\n" +
			"the draft has problems.",
		Args: cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			return runDraft(cmd, args[0], f)
		},
	}
	fl := cmd.Flags()
	fl.StringVar(&f.model, "model", "", "model that drafts the workflow (provider:model), hosted or local")
	fl.StringVar(&f.runModel, "run-model", "", "model new AI steps should run on (provider:model)")
	fl.StringVar(&f.base, "base", "", "workflow.yaml to revise; its Workers are read from its directory")
	fl.StringVarP(&f.out, "output", "o", "", "new directory for the draft")
	fl.Int64Var(&f.maxTokens, "max-tokens", 30000, "authoring token budget")
	fl.Float64Var(&f.maxCost, "max-cost", 0, "authoring cost budget in USD (0 = tokens only)")
	fl.StringVar(&f.workspace, "workspace", workspaceDir, "workspace state directory (for provider connections)")
	return cmd
}

func runDraft(cmd *cobra.Command, description string, f draftFlags) error {
	m, err := parseModelFlag(f.model)
	if err != nil || m == nil {
		return coded(ExitValidation, errors.New("--model wants provider:model, the model that drafts the workflow"))
	}
	if f.out == "" {
		return coded(ExitValidation, errors.New("-o names a new directory for the draft"))
	}
	if entries, err := os.ReadDir(f.out); err == nil && len(entries) > 0 {
		return coded(ExitValidation, fmt.Errorf("%s is not empty; drafts never overwrite files", f.out))
	}
	set, _ := settings.New(f.workspace).Load()
	client, err := providers.Configured(providerConfig(set)).Get(m.Provider)
	if err != nil {
		return coded(ExitValidation, err)
	}
	req := author.Request{
		Description: description,
		Connection:  m.Provider,
		Model:       *m,
		Client:      client,
		Tools:       author.Builtin(),
		MaxTokens:   f.maxTokens,
		MaxCostUSD:  f.maxCost,
	}
	if req.ExecutionModel, err = parseModelFlag(f.runModel); err != nil {
		return coded(ExitValidation, err)
	}
	if f.base != "" {
		b, err := loadBundle(f.base)
		if err != nil {
			return coded(ExitValidation, err)
		}
		req.Base = &b
	}

	res, err := author.Draft(cmd.Context(), req)
	if err != nil {
		return err
	}
	out := cmd.OutOrStdout()
	p := res.Provenance
	fmt.Fprintf(out, "drafted with %s:%s in %d attempt(s), %d tokens, $%.4f\n", p.Provider, p.Model, p.Attempts, p.InputTokens+p.OutputTokens, p.CostUSD)
	if res.Reply != "" {
		fmt.Fprintln(out, res.Reply)
	}
	if res.Unchanged && len(res.Problems) == 0 {
		fmt.Fprintln(out, "nothing changed, so nothing was written")
		return nil
	}
	if res.Draft == nil {
		printProblems(cmd, res.Problems)
		return coded(ExitValidation, errors.New("no draft; nothing was written"))
	}
	if err := writeBundle(f.out, *res.Draft, p); err != nil {
		printProblems(cmd, res.Problems)
		return coded(ExitValidation, err)
	}
	fmt.Fprintf(out, "wrote %s\n", f.out)
	for _, c := range res.Changes {
		mark := " "
		if c.Concern != "" {
			mark = "!"
		}
		fmt.Fprintf(out, "%s %s %s", mark, c.Op, c.Target)
		if c.Detail != "" {
			fmt.Fprintf(out, ": %s", c.Detail)
		}
		fmt.Fprintln(out)
		for _, line := range c.Before {
			if !slices.Contains(c.After, line) {
				fmt.Fprintf(out, "    - %s\n", line)
			}
		}
		for _, line := range c.After {
			if !slices.Contains(c.Before, line) {
				fmt.Fprintf(out, "    + %s\n", line)
			}
		}
	}
	if len(res.Problems) > 0 {
		printProblems(cmd, res.Problems)
		return coded(ExitValidation, errors.New("the draft has problems; fix them before running it"))
	}
	fmt.Fprintf(out, "nothing ran. Review it, then: wee run %s\n", filepath.Join(f.out, "workflow.yaml"))
	return nil
}

func printProblems(cmd *cobra.Command, problems []string) {
	for _, p := range problems {
		fmt.Fprintf(cmd.OutOrStdout(), "problem: %s\n", p)
	}
}

// loadBundle reads a workflow file and the Workers its nodes use.
func loadBundle(path string) (author.Bundle, error) {
	wf, err := serialize.LoadWorkflow(path)
	if err != nil {
		return author.Bundle{}, err
	}
	reg := registry.New()
	if err := runner.LoadWorkers(path, reg); err != nil {
		return author.Bundle{}, err
	}
	b := author.Bundle{Workflow: *wf, Workers: []domain.Worker{}}
	seen := map[string]bool{}
	for _, n := range wf.Nodes {
		if n.Worker == "" || seen[n.Worker] {
			continue
		}
		seen[n.Worker] = true
		w, ok := reg.Lookup(n.Worker)
		if !ok {
			return author.Bundle{}, fmt.Errorf("node %s: worker %s is not in %s", n.ID, n.Worker, filepath.Dir(path))
		}
		b.Workers = append(b.Workers, w)
	}
	return b, nil
}

// writeBundle writes the files `wee run` reads, plus the provenance.
func writeBundle(dir string, b author.Bundle, p author.Provenance) error {
	for _, w := range b.Workers {
		// Worker ids come from the model and become file names.
		if w.ID == "" || w.ID != filepath.Base(w.ID) || w.ID[0] == '.' {
			return fmt.Errorf("worker id %q cannot be a file name; nothing was written", w.ID)
		}
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return err
	}
	write := func(name string, v any, marshal func(any) ([]byte, error)) error {
		data, err := marshal(v)
		if err != nil {
			return err
		}
		return os.WriteFile(filepath.Join(dir, name), data, 0o644)
	}
	if err := write("workflow.yaml", b.Workflow, serialize.MarshalYAML); err != nil {
		return err
	}
	for _, w := range b.Workers {
		if err := write(w.ID+".worker.yaml", w, serialize.MarshalYAML); err != nil {
			return err
		}
	}
	return write("authoring.json", p, serialize.MarshalJSON)
}
