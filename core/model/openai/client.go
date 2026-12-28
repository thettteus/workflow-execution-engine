// Package openai is a hand-rolled net/http client for the OpenAI
// chat-completions API, implementing model.Provider (ADR 0006). No vendor SDK.
// Its base URL is configurable, so any OpenAI-compatible endpoint — Ollama,
// vLLM, llama.cpp server — works as a provider with zero engine changes
// (REQ-MODEL-04); the API key is optional for keyless local endpoints.
//
// Nothing in this package's request/response types is visible to the engine: the
// only exported surface is New (returning a model.Provider). Request headers are
// never logged (NFR-SEC-01).
package openai

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/thettteus/workflow-execution-engine/core/model"
	"github.com/thettteus/workflow-execution-engine/core/model/internal/refusal"
	"github.com/thettteus/workflow-execution-engine/core/model/internal/sse"
)

// defaultBaseURL is the public OpenAI API root. Override it with WithBaseURL to
// target an OpenAI-compatible endpoint.
const defaultBaseURL = "https://api.openai.com/v1"
const maxResponseBytes int64 = 1 << 20

// Client is a model.Provider backed by the OpenAI chat-completions API.
type Client struct {
	baseURL string
	apiKey  string
	keySet  bool // the key came from WithAPIKey, not OPENAI_API_KEY
	http    *http.Client
	timeout time.Duration
	extra   map[string]any
}

// Option configures a Client.
type Option func(*Client)

// WithBaseURL points the client at an OpenAI-compatible endpoint (trailing
// slashes are trimmed). Use it for Ollama/vLLM/llama.cpp or a proxy.
func WithBaseURL(u string) Option { return func(c *Client) { c.baseURL = strings.TrimRight(u, "/") } }

// WithAPIKey sets the bearer key explicitly, overriding OPENAI_API_KEY. An empty
// key means no Authorization header is sent (keyless local endpoints).
func WithAPIKey(k string) Option { return func(c *Client) { c.apiKey, c.keySet = k, true } }

// WithHTTPClient supplies a custom *http.Client (timeouts, transport). See
// WithTimeout for what its Timeout means to a stream.
func WithHTTPClient(h *http.Client) Option { return func(c *Client) { c.http = h } }

// WithExtra adds request keys this endpoint needs on every call. A Worker's own
// params override them.
func WithExtra(extra map[string]any) Option { return func(c *Client) { c.extra = extra } }

// WithTimeout sets the HTTP client timeout when a custom client is not supplied.
// It bounds a whole answer. A stream has no total time: it ends when the model
// sends nothing for this long, or for sse.Silence when that is longer.
func WithTimeout(d time.Duration) Option { return func(c *Client) { c.timeout = d } }

// New builds a Client. By default it reads OPENAI_API_KEY and targets the public
// API with a 60s timeout. It returns a model.Provider so callers never depend on
// this package's concrete type (REQ-MODEL-01).
func New(opts ...Option) model.Provider {
	c := &Client{
		baseURL: defaultBaseURL,
		apiKey:  os.Getenv("OPENAI_API_KEY"),
		timeout: 60 * time.Second,
	}
	for _, o := range opts {
		o(c)
	}
	if c.http == nil {
		c.http = &http.Client{Timeout: c.timeout}
	}
	return c
}

// wire types — private; never cross the model.Provider boundary.
type chatMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type usage struct {
	PromptTokens     int64 `json:"prompt_tokens"`
	CompletionTokens int64 `json:"completion_tokens"`
	// The parts of PromptTokens that OpenAI had from an earlier call and kept for
	// the next one, by itself.
	PromptTokensDetails struct {
		CachedTokens     int64 `json:"cached_tokens"`
		CacheWriteTokens int64 `json:"cache_write_tokens"`
	} `json:"prompt_tokens_details"`
}

// cached is never more than what was read, whatever a compatible server says: the
// cost of a call must not go below zero.
func (u usage) cached() int64 { return min(u.PromptTokensDetails.CachedTokens, u.PromptTokens) }

// written is what the newest models charge more for. The rest of the input is
// the most it can be.
func (u usage) written() int64 {
	return max(0, min(u.PromptTokensDetails.CacheWriteTokens, u.PromptTokens-u.cached()))
}

type chatResponse struct {
	Choices []struct {
		Message      chatMessage `json:"message"`
		FinishReason string      `json:"finish_reason"`
	} `json:"choices"`
	Usage usage `json:"usage"`
}

type chatChunk struct {
	Choices []struct {
		Delta struct {
			Content string `json:"content"`
			// Compatible servers send a model's reasoning under either name.
			Reasoning        string `json:"reasoning"`
			ReasoningContent string `json:"reasoning_content"`
		} `json:"delta"`
		FinishReason string `json:"finish_reason"`
	} `json:"choices"`
	Usage *usage `json:"usage"`
	Error *struct {
		Message string `json:"message"`
	} `json:"error"`
}

// cut is the finish reason of an answer that reached the output limit.
const cut = "length"

// errTooLong is fatal: a model that never stops would do the same again.
var errTooLong = &model.FatalError{Err: fmt.Errorf("openai: response exceeded %d bytes; refusing partial output", maxResponseBytes)}

