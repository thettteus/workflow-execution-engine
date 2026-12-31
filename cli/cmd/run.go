package cmd

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/signal"
	"strings"
	"time"

	"github.com/spf13/cobra"

	"github.com/thettteus/workflow-execution-engine/cli/internal/render"
	"github.com/thettteus/workflow-execution-engine/cli/internal/runner"
	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/engine"
	"github.com/thettteus/workflow-execution-engine/core/model/providers"
	"github.com/thettteus/workflow-execution-engine/core/settings"
)

type runFlags struct {
	json                          bool
	cache                         string
	concurrency                   int
	resume                        string
	budget                        float64
	workspace                     string
	inputs                        map[string]string
	allowMutationsWithoutApproval bool
	model                         string
	keepStepModels                bool
}

// newRunCmd implements `wee run <workflow.yaml>` (REQ-CLI-01/03/04). It assembles
// the full engine, runs (or resumes) the workflow, streams events live to the
// terminal or as line-delimited JSON, and exits with the REQ-CLI-04 code.
//
// --input supplies values for a workflow's declared Inputs (REQ-INPUT-01,
// M1.14a) — the engine capability the original M1.9 gap was waiting on.
// Secrets still never go here: "${env:NAME}" (an OS environment variable) is
// the only door for anything that shouldn't be recorded in the audit trail.
func newRunCmd() *cobra.Command {
	var f runFlags
	cmd := &cobra.Command{
		Use:   "run <workflow.yaml>",
		Short: "Run (or resume) a workflow, streaming events live",
		Long: "Run assembles the engine from the workflow file and its sibling Workers,\n" +
			"executes the graph, and streams events as they happen. With --json it emits\n" +
			"line-delimited event JSON (the same stream the UI consumes). Exit codes:\n" +
			"0 success, 1 node failure, 2 budget exceeded, 3 validation error, 130 SIGINT.",
		Args: cobra.ExactArgs(1),
		RunE: func(cmd *cobra.Command, args []string) error {
			return runRun(cmd, args[0], f)
		},
	}
	fl := cmd.Flags()
	fl.BoolVar(&f.json, "json", false, "emit line-delimited event JSON instead of live status")
	fl.StringVar(&f.cache, "cache", "on", "cache mode: on | off | readonly")
	fl.IntVar(&f.concurrency, "concurrency", 0, "max nodes to run in parallel (0 = engine default)")
	fl.StringVar(&f.resume, "resume", "", "resume a prior execution by id instead of starting fresh")
	fl.Float64Var(&f.budget, "budget", 0, "override the workflow's max cost in USD (0 = use the workflow's); with --resume, raise the run's cost limit to it")
	fl.StringVar(&f.workspace, "workspace", workspaceDir, "workspace state directory")
	fl.StringToStringVarP(&f.inputs, "input", "i", nil, "workflow input KEY=VALUE (repeatable)")
	fl.BoolVar(&f.allowMutationsWithoutApproval, "allow-mutations-without-approval", false, "explicitly allow mutating tool calls without approval checkpoints")
	fl.StringVar(&f.model, "model", "", "use one model for all AI steps (provider:model). See wee models for local options")
	fl.BoolVar(&f.keepStepModels, "keep-step-models", false, "with --model: an AI step that names its own model keeps it")
	return cmd
}

