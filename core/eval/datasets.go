package eval

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/thettteus/workflow-execution-engine/core/canonical"
	"github.com/thettteus/workflow-execution-engine/core/contract"
	"github.com/thettteus/workflow-execution-engine/core/eventlog"
	"github.com/thettteus/workflow-execution-engine/core/store"
	"github.com/thettteus/workflow-execution-engine/core/validate"
)

// Review decisions (REQ-DATA-04).
const (
	DecisionApprove = "approve"
	DecisionReject  = "reject"
	DecisionCorrect = "correct"
)

// Dataset is a reviewed subset of one Worker's recorded invocations
// (REQ-DATA-01). It only references executions and artifacts (ADR 0023).
type Dataset struct {
	ID         string `json:"id"`
	Worker     string `json:"worker"`
	GroupInput string `json:"groupInput,omitempty"`
}

// ExampleRef names one recorded invocation.
type ExampleRef struct {
	ExecutionID string `json:"executionId"`
	Node        string `json:"node"`
}

// Example is one distinct input to the dataset's Worker (REQ-DATA-02/03).
// Duplicates lists the later invocations that saw the same input.
type Example struct {
	ID          string       `json:"id"`
	ExecutionID string       `json:"executionId"`
	Node        string       `json:"node"`
	Worker      string       `json:"worker"`
	Provider    string       `json:"provider,omitempty"`
	Model       string       `json:"model,omitempty"`
	InputHashes []string     `json:"inputHashes"`
	OutputHash  string       `json:"outputHash"`
	StartedAt   time.Time    `json:"startedAt"`
	Group       string       `json:"group"`
	Duplicates  []ExampleRef `json:"duplicates,omitempty"`
	Review      *Review      `json:"review,omitempty"` // effective (latest) review
}

// Review is one appended human decision about an example (REQ-DATA-04).
type Review struct {
	ExampleID           string    `json:"exampleId"`
	Decision            string    `json:"decision"`
	Reason              string    `json:"reason,omitempty"`
	CorrectedOutputHash string    `json:"correctedOutputHash,omitempty"`
	At                  time.Time `json:"at"`
}

var datasetIDRe = regexp.MustCompile(`^[a-z0-9][a-z0-9-]*$`)

var datasetValidator = sync.OnceValues(validate.NewValidator)

func validateDatasetJSON(kind validate.Kind, b []byte) error {
	v, err := datasetValidator()
	if err != nil {
		return err
	}
	return v.Validate(kind, json.RawMessage(b), nil)
}

// DatasetsDir is where every dataset of a workspace lives (ADR 0023).
func DatasetsDir(workspace string) string { return filepath.Join(workspace, "datasets") }

func datasetDir(workspace, id string) string { return filepath.Join(DatasetsDir(workspace), id) }

// CreateDataset records a new dataset's identity. An existing id is an error.
func CreateDataset(workspace string, d Dataset) error {
	if !datasetIDRe.MatchString(d.ID) {
		return fmt.Errorf("eval: dataset id %q must be lowercase letters, digits, and dashes", d.ID)
	}
	b, err := json.MarshalIndent(d, "", "  ")
	if err != nil {
		return err
	}
	if err := validateDatasetJSON(validate.KindDataset, b); err != nil {
		return fmt.Errorf("eval: invalid dataset: %w", err)
	}
	dir := datasetDir(workspace, d.ID)
	if err := os.MkdirAll(DatasetsDir(workspace), 0o755); err != nil {
		return fmt.Errorf("eval: create datasets directory: %w", err)
	}
	if err := os.Mkdir(dir, 0o755); errors.Is(err, os.ErrExist) {
		return fmt.Errorf("eval: dataset %q already exists", d.ID)
	} else if err != nil {
		return fmt.Errorf("eval: create dataset: %w", err)
	}
	if err := writeOnce(filepath.Join(dir, "dataset.json"), append(b, '\n')); err != nil {
		os.Remove(dir)
		return err
	}
	return nil
}

// LoadDataset reads a dataset's identity.
func LoadDataset(workspace, id string) (Dataset, error) {
	if !datasetIDRe.MatchString(id) {
		return Dataset{}, fmt.Errorf("eval: invalid dataset id %q", id)
	}
	b, err := os.ReadFile(filepath.Join(datasetDir(workspace, id), "dataset.json"))
	if errors.Is(err, os.ErrNotExist) {
		return Dataset{}, fmt.Errorf("eval: dataset %q does not exist", id)
	}
	if err != nil {
		return Dataset{}, fmt.Errorf("eval: read dataset: %w", err)
	}
	if err := validateDatasetJSON(validate.KindDataset, b); err != nil {
		return Dataset{}, fmt.Errorf("eval: invalid dataset %q: %w", id, err)
	}
	var d Dataset
	if err := json.Unmarshal(b, &d); err != nil {
		return Dataset{}, fmt.Errorf("eval: decode dataset %q: %w", id, err)
	}
	if d.ID != id {
		return Dataset{}, fmt.Errorf("eval: dataset id %q does not match directory %q", d.ID, id)
	}
	return d, nil
}

