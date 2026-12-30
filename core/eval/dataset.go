package eval

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"

	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/eventlog"
	"github.com/thettteus/workflow-execution-engine/core/policy"
	"github.com/thettteus/workflow-execution-engine/core/store"
)

// DatasetOptions selects the recorded Worker invocations and whether source
// content should be included. Hashes are exported by default because inputs
// may contain source code or secrets (REQ-ROUTE-08, NFR-SEC).
type DatasetOptions struct {
	Workspace      string
	Worker         string
	IncludeContent bool
}

// DatasetRow is one production invocation or counterfactual evaluation result.
// The row is deliberately a portable record of provenance and measurements,
// not a second execution store. Input/output content is opt-in; hashes remain
// available for joining rows back to the artifact store.
type DatasetRow struct {
	Source          string   `json:"source"`
	EvaluationID    string   `json:"evaluationId,omitempty"`
	ExecutionID     string   `json:"executionId"`
	Node            string   `json:"node"`
	Worker          string   `json:"worker"`
	Reference       string   `json:"reference,omitempty"`
	Provider        string   `json:"provider,omitempty"`
	Model           string   `json:"model,omitempty"`
	Attempts        int      `json:"attempts"`
	Escalated       bool     `json:"escalated"`
	ContextHashes   []string `json:"contextHashes,omitempty"`
	InputHashes     []string `json:"inputHashes,omitempty"`
	OutputHash      string   `json:"outputHash,omitempty"`
	Tokens          int64    `json:"tokens"`
	CostUSD         float64  `json:"costUsd"`
	LatencyMs       int64    `json:"latencyMs"`
	ContractOutcome string   `json:"contractOutcome"`
	Agreement       *bool    `json:"agreement,omitempty"`
	InputContent    []string `json:"inputContent,omitempty"`
	OutputContent   string   `json:"outputContent,omitempty"`
}

type invocationMeta struct {
	attempts      int
	escalated     bool
	provider      string
	model         string
	contextHashes []string
	costUSD       float64
	tokens        int64
	latencyMs     int64
}

// ExportDataset writes one JSON object per line for every successful recorded
// invocation of opts.Worker and every persisted counterfactual result for that
// Worker. It never mutates executions, cache entries, reports, or definitions.
func ExportDataset(out io.Writer, opts DatasetOptions) error {
	if strings.TrimSpace(opts.Workspace) == "" {
		return errors.New("eval: dataset workspace is required")
	}
	if strings.TrimSpace(opts.Worker) == "" {
		return errors.New("eval: dataset Worker is required")
	}

	log, st := eventlog.New(opts.Workspace), store.New(opts.Workspace)
	cases, _, err := recorded(log, st, opts.Workspace, opts.Worker)
	if err != nil {
		return err
	}
	byCase := make(map[string]invocation, len(cases))
	metas := make(map[string]invocationMeta, len(cases))

	// Buffer the complete JSONL stream so callers receive a complete final line
	// and no partial output is mistaken for a valid dataset on write failure.
	bw := bufio.NewWriter(out)
	enc := json.NewEncoder(bw)

	for _, c := range cases {
		meta, err := readInvocationMeta(log, c.execID, c.node.ID)
		if err != nil {
			return err
		}
		byCase[c.execID+"\x00"+c.node.ID], metas[c.execID+"\x00"+c.node.ID] = c, meta
		row := DatasetRow{
			Source:          "production",
			ExecutionID:     c.execID,
			Node:            c.node.ID,
			Worker:          opts.Worker,
			Provider:        meta.provider,
			Model:           meta.model,
			Attempts:        meta.attempts,
			Escalated:       meta.escalated,
			ContextHashes:   meta.contextHashes,
			InputHashes:     inputHashes(c),
			OutputHash:      c.referenceHash,
			Tokens:          meta.tokens,
			CostUSD:         meta.costUSD,
			LatencyMs:       meta.latencyMs,
			ContractOutcome: "passed",
		}
		if err := addContent(&row, c, st, opts.IncludeContent); err != nil {
			return err
		}
		if err := enc.Encode(row); err != nil {
			return fmt.Errorf("eval: write production dataset row: %w", err)
		}
	}

	if err := exportCounterfactualRows(enc, opts, byCase, metas, st); err != nil {
		return err
	}
	if err := bw.Flush(); err != nil {
		return fmt.Errorf("eval: flush dataset: %w", err)
	}
	return nil
}