// Complete implements model.Provider.
func (c *Client) Complete(ctx context.Context, messages []model.Message, params model.Params) (model.Response, error) {
	req, err := c.request(ctx, messages, params, nil)
	if err != nil {
		return model.Response{}, err
	}
	resp, err := c.http.Do(req)
	if err != nil {
		// Transport failures (timeouts, connection resets) are transient.
		return model.Response{}, &model.TransientError{Err: fmt.Errorf("openai: request failed: %w", err)}
	}
	defer resp.Body.Close()
	return readWhole(resp)
}

// Stream implements model.Streamer.
func (c *Client) Stream(ctx context.Context, messages []model.Message, params model.Params, onDelta func(model.Delta)) (model.Response, error) {
	req, err := c.request(ctx, messages, params, map[string]any{
		"stream": true, "stream_options": map[string]any{"include_usage": true},
	})
	if err != nil {
		return model.Response{}, err
	}
	resp, err := sse.Open(c.http, req, max(c.http.Timeout, sse.Silence))
	if err != nil {
		return model.Response{}, &model.TransientError{Err: fmt.Errorf("openai: request failed: %w", err)}
	}
	defer resp.Body.Close()
	whole := func(out model.Response, err error) (model.Response, error) {
		if err == nil {
			onDelta(model.Delta{Text: out.Content})
		}
		return out, err
	}
	switch {
	case resp.StatusCode == http.StatusBadRequest || resp.StatusCode == http.StatusUnprocessableEntity:
		// Some compatible servers refuse the streaming fields. Any other cause
		// fails the same way again, with the server's own words.
		return whole(c.Complete(ctx, messages, params))
	case resp.StatusCode != http.StatusOK || !strings.HasPrefix(resp.Header.Get("Content-Type"), "text/event-stream"):
		return whole(readWhole(resp))
	}

	var out model.Response
	var text strings.Builder
	var size int64 // of the answer and the reasoning
	finished := false
	err = sse.Events(resp.Body, func(data []byte) error {
		if string(data) == "[DONE]" {
			finished = true
			return io.EOF
		}
		var chunk chatChunk
		if err := json.Unmarshal(data, &chunk); err != nil {
			return fmt.Errorf("decode stream: %w", err)
		}
		if chunk.Error != nil {
			return errors.New(chunk.Error.Message)
		}
		if chunk.Usage != nil {
			out.InputTokens, out.OutputTokens = chunk.Usage.PromptTokens, chunk.Usage.CompletionTokens
			out.CachedTokens, out.CacheWriteTokens = chunk.Usage.cached(), chunk.Usage.written()
		}
		if len(chunk.Choices) == 0 {
			return nil
		}
		choice := chunk.Choices[0]
		thought := choice.Delta.Reasoning + choice.Delta.ReasoningContent
		if size += int64(len(thought) + len(choice.Delta.Content)); size > maxResponseBytes {
			return errTooLong
		}
		if thought != "" {
			onDelta(model.Delta{Text: thought, Thinking: true})
		}
		if choice.Delta.Content != "" {
			text.WriteString(choice.Delta.Content)
			onDelta(model.Delta{Text: choice.Delta.Content})
		}
		if choice.FinishReason != "" {
			finished, out.Truncated = true, choice.FinishReason == cut
		}
		return nil
	})
	if err == nil && !finished {
		err = errors.New("the connection closed before the answer was complete")
	}
	if errors.Is(err, errTooLong) {
		return model.Response{}, errTooLong
	}
	if err != nil {
		return model.Response{}, &model.TransientError{Err: fmt.Errorf("openai: %w", err)}
	}
	out.Content = text.String()
	return out, nil
}

// request builds the call. extra holds the keys this client adds to it.
func (c *Client) request(ctx context.Context, messages []model.Message, params model.Params, extra map[string]any) (*http.Request, error) {
	// The public API always rejects a keyless call; a custom base URL may be a
	// keyless local server, so only the default root fails here.
	if c.apiKey == "" && c.baseURL == defaultBaseURL {
		if c.keySet {
			return nil, &model.FatalError{Err: errors.New("openai: the API key given to this provider is empty; for a connection, set its key variable")}
		}
		return nil, &model.FatalError{Err: errors.New("openai: OPENAI_API_KEY is not set; set it where this program runs")}
	}
	body := map[string]any{
		"model":    params.Model,
		"messages": toChatMessages(messages),
	}
	for k, v := range c.extra {
		body[k] = v
	}
	// Worker-declared knobs pass through opaquely; they never override the two
	// keys we own.
	for k, v := range params.Extra {
		if k == "model" || k == "messages" {
			continue
		}
		body[k] = v
	}
	// GPT-5 models reject the legacy max_tokens parameter. Keep worker
	// definitions compatible with older models and OpenAI-compatible endpoints
	// by translating it only for the GPT-5 family at the provider boundary.
	normalizeCompletionTokenParam(body, params.Model)
	for k, v := range extra {
		body[k] = v
	}

	raw, err := json.Marshal(body)
	if err != nil {
		return nil, &model.FatalError{Err: fmt.Errorf("openai: encode request: %w", err)}
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.baseURL+"/chat/completions", bytes.NewReader(raw))
	if err != nil {
		return nil, &model.FatalError{Err: fmt.Errorf("openai: build request: %w", err)}
	}
	req.Header.Set("Content-Type", "application/json")
	if c.apiKey != "" {
		req.Header.Set("Authorization", "Bearer "+c.apiKey)
	}
	return req, nil
}

