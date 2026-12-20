package server

import (
	"encoding/json"
	"net/http"

	"github.com/thettteus/workflow-execution-engine/core/eval"
	"github.com/thettteus/workflow-execution-engine/core/store"
)

// Dataset handlers expose core/eval's dataset operations to the workspace UI
// (REQ-DATA-10). They hold no logic of their own; core/eval validates every
// request and its errors are returned as 400s, as annotations are.

// datasetExample is an example with its content (base64, as audit records
// carry it), so the UI can show it without a request per artifact. Content of
// an artifact no longer in the store is omitted.
type datasetExample struct {
	eval.Example
	InputContent     [][]byte `json:"inputContent"`
	OutputContent    []byte   `json:"outputContent,omitempty"`
	CorrectedContent []byte   `json:"correctedContent,omitempty"`
}

const datasetBodyLimit = 1 << 20 // a corrected output is the largest body

func (s *Server) handleDatasetList(w http.ResponseWriter, _ *http.Request) {
	list, err := eval.ListDatasets(s.workspace)
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, list)
}

func (s *Server) handleDatasetCreate(w http.ResponseWriter, r *http.Request) {
	var d eval.Dataset
	if !decodeDatasetBody(w, r, &d) {
		return
	}
	if err := eval.CreateDataset(s.workspace, d); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	writeJSON(w, http.StatusCreated, d)
}

func (s *Server) handleDatasetExamples(w http.ResponseWriter, r *http.Request) {
	examples, err := eval.Examples(s.workspace, r.PathValue("id"))
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	st := store.New(s.workspace)
	content := func(hash string) []byte {
		b, _ := st.Get(hash) // missing content is shown as unavailable, not a failed list
		return b
	}
	out := make([]datasetExample, len(examples))
	for i, ex := range examples {
		out[i] = datasetExample{Example: ex, InputContent: make([][]byte, len(ex.InputHashes)), OutputContent: content(ex.OutputHash)}
		for j, h := range ex.InputHashes {
			out[i].InputContent[j] = content(h)
		}
		if ex.Review != nil && ex.Review.CorrectedOutputHash != "" {
			out[i].CorrectedContent = content(ex.Review.CorrectedOutputHash)
		}
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) handleDatasetReview(w http.ResponseWriter, r *http.Request) {
	var body struct {
		Decision  string  `json:"decision"`
		Reason    string  `json:"reason"`
		Corrected *string `json:"corrected"`
	}
	if !decodeDatasetBody(w, r, &body) {
		return
	}
	var corrected []byte
	if body.Corrected != nil {
		corrected = []byte(*body.Corrected)
	}
	review, err := eval.ReviewExample(s.workspace, r.PathValue("id"), r.PathValue("example"), body.Decision, body.Reason, corrected)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	writeJSON(w, http.StatusOK, review)
}

func (s *Server) handleDatasetVersions(w http.ResponseWriter, r *http.Request) {
	versions, err := eval.DatasetVersions(s.workspace, r.PathValue("id"))
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	writeJSON(w, http.StatusOK, versions)
}

func (s *Server) handleDatasetFreeze(w http.ResponseWriter, r *http.Request) {
	var ratios eval.SplitRatios
	if !decodeDatasetBody(w, r, &ratios) {
		return
	}
	m, err := eval.FreezeDataset(s.workspace, r.PathValue("id"), ratios)
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	writeJSON(w, http.StatusCreated, m)
}

func decodeDatasetBody(w http.ResponseWriter, r *http.Request, v any) bool {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, datasetBodyLimit))
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		http.Error(w, "invalid request body: "+err.Error(), http.StatusBadRequest)
		return false
	}
	return true
}
