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
				fmt.Fprintln(out, "No local model servers found. Start Ollama, MLX, llama.cpp, or LM Studio and try again.")
				return nil
			}
			for _, server := range servers {
				fmt.Fprintf(out, "%s (%s)\n", server.Label, server.BaseURL)
				if len(server.Models) == 0 {
					fmt.Fprintln(out, "  No models listed. Load a model and try again.")
				}
				for _, model := range server.Models {
					fmt.Fprintf(out, "  %s:%s\n", server.ID, model)
				}
			}
			fmt.Fprintln(out, "\nUse a listed value with wee run <workflow.yaml> --model <provider:model>.")
			return nil
		},
	}
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "print server and model details as JSON")
	return cmd
}