func runRun(cmd *cobra.Command, path string, f runFlags) error {
	cacheMode, err := parseCacheMode(f.cache)
	if err != nil {
		return coded(ExitValidation, err)
	}

	named, err := parseModelFlag(f.model)
	if err != nil {
		return coded(ExitValidation, err)
	}
	var override *domain.RunModel
	if named != nil {
		override = &domain.RunModel{Provider: named.Provider, Model: named.Model, KeepStepModels: f.keepStepModels}
	} else if f.keepStepModels {
		return coded(ExitValidation, errors.New("--keep-step-models needs --model, the model of the other steps"))
	}
	set, _ := settings.New(f.workspace).Load()
	cfg := providerConfig(set)
	root := set.WorkspaceRoot
	if os.Getenv(runner.RootEnv) != "" {
		root = "" // what the person set for this command wins over Settings
	}
	load := func(m *domain.RunModel) (*runner.Assembly, error) {
		return runner.LoadWithModel(path, f.workspace, providers.Configured(cfg), m, root)
	}
	asm, err := load(override)
	if err == nil && f.resume != "" && override == nil {
		asm, err = withModelOf(asm, f.resume, load)
	}
	if err != nil {
		return coded(ExitValidation, err)
	}
	// Pre-flight validation: a malformed graph exits 3, never a mid-run crash.
	if err := validateWorkflowFile(asm.Workflow, path); err != nil {
		return coded(ExitValidation, err)
	}

	if f.resume == "" {
		if steps := engine.WithoutModel(asm.Workflow, asm.Workers()); len(steps) > 0 {
			return coded(ExitValidation, chooseModel(steps, providers.DiscoverLocal(cmd.Context())))
		}
		if err := providers.CheckLocalModels(cmd.Context(), cfg, asm.Workers()); err != nil {
			return coded(ExitValidation, err)
		}
		// A missing input is said by the engine, which looks at every input.
		if inputs, err := engine.ResolveWorkflowInputs(asm.Workflow.Inputs, f.inputs); err == nil {
			if err := runner.CheckSearchModels(cmd.Context(), asm.Workflow, inputs); err != nil {
				return coded(ExitValidation, err)
			}
		}
	}

	// SIGINT cancels the run; the engine finalizes as cancelled and we exit 130.
	ctx, stop := signal.NotifyContext(cmd.Context(), os.Interrupt)
	defer stop()

	var renderer render.Renderer
	if f.json {
		renderer = render.JSON(cmd.OutOrStdout())
	} else {
		renderer = render.Human(cmd.OutOrStdout())
	}

	fresh := f.resume == ""
	execID := f.resume
	if fresh {
		execID = runner.NewExecutionID(asm.Workflow.ID)
	} else if override == nil {
		if err := sameModels(asm, execID); err != nil {
			return coded(ExitValidation, err)
		}
	}
	if !fresh && f.budget > 0 {
		if err := asm.Scheduler.RaiseBudget(execID, domain.Budget{MaxCostUSD: f.budget}); err != nil {
			return coded(ExitValidation, err)
		}
	}

	opts := engine.RunOptions{
		ExecutionID:              execID,
		Concurrency:              f.concurrency,
		Budget:                   budgetFor(asm.Workflow, f.budget),
		Cache:                    cacheMode,
		DefinitionHashes:         asm.Registry.DefinitionHashes(*asm.Workflow),
		Workers:                  asm.Workers(),
		Inputs:                   f.inputs,
		AllowUnattendedMutations: f.allowMutationsWithoutApproval,
	}

	type outcome struct {
		res *engine.Result
		err error
	}
	done := make(chan outcome, 1)
	go func() {
		var res *engine.Result
		var err error
		if fresh {
			res, err = asm.Scheduler.Run(ctx, asm.Workflow, opts)
		} else {
			res, err = asm.Scheduler.Resume(ctx, execID, func(o *engine.RunOptions) { o.Cache = cacheMode })
		}
		done <- outcome{res, err}
	}()

	streamAndFinish := streamer(asm, execID, renderer)
	ticker := time.NewTicker(40 * time.Millisecond)
	defer ticker.Stop()
	for {
		select {
		case o := <-done:
			streamAndFinish(o.res, true)
			return exitForRun(o.res, o.err)
		case <-ticker.C:
			streamAndFinish(nil, false)
		}
	}
}

// streamer returns a function that drains any new events from the log into the
// renderer; when final is true it also calls Finish. Events are read from the
// log (the ordered, hash-chained source of truth), so the stream is exactly
// what an audit or the UI would see — never a second in-memory copy (PRIN-02).
func streamer(asm *runner.Assembly, execID string, r render.Renderer) func(res *engine.Result, final bool) {
	emitted := 0
	return func(res *engine.Result, final bool) {
		events, err := asm.Log.ReadAll(execID)
		if err == nil {
			for ; emitted < len(events); emitted++ {
				r.Event(events[emitted])
			}
		}
		if final {
			r.Finish(res)
		}
	}
}

// exitForRun maps an engine result to the process exit code REQ-CLI-04 defines.
func exitForRun(res *engine.Result, err error) error {
	switch {
	case errors.Is(err, engine.ErrBudgetExceeded):
		return coded(ExitBudget, err)
	case errors.Is(err, engine.ErrCancelled) || errors.Is(err, context.Canceled):
		return coded(ExitCancelled, err)
	case errors.Is(err, engine.ErrMissingInput), errors.Is(err, engine.ErrMissingModel):
		// Same class as a schema/graph validation failure: a malformed
		// invocation caught before any node dispatched, not a run outcome.
		return coded(ExitValidation, err)
	case err != nil:
		// Node failure or an unresolved graph — a generic run failure.
		return coded(ExitNodeFailure, err)
	default:
		return nil
	}
}

