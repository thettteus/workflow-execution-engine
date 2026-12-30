// Package eval answers "what would another model have produced?" over recorded
// runs (REQ-ROUTE-04..07). It rebuilds a Worker's recorded inputs from the
// artifact store, runs them on candidate models with the Worker otherwise
// unchanged, and scores each candidate against the recorded output. It never
// writes to an execution, the node cache, or a Worker definition, and its
// recommendation applies nothing.
package eval

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io/fs"
	"maps"
	"math"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"sort"
	"strings"
	"time"

	"github.com/thettteus/workflow-execution-engine/core/canonical"
	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/engine"
	"github.com/thettteus/workflow-execution-engine/core/eventlog"
	"github.com/thettteus/workflow-execution-engine/core/model"
	"github.com/thettteus/workflow-execution-engine/core/policy"
	"github.com/thettteus/workflow-execution-engine/core/registry"
	"github.com/thettteus/workflow-execution-engine/core/store"
)

// Defaults when the caller leaves a field at zero.
const (
	DefaultMaxCostUSD   = 0.50 // REQ-ROUTE-06
	DefaultMinPassRate  = 0.90
	DefaultMinAgreement = 0.80
)

// maxTransientRetries bounds retries on a flaky provider, as a run's
// maxRetriesPerNode does.
const maxTransientRetries = 2

// Row statuses.
const (
	StatusPassed            = "passed"
	StatusContractViolation = "contract_violation"
	StatusError             = "error"
)

// Options say what to evaluate and how far to go.
type Options struct {
	// Worker is the Worker version as runs recorded it, "id@version".
	Worker string
	// Reference, as provider:model, keeps only the invocations that model
	// answered. It is required when they come from more than one model, so a
	// scorecard never mixes references.
	Reference string
	// Executions, when set, keeps only the invocations recorded in these
	// executions. Each must hold a finished invocation of Worker.
	Executions []string
	// Candidates are the models to try. Each keeps the Worker's own model
	// parameters (temperature, max tokens), as a run-level model does.
	Candidates []domain.ModelConfig
	// Agree names the JSON paths compared with the recorded output, such as
	// "verdict". Dots separate keys; numeric segments index arrays.
	Agree []string
	// MaxCostUSD stops dispatching once spend reaches it. A call already
	// started finishes, so spend can pass the cap by at most one call.
	MaxCostUSD float64
	// MinPassRate is the Contract pass rate the recommended candidate must
	// reach. MinAgreement is the agreement it must show with 95% confidence:
	// the lower end of its interval must reach it, so a small sample cannot
	// carry a recommendation.
	MinPassRate, MinAgreement float64
	// Dataset, when set, keeps only the invocations behind one split of a
	// frozen dataset version (REQ-DATA-08). Run fills in its Digest.
	Dataset *DatasetSplit
	// Progress, when set, is called after each call finishes, from the
	// goroutine running Run.
	Progress func(Progress)
}

// DatasetSplit names the frozen data an evaluation was measured on.
type DatasetSplit struct {
	ID      string `json:"id"`
	Version int    `json:"version"`
	Digest  string `json:"digest"`
	Split   Split  `json:"split"`
}

// Progress reports how far an evaluation got: Done of Total (case, candidate)
// calls, the spend so far, and the row the last call produced.
type Progress struct {
	Done, Total int
	SpentUSD    float64
	Row         Row
}