// ListDatasets returns every dataset in the workspace, sorted by id.
func ListDatasets(workspace string) ([]Dataset, error) {
	entries, err := os.ReadDir(DatasetsDir(workspace))
	if errors.Is(err, os.ErrNotExist) {
		return []Dataset{}, nil
	}
	if err != nil {
		return nil, fmt.Errorf("eval: list datasets: %w", err)
	}
	out := []Dataset{}
	for _, e := range entries {
		// Skip folders that never became a dataset: a stray one, or a create
		// interrupted before dataset.json was written.
		if !e.IsDir() || !datasetIDRe.MatchString(e.Name()) {
			continue
		}
		if _, err := os.Stat(filepath.Join(DatasetsDir(workspace), e.Name(), "dataset.json")); errors.Is(err, os.ErrNotExist) {
			continue
		}
		d, err := LoadDataset(workspace, e.Name())
		if err != nil {
			return nil, err
		}
		out = append(out, d)
	}
	return out, nil
}

// Examples derives the dataset's current examples from the recorded
// executions, collapses repeated inputs, and attaches each effective review.
func Examples(workspace, id string) ([]Example, error) {
	d, err := LoadDataset(workspace, id)
	if err != nil {
		return nil, err
	}
	examples, _, err := examplesOf(workspace, d)
	if err != nil {
		return nil, err
	}
	reviews, err := Reviews(workspace, id)
	if err != nil {
		return nil, err
	}
	effective := map[string]Review{}
	for _, r := range reviews {
		effective[r.ExampleID] = r
	}
	for i := range examples {
		if r, ok := effective[examples[i].ID]; ok {
			examples[i].Review = &r
		}
	}
	return examples, nil
}

// examplesOf returns the deduplicated examples in start order, and the
// recorded invocation behind each by example id.
func examplesOf(workspace string, d Dataset) ([]Example, map[string]invocation, error) {
	cases, skipped, err := recorded(eventlog.New(workspace), store.New(workspace), workspace, d.Worker)
	if err != nil {
		return nil, nil, err
	}
	if len(skipped) > 0 {
		s := skipped[0]
		return nil, nil, fmt.Errorf("eval: cannot derive dataset examples: %d invocation(s) unavailable; %s/%s: %s", len(skipped), s.ExecutionID, s.Node, s.Reason)
	}
	// Earliest execution first, so the first candidate of an id represents it.
	slices.SortStableFunc(cases, func(a, b invocation) int {
		if c := a.startedAt.Compare(b.startedAt); c != 0 {
			return c
		}
		if c := strings.Compare(a.execID, b.execID); c != 0 {
			return c
		}
		return strings.Compare(a.node.ID, b.node.ID)
	})
	var out []Example
	index := map[string]int{}
	source := map[string]invocation{}
	for _, c := range cases {
		hashes := inputHashes(c)
		slices.Sort(hashes)
		// The pinned definition, minus documentation, as the cache key does: a
		// Worker edited at an unchanged version asked a different question.
		def := c.worker
		def.Description = ""
		id, err := canonical.Hash(map[string]any{"worker": d.Worker, "definition": def, "inputHashes": hashes})
		if err != nil {
			return nil, nil, fmt.Errorf("eval: example id: %w", err)
		}
		if i, ok := index[id]; ok {
			out[i].Duplicates = append(out[i].Duplicates, ExampleRef{ExecutionID: c.execID, Node: c.node.ID})
			continue
		}
		provider, mdl, _ := strings.Cut(c.reference, ":")
		group := c.runInputs[d.GroupInput]
		if d.GroupInput == "" || group == "" {
			group = c.execID
		}
		index[id], source[id] = len(out), c
		out = append(out, Example{
			ID: id, ExecutionID: c.execID, Node: c.node.ID, Worker: d.Worker,
			Provider: provider, Model: mdl, InputHashes: hashes, OutputHash: c.referenceHash,
			StartedAt: c.startedAt, Group: group,
		})
	}
	if out == nil {
		out = []Example{}
	}
	return out, source, nil
}

// Reviews returns the dataset's full review history in the order recorded.
func Reviews(workspace, id string) ([]Review, error) {
	if _, err := LoadDataset(workspace, id); err != nil {
		return nil, err
	}
	b, err := os.ReadFile(filepath.Join(datasetDir(workspace, id), "reviews.jsonl"))
	if errors.Is(err, os.ErrNotExist) {
		return []Review{}, nil
	}
	if err != nil {
		return nil, fmt.Errorf("eval: read reviews: %w", err)
	}
	out := []Review{}
	if len(b) > 0 && b[len(b)-1] != '\n' {
		return nil, errors.New("eval: incomplete review log: final newline is missing")
	}
	for i, line := range bytes.Split(b, []byte{'\n'}) {
		if len(bytes.TrimSpace(line)) == 0 {
			continue
		}
		if err := validateDatasetJSON(validate.KindDatasetReview, line); err != nil {
			return nil, fmt.Errorf("eval: reviews line %d: %w", i+1, err)
		}
		var r Review
		if err := json.Unmarshal(line, &r); err != nil {
			return nil, fmt.Errorf("eval: reviews line %d: %w", i+1, err)
		}
		out = append(out, r)
	}
	return out, nil
}

