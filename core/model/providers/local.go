package providers

import (
	"cmp"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"regexp"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/thettteus/workflow-execution-engine/core/domain"
)

// localExtra turns off the thinking phase of reasoning models such as Qwen3.
// Otherwise it spends a Worker's max_tokens before the answer starts, and the
// output fails the Contract as empty JSON.
// shortcut: verified on MLX only; if Ollama or LM Studio reject the key, send it per server.
var localExtra = map[string]any{"chat_template_kwargs": map[string]any{"enable_thinking": false}}

// LocalServer is a fixed, keyless OpenAI-compatible endpoint supported by discovery.
type LocalServer struct {
	ID      string   `json:"id"`
	Label   string   `json:"label"`
	BaseURL string   `json:"baseUrl"`
	Models  []string `json:"models"`
	// Models for a search of documents, by what the server or their names say (ADR 0035).
	Embeddings []string `json:"embeddings,omitempty"`
	Rerankers  []string `json:"rerankers,omitempty"`
}

func LocalServers() []LocalServer {
	host := "127.0.0.1"
	if os.Getenv("WEE_LOCAL_MODEL_HOST") == "host.docker.internal" {
		host = "host.docker.internal"
	}
	return []LocalServer{
		{ID: "local-mlx", Label: "MLX / llama.cpp", BaseURL: "http://" + host + ":8080/v1"},
		{ID: "local-omlx", Label: "oMLX", BaseURL: "http://" + host + ":8000/v1"},
		{ID: "local-ollama", Label: "Ollama", BaseURL: "http://" + host + ":11434/v1"},
		{ID: "local-studio", Label: "LM Studio", BaseURL: "http://" + host + ":1234/v1"},
	}
}

// DiscoverLocal probes only the fixed endpoints. Direct requests carry no
// credentials and cannot follow redirects or use a configured HTTP proxy.
func DiscoverLocal(ctx context.Context) []LocalServer {
	return discoverLocal(ctx, LocalServers())
}

func discoverLocal(ctx context.Context, servers []LocalServer) []LocalServer {
	var wg sync.WaitGroup
	for i := range servers {
		wg.Add(1)
		go func() {
			defer wg.Done()
			models, err := listModels(ctx, localProbeClient, modelsURL(servers[i].BaseURL), nil)
			if err == nil {
				servers[i].Models = []string{}
				for _, m := range models {
					list := &servers[i].Models
					switch m.kind() {
					case "reranker":
						list = &servers[i].Rerankers
					case "embedding":
						list = &servers[i].Embeddings
					}
					*list = append(*list, m.ID)
				}
			}
		}()
	}
	wg.Wait()
	return slices.DeleteFunc(servers, func(s LocalServer) bool { return s.Models == nil })
}

var localProbeClient = &http.Client{
	Transport: &http.Transport{},
	Timeout:   1500 * time.Millisecond,
	CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	},
}

func localCompletionClient() *http.Client {
	return &http.Client{
		Transport:     localProbeClient.Transport,
		Timeout:       CompatibleTimeout,
		CheckRedirect: localProbeClient.CheckRedirect,
	}
}

func localModels(ctx context.Context, server LocalServer) ([]string, error) {
	return ids(listModels(ctx, localProbeClient, modelsURL(server.BaseURL), nil))
}

// CheckLocalModels rejects unreachable or missing models at the built-in
// endpoints before starting a run. Saved connections own their aliases.
func CheckLocalModels(ctx context.Context, cfg Config, workers map[string]domain.Worker) error {
	for _, server := range LocalServers() {
		if _, configured := cfg.OpenAICompatible[server.ID]; configured {
			continue
		}
		models := []string{}
		for _, worker := range workers {
			if worker.Model.Provider == server.ID {
				models = append(models, worker.Model.Model)
			}
		}
		if len(models) == 0 {
			continue
		}
		listed, err := localModels(ctx, server)
		if err != nil {
			return fmt.Errorf("%s is offline at %s. Start it and try again", server.Label, server.BaseURL)
		}
		slices.Sort(models)
		for _, id := range slices.Compact(models) {
			if !slices.Contains(listed, id) {
				return fmt.Errorf("%s does not list model %q. Load it or choose a listed model", server.Label, id)
			}
		}
	}
	return nil
}