// Report is a persisted evaluation (REQ-ROUTE-05).
type Report struct {
	ID         string   `json:"id"`
	Worker     string   `json:"worker"`
	CreatedAt  string   `json:"createdAt"`
	Agree      []string `json:"agree"`
	MaxCostUSD float64  `json:"maxCostUsd"`
	SpentUSD   float64  `json:"spentUsd"`
	// Reference is the model whose recorded outputs every case compares with.
	Reference string `json:"reference"`
	// ReferenceCostUSD is the spend already incurred by the recorded reference
	// answers for the cases in this report. It is evidence, not part of the
	// candidate spend cap.
	ReferenceCostUSD float64 `json:"referenceCostUsd,omitempty"`
	// Executions is the execution filter the cases were chosen with, if any.
	Executions []string `json:"executions,omitempty"`
	// Dataset names the frozen split the cases came from, when one was given.
	Dataset *DatasetSplit `json:"dataset,omitempty"`
	// MinPassRate and MinAgreement are the thresholds the recommendation used.
	MinPassRate  float64 `json:"minPassRate"`
	MinAgreement float64 `json:"minAgreement"`
	// Cases is how many distinct recorded inputs were found to evaluate.
	Cases int `json:"cases"`
	// Partial is set when the spend cap or a cancellation stopped dispatch;
	// NotRun counts the (case, candidate) pairs left out. Cancelled says it was
	// a cancellation; the spend of a call cut short is not known.
	Partial   bool    `json:"partial"`
	Cancelled bool    `json:"cancelled,omitempty"`
	NotRun    int     `json:"notRun,omitempty"`
	Skipped   []Skip  `json:"skipped,omitempty"`
	Scores    []Score `json:"scores"`
	Rows      []Row   `json:"rows"`
	// Recommendation is a proposal for a person to act on (REQ-ROUTE-07).
	Recommendation string `json:"recommendation"`
}

// Skip is a recorded invocation left out, and why.
type Skip struct {
	ExecutionID string `json:"executionId"`
	Node        string `json:"node"`
	Reason      string `json:"reason"`
}

// Score is one candidate's scorecard line.
type Score struct {
	Provider string `json:"provider"`
	Model    string `json:"model"`
	// N counts cases that reached a Contract decision; Errors counts the ones
	// that failed for another reason, such as an unreachable provider.
	N        int     `json:"n"`
	Errors   int     `json:"errors,omitempty"`
	PassRate float64 `json:"passRate"`
	// Agreement is the share of the N cases whose output matched the recorded
	// output on every Agree path; an output that failed the Contract does not
	// match. AgreementLow and AgreementHigh are its 95% Wilson interval.
	Agreement     float64 `json:"agreement"`
	AgreementLow  float64 `json:"agreementLow"`
	AgreementHigh float64 `json:"agreementHigh"`
	MeanCostUSD   float64 `json:"meanCostUsd"`
	MeanLatencyMs float64 `json:"meanLatencyMs"`
	Tokens        int64   `json:"tokens"`
	// CasesNeeded is how many cases at the observed agreement would put the
	// interval's lower end at MinAgreement: 0 when these cases already do, -1
	// when the observed agreement is not above it, so no number of cases would.
	CasesNeeded int `json:"casesNeeded"`
}

// Row is one (case, candidate) result.
type Row struct {
	ExecutionID string `json:"executionId"`
	Node        string `json:"node"`
	// Reference names the model that produced the recorded output, and
	// ReferenceHash that output in the artifact store.
	Reference     string `json:"reference"`
	ReferenceHash string `json:"referenceHash"`
	Provider      string `json:"provider"`
	Model         string `json:"model"`
	Status        string `json:"status"`
	Error         string `json:"error,omitempty"`
	OutputHash    string `json:"outputHash,omitempty"`
	// ReferenceValues and Values hold each Agree path's value in the
	// recorded and the candidate output, in Agree order (null when absent).
	ReferenceValues []any   `json:"referenceValues,omitempty"`
	Values          []any   `json:"values,omitempty"`
	Agree           bool    `json:"agree"`
	CostUSD         float64 `json:"costUsd"`
	Tokens          int64   `json:"tokens"`
	LatencyMs       int64   `json:"latencyMs"`
}

// ErrMixedReferences is returned when the recorded invocations were answered
// by more than one model and Options.Reference does not choose one.
var ErrMixedReferences = errors.New("eval: the recorded runs come from more than one model")

// Dir is where reports are kept under a workspace.
func Dir(workspace string) string { return filepath.Join(workspace, "evaluations") }

