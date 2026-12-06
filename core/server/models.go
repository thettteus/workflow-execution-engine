package server

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"sort"
	"strings"
	"time"

	"github.com/thettteus/workflow-execution-engine/core/settings"
)

// modelListTimeout bounds the call to a connection's /models endpoint, so a
// server that is down answers the check quickly.
const modelListTimeout = 5 * time.Second

// handleConnectionModels lists the models a saved OpenAI-compatible connection
// serves (REQ-MODEL-06), read from its /models endpoint with the connection's
// own key. The response carries model ids only, never the key.
func (s *Server) handleConnectionModels(w http.ResponseWriter, r *http.Request) {
	set, err := s.settings.Load()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	var conn *settings.Connection
	for i, c := range set.Connections {
		if c.ID == r.PathValue("id") && c.Kind == settings.ConnectionKindModelProvider {
			conn = &set.Connections[i]
		}
	}
	if conn == nil {
		http.Error(w, "no model connection with that id; save it in Settings first", http.StatusNotFound)
		return
	}
	if conn.Type != "openai-compatible" && conn.Type != "openai" {
		http.Error(w, "listing models is available for OpenAI-compatible connections", http.StatusBadRequest)
		return
	}
	if conn.BaseURL == "" {
		http.Error(w, "the connection has no base URL", http.StatusBadRequest)
		return
	}

	models, err := listModels(r.Context(), conn.BaseURL, os.Getenv(conn.SecretEnv))
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"models": models})
}

func listModels(ctx context.Context, baseURL, key string) ([]string, error) {
	ctx, cancel := context.WithTimeout(ctx, modelListTimeout)
	defer cancel()
	url := strings.TrimRight(baseURL, "/") + "/models"
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, fmt.Errorf("bad base URL: %w", err)
	}
	if key != "" {
		req.Header.Set("Authorization", "Bearer "+key)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, fmt.Errorf("could not reach %s: is the model server running?", url)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("%s answered %s", url, resp.Status)
	}
	var body struct {
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&body); err != nil {
		return nil, fmt.Errorf("%s did not return an OpenAI-compatible model list", url)
	}
	models := make([]string, 0, len(body.Data))
	for _, m := range body.Data {
		if m.ID != "" {
			models = append(models, m.ID)
		}
	}
	sort.Strings(models)
	return models, nil
}
