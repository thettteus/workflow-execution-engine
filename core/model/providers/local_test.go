package providers

import (
	"context"
	"net/http"
	"net/http/httptest"
	"slices"
	"sync/atomic"
	"testing"
)

// TestDiscoverLocalListsModelsWithoutCredentials verifies the fixed-probe client
// behavior independently of which local programs happen to be running (REQ-MODEL-08).
func TestDiscoverLocalListsModelsWithoutCredentials(t *testing.T) {
	t.Setenv("OPENAI_API_KEY", "test-key")
	var redirected atomic.Bool
	catalog := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "" {
			t.Error("discovery sent an Authorization header")
		}
		if r.URL.Path == "/redirect-target" {
			redirected.Store(true)
		}
		_, _ = w.Write([]byte(`{"data":[{"id":"qwen:8b"},{"id":"qwen:4b"},{"id":"qwen:8b"},{"id":"nomic-embed-text"},{"id":"bge-reranker-v2"},{"id":"rerank-me","model_type":"llm"},{"id":""}]}`))
	}))
	defer catalog.Close()
	redirect := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Redirect(w, r, catalog.URL+"/redirect-target", http.StatusFound)
	}))
	defer redirect.Close()

	servers := discoverLocal(context.Background(), []LocalServer{
		{ID: "catalog", BaseURL: catalog.URL + "/v1"},
		{ID: "redirect", BaseURL: redirect.URL},
	})
	if len(servers) != 1 || servers[0].ID != "catalog" || !slices.Equal(servers[0].Models, []string{"qwen:4b", "qwen:8b", "rerank-me"}) ||
		!slices.Equal(servers[0].Embeddings, []string{"nomic-embed-text"}) || !slices.Equal(servers[0].Rerankers, []string{"bge-reranker-v2"}) {
		t.Fatalf("unexpected discovery results %+v", servers)
	}
	if redirected.Load() {
		t.Fatal("the probe followed a redirect")
	}
}

// TestListHostedAsksTheProvider: the built-in providers' models come from their
// own catalog with their own auth, never a list written into wee.
func TestListHostedAsksTheProvider(t *testing.T) {
	t.Setenv("OPENAI_API_KEY", "oa-key")
	t.Setenv("ANTHROPIC_API_KEY", "an-key")
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.URL.Path == "/oa/models" && r.Header.Get("Authorization") == "Bearer oa-key":
			_, _ = w.Write([]byte(`{"data":[{"id":"gpt-5-mini"},{"id":"text-embedding-3-small"},{"id":"whisper-1"}]}`))
		case r.URL.Path == "/an/models" && r.Header.Get("X-Api-Key") == "an-key" && r.Header.Get("Anthropic-Version") != "" && r.URL.Query().Get("limit") == "1000":
			_, _ = w.Write([]byte(`{"data":[{"id":"claude-haiku-4-5"}]}`))
		default:
			http.Error(w, "bad request", http.StatusUnauthorized)
		}
	}))
	defer srv.Close()
	if got, err := ListHosted(context.Background(), "openai", srv.URL+"/oa"); err != nil || !slices.Equal(got, []string{"gpt-5-mini"}) {
		t.Errorf("openai = %v, %v; want only the chat model", got, err)
	}
	if got, err := ListHosted(context.Background(), "anthropic", srv.URL+"/an/"); err != nil || !slices.Equal(got, []string{"claude-haiku-4-5"}) {
		t.Errorf("anthropic = %v, %v", got, err)
	}
	t.Setenv("OPENAI_API_KEY", "")
	if _, err := ListHosted(context.Background(), "openai", srv.URL+"/oa"); err == nil {
		t.Error("openai without a key listed models")
	}
}