// Run evaluates opts.Worker's recorded invocations in workspace against each
// candidate, persists the report under Dir(workspace), and returns it. When
// ctx is cancelled it keeps and returns the partial report with ctx's error.
func Run(ctx context.Context, workspace string, providers *model.Registry, opts Options) (*Report, error) {
	if _, _, err := registry.ParseRef(opts.Worker); err != nil {
		return nil, fmt.Errorf("eval: worker: %w", err)
	}
	if len(opts.Candidates) == 0 {
		return nil, errors.New("eval: name at least one candidate model")
	}
	if len(opts.Agree) == 0 {
		return nil, errors.New("eval: name at least one JSON path to compare, such as verdict")
	}
	if opts.MaxCostUSD <= 0 {
		opts.MaxCostUSD = DefaultMaxCostUSD
	}
	if opts.MinPassRate <= 0 {
		opts.MinPassRate = DefaultMinPassRate
	}
	if opts.MinAgreement <= 0 {
		opts.MinAgreement = DefaultMinAgreement
	}
	for i, c := range opts.Candidates {
		if c.Provider == "" || c.Model == "" {
			return nil, fmt.Errorf("eval: candidate %d needs a provider and a model", i+1)
		}
		if _, err := providers.Get(c.Provider); err != nil {
			return nil, fmt.Errorf("eval: candidate %s:%s: %w", c.Provider, c.Model, err)
		}
	}

	var frozen map[ExampleRef]string // effective (reviewed) output hash
	if opts.Dataset != nil {
		d := *opts.Dataset
		if d.Split != SplitTrain && d.Split != SplitValidation && d.Split != SplitTest {
			return nil, fmt.Errorf("eval: split %q must be train, validation, or test", d.Split)
		}
		m, err := LoadDatasetVersion(workspace, d.ID, d.Version)
		if err != nil {
			return nil, err
		}
		if m.Worker != opts.Worker {
			return nil, fmt.Errorf("eval: dataset %s@v%d holds %s, not %s", d.ID, d.Version, m.Worker, opts.Worker)
		}
		d.Digest, frozen = m.Digest, map[ExampleRef]string{}
		for _, r := range m.Rows {
			if r.Split == d.Split {
				frozen[ExampleRef{ExecutionID: r.ExecutionID, Node: r.Node}] = r.EffectiveOutputHash
			}
		}
		opts.Dataset = &d
	}

	st := store.New(workspace)
	all, skipped, err := recorded(eventlog.New(workspace), st, workspace, opts.Worker)
	if err != nil {
		return nil, err
	}
	if frozen != nil {
		// A frozen case that can no longer be rebuilt is an error: silently
		// measuring on fewer cases would misstate what the split holds.
		found := 0
		all = slices.DeleteFunc(all, func(c invocation) bool {
			_, keep := frozen[ExampleRef{ExecutionID: c.execID, Node: c.node.ID}]
			if keep {
				found++
			}
			return !keep
		})
		skipped = nil // invocations outside the split are not part of this evaluation
		if found < len(frozen) {
			return nil, fmt.Errorf("eval: %d of %d frozen %s cases of %s@v%d are no longer recorded", len(frozen)-found, len(frozen), opts.Dataset.Split, opts.Dataset.ID, opts.Dataset.Version)
		}
		// A reviewer's correction replaces the recorded output as the reference,
		// so candidates are not scored against an answer marked wrong.
		for i, c := range all {
			effective := frozen[ExampleRef{ExecutionID: c.execID, Node: c.node.ID}]
			if effective == c.referenceHash {
				continue
			}
			b, err := st.Get(effective)
			if err == nil && canonical.HashBytes(b) != effective {
				err = errors.New("content does not match its hash")
			}
			if err == nil {
				err = json.Unmarshal(b, &all[i].output)
			}
			if err != nil {
				return nil, fmt.Errorf("eval: corrected output of %s/%s: %w", c.execID, c.node.ID, err)
			}
			all[i].referenceHash = effective
		}
	}
	if len(opts.Executions) > 0 {
		want := map[string]bool{}
		for _, id := range opts.Executions {
			want[id] = true
		}
		found := map[string]bool{}
		all = slices.DeleteFunc(all, func(c invocation) bool { found[c.execID] = true; return !want[c.execID] })
		skipped = slices.DeleteFunc(skipped, func(s Skip) bool { found[s.ExecutionID] = true; return !want[s.ExecutionID] })
		for _, id := range opts.Executions {
			if !found[id] {
				return nil, fmt.Errorf("eval: execution %s has no finished invocation of %s", id, opts.Worker)
			}
		}
	}
	refs := map[string]bool{}
	for _, c := range all {
		refs[c.reference] = true
	}
	if opts.Reference == "" && len(refs) > 1 {
		names := make([]string, 0, len(refs))
		for r := range refs {
			names = append(names, r)
		}
		sort.Strings(names)
		return nil, fmt.Errorf("%w: %s was answered by %s", ErrMixedReferences, opts.Worker, strings.Join(names, ", "))
	}
	// An input the Worker already saw in an earlier case is evaluated once,
	// counting only the chosen reference's runs.
	var cases []invocation
	seen := map[string]bool{}
	for _, c := range all {
		if opts.Reference != "" && c.reference != opts.Reference {
			continue
		}
		if seen[c.key] {
			skipped = append(skipped, Skip{ExecutionID: c.execID, Node: c.node.ID, Reason: "same input as an earlier case"})
			continue
		}
		seen[c.key] = true
		cases = append(cases, c)
	}
	reference := opts.Reference
	if reference == "" && len(cases) > 0 {
		reference = cases[0].reference
	}
	now := time.Now().UTC()
	rep := &Report{
		ID:          reportID(opts.Worker, now),
		Worker:      opts.Worker,
		CreatedAt:   now.Format(time.RFC3339),
		Agree:       opts.Agree,
		MaxCostUSD:  opts.MaxCostUSD,
		Reference:   reference,
		Executions:  opts.Executions,
		Dataset:     opts.Dataset,
		MinPassRate: opts.MinPassRate, MinAgreement: opts.MinAgreement,
		Cases:   len(cases),
		Skipped: skipped,
		Rows:    []Row{},
	}
	for _, c := range cases {
		rep.ReferenceCostUSD += c.costUSD
	}

	// Case by case, every candidate in turn, so a capped report still compares
	// the candidates on the same cases.
	for _, c := range cases {
		for _, cand := range opts.Candidates {
			if rep.SpentUSD >= opts.MaxCostUSD || ctx.Err() != nil {
				rep.NotRun++
				continue
			}
			row, err := runCase(ctx, st, providers, opts, c, cand)
			if err != nil && ctx.Err() != nil {
				rep.NotRun++ // cut short: no result, and no known spend
				continue
			}
			if err != nil {
				return nil, err
			}
			rep.SpentUSD += row.CostUSD
			rep.Rows = append(rep.Rows, row)
			if opts.Progress != nil {
				opts.Progress(Progress{Done: len(rep.Rows), Total: len(cases) * len(opts.Candidates), SpentUSD: rep.SpentUSD, Row: row})
			}
		}
	}
	rep.Partial, rep.Cancelled = rep.NotRun > 0, ctx.Err() != nil
	rep.Scores = scores(opts.Candidates, rep.Rows, opts.MinAgreement)
	rep.Recommendation = recommend(opts, rep.Scores)
	if err := save(workspace, rep); err != nil {
		return nil, err
	}
	return rep, ctx.Err()
}