// parseCacheMode maps the --cache flag to an engine.CacheMode.
func parseCacheMode(s string) (engine.CacheMode, error) {
	switch s {
	case "on", "":
		return engine.CacheOn, nil
	case "off":
		return engine.CacheOff, nil
	case "readonly":
		return engine.CacheReadOnly, nil
	default:
		return "", fmt.Errorf("invalid --cache %q (want on, off, or readonly)", s)
	}
}

// budgetFor applies the optional --budget cost override to the workflow's budget.
func budgetFor(wf *domain.Workflow, overrideCostUSD float64) domain.Budget {
	b := wf.Budget
	if overrideCostUSD > 0 {
		b.MaxCostUSD = overrideCostUSD
	}
	return b
}

// parseModelFlag reads --model provider:model, splitting at the first colon so
// model ids that contain one (qwen3:4b) survive. Empty means no override.
func parseModelFlag(v string) (*domain.ModelConfig, error) {
	if v == "" {
		return nil, nil
	}
	provider, id, ok := strings.Cut(v, ":")
	provider, id = strings.TrimSpace(provider), strings.TrimSpace(id)
	if !ok || provider == "" || id == "" {
		return nil, fmt.Errorf("--model wants provider:model, for example local:qwen3:4b")
	}
	return &domain.ModelConfig{Provider: provider, Model: id}, nil
}

// chooseModel says how to choose the model that the steps do not name, with the
// models that are running now (ADR 0036).
func chooseModel(steps []string, servers []providers.LocalServer) error {
	var b strings.Builder
	fmt.Fprintf(&b, "%v: %s", engine.ErrMissingModel, strings.Join(steps, ", "))
	b.WriteString("\n\nAdd one of these to the command:\n")
	for _, server := range servers {
		for _, m := range server.Models {
			fmt.Fprintf(&b, "  --model %s:%s\n", server.ID, m)
		}
	}
	for _, hosted := range []struct{ id, env string }{{"openai", "OPENAI_API_KEY"}, {"anthropic", "ANTHROPIC_API_KEY"}} {
		state := "is not set"
		if os.Getenv(hosted.env) != "" {
			state = "is set"
		}
		fmt.Fprintf(&b, "  --model %s:<model>   (%s %s)\n", hosted.id, hosted.env, state)
	}
	b.WriteString("\nwee models lists the models of the servers on this computer.")
	return errors.New(b.String())
}

// withModelOf assembles the run execID again with the model that was chosen for
// it, when the workflow still has steps that name none.
func withModelOf(asm *runner.Assembly, execID string, load func(*domain.RunModel) (*runner.Assembly, error)) (*runner.Assembly, error) {
	var snap engine.Snapshot
	if err := asm.Log.ReadSnapshot(execID, &snap); err != nil {
		return asm, nil // the engine reports an unknown execution itself
	}
	for ref, w := range asm.Workers() {
		if pinned := snap.Workers[ref].Model; w.Model.Model == "" && pinned.Model != "" {
			return load(&domain.RunModel{Provider: pinned.Provider, Model: pinned.Model, KeepStepModels: true})
		}
	}
	return asm, nil
}

// sameModels refuses a resume without --model that would call different
// models than the execution pinned, so a resume never switches models
// silently (for example back from a --model override to a paid model). The
// CLI keeps no run parameters; the snapshot's pinned Workers are the record.
func sameModels(asm *runner.Assembly, execID string) error {
	var snap engine.Snapshot
	if err := asm.Log.ReadSnapshot(execID, &snap); err != nil {
		return nil // the engine reports an unknown execution itself
	}
	now := asm.Workers()
	for ref, pinned := range snap.Workers {
		w, ok := now[ref]
		if ok && (w.Model.Provider != pinned.Model.Provider || w.Model.Model != pinned.Model.Model) {
			return fmt.Errorf("execution %s ran %s on %s:%s, and its Worker now declares %s:%s; pass --model to choose, for example --model %s:%s",
				execID, ref, pinned.Model.Provider, pinned.Model.Model, w.Model.Provider, w.Model.Model, pinned.Model.Provider, pinned.Model.Model)
		}
	}
	return nil
}
