package cmd

import (
	"encoding/json"
	"fmt"

	"github.com/spf13/cobra"
	"github.com/thettteus/workflow-execution-engine/core/model/providers"
)

// newModelsCmd discovers local runtimes and prints values accepted by run --model.
func newModelsCmd() *cobra.Command {
	var jsonOutput bool
	cmd := &cobra.Command{
		Use:   "models",
		Short: "Find installed models on running local model servers",
		Args:  cobra.NoArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			servers := providers.DiscoverLocal(cmd.Context())
			out := cmd.OutOrStdout()
			if jsonOutput {
				return json.NewEncoder(out).Encode(servers)
			}
			if len(servers) == 0 {
				fmt.Fprintln(out, "No local model servers found. Start Ollama, MLX, oMLX, llama.cpp, or LM Studio and try again.")
				return nil
			}
			for _, server := range servers {
				fmt.Fprintf(out, "%s (%s)\n", server.Label, server.BaseURL)
				if len(server.Models)+len(server.Embeddings)+len(server.Rerankers) == 0 {
					fmt.Fprintln(out, "  No models listed. Load a model and try again.")
				}
				for _, kind := range []struct {
					name   string
					models []string
				}{{"AI steps", server.Models}, {"embedding, for a search by meaning", server.Embeddings}, {"reranker, for the order of a search", server.Rerankers}} {
					if len(kind.models) > 0 {
						fmt.Fprintf(out, "  %s\n", kind.name)
					}
					for _, model := range kind.models {
						fmt.Fprintf(out, "    %s:%s\n", server.ID, model)
					}
				}
			}
			fmt.Fprintln(out, "\nChoose one for the AI steps of a run:\n"+
				"  wee run <workflow.yaml> --model <provider:model>\n"+
				"A search takes its two in its own fields, or in the inputs of the workflow.\n"+
				"The groups come from the server, or from the names. Any model can go in any place.")
			return nil
		},
	}
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "print server and model details as JSON")
	return cmd
}