func runCase(ctx context.Context, st *store.Store, providers *model.Registry, opts Options, c invocation, cand domain.ModelConfig) (Row, error) {
	w := c.worker
	w.Model = w.Model.WithModel(cand)
	exec := engine.NewWorkerExecutor(engine.MapWorkerSource{opts.Worker: w}, providers)
	start := time.Now()
	res, err := engine.RunDetached(ctx, exec, engine.NodeRequest{Node: c.node, Inputs: c.inputs, WorkflowInputs: c.runInputs}, maxTransientRetries)
	row := Row{
		ExecutionID: c.execID, Node: c.node.ID,
		Reference: c.reference, ReferenceHash: c.referenceHash,
		Provider: cand.Provider, Model: cand.Model,
		CostUSD: res.CostUSD, Tokens: res.Tokens, LatencyMs: time.Since(start).Milliseconds(),
		ReferenceValues: values(c.output, opts.Agree),
	}
	switch {
	case err == nil:
		hash, perr := st.Put(res.Content)
		if perr != nil {
			return Row{}, fmt.Errorf("eval: store candidate output: %w", perr)
		}
		row.Status, row.OutputHash = StatusPassed, hash
		row.Agree = agrees(c.output, res.Content, opts.Agree)
		var got any
		if json.Unmarshal(res.Content, &got) == nil {
			row.Values = values(got, opts.Agree)
		}
	case ctx.Err() != nil:
		return Row{}, ctx.Err()
	case engine.IsContractViolation(err):
		row.Status, row.Error = StatusContractViolation, err.Error()
	default:
		row.Status, row.Error = StatusError, err.Error()
	}
	return row, nil
}

