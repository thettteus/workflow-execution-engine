package server

import (
	"net/http"
	"os"
	"slices"

	"github.com/thettteus/workflow-execution-engine/core/model/providers"
	"github.com/thettteus/workflow-execution-engine/core/settings"
)

func (s *Server) handleLocalModels(w http.ResponseWriter, r *http.Request) {
	set, err := s.settings.Load()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	servers := providers.DiscoverLocal(r.Context())
	// A saved connection owns its alias. Keep other aliases available.
	servers = slices.DeleteFunc(servers, func(server providers.LocalServer) bool {
		return slices.ContainsFunc(set.Connections, func(conn settings.Connection) bool {
			return conn.Kind == settings.ConnectionKindModelProvider &&
				conn.ID == server.ID
		})
	})
	writeJSON(w, http.StatusOK, servers)
}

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
	if conn == nil && (r.PathValue("id") == "openai" || r.PathValue("id") == "anthropic") {
		// A built-in provider without a saved connection: ask it with the key wee runs with.
		models, err := providers.ListHosted(r.Context(), r.PathValue("id"), set.ProviderBaseURLs[r.PathValue("id")])
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadGateway)
			return
		}
		writeJSON(w, http.StatusOK, map[string]any{"models": models})
		return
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

	models, err := providers.ListModels(r.Context(), conn.BaseURL, os.Getenv(conn.SecretEnv))
	if err != nil {
		http.Error(w, err.Error(), http.StatusBadGateway)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"models": models})
}