// metas holds each case's already-read invocation metadata, so no event log
// is read again per report row.
func exportCounterfactualRows(enc *json.Encoder, opts DatasetOptions, cases map[string]invocation, metas map[string]invocationMeta, st *store.Store) error {
	entries, err := os.ReadDir(Dir(opts.Workspace))
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("eval: list reports: %w", err)
	}
	sort.Slice(entries, func(i, j int) bool { return entries[i].Name() < entries[j].Name() })
	for _, entry := range entries {
		if entry.IsDir() || filepath.Ext(entry.Name()) != ".json" {
			continue
		}
		var report Report
		path := filepath.Join(Dir(opts.Workspace), entry.Name())
		b, err := os.ReadFile(path)
		if err != nil {
			return fmt.Errorf("eval: read report %s: %w", entry.Name(), err)
		}
		if err := json.Unmarshal(b, &report); err != nil {
			return fmt.Errorf("eval: decode report %s: %w", entry.Name(), err)
		}
		if report.Worker != opts.Worker {
			continue
		}
		for _, result := range report.Rows {
			key := result.ExecutionID + "\x00" + result.Node
			c, ok := cases[key]
			if !ok {
				continue
			}
			meta := metas[key]
			outcome := result.Status
			row := DatasetRow{
				Source:          "counterfactual",
				EvaluationID:    strings.TrimSuffix(entry.Name(), ".json"),
				ExecutionID:     result.ExecutionID,
				Node:            result.Node,
				Worker:          report.Worker,
				Reference:       result.Reference,
				Provider:        result.Provider,
				Model:           result.Model,
				Attempts:        1,
				Escalated:       false,
				ContextHashes:   meta.contextHashes,
				InputHashes:     inputHashes(c),
				OutputHash:      result.OutputHash,
				Tokens:          result.Tokens,
				CostUSD:         result.CostUSD,
				LatencyMs:       result.LatencyMs,
				ContractOutcome: outcome,
			}
			if outcome == StatusPassed || outcome == StatusContractViolation {
				agree := result.Agree
				row.Agreement = &agree
			}
			if opts.IncludeContent {
				if err := addContent(&row, c, st, true); err != nil {
					return err
				}
				if result.OutputHash != "" {
					content, err := st.Get(result.OutputHash)
					if err == nil {
						row.OutputContent = string(content)
					}
				}
			}
			if err := enc.Encode(row); err != nil {
				return fmt.Errorf("eval: write counterfactual dataset row: %w", err)
			}
		}
	}
	return nil
}

func readInvocationMeta(log *eventlog.Log, executionID, nodeID string) (invocationMeta, error) {
	events, err := log.ReadAll(executionID)
	if err != nil {
		return invocationMeta{}, fmt.Errorf("eval: read %s: %w", executionID, err)
	}
	meta := invocationMeta{attempts: 1}
	var startedAt, finishedAt time.Time
	for _, ev := range events {
		if ev.NodeID != nodeID {
			continue
		}
		switch ev.Type {
		case domain.WorkerStarted:
			startedAt = ev.Timestamp
		case domain.Retry:
			meta.attempts++
		case domain.ModelEscalated:
			meta.escalated = true
		case domain.WorkerFinished:
			finishedAt = ev.Timestamp
			meta.costUSD, _ = number(ev.Payload["costUsd"])
			meta.tokens, _ = integer(ev.Payload["tokens"])
			meta.provider, _ = ev.Payload["provider"].(string)
			meta.model, _ = ev.Payload["model"].(string)
			meta.contextHashes = stringsFromAny(ev.Payload["contextHashes"])
		}
	}
	if !startedAt.IsZero() && !finishedAt.IsZero() && !finishedAt.Before(startedAt) {
		meta.latencyMs = finishedAt.Sub(startedAt).Milliseconds()
	}
	return meta, nil
}

func inputHashes(c invocation) []string {
	out := policy.Hashes(c.asked)
	for _, in := range c.inputs {
		if in.Hash != "" {
			out = append(out, in.Hash)
		}
	}
	return out
}

func addContent(row *DatasetRow, c invocation, st *store.Store, include bool) error {
	if !include {
		return nil
	}
	for _, in := range c.asked {
		row.InputContent = append(row.InputContent, string(in.Content))
	}
	for _, in := range c.inputs {
		row.InputContent = append(row.InputContent, string(in.Content))
	}
	content, err := st.Get(c.referenceHash)
	if err != nil {
		return fmt.Errorf("eval: read output %s: %w", c.referenceHash, err)
	}
	row.OutputContent = string(content)
	return nil
}

func stringsFromAny(value any) []string {
	switch values := value.(type) {
	case []string:
		return append([]string(nil), values...)
	case []any:
		out := make([]string, 0, len(values))
		for _, value := range values {
			if s, ok := value.(string); ok {
				out = append(out, s)
			}
		}
		return out
	default:
		return nil
	}
}

func number(value any) (float64, bool) {
	switch v := value.(type) {
	case float64:
		return v, true
	case float32:
		return float64(v), true
	case int:
		return float64(v), true
	case int64:
		return float64(v), true
	default:
		return 0, false
	}
}

func integer(value any) (int64, bool) {
	n, ok := number(value)
	return int64(n), ok
}