// invocation is one recorded, successful run of the Worker, rebuilt.
type invocation struct {
	execID        string
	node          domain.Node
	worker        domain.Worker // as the run pinned it
	asked         []policy.Item // the workflow inputs it read (REQ-INPUT-06)
	inputs        []engine.NodeInput
	reference     string // provider:model that answered
	referenceHash string
	costUSD       float64
	output        any               // the recorded output, parsed
	key           string            // the admitted input hashes, for spotting repeats
	startedAt     time.Time         // the execution's first event
	runInputs     map[string]string // the run's resolved workflow inputs
}

// recorded finds every successfully finished invocation of ref in the
// workspace and rebuilds its inputs from the artifact store.
func recorded(log *eventlog.Log, st *store.Store, workspace, ref string) ([]invocation, []Skip, error) {
	entries, err := os.ReadDir(filepath.Join(workspace, "executions"))
	if errors.Is(err, fs.ErrNotExist) {
		return nil, nil, nil
	}
	if err != nil {
		return nil, nil, fmt.Errorf("eval: list executions: %w", err)
	}
	var cases []invocation
	var skipped []Skip
	for _, e := range entries {
		if !e.IsDir() {
			continue
		}
		id := e.Name()
		var snap engine.Snapshot
		if log.ReadSnapshot(id, &snap) != nil || snap.StepTest != nil {
			continue
		}
		w, ok := snap.Workers[ref]
		if !ok {
			continue
		}
		events, err := log.ReadAll(id)
		if err != nil {
			return nil, nil, fmt.Errorf("eval: read %s: %w", id, err)
		}
		hash := map[string]string{}
		typ := map[string]domain.ArtifactType{}
		finished := map[string]map[string]any{}
		seen := map[string]map[string]string{} // every output as it was when the node finished
		for _, ev := range events {
			switch ev.Type {
			case domain.ArtifactCreated:
				hash[ev.NodeID], _ = ev.Payload["hash"].(string)
				t, _ := ev.Payload["type"].(string)
				typ[ev.NodeID] = domain.ArtifactType(t)
			case domain.WorkerFinished:
				finished[ev.NodeID] = ev.Payload
				seen[ev.NodeID] = maps.Clone(hash)
			}
		}
		for _, n := range snap.Workflow.Nodes {
			fin, ok := finished[n.ID]
			if n.Worker != ref || !ok {
				continue
			}
			c, key, reason := rebuild(st, snap, w, n, fin, seen[n.ID], typ, seen[n.ID][n.ID])
			if reason != "" {
				skipped = append(skipped, Skip{ExecutionID: id, Node: n.ID, Reason: reason})
				continue
			}
			c.execID, c.key, c.runInputs = id, key, snap.Inputs
			if len(events) > 0 {
				c.startedAt = events[0].Timestamp
			}
			c.costUSD, _ = number(fin["costUsd"])
			cases = append(cases, c)
		}
	}
	return cases, skipped, nil
}

