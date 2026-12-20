package eval

import (
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/big"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/thettteus/workflow-execution-engine/core/canonical"
	"github.com/thettteus/workflow-execution-engine/core/validate"
)

// Split names the disjoint portions of a frozen dataset (REQ-DATA-05).
type Split string

const (
	SplitTrain      Split = "train"
	SplitValidation Split = "validation"
	SplitTest       Split = "test"
)

// SplitRatios reserves the newest groups for test, then validation. The rest
// form train; rounding up must still leave at least one training group.
type SplitRatios struct {
	Validation float64 `json:"validation"`
	Test       float64 `json:"test"`
}

func (r SplitRatios) validate() error {
	if math.IsNaN(r.Validation) || math.IsNaN(r.Test) ||
		math.IsInf(r.Validation, 0) || math.IsInf(r.Test, 0) ||
		r.Validation < 0 || r.Test < 0 || r.Validation+r.Test >= 1 {
		return errors.New("eval: validation and test ratios must be finite, non-negative, and sum to less than 1")
	}
	return nil
}

// DatasetVersion is a write-once manifest under datasets/<id>/versions/v<N>.json
// (REQ-DATA-06). It is independent of subsequent reviews and source runs.
type DatasetVersion struct {
	SchemaVersion int                 `json:"schemaVersion"`
	DatasetID     string              `json:"datasetId"`
	Version       int                 `json:"version"`
	Worker        string              `json:"worker"`
	GroupInput    string              `json:"groupInput,omitempty"`
	Ratios        SplitRatios         `json:"ratios"`
	CreatedAt     time.Time           `json:"createdAt"`
	Rows          []DatasetVersionRow `json:"rows"`
	Duplicates    []DatasetDuplicates `json:"duplicates"`
	Excluded      DatasetExcluded     `json:"excluded"`
	Digest        string              `json:"digest"`
}

// DatasetVersionRow pins the original output and the reviewed effective output.
type DatasetVersionRow struct {
	ExampleID           string   `json:"exampleId"`
	ExecutionID         string   `json:"executionId"`
	Node                string   `json:"node"`
	Group               string   `json:"group"`
	Split               Split    `json:"split"`
	Provider            string   `json:"provider"`
	Model               string   `json:"model"`
	InputHashes         []string `json:"inputHashes"`
	OriginalOutputHash  string   `json:"originalOutputHash"`
	EffectiveOutputHash string   `json:"effectiveOutputHash"`
	ReviewDecision      string   `json:"reviewDecision"`
}

// DatasetDuplicates preserves collapsed invocations, including those whose
// representative was excluded, so deduplication remains inspectable.
type DatasetDuplicates struct {
	ExampleID   string       `json:"exampleId"`
	Invocations []ExampleRef `json:"invocations"`
}

// DatasetExcluded counts distinct examples excluded by their effective review.
type DatasetExcluded struct {
	Rejected   int `json:"rejected"`
	Unreviewed int `json:"unreviewed"`
}