// ListModels reads the OpenAI-compatible model catalog for a saved connection.
func ListModels(ctx context.Context, baseURL, key string) ([]string, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	var h http.Header
	if key != "" {
		h = http.Header{"Authorization": {"Bearer " + key}}
	}
	return ids(listModels(ctx, http.DefaultClient, modelsURL(baseURL), h))
}

// ListAnthropicModels reads Anthropic's model catalog, which shares the
// {"data":[{"id"}]} shape but authenticates with its own headers.
func ListAnthropicModels(ctx context.Context, baseURL, key string) ([]string, error) {
	ctx, cancel := context.WithTimeout(ctx, 5*time.Second)
	defer cancel()
	h := http.Header{"X-Api-Key": {key}, "Anthropic-Version": {"2023-06-01"}}
	return ids(listModels(ctx, http.DefaultClient, modelsURL(baseURL)+"?limit=1000", h))
}

func modelsURL(baseURL string) string { return strings.TrimRight(baseURL, "/") + "/models" }

type listedModel struct {
	ID   string `json:"id"`
	Type string `json:"model_type"` // oMLX says it, other servers do not
}

func ids(models []listedModel, err error) ([]string, error) {
	if err != nil {
		return nil, err
	}
	out := make([]string, len(models))
	for i, m := range models {
		out[i] = m.ID
	}
	return out, nil
}

func listModels(ctx context.Context, client *http.Client, url string, header http.Header) ([]listedModel, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, fmt.Errorf("bad base URL: %w", err)
	}
	for k, v := range header {
		req.Header[k] = v
	}
	resp, err := client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("could not reach %s: is the model server running?", url)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%s answered %s", url, resp.Status)
	}
	var body struct {
		Data *[]listedModel `json:"data"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&body); err != nil || body.Data == nil {
		return nil, fmt.Errorf("%s did not return an OpenAI-compatible model list", url)
	}
	models := make([]listedModel, 0, len(*body.Data))
	for _, m := range *body.Data {
		if m.ID = strings.TrimSpace(m.ID); m.ID != "" {
			models = append(models, m)
		}
	}
	slices.SortFunc(models, func(a, b listedModel) int { return strings.Compare(a.ID, b.ID) })
	return slices.CompactFunc(models, func(a, b listedModel) bool { return a.ID == b.ID }), nil
}

// nonChat marks OpenAI catalog entries the chat endpoint cannot answer.
// shortcut: name patterns, not a capability flag (the catalog has none); extend as OpenAI adds kinds.
var nonChat = regexp.MustCompile(`embedding|whisper|tts|dall-e|moderation|image|realtime|audio|transcribe|search|babbage|davinci|sora|computer-use`)

// ListHosted lists the models a built-in provider ("openai", "anthropic")
// serves to the key wee runs with, so the UI offers what the provider has
// rather than a list written into wee. An empty baseURL means the public API.
func ListHosted(ctx context.Context, provider, baseURL string) ([]string, error) {
	switch provider {
	case "openai":
		key := os.Getenv("OPENAI_API_KEY")
		if key == "" {
			return nil, fmt.Errorf("set OPENAI_API_KEY where wee runs to list OpenAI's models")
		}
		models, err := ListModels(ctx, cmp.Or(baseURL, "https://api.openai.com/v1"), key)
		return slices.DeleteFunc(models, nonChat.MatchString), err
	case "anthropic":
		key := os.Getenv("ANTHROPIC_API_KEY")
		if key == "" {
			return nil, fmt.Errorf("set ANTHROPIC_API_KEY where wee runs to list Anthropic's models")
		}
		return ListAnthropicModels(ctx, cmp.Or(baseURL, "https://api.anthropic.com/v1"), key)
	}
	return nil, fmt.Errorf("%q is not a built-in provider", provider)
}
