package providers

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/thettteus/workflow-execution-engine/core/domain"
)

// LocalServer is a fixed, keyless OpenAI-compatible endpoint supported by discovery.
type LocalServer struct {
	ID      string   `json:"id"`
	Label   string   `json:"label"`
	BaseURL string   `json:"baseUrl"`
	Models  []string `json:"models"`
}

func LocalServers() []LocalServer {
	host := "127.0.0.1"
	if os.Getenv("WEE_LOCAL_MODEL_HOST") == "host.docker.internal" {
		host = "host.docker.internal"
	}
	return []LocalServer{
		{ID: "local-mlx", Label: "MLX / llama.cpp", BaseURL: "http://" + host + ":8080/v1"},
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
			models, err := localModels(ctx, servers[i])
			if err == nil {
				servers[i].Models = models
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
	return listModels(ctx, localProbeClient, server.BaseURL, "")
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
	return listModels(ctx, http.DefaultClient, baseURL, key)
}

func listModels(ctx context.Context, client *http.Client, baseURL, key string) ([]string, error) {
	url := strings.TrimRight(baseURL, "/") + "/models"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, fmt.Errorf("bad base URL: %w", err)
	}
	if key != "" {
		req.Header.Set("Authorization", "Bearer "+key)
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
		Data *[]struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&body); err != nil || body.Data == nil {
		return nil, fmt.Errorf("%s did not return an OpenAI-compatible model list", url)
	}
	models := make([]string, 0, len(*body.Data))
	for _, m := range *body.Data {
		if strings.TrimSpace(m.ID) != "" {
			models = append(models, strings.TrimSpace(m.ID))
		}
	}
	slices.Sort(models)
	return slices.Compact(models), nil
}
