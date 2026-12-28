// Package anthropic is a hand-rolled net/http client for the Anthropic Messages
// API, implementing model.Provider (ADR 0006). No vendor SDK. Nothing in this
// package's request/response types is visible to the engine: the only exported
// surface is New (returning a model.Provider). Request headers — including the
// API key — are never logged (NFR-SEC-01).
package anthropic

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"github.com/thettteus/workflow-execution-engine/core/model"
	"github.com/thettteus/workflow-execution-engine/core/model/internal/refusal"
	"github.com/thettteus/workflow-execution-engine/core/model/internal/sse"
)

const (
	defaultBaseURL         = "https://api.anthropic.com/v1"
	maxResponseBytes int64 = 1 << 20
	// apiVersion pins the Anthropic API surface this client speaks (ADR 0006).
	apiVersion = "2023-06-01"
	// defaultMaxTokens is used when a Worker declares no max_tokens; Anthropic
	// requires the field.
	defaultMaxTokens = 4096
)

// Client is a model.Provider backed by the Anthropic Messages API.
type Client struct {
	baseURL string
	apiKey  string
	version string
	http    *http.Client
	timeout time.Duration
}

// Option configures a Client.
type Option func(*Client)

// WithBaseURL overrides the API root (trailing slashes trimmed).
func WithBaseURL(u string) Option { return func(c *Client) { c.baseURL = strings.TrimRight(u, "/") } }

// WithAPIKey sets the x-api-key value explicitly, overriding ANTHROPIC_API_KEY.
func WithAPIKey(k string) Option { return func(c *Client) { c.apiKey = k } }

// WithHTTPClient supplies a custom *http.Client. See WithTimeout for what its
// Timeout means to a stream.
func WithHTTPClient(h *http.Client) Option { return func(c *Client) { c.http = h } }

// WithTimeout sets the HTTP client timeout when a custom client is not supplied.
// It bounds a whole answer. A stream has no total time: it ends when the model
// sends nothing for this long, or for sse.Silence when that is longer.
func WithTimeout(d time.Duration) Option { return func(c *Client) { c.timeout = d } }

