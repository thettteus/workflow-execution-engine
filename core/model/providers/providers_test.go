package providers_test

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/thettteus/workflow-execution-engine/core/model"
	"github.com/thettteus/workflow-execution-engine/core/model/providers"
)

func TestConfiguredRegistersOpenAICompatibleProviderByConnectionID(t *testing.T) {
	reg := providers.Configured(providers.Config{
		OpenAICompatible: map[string]providers.Compatible{"kimi": {BaseURL: "https://api.moonshot.ai/v1"}},
	})
	if _, err := reg.Get("kimi"); err != nil {
		t.Fatalf("Get(kimi): %v", err)
	}
}

// TestCompatibleEndpointGetsOnlyItsOwnKey: an OpenAI-compatible connection
// sends the key its connection names, and a keyless one sends none; neither
// ever receives OPENAI_API_KEY.
func TestCompatibleEndpointGetsOnlyItsOwnKey(t *testing.T) {
	t.Setenv("OPENAI_API_KEY", "openai-canary")
	t.Setenv("KIMI_TEST_KEY", "kimi-key")
	got := map[string]string{}
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		got[r.URL.Path] = r.Header.Get("Authorization")
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[{"message":{"role":"assistant","content":"{}"}}]}`))
	}))
	defer srv.Close()

	reg := providers.Configured(providers.Config{OpenAICompatible: map[string]providers.Compatible{
		"kimi":  {BaseURL: srv.URL + "/kimi", KeyEnv: "KIMI_TEST_KEY"},
		"local": {BaseURL: srv.URL + "/local"},
	}})
	for _, name := range []string{"kimi", "local"} {
		p, err := reg.Get(name)
		if err != nil {
			t.Fatal(err)
		}
		if _, err := p.Complete(context.Background(), []model.Message{{Role: model.RoleUser, Content: "hi"}}, model.Params{Model: "m"}); err != nil {
			t.Fatalf("%s: %v", name, err)
		}
	}
	if a := got["/kimi/chat/completions"]; a != "Bearer kimi-key" {
		t.Errorf("kimi Authorization = %q, want its own key", a)
	}
	if a := got["/local/chat/completions"]; a != "" {
		t.Errorf("keyless endpoint got Authorization %q", a)
	}
}