// rebuild reloads one invocation's inputs and recorded output. It returns a
// reason instead when the record cannot reproduce what the Worker saw.
func rebuild(st *store.Store, snap engine.Snapshot, w domain.Worker, n domain.Node, fin map[string]any,
	hash map[string]string, typ map[string]domain.ArtifactType, outputHash string) (invocation, string, string) {
	// Upstream outputs in edge order, as the scheduler hands them over.
	var inputs []engine.NodeInput
	var items []policy.Item
	for _, e := range snap.Workflow.Edges {
		if e.To != n.ID {
			continue
		}
		h := hash[e.From]
		if h == "" {
			return invocation{}, "", "upstream output " + e.From + " is not recorded"
		}
		content, err := st.Get(h)
		if err != nil {
			return invocation{}, "", "upstream output " + e.From + " is missing from the artifact store"
		}
		inputs = append(inputs, engine.NodeInput{FromNode: e.From, Content: content, Type: typ[e.From], Hash: h})
		items = append(items, policy.Item{FromNode: e.From, Type: typ[e.From], Hash: h, Content: content})
	}
	pol := w.ContextPolicy
	if n.ContextPolicy != nil {
		pol = *n.ContextPolicy
	}
	admitted, err := policy.Resolve(pol, items)
	if err != nil {
		return invocation{}, "", "context policy: " + err.Error()
	}
	asked, err := policy.Inputs(pol, snap.Inputs)
	if err != nil {
		return invocation{}, "", "context policy: " + err.Error()
	}
	got := policy.Hashes(append(admitted[:len(admitted):len(admitted)], asked...))
	// A cache hit records no context hashes; its input is checked by the
	// earlier case it repeats.
	if rec, ok := fin["contextHashes"].([]any); ok && !sameHashes(rec, got) {
		return invocation{}, "", "rebuilt input differs from what the Worker saw"
	}
	if outputHash == "" {
		return invocation{}, "", "no recorded output"
	}
	raw, err := st.Get(outputHash)
	if err != nil {
		return invocation{}, "", "recorded output is missing from the artifact store"
	}
	var out any
	if json.Unmarshal(raw, &out) != nil {
		return invocation{}, "", "recorded output is not JSON"
	}
	provider, _ := fin["provider"].(string)
	mdl, _ := fin["model"].(string)
	if mdl == "" { // recorded before WorkerFinished named the model
		provider, mdl = w.Model.Provider, w.Model.Model
	}
	if provider == "" {
		provider = model.DefaultProvider
	}
	return invocation{
		node: n, worker: w, asked: asked, inputs: inputs,
		reference: provider + ":" + mdl, referenceHash: outputHash, output: out,
	}, strings.Join(got, ","), ""
}

func sameHashes(rec []any, got []string) bool {
	if len(rec) != len(got) {
		return false
	}
	for i := range rec {
		if s, _ := rec[i].(string); s != got[i] {
			return false
		}
	}
	return true
}

// agrees reports whether out matches the recorded output on every path.
func agrees(recorded any, out []byte, paths []string) bool {
	var got any
	if json.Unmarshal(out, &got) != nil {
		return false
	}
	for _, p := range paths {
		a, okA := engine.LookupPath(recorded, p)
		b, okB := engine.LookupPath(got, p)
		if okA != okB || !reflect.DeepEqual(a, b) {
			return false
		}
	}
	return true
}

// values reads each path from out; a missing one is nil.
func values(out any, paths []string) []any {
	vs := make([]any, len(paths))
	for i, p := range paths {
		vs[i], _ = engine.LookupPath(out, p)
	}
	return vs
}

func scores(cands []domain.ModelConfig, rows []Row, minAgreement float64) []Score {
	out := make([]Score, 0, len(cands))
	for _, c := range cands {
		s := Score{Provider: c.Provider, Model: c.Model}
		var passed, agreed, dispatched int
		var cost, latency float64
		for _, r := range rows {
			if r.Provider != c.Provider || r.Model != c.Model {
				continue
			}
			dispatched++
			cost += r.CostUSD
			latency += float64(r.LatencyMs)
			s.Tokens += r.Tokens
			switch r.Status {
			case StatusError:
				s.Errors++
				continue
			case StatusPassed:
				passed++
			}
			s.N++
			if r.Agree {
				agreed++
			}
		}
		if s.N > 0 {
			s.PassRate = float64(passed) / float64(s.N)
			s.Agreement = float64(agreed) / float64(s.N)
			s.AgreementLow, s.AgreementHigh = Wilson(agreed, s.N)
		}
		s.CasesNeeded = casesNeeded(agreed, s.N, minAgreement)
		if dispatched > 0 {
			s.MeanCostUSD = cost / float64(dispatched)
			s.MeanLatencyMs = latency / float64(dispatched)
		}
		out = append(out, s)
	}
	return out
}