// FreezeDataset fixes the reviewed examples and their temporal group splits
// into the next immutable version (REQ-DATA-05/06). It never modifies sources.
func FreezeDataset(workspace, id string, ratios SplitRatios) (DatasetVersion, error) {
	if err := ratios.validate(); err != nil {
		return DatasetVersion{}, err
	}
	d, err := LoadDataset(workspace, id)
	if err != nil {
		return DatasetVersion{}, err
	}
	examples, err := Examples(workspace, id)
	if err != nil {
		return DatasetVersion{}, err
	}
	m := DatasetVersion{
		SchemaVersion: 1, DatasetID: id, Worker: d.Worker, GroupInput: d.GroupInput,
		Ratios: ratios, CreatedAt: time.Now().UTC(), Rows: []DatasetVersionRow{}, Duplicates: []DatasetDuplicates{},
	}
	groups := map[string][]Example{}
	for _, ex := range examples {
		if len(ex.Duplicates) > 0 {
			m.Duplicates = append(m.Duplicates, DatasetDuplicates{ExampleID: ex.ID, Invocations: ex.Duplicates})
		}
		switch {
		case ex.Review == nil:
			m.Excluded.Unreviewed++
		case ex.Review.Decision == DecisionReject:
			m.Excluded.Rejected++
		default:
			groups[ex.Group] = append(groups[ex.Group], ex)
		}
	}
	keys := make([]string, 0, len(groups))
	for key := range groups {
		keys = append(keys, key)
	}
	// Examples already arrive in execution-start order. The first approved
	// example in each group supplies its earliest timestamp (rejected and
	// unreviewed examples do not place a group in time).
	slices.SortFunc(keys, func(a, b string) int {
		if c := groups[a][0].StartedAt.Compare(groups[b][0].StartedAt); c != 0 {
			return c
		}
		return strings.Compare(a, b)
	})
	n := len(keys)
	nTest, nValidation := ceilShare(ratios.Test, n), ceilShare(ratios.Validation, n)
	nTrain := n - nTest - nValidation
	if nTrain <= 0 || (ratios.Test > 0 && nTest == 0) || (ratios.Validation > 0 && nValidation == 0) {
		return DatasetVersion{}, fmt.Errorf("eval: cannot freeze %d approved groups: requested splits leave train=%d, validation=%d, test=%d; add approved groups or reduce ratios", n, nTrain, nValidation, nTest)
	}
	for i, key := range keys {
		split := SplitTrain
		if i >= n-nTest {
			split = SplitTest
		} else if i >= nTrain {
			split = SplitValidation
		}
		for _, ex := range groups[key] {
			effective := ex.OutputHash
			if ex.Review.Decision == DecisionCorrect {
				effective = ex.Review.CorrectedOutputHash
			}
			m.Rows = append(m.Rows, DatasetVersionRow{
				ExampleID: ex.ID, ExecutionID: ex.ExecutionID, Node: ex.Node, Group: key, Split: split,
				Provider: ex.Provider, Model: ex.Model, InputHashes: ex.InputHashes,
				OriginalOutputHash: ex.OutputHash, EffectiveOutputHash: effective, ReviewDecision: ex.Review.Decision,
			})
		}
	}
	dir := filepath.Join(datasetDir(workspace, id), "versions")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return DatasetVersion{}, fmt.Errorf("eval: create versions directory: %w", err)
	}
	for {
		versions, err := datasetVersionNumbers(workspace, id)
		if err != nil {
			return DatasetVersion{}, err
		}
		m.Version = 1
		if len(versions) > 0 {
			m.Version = versions[len(versions)-1] + 1
		}
		b, err := json.Marshal(m)
		if err != nil {
			return DatasetVersion{}, err
		}
		m.Digest, err = datasetManifestDigest(b)
		if err != nil {
			return DatasetVersion{}, err
		}
		b, err = canonical.Marshal(m)
		if err != nil {
			return DatasetVersion{}, err
		}
		if err := validateDatasetJSON(validate.KindDatasetVersion, b); err != nil {
			return DatasetVersion{}, fmt.Errorf("eval: invalid dataset version: %w", err)
		}
		err = writeOnce(datasetVersionPath(workspace, id, m.Version), append(b, '\n'))
		if errors.Is(err, os.ErrExist) {
			continue // an overlapping freeze took this number; the digest covers it, so rebuild with the next
		}
		if err != nil {
			return DatasetVersion{}, err
		}
		return m, nil
	}
}

// ceilShare uses the ratio's shortest round-trip decimal representation (the
// same value JSON records) and exact arithmetic. This keeps 0.07 × 100 at 7
// without erasing positive shares or values just above an integer boundary.
// The caller validates that ratio is finite and in [0, 1), and n >= 0.
func ceilShare(ratio float64, n int) int {
	share, _ := new(big.Rat).SetString(strconv.FormatFloat(ratio, 'g', -1, 64))
	share.Mul(share, new(big.Rat).SetInt64(int64(n)))
	var quotient, remainder big.Int
	quotient.QuoRem(share.Num(), share.Denom(), &remainder)
	if remainder.Sign() > 0 {
		quotient.Add(&quotient, big.NewInt(1))
	}
	return int(quotient.Int64())
}