// readWhole reads an answer that arrives in one piece, or the server's error.
func readWhole(resp *http.Response) (model.Response, error) {
	respBody, truncated, readErr := readLimited(resp.Body, maxResponseBytes)
	if readErr != nil {
		return model.Response{}, &model.TransientError{Err: fmt.Errorf("openai: read response: %w", readErr)}
	}
	if resp.StatusCode != http.StatusOK {
		return model.Response{}, classifyStatus(resp, respBody)
	}
	if truncated {
		return model.Response{}, errTooLong
	}

	var parsed chatResponse
	if err := json.Unmarshal(respBody, &parsed); err != nil {
		return model.Response{}, &model.FatalError{Err: fmt.Errorf("openai: decode response: %w", err)}
	}
	if len(parsed.Choices) == 0 {
		return model.Response{}, &model.FatalError{Err: fmt.Errorf("openai: response had no choices")}
	}
	return model.Response{
		Content:          parsed.Choices[0].Message.Content,
		InputTokens:      parsed.Usage.PromptTokens,
		OutputTokens:     parsed.Usage.CompletionTokens,
		CachedTokens:     parsed.Usage.cached(),
		CacheWriteTokens: parsed.Usage.written(),
		Truncated:        parsed.Choices[0].FinishReason == cut,
	}, nil
}

func normalizeCompletionTokenParam(body map[string]any, modelName string) {
	if !isGPT5Model(modelName) {
		return
	}
	if _, alreadySet := body["max_completion_tokens"]; alreadySet {
		delete(body, "max_tokens")
		return
	}
	if maxTokens, ok := body["max_tokens"]; ok {
		body["max_completion_tokens"] = maxTokens
		delete(body, "max_tokens")
	}
}

func isGPT5Model(modelName string) bool {
	modelName = strings.ToLower(strings.TrimSpace(modelName))
	return strings.HasPrefix(modelName, "gpt-5")
}

func toChatMessages(messages []model.Message) []chatMessage {
	out := make([]chatMessage, len(messages))
	for i, m := range messages {
		out[i] = chatMessage{Role: string(m.Role), Content: m.Content}
	}
	return out
}

// classifyStatus maps a non-200 response to a transient or fatal error
// (REQ-MODEL-05). 429 and 5xx are transient (honoring Retry-After); other 4xx
// are fatal. The error carries the status and what the provider said — never
// headers (NFR-SEC-01).
func classifyStatus(resp *http.Response, body []byte) error {
	base := errors.New("openai: " + refusal.Text(resp.StatusCode, body))
	if resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode >= 500 {
		te := &model.TransientError{Err: base}
		if d, ok := parseRetryAfter(resp.Header.Get("Retry-After")); ok {
			te.RetryAfter, te.HasRetry = d, true
		} else if d, ok := parseRetryAfterMessage(string(body)); ok {
			// OpenAI sometimes omits Retry-After but includes a precise delay in
			// the structured error message (for example, "try again in 11.986s").
			// Preserve that hint so the engine does not retry too early.
			te.RetryAfter, te.HasRetry = d, true
		}
		return te
	}
	return &model.FatalError{Err: base}
}

var retryAfterMessageRE = regexp.MustCompile(`(?i)try again in\s+([0-9]+(?:\.[0-9]+)?)s`)

func parseRetryAfterMessage(body string) (time.Duration, bool) {
	match := retryAfterMessageRE.FindStringSubmatch(body)
	if len(match) != 2 {
		return 0, false
	}
	seconds, err := strconv.ParseFloat(match[1], 64)
	if err != nil || seconds < 0 {
		return 0, false
	}
	return time.Duration(seconds * float64(time.Second)), true
}

// parseRetryAfter reads the integer-seconds form of a Retry-After header. The
// HTTP-date form is not honored (the engine has no injected clock here); backoff
// falls back to its exponential schedule.
func parseRetryAfter(v string) (time.Duration, bool) {
	v = strings.TrimSpace(v)
	if v == "" {
		return 0, false
	}
	if secs, err := strconv.Atoi(v); err == nil && secs >= 0 {
		return time.Duration(secs) * time.Second, true
	}
	if date, err := http.ParseTime(v); err == nil {
		d := time.Until(date)
		if d < 0 {
			return 0, false
		}
		return d, true
	}
	return 0, false
}

func readLimited(r io.Reader, max int64) ([]byte, bool, error) {
	data, err := io.ReadAll(io.LimitReader(r, max+1))
	if err != nil {
		return nil, false, err
	}
	if int64(len(data)) > max {
		return data[:max], true, nil
	}
	return data, false, nil
}
