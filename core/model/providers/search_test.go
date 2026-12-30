package providers

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
)

// TestSearchModels verifies the two requests of REQ-TOOL-12 and REQ-TOOL-13, and
// that no other server gets the documents.
func TestSearchModels(t *testing.T) {
	var body struct {
		Model     string
		Input     []string
		Query     string
		Documents []string
	}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if err := json.NewDecoder(r.Body).Decode(&body); err != nil && r.Method == http.MethodPost || r.Header.Get("Authorization") != "" {
			t.Errorf("request: %v, %v", err, r.Header)
		}
		switch r.URL.Path {
		case "/v1/embeddings":
			_, _ = w.Write([]byte(`{"data":[{"index":1,"embedding":[0,1]},{"index":0,"embedding":[1,0]}]}`))
		case "/v1/models":
			_, _ = w.Write([]byte(`{"data":[{"id":"r"}]}`))
		case "/v1/rerank":
			_, _ = w.Write([]byte(`{"results":[{"index":1,"relevance_score":0.9},{"index":0,"relevance_score":0}]}`))
		}
	}))
	defer srv.Close()
	servers := []LocalServer{{ID: "local-omlx", Label: "oMLX", BaseURL: srv.URL + "/v1"}}
	ctx := context.Background()

	numbers, err := embed(ctx, servers, "local-omlx:Qwen3-Embedding:4bit", []string{"a", "b"})
	if err != nil || !slices.Equal(numbers[0], []float32{1, 0}) || !slices.Equal(numbers[1], []float32{0, 1}) {
		t.Fatalf("embed = %v, %v; want the order of the texts", numbers, err)
	}
	if body.Model != "Qwen3-Embedding:4bit" || !slices.Equal(body.Input, []string{"a", "b"}) {
		t.Fatalf("asked %+v", body)
	}
	scores, err := rerank(ctx, servers, "local-omlx:r", "q", []string{"a", "b"})
	if err != nil || !slices.Equal(scores, []float64{0, 0.9}) || body.Query != "q" || len(body.Documents) != 2 {
		t.Fatalf("rerank = %v, %v for %+v", scores, err, body)
	}

	if _, err := rerank(ctx, servers, "local-omlx:r", "q", []string{"a", "b", "c"}); err == nil {
		t.Error("an answer without a score for every text was accepted")
	}
	if _, err := embed(ctx, servers, "openai:text-embedding-3-small", []string{"a"}); err == nil || !strings.Contains(err.Error(), "on this computer") {
		t.Errorf("a hosted model got the documents: %v", err)
	}

	// Before a run starts.
	if err := checkSearchModels(ctx, servers, []string{"local-omlx:r", "local-omlx:r"}); err != nil {
		t.Errorf("a listed model was refused: %v", err)
	}
	if err := checkSearchModels(ctx, servers, []string{"local-omlx:gone"}); err == nil || !strings.Contains(err.Error(), "gone") {
		t.Errorf("a model that the server does not list: %v", err)
	}
	srv.Close()
	if err := checkSearchModels(ctx, servers, []string{"local-omlx:r"}); err == nil || !strings.Contains(err.Error(), "offline") {
		t.Errorf("a server that is off: %v", err)
	}
}
