package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/thettteus/workflow-execution-engine/core/settings"
)

// TestConnectionModelsListsWithTheConnectionKey is REQ-MODEL-06: the check
// reads the connection's /models with its own key and returns only ids.
func TestConnectionModelsListsWithTheConnectionKey(t *testing.T) {
	t.Setenv("LOCAL_TEST_KEY", "local-secret")
	var auth string
	model := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		auth = r.Header.Get("Authorization")
		if r.URL.Path != "/v1/models" {
			http.NotFound(w, r)
			return
		}
		_, _ = w.Write([]byte(`{"object":"list","data":[{"id":"qwen3:4b"},{"id":"mlx-community/Qwen3-4B-4bit"}]}`))
	}))
	defer model.Close()

	ws := t.TempDir()
	s := New(Config{Workspace: ws})
	if err := settings.New(ws).Save(settings.Settings{Connections: []settings.Connection{
		{ID: "local", Kind: settings.ConnectionKindModelProvider, Type: "openai-compatible", BaseURL: model.URL + "/v1/", SecretEnv: "LOCAL_TEST_KEY"},
		{ID: "claude", Kind: settings.ConnectionKindModelProvider, Type: "anthropic", BaseURL: model.URL},
		{ID: "down", Kind: settings.ConnectionKindModelProvider, Type: "openai-compatible", BaseURL: "http://127.0.0.1:1/v1"},
	}}); err != nil {
		t.Fatal(err)
	}

	get := func(id string) *httptest.ResponseRecorder {
		rec := httptest.NewRecorder()
		s.Handler().ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/connections/"+id+"/models", nil))
		return rec
	}
	rec := get("local")
	if rec.Code != http.StatusOK {
		t.Fatalf("status %d: %s", rec.Code, rec.Body)
	}
	var got struct{ Models []string }
	if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil {
		t.Fatal(err)
	}
	if strings.Join(got.Models, ",") != "mlx-community/Qwen3-4B-4bit,qwen3:4b" {
		t.Errorf("models = %v", got.Models)
	}
	if auth != "Bearer local-secret" {
		t.Errorf("Authorization = %q, want the connection's key", auth)
	}
	if strings.Contains(rec.Body.String(), "local-secret") {
		t.Error("response carries the key")
	}
	for id, want := range map[string]int{"missing": http.StatusNotFound, "claude": http.StatusBadRequest, "down": http.StatusBadGateway} {
		if rec := get(id); rec.Code != want {
			t.Errorf("%s: status %d, want %d (%s)", id, rec.Code, want, rec.Body)
		}
	}
}