// ReviewExample appends one decision about a current example. A correction's
// output must satisfy the Contract of the Worker that produced the example;
// it is stored as a new artifact and the recorded output stays untouched.
func ReviewExample(workspace, id, exampleID, decision, reason string, corrected []byte) (Review, error) {
	d, err := LoadDataset(workspace, id)
	if err != nil {
		return Review{}, err
	}
	switch decision {
	case DecisionApprove:
	case DecisionReject, DecisionCorrect:
		if strings.TrimSpace(reason) == "" {
			return Review{}, fmt.Errorf("eval: a reason is required to %s an example", decision)
		}
	default:
		return Review{}, fmt.Errorf("eval: review decision %q must be approve, reject, or correct", decision)
	}
	if (decision == DecisionCorrect) != (corrected != nil) {
		return Review{}, errors.New("eval: a corrected output is required to correct, and only then")
	}
	// Never append to an unreadable or interrupted log: doing so could hide
	// earlier decisions or concatenate two JSON records into an invalid line.
	if _, err := Reviews(workspace, id); err != nil {
		return Review{}, err
	}
	_, source, err := examplesOf(workspace, d)
	if err != nil {
		return Review{}, err
	}
	c, ok := source[exampleID]
	if !ok {
		return Review{}, fmt.Errorf("eval: %q is not an example of dataset %q", exampleID, id)
	}
	r := Review{ExampleID: exampleID, Decision: decision, Reason: reason, At: time.Now().UTC()}
	if decision == DecisionCorrect {
		if err := contract.Enforce(c.worker.Contract, corrected); err != nil {
			return Review{}, fmt.Errorf("eval: corrected output does not satisfy the Contract: %w", err)
		}
		if r.CorrectedOutputHash, err = store.New(workspace).Put(corrected); err != nil {
			return Review{}, fmt.Errorf("eval: store corrected output: %w", err)
		}
	}
	line, err := json.Marshal(r)
	if err != nil {
		return Review{}, err
	}
	if err := validateDatasetJSON(validate.KindDatasetReview, line); err != nil {
		return Review{}, fmt.Errorf("eval: invalid review: %w", err)
	}
	f, err := os.OpenFile(filepath.Join(datasetDir(workspace, id), "reviews.jsonl"), os.O_WRONLY|os.O_CREATE|os.O_APPEND, 0o644)
	if err != nil {
		return Review{}, fmt.Errorf("eval: open reviews: %w", err)
	}
	// One write per line keeps O_APPEND entries whole.
	line = append(line, '\n')
	if n, err := f.Write(line); err != nil || n != len(line) {
		f.Close()
		if err == nil {
			err = io.ErrShortWrite
		}
		return Review{}, fmt.Errorf("eval: append review: %w", err)
	}
	if err := f.Sync(); err != nil {
		f.Close()
		return Review{}, fmt.Errorf("eval: sync review: %w", err)
	}
	if err := f.Close(); err != nil {
		return Review{}, fmt.Errorf("eval: append review: %w", err)
	}
	return r, nil
}

// writeOnce creates path with content and fails (wrapping os.ErrExist) if it
// already exists. The content is written to a temporary file first and linked
// into place, so path is never visible half-written, even after a crash.
// shortcut: needs a filesystem with hard links, which every supported
// workspace location has; use a lock file if one without them is ever needed.
func writeOnce(path string, content []byte) error {
	name := filepath.Base(path)
	f, err := os.CreateTemp(filepath.Dir(path), ".tmp-"+name+"-")
	if err != nil {
		return fmt.Errorf("eval: create %s: %w", name, err)
	}
	tmp := f.Name()
	defer os.Remove(tmp)
	if err := f.Chmod(0o644); err != nil {
		f.Close()
		return fmt.Errorf("eval: create %s: %w", name, err)
	}
	if n, err := f.Write(content); err != nil || n != len(content) {
		f.Close()
		if err == nil {
			err = io.ErrShortWrite
		}
		return fmt.Errorf("eval: write %s: %w", name, err)
	}
	if err := f.Sync(); err != nil {
		f.Close()
		return fmt.Errorf("eval: sync %s: %w", name, err)
	}
	if err := f.Close(); err != nil {
		return fmt.Errorf("eval: write %s: %w", name, err)
	}
	if err := os.Link(tmp, path); err != nil {
		return fmt.Errorf("eval: create %s: %w", name, err)
	}
	return nil
}
