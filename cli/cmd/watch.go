package cmd

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"

	"github.com/spf13/cobra"
)

type watchClientFlags struct{ baseURL string }

// newWatchCmd implements the client side of the service-backed watcher. The
// polling loop stays in `wee serve`; this command creates, inspects, checks,
// pauses, resumes, and removes the same durable watches.
func newWatchCmd() *cobra.Command {
	var f watchClientFlags
	cmd := &cobra.Command{Use: "watch", Short: "Manage GitHub watches through wee serve"}
	cmd.PersistentFlags().StringVar(&f.baseURL, "server", "http://127.0.0.1:7676", "wee serve base URL")
	cmd.AddCommand(newWatchListCmd(&f), newWatchCreateCmd(&f), newWatchCheckCmd(&f), newWatchPauseCmd(&f, false), newWatchPauseCmd(&f, true), newWatchDeleteCmd(&f))
	return cmd
}

func newWatchListCmd(f *watchClientFlags) *cobra.Command {
	return &cobra.Command{Use: "list", Short: "List configured watches", Args: cobra.NoArgs, RunE: func(cmd *cobra.Command, _ []string) error {
		return watchRequest(cmd, f, http.MethodGet, "/api/watches", nil)
	}}
}

func newWatchCreateCmd(f *watchClientFlags) *cobra.Command {
	var event, repo, branch, workflow, input, connection string
	var daily, exploration float64
	var skipDraft, skipBots, skipDocs bool
	var maxDiff int
	cmd := &cobra.Command{Use: "create", Short: "Create a watch on a repository", Args: cobra.NoArgs, RunE: func(cmd *cobra.Command, _ []string) error {
		if repo == "" || workflow == "" || input == "" {
			return coded(ExitValidation, errors.New("--repo, --workflow, and --input are required"))
		}
		body := map[string]any{"repo": repo, "event": event, "branch": branch, "workflow": workflow, "input": input,
			"connection": connection, "dailyBudgetUsd": daily, "skipDraft": skipDraft, "skipBots": skipBots,
			"skipDocsOnly": skipDocs, "maxDiffLines": maxDiff, "explorationFraction": exploration}
		return watchRequest(cmd, f, http.MethodPost, "/api/watches", body)
	}}
	cmd.Flags().StringVar(&repo, "repo", "", "GitHub repository as owner/name")
	cmd.Flags().StringVar(&event, "event", "merge", "event kind: merge, pull_request, issue, or workflow_failure")
	cmd.Flags().StringVar(&branch, "branch", "", "watched branch; required for merge")
	cmd.Flags().StringVar(&workflow, "workflow", "", "saved workflow library id")
	cmd.Flags().StringVar(&input, "input", "", "workflow input receiving the event URL")
	cmd.Flags().StringVar(&connection, "connection", "", "read-only change-source connection id")
	cmd.Flags().Float64Var(&daily, "daily-budget", 0, "daily spend cap in USD")
	cmd.Flags().BoolVar(&skipDraft, "skip-draft", false, "skip draft pull requests")
	cmd.Flags().BoolVar(&skipBots, "skip-bots", false, "skip events from bots")
	cmd.Flags().BoolVar(&skipDocs, "skip-docs-only", false, "skip pull requests changing documentation only")
	cmd.Flags().IntVar(&maxDiff, "max-diff-lines", 0, "skip pull requests over this additions+deletions limit")
	cmd.Flags().Float64Var(&exploration, "exploration", 0, "fraction of skipped events to run anyway (0..1)")
	return cmd
}

func newWatchCheckCmd(f *watchClientFlags) *cobra.Command {
	return &cobra.Command{Use: "check <id>", Short: "Poll a watch now", Args: cobra.ExactArgs(1), RunE: func(cmd *cobra.Command, args []string) error {
		return watchRequest(cmd, f, http.MethodPost, "/api/watches/"+args[0]+"/check", nil)
	}}
}

func newWatchPauseCmd(f *watchClientFlags, paused bool) *cobra.Command {
	name, short := "resume", "Resume a paused watch"
	if paused {
		name, short = "pause", "Pause a watch"
	}
	return &cobra.Command{Use: name + " <id>", Short: short, Args: cobra.ExactArgs(1), RunE: func(cmd *cobra.Command, args []string) error {
		return watchRequest(cmd, f, http.MethodPatch, "/api/watches/"+args[0], map[string]any{"paused": paused})
	}}
}

func newWatchDeleteCmd(f *watchClientFlags) *cobra.Command {
	return &cobra.Command{Use: "delete <id>", Short: "Delete a watch", Args: cobra.ExactArgs(1), RunE: func(cmd *cobra.Command, args []string) error {
		return watchRequest(cmd, f, http.MethodDelete, "/api/watches/"+args[0], nil)
	}}
}

func watchRequest(cmd *cobra.Command, f *watchClientFlags, method, path string, body any) error {
	var reader io.Reader
	if body != nil {
		data, err := json.Marshal(body)
		if err != nil {
			return err
		}
		reader = bytes.NewReader(data)
	}
	req, err := http.NewRequestWithContext(cmd.Context(), method, strings.TrimRight(f.baseURL, "/")+path, reader)
	if err != nil {
		return coded(ExitValidation, err)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return coded(ExitValidation, fmt.Errorf("wee serve: %w", err))
	}
	defer resp.Body.Close()
	data, _ := io.ReadAll(resp.Body)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return coded(ExitValidation, fmt.Errorf("wee serve returned %s: %s", resp.Status, strings.TrimSpace(string(data))))
	}
	if len(data) > 0 {
		var pretty bytes.Buffer
		if err := json.Indent(&pretty, data, "", "  "); err == nil {
			fmt.Fprintln(cmd.OutOrStdout(), pretty.String())
		} else {
			fmt.Fprintln(cmd.OutOrStdout(), string(data))
		}
	}
	return nil
}