// LoadDatasetVersion validates a frozen manifest and its recorded digest before
// returning it, without re-reading examples or applying newer reviews.
func LoadDatasetVersion(workspace, id string, version int) (DatasetVersion, error) {
	d, err := LoadDataset(workspace, id)
	if err != nil {
		return DatasetVersion{}, err
	}
	if version < 1 {
		return DatasetVersion{}, errors.New("eval: dataset version must be positive")
	}
	b, err := os.ReadFile(datasetVersionPath(workspace, id, version))
	if err != nil {
		return DatasetVersion{}, fmt.Errorf("eval: read dataset %s@v%d: %w", id, version, err)
	}
	if err := validateDatasetJSON(validate.KindDatasetVersion, b); err != nil {
		return DatasetVersion{}, fmt.Errorf("eval: invalid dataset %s@v%d: %w", id, version, err)
	}
	var m DatasetVersion
	if err := json.Unmarshal(b, &m); err != nil {
		return DatasetVersion{}, fmt.Errorf("eval: decode dataset version: %w", err)
	}
	if m.DatasetID != id || m.Version != version || m.Worker != d.Worker || m.GroupInput != d.GroupInput {
		return DatasetVersion{}, errors.New("eval: dataset version identity does not match its dataset or filename")
	}
	if err := m.Ratios.validate(); err != nil {
		return DatasetVersion{}, err
	}
	digest, err := datasetManifestDigest(b)
	if err != nil {
		return DatasetVersion{}, err
	}
	if digest != m.Digest {
		return DatasetVersion{}, fmt.Errorf("eval: dataset %s@v%d manifest digest mismatch", id, version)
	}
	return m, nil
}

// DatasetVersions returns validated manifests in numeric version order.
func DatasetVersions(workspace, id string) ([]DatasetVersion, error) {
	if _, err := LoadDataset(workspace, id); err != nil {
		return nil, err
	}
	numbers, err := datasetVersionNumbers(workspace, id)
	if err != nil {
		return nil, err
	}
	out := make([]DatasetVersion, 0, len(numbers))
	for _, n := range numbers {
		m, err := LoadDatasetVersion(workspace, id, n)
		if err != nil {
			return nil, err
		}
		out = append(out, m)
	}
	return out, nil
}

func datasetVersionPath(workspace, id string, version int) string {
	return filepath.Join(datasetDir(workspace, id), "versions", fmt.Sprintf("v%d.json", version))
}

var datasetVersionName = regexp.MustCompile(`^v([1-9][0-9]*)\.json$`)

func datasetVersionNumbers(workspace, id string) ([]int, error) {
	entries, err := os.ReadDir(filepath.Join(datasetDir(workspace, id), "versions"))
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("eval: list dataset versions: %w", err)
	}
	var out []int
	for _, entry := range entries {
		match := datasetVersionName.FindStringSubmatch(entry.Name())
		if match == nil {
			continue
		}
		n, err := strconv.Atoi(match[1])
		if err != nil {
			return nil, fmt.Errorf("eval: invalid dataset version filename %q: %w", entry.Name(), err)
		}
		out = append(out, n)
	}
	slices.Sort(out)
	return out, nil
}

// Hash the stored document, preserving number precision and rejecting unknown
// fields via schema validation at the call sites. REQ-DATA-06 excludes these
// three fields so identical content keeps one identity; the filename check binds the version.
func datasetManifestDigest(b []byte) (string, error) {
	var doc map[string]json.RawMessage
	if err := json.Unmarshal(b, &doc); err != nil {
		return "", err
	}
	delete(doc, "digest")
	delete(doc, "createdAt")
	delete(doc, "version")
	return canonical.Hash(doc)
}
