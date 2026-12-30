package server

import (
	"encoding/csv"
	"encoding/json"
	"errors"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"

	"github.com/thettteus/workflow-execution-engine/core/engine"
	"github.com/thettteus/workflow-execution-engine/core/serialize"
)

type commandResponse struct {
	Command string `json:"command"`
}

// handlePrepareCommand returns the `wee run` command equal to a run request,
// without starting anything (REQ-UI-29).
func (s *Server) handlePrepareCommand(w http.ResponseWriter, r *http.Request) {
	var req runRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Workflow == "" {
		http.Error(w, "a workflow is required", http.StatusBadRequest)
		return
	}
	wf, err := serialize.LoadWorkflow(filepath.Join(s.dir, req.Workflow))
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	s.writeCommand(w, runParams{
		Workflow:                      req.Workflow,
		Inputs:                        req.Inputs,
		Cache:                         string(s.effectiveCache(req.Cache)),
		BudgetUSD:                     s.effectiveBudget(wf, req.BudgetUsd).MaxCostUSD,
		AllowMutationsWithoutApproval: req.AllowMutationsWithoutApproval,
		Model:                         tidy(req.Model),
	})
}

// handleExecutionCommand returns the `wee run` command that repeats a recorded
// run's inputs, cost limit, cache mode and model on the saved workflow.
func (s *Server) handleExecutionCommand(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if !safeID.MatchString(id) {
		http.Error(w, "unknown execution", http.StatusNotFound)
		return
	}
	rp, err := s.readRunParams(id)
	if errors.Is(err, os.ErrNotExist) {
		http.Error(w, "this run was not started from the app, so its settings were not recorded", http.StatusNotFound)
		return
	}
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	s.writeCommand(w, rp)
}

func (s *Server) writeCommand(w http.ResponseWriter, rp runParams) {
	path := filepath.Join(s.dir, rp.Workflow)
	writeJSON(w, http.StatusOK, commandResponse{Command: runCommand(path, s.workspace, rp)})
}

func runCommand(path, workspace string, rp runParams) string {
	args := []string{"wee", "run", path, "--workspace", workspace}
	names := make([]string, 0, len(rp.Inputs))
	for name := range rp.Inputs {
		names = append(names, name)
	}
	sort.Strings(names)
	for _, name := range names {
		args = append(args, "--input", inputFlag(name, rp.Inputs[name]))
	}
	if rp.Model != nil {
		args = append(args, "--model", rp.Model.Provider+":"+rp.Model.Model)
		if rp.Model.KeepStepModels {
			args = append(args, "--keep-step-models")
		}
	}
	if rp.BudgetUSD > 0 {
		args = append(args, "--budget", strconv.FormatFloat(rp.BudgetUSD, 'f', -1, 64))
	}
	if rp.Cache != "" && rp.Cache != string(engine.CacheOn) {
		args = append(args, "--cache", rp.Cache)
	}
	if rp.AllowMutationsWithoutApproval {
		args = append(args, "--allow-mutations-without-approval")
	}
	for i, arg := range args {
		args[i] = shellQuote(arg)
	}
	return strings.Join(args, " ")
}

// inputFlag writes one KEY=VALUE for --input. The flag reads a value that has
// another "=" as CSV, so that one is written as a CSV field.
// shortcut: the flag strips a double quote that ends a value with no other
// "="; replace the flag's parser if such an input ever matters.
func inputFlag(name, value string) string {
	pair := name + "=" + value
	if !strings.Contains(value, "=") {
		return pair
	}
	var out strings.Builder
	w := csv.NewWriter(&out)
	_ = w.Write([]string{pair}) // a strings.Builder never fails
	w.Flush()
	return strings.TrimSuffix(out.String(), "\n")
}

var shellSafe = regexp.MustCompile(`^[A-Za-z0-9_@%+=:,./-]+$`)

// shellQuote quotes arg for a POSIX shell, only when it needs it.
func shellQuote(arg string) string {
	if shellSafe.MatchString(arg) {
		return arg
	}
	return "'" + strings.ReplaceAll(arg, "'", `'\''`) + "'"
}