// Wilson returns the 95% Wilson score interval for k successes in n trials.
func Wilson(k, n int) (low, high float64) {
	if n == 0 {
		return 0, 0
	}
	const z = 1.959963984540054
	p, nn := float64(k)/float64(n), float64(n)
	d := 1 + z*z/nn
	center := (p + z*z/(2*nn)) / d
	margin := z * math.Sqrt(p*(1-p)/nn+z*z/(4*nn*nn)) / d
	return math.Max(0, center-margin), math.Min(1, center+margin)
}

// casesNeeded finds the smallest sample at agreement k/n whose interval's
// lower end reaches target (see Score.CasesNeeded).
func casesNeeded(k, n int, target float64) int {
	if n == 0 {
		return -1
	}
	if low, _ := Wilson(k, n); low >= target {
		return 0
	}
	p := float64(k) / float64(n)
	if p <= target {
		return -1
	}
	for m := n + 1; m <= 1_000_000; m++ {
		if low, _ := Wilson(int(math.Round(p*float64(m))), m); low >= target {
			return m
		}
	}
	return -1
}

// recommend names the cheapest candidate that reaches the pass rate and shows
// the agreement with 95% confidence as a proposed next Worker version. When
// none does, it names the candidate closest to showing it. It changes nothing.
func recommend(opts Options, ss []Score) string {
	best, closest := -1, -1
	for i, s := range ss {
		if s.N > 0 && s.PassRate >= opts.MinPassRate && s.CasesNeeded > 0 &&
			(closest < 0 || s.CasesNeeded < ss[closest].CasesNeeded) {
			closest = i
		}
		if s.N == 0 || s.PassRate < opts.MinPassRate || s.AgreementLow < opts.MinAgreement {
			continue
		}
		if best < 0 || s.MeanCostUSD < ss[best].MeanCostUSD {
			best = i
		}
	}
	if best < 0 && closest >= 0 {
		c := ss[closest]
		return fmt.Sprintf("No candidate shows %.0f%% agreement with 95%% confidence yet. %s:%s agrees on %.0f%% of %d cases; at that rate, %d cases would show it.",
			opts.MinAgreement*100, c.Provider, c.Model, c.Agreement*100, c.N, c.CasesNeeded)
	}
	if best < 0 {
		return fmt.Sprintf("No candidate reaches a %.0f%% pass rate and %.0f%% agreement. Keep the current model.",
			opts.MinPassRate*100, opts.MinAgreement*100)
	}
	id, version, _ := registry.ParseRef(opts.Worker)
	return fmt.Sprintf("Proposed, not applied: %s@%s, the same Worker on %s:%s.",
		id, nextMinor(version), ss[best].Provider, ss[best].Model)
}

// nextMinor bumps x.y.z to x.(y+1).0; anything else is returned with a suffix.
func nextMinor(v string) string {
	if next, ok := registry.NextMinor(v); ok {
		return next
	}
	return v + "-next"
}

func reportID(worker string, now time.Time) string {
	id, _, _ := registry.ParseRef(worker)
	b := make([]byte, 3)
	_, _ = rand.Read(b)
	return fmt.Sprintf("%s-%s-%s", id, now.Format("20060102T150405"), hex.EncodeToString(b))
}

func save(workspace string, rep *Report) error {
	b, err := json.MarshalIndent(rep, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(Dir(workspace), 0o755); err != nil {
		return fmt.Errorf("eval: save report: %w", err)
	}
	return os.WriteFile(filepath.Join(Dir(workspace), rep.ID+".json"), append(b, '\n'), 0o644)
}