// New builds a Client reading ANTHROPIC_API_KEY, targeting the public API with a
// 60s timeout. It returns a model.Provider so callers never depend on this
// package's concrete type (REQ-MODEL-01).
func New(opts ...Option) model.Provider {
	c := &Client{
		baseURL: defaultBaseURL,
		apiKey:  os.Getenv("ANTHROPIC_API_KEY"),
		version: apiVersion,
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
type message struct {
	Role    string `json:"role"`
	Content any    `json:"content"` // a string, or []block
}

type block struct {
	Type         string            `json:"type"`
	Text         string            `json:"text"`
	CacheControl map[string]string `json:"cache_control,omitempty"`
}

// blocks splits text where a later call stops repeating it, and asks Anthropic to
// keep everything up to the first and the last of those places: it takes four such
// marks in a request at most. The ones between are where the calls before this one
// asked, which is how it finds what it kept.
func blocks(text string, reuse []int) any {
	var out []block
	from := 0
	for _, to := range reuse {
		if to > from && to <= len(text) {
			out = append(out, block{Type: "text", Text: text[from:to]})
			from = to
		}
	}
	if len(out) == 0 {
		return text
	}
	keep := map[string]string{"type": "ephemeral"}
	out[0].CacheControl, out[len(out)-1].CacheControl = keep, keep
	if from < len(text) {
		out = append(out, block{Type: "text", Text: text[from:]})
	}
	return out
}

// usage counts what was cached apart from input_tokens.
type usage struct {
	InputTokens      int64 `json:"input_tokens"`
	CacheReadTokens  int64 `json:"cache_read_input_tokens"`
	CacheWriteTokens int64 `json:"cache_creation_input_tokens"`
	OutputTokens     int64 `json:"output_tokens"`
}

// input puts what was read into r, all of it in InputTokens.
func (u usage) input(r *model.Response) {
	r.InputTokens = u.InputTokens + u.CacheReadTokens + u.CacheWriteTokens
	r.CachedTokens, r.CacheWriteTokens = u.CacheReadTokens, u.CacheWriteTokens
}

type messagesResponse struct {
	Content []struct {
		Type string `json:"type"`
		Text string `json:"text"`
	} `json:"content"`
	StopReason string `json:"stop_reason"`
	Usage      usage  `json:"usage"`
}

type streamEvent struct {
	Type    string `json:"type"`
	Message struct {
		Usage usage `json:"usage"`
	} `json:"message"`
	Delta struct {
		Text       string `json:"text"`
		Thinking   string `json:"thinking"`
		StopReason string `json:"stop_reason"`
	} `json:"delta"`
	Usage usage `json:"usage"`
	Error struct {
		Message string `json:"message"`
	} `json:"error"`
}

// cut is the stop reason of an answer that reached the output limit.
const cut = "max_tokens"

// errTooLong is fatal: a model that never stops would do the same again.
var errTooLong = &model.FatalError{Err: fmt.Errorf("anthropic: response exceeded %d bytes; refusing partial output", maxResponseBytes)}

// Complete implements model.Provider.
func (c *Client) Complete(ctx context.Context, messages []model.Message, params model.Params) (model.Response, error) {
	req, err := c.request(ctx, messages, params, false)
	if err != nil {
		return model.Response{}, err
	}
	resp, err := c.http.Do(req)
	if err != nil {
		return model.Response{}, &model.TransientError{Err: fmt.Errorf("anthropic: request failed: %w", err)}
	}
	defer resp.Body.Close()
	return readWhole(resp)
}

// Stream implements model.Streamer.
func (c *Client) Stream(ctx context.Context, messages []model.Message, params model.Params, onDelta func(model.Delta)) (model.Response, error) {
	req, err := c.request(ctx, messages, params, true)
	if err != nil {
		return model.Response{}, err
	}
	resp, err := sse.Open(c.http, req, max(c.http.Timeout, sse.Silence))
	if err != nil {
		return model.Response{}, &model.TransientError{Err: fmt.Errorf("anthropic: request failed: %w", err)}
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK || !strings.HasPrefix(resp.Header.Get("Content-Type"), "text/event-stream") {
		out, err := readWhole(resp) // a refusal, or a server that ignores "stream"
		if err == nil {
			onDelta(model.Delta{Text: out.Content})
		}
		return out, err
	}

	var out model.Response
	var text strings.Builder
	var size int64 // of the answer and the reasoning
	finished := false
	err = sse.Events(resp.Body, func(data []byte) error {
		var ev streamEvent
		if err := json.Unmarshal(data, &ev); err != nil {
			return fmt.Errorf("decode stream: %w", err)
		}
		switch ev.Type {
		case "error":
			return errors.New(ev.Error.Message)
		case "message_start":
			ev.Message.Usage.input(&out)
		case "content_block_delta":
			if size += int64(len(ev.Delta.Thinking) + len(ev.Delta.Text)); size > maxResponseBytes {
				return errTooLong
			}
			if ev.Delta.Thinking != "" {
				onDelta(model.Delta{Text: ev.Delta.Thinking, Thinking: true})
			}
			if ev.Delta.Text != "" {
				text.WriteString(ev.Delta.Text)
				onDelta(model.Delta{Text: ev.Delta.Text})
			}
		case "message_delta":
			out.OutputTokens, out.Truncated = ev.Usage.OutputTokens, ev.Delta.StopReason == cut
		case "message_stop":
			finished = true
			return io.EOF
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
		return model.Response{}, &model.TransientError{Err: fmt.Errorf("anthropic: %w", err)}
	}
	out.Content = text.String()
	return out, nil
}

// request builds the call. System messages are hoisted into the top-level
// "system" field (Anthropic separates them from the turn list).
func (c *Client) request(ctx context.Context, messages []model.Message, params model.Params, stream bool) (*http.Request, error) {
	// The public API always rejects a keyless call; a custom base URL may be a
	// keyless local server, so only the default root fails here.
	if c.apiKey == "" && c.baseURL == defaultBaseURL {
		return nil, &model.FatalError{Err: errors.New("anthropic: ANTHROPIC_API_KEY is not set; set it where this program runs")}
	}
	var system strings.Builder
	keep := false
	turns := make([]message, 0, len(messages))
	for _, m := range messages {
		if m.Role == model.RoleSystem {
			if system.Len() > 0 {
				system.WriteString("\n\n")
			}
			system.WriteString(m.Content)
			keep = keep || len(m.Reuse) > 0
			continue
		}
		turns = append(turns, message{Role: string(m.Role), Content: blocks(m.Content, m.Reuse)})
	}

	body := map[string]any{
		"model":      params.Model,
		"max_tokens": defaultMaxTokens,
		"messages":   turns,
	}
	if system.Len() > 0 {
		body["system"] = system.String()
		if keep {
			body["system"] = blocks(system.String(), []int{system.Len()})
		}
	}
	for k, v := range params.Extra {
		switch k {
		case "model", "messages", "system":
			continue // owned by us
		default:
			body[k] = v
		}
	}

	if stream {
		body["stream"] = true
	}

	raw, err := json.Marshal(body)
	if err != nil {
		return nil, &model.FatalError{Err: fmt.Errorf("anthropic: encode request: %w", err)}
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.baseURL+"/messages", bytes.NewReader(raw))
	if err != nil {
		return nil, &model.FatalError{Err: fmt.Errorf("anthropic: build request: %w", err)}
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("anthropic-version", c.version)
	if c.apiKey != "" {
		req.Header.Set("x-api-key", c.apiKey)
	}
	return req, nil
}

// readWhole reads an answer that arrives in one piece, or the server's error.
func readWhole(resp *http.Response) (model.Response, error) {
	respBody, truncated, readErr := readLimited(resp.Body, maxResponseBytes)
	if readErr != nil {
		return model.Response{}, &model.TransientError{Err: fmt.Errorf("anthropic: read response: %w", readErr)}
	}
	if resp.StatusCode != http.StatusOK {
		return model.Response{}, classifyStatus(resp, respBody)
	}
	if truncated {
		return model.Response{}, errTooLong
	}

	var parsed messagesResponse
	if err := json.Unmarshal(respBody, &parsed); err != nil {
		return model.Response{}, &model.FatalError{Err: fmt.Errorf("anthropic: decode response: %w", err)}
	}
	var text strings.Builder
	for _, block := range parsed.Content {
		if block.Type == "text" {
			text.WriteString(block.Text)
		}
	}
	out := model.Response{
		Content:      text.String(),
		OutputTokens: parsed.Usage.OutputTokens,
		Truncated:    parsed.StopReason == cut,
	}
	parsed.Usage.input(&out)
	return out, nil
}

// classifyStatus maps a non-200 response to a transient or fatal error
// (REQ-MODEL-05), never logging headers (NFR-SEC-01).
func classifyStatus(resp *http.Response, body []byte) error {
	base := errors.New("anthropic: " + refusal.Text(resp.StatusCode, body))
	if resp.StatusCode == http.StatusTooManyRequests || resp.StatusCode >= 500 {
		te := &model.TransientError{Err: base}
		if d, ok := parseRetryAfter(resp.Header.Get("Retry-After")); ok {
			te.RetryAfter, te.HasRetry = d, true
		}
		return te
	}
	return &model.FatalError{Err: base}
}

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
