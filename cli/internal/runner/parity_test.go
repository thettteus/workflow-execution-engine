package runner

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/thettteus/workflow-execution-engine/core/canonical"
	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/engine"
	"github.com/thettteus/workflow-execution-engine/core/eventlog"
	"github.com/thettteus/workflow-execution-engine/core/model"
	"github.com/thettteus/workflow-execution-engine/core/serialize"
	"github.com/thettteus/workflow-execution-engine/sdk"
)

type parityProvider struct{}

func (parityProvider) Complete(_ context.Context, _ []model.Message, _ model.Params) (model.Response, error) {
	return model.Response{Content: `{"label":"bug"}`, InputTokens: 5, OutputTokens: 3}, nil
}

func parityWorker(id string) domain.Worker {
	// Lists left nil, as Go code usually leaves them; a Worker file spells them [].
	return domain.Worker{
		ID:        id,
		Version:   "1.0.0",
		Objective: "Label the input.",
		Contract: domain.Contract{
			Goal:       "Return one label.",
			MaxRetries: 1,
			OutputSchema: map[string]any{
				"type":     "object",
				"required": []any{"label"},
				"properties": map[string]any{
					"label": map[string]any{"type": "string"},
				},
			},
		},
		Model: domain.ModelConfig{Provider: "fixture", Model: "parity"},
	}
}

// REQ-SDK-12: a workflow built with the SDK and the same workflow written as
// YAML and loaded the way `wee run` loads it are one graph with one result.
func TestSDKAndCLIRunTheSameWorkflow(t *testing.T) {
	ctx := context.Background()
	classify, review := parityWorker("classify"), parityWorker("review")
	wf, err := sdk.New("parity", "1.0.0").
		Budget(domain.Budget{MaxTokens: 100}).
		AIStep("classify", classify).
		AIStep("review", review).
		Build()
	if err != nil {
		t.Fatal(err)
	}
	providers := model.NewRegistry()
	providers.Register("fixture", parityProvider{})

	sdkWorkspace := t.TempDir()
	execution, err := wf.Run(ctx, sdk.RunOptions{Workspace: sdkWorkspace, Providers: providers})
	if err != nil {
		t.Fatal(err)
	}
	sdkResult, err := execution.Wait()
	if err != nil {
		t.Fatal(err)
	}

	dir := t.TempDir()
	for name, v := range map[string]any{
		"workflow.yaml":        wf.Definition(),
		"classify.worker.yaml": classify,
		"review.worker.yaml":   review,
	} {
		data, err := serialize.MarshalYAML(v)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(dir, name), data, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	asm, err := LoadWith(filepath.Join(dir, "workflow.yaml"), t.TempDir(), providers)
	if err != nil {
		t.Fatal(err)
	}
	cliResult, err := asm.Scheduler.Run(ctx, asm.Workflow, engine.RunOptions{
		ExecutionID:      NewExecutionID(asm.Workflow.ID),
		Budget:           asm.Workflow.Budget,
		DefinitionHashes: asm.Registry.DefinitionHashes(*asm.Workflow),
		Workers:          asm.Workers(),
	})
	if err != nil {
		t.Fatal(err)
	}

	sdkHash, _ := canonical.Hash(wf.Definition())
	cliHash, _ := canonical.Hash(*asm.Workflow)
	if sdkHash != cliHash {
		t.Errorf("workflow hash: SDK %s, CLI %s", sdkHash, cliHash)
	}
	var sdkSnap, cliSnap engine.Snapshot
	if err := eventlog.New(sdkWorkspace).ReadSnapshot(execution.ID, &sdkSnap); err != nil {
		t.Fatal(err)
	}
	if err := asm.Log.ReadSnapshot(cliResult.ExecutionID, &cliSnap); err != nil {
		t.Fatal(err)
	}
	for ref, want := range sdkSnap.DefinitionHashes {
		if got := cliSnap.DefinitionHashes[ref]; got != want {
			t.Errorf("%s definition hash: SDK %s, CLI %s", ref, want, got)
		}
	}
	if len(sdkSnap.DefinitionHashes) != 2 || len(cliSnap.DefinitionHashes) != 2 {
		t.Errorf("pinned definitions: SDK %v, CLI %v; want two each", sdkSnap.DefinitionHashes, cliSnap.DefinitionHashes)
	}
	if sdkResult.State != cliResult.State {
		t.Errorf("state: SDK %s, CLI %s", sdkResult.State, cliResult.State)
	}
	for id, want := range sdkResult.Nodes {
		if got := cliResult.Nodes[id]; got.State != want.State || got.Hash != want.Hash {
			t.Errorf("node %s: SDK %s %s, CLI %s %s", id, want.State, want.Hash, got.State, got.Hash)
		}
	}
}
