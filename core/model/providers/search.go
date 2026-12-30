package providers

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"time"
)

var (
	rerankerName  = regexp.MustCompile(`(?i)rerank`)
	embeddingName = regexp.MustCompile(`(?i)embed|minilm|bge|paraphrase`)
)

// kind tells the two kinds of model that help a search of documents (ADR 0035)
// from the others, by what the server says, or else by the name. It only puts a
// model in a group of the list: a person can choose any one for any use.
func (m listedModel) kind() string {
	switch {
	case m.Type != "":
		return m.Type
	case rerankerName.MatchString(m.ID):
		return "reranker"
	case embeddingName.MatchString(m.ID):
		return "embedding"
	}
	return ""
}

// searchTimeout is for one request: a model that was not loaded takes a while to start.
const searchTimeout = 2 * time.Minute

// Embed asks the embedding model ref ("server:model") for the numbers of each text.
func Embed(ctx context.Context, ref string, texts []string) ([][]float32, error) {
	return embed(ctx, LocalServers(), ref, texts)
}

// Rerank asks the reranker ref ("server:model") how well each text answers the question.
func Rerank(ctx context.Context, ref, question string, texts []string) ([]float64, error) {
	return rerank(ctx, LocalServers(), ref, question, texts)
}

// CheckSearchModels fails when a model that a search names ("server:model") is
// not one that a running server of this computer lists.
func CheckSearchModels(ctx context.Context, refs []string) error {
	return checkSearchModels(ctx, LocalServers(), refs)
}

func checkSearchModels(ctx context.Context, servers []LocalServer, refs []string) error {
	slices.Sort(refs)
	for _, ref := range slices.Compact(refs) {
		server, name, err := localModel(servers, ref)
		if err != nil {
			return err
		}
		listed, err := localModels(ctx, server)
		if err != nil {
			return fmt.Errorf("%s is offline at %s. Start it, or run the search without %s", server.Label, server.BaseURL, name)
		}
		if !slices.Contains(listed, name) {
			return fmt.Errorf("%s does not list model %q. Load it, or choose another one for the search", server.Label, name)
		}
	}
	return nil
}

// localModel finds the server of a model named "server:model". Only the servers
// of this computer count: every document goes in the requests of a search (ADR 0035).
func localModel(servers []LocalServer, ref string) (LocalServer, string, error) {
	id, name, _ := strings.Cut(ref, ":")
	for _, server := range servers {
		if server.ID == id && name != "" {
			return server, name, nil
		}
	}
	return LocalServer{}, "", fmt.Errorf("%q is not a model of a model server on this computer; wee models lists them", ref)
}

func embed(ctx context.Context, servers []LocalServer, ref string, texts []string) ([][]float32, error) {
	var answer struct {
		Data []struct {
			Index     int       `json:"index"`
			Embedding []float32 `json:"embedding"`
		} `json:"data"`
	}
	if err := askLocal(ctx, servers, ref, "/embeddings", map[string]any{"input": texts}, &answer); err != nil {
		return nil, err
	}
	out := make([][]float32, len(texts))
	for _, d := range answer.Data {
		if d.Index >= 0 && d.Index < len(out) {
			out[d.Index] = d.Embedding
		}
	}
	for _, v := range out {
		if len(v) == 0 || len(v) != len(out[0]) {
			return nil, fmt.Errorf("%s did not answer for every text", ref)
		}
	}
	return out, nil
}

func rerank(ctx context.Context, servers []LocalServer, ref, question string, texts []string) ([]float64, error) {
	var answer struct {
		Results []struct {
			Index int      `json:"index"`
			Score *float64 `json:"relevance_score"`
		} `json:"results"`
	}
	if err := askLocal(ctx, servers, ref, "/rerank", map[string]any{"query": question, "documents": texts, "top_n": len(texts)}, &answer); err != nil {
		return nil, err
	}
	out := make([]float64, len(texts))
	scored := map[int]bool{}
	for _, r := range answer.Results {
		if r.Index >= 0 && r.Index < len(out) && r.Score != nil {
			out[r.Index], scored[r.Index] = *r.Score, true
		}
	}
	if len(scored) != len(texts) {
		return nil, fmt.Errorf("%s did not answer for every text", ref)
	}
	return out, nil
}

func askLocal(ctx context.Context, servers []LocalServer, ref, path string, body map[string]any, answer any) error {
	server, name, err := localModel(servers, ref)
	if err != nil {
		return err
	}
	body["model"] = name
	data, err := json.Marshal(body)
	if err != nil {
		return err
	}
	ctx, cancel := context.WithTimeout(ctx, searchTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, server.BaseURL+path, bytes.NewReader(data))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	resp, err := localCompletionClient().Do(req)
	if err != nil {
		return fmt.Errorf("%s did not answer at %s", server.Label, server.BaseURL)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		said, _ := io.ReadAll(io.LimitReader(resp.Body, 300))
		return fmt.Errorf("%s answered %s for %s: %s", server.Label, resp.Status, name, strings.TrimSpace(string(said)))
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 64<<20)).Decode(answer); err != nil {
		return fmt.Errorf("%s gave an answer that WEE cannot read for %s", server.Label, name)
	}
	return nil
}
