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
		_, _ = w.Write([]byte(`{"data":[{"id":"qwen:8b"},{"id":"qwen:4b"},{"id":"qwen:8b"},{"id":""}]}`))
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
	if len(servers) != 1 || servers[0].ID != "catalog" || !slices.Equal(servers[0].Models, []string{"qwen:4b", "qwen:8b"}) {
		t.Fatalf("unexpected discovery results %+v", servers)
	}
	if redirected.Load() {
		t.Fatal("the probe followed a redirect")
	}
}
