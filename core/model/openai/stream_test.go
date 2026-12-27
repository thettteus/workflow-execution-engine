package openai_test

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/thettteus/workflow-execution-engine/core/model"
	"github.com/thettteus/workflow-execution-engine/core/model/openai"
)

func stream(t *testing.T, handler http.HandlerFunc, opts ...openai.Option) (model.Response, []model.Delta, error) {
	t.Helper()
	srv := httptest.NewServer(handler)
	defer srv.Close()
	c := openai.New(append([]openai.Option{openai.WithBaseURL(srv.URL), openai.WithAPIKey("")}, opts...)...).(model.Streamer)
	var got []model.Delta
	resp, err := c.Stream(context.Background(), []model.Message{{Role: model.RoleUser, Content: "hi"}}, model.Params{Model: "m"},
		func(d model.Delta) { got = append(got, d) })
	return resp, got, err
}

func events(w http.ResponseWriter, lines ...string) {
	w.Header().Set("Content-Type", "text/event-stream")
	for _, l := range lines {
		_, _ = io.WriteString(w, "data: "+l+"\n\n")
		w.(http.Flusher).Flush()
	}
}

func TestStreamHandsOverTheTextAsItIsWritten(t *testing.T) {
	var body map[string]any
	resp, got, err := stream(t, func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewDecoder(r.Body).Decode(&body)
		events(w,
			`{"choices":[{"delta":{"role":"assistant","content":""},"finish_reason":null}]}`,
			`{"choices":[{"delta":{"reasoning_content":"Let me see."}}]}`,
			`{"choices":[{"delta":{"content":"{\"a\""}}]}`,
			`{"choices":[{"delta":{"content":":1}"}}]}`,
			`{"choices":[{"delta":{},"finish_reason":"stop"}]}`,
			`{"choices":[],"usage":{"prompt_tokens":9,"completion_tokens":4,"prompt_tokens_details":{"cached_tokens":6,"cache_write_tokens":99}}}`,
			`[DONE]`)
	})
	if err != nil {
		t.Fatal(err)
	}
	if resp.Content != `{"a":1}` || resp.InputTokens != 9 || resp.CachedTokens != 6 || resp.CacheWriteTokens != 3 || resp.OutputTokens != 4 || resp.Truncated {
		t.Fatalf("response = %+v", resp)
	}
	want := []model.Delta{{Text: "Let me see.", Thinking: true}, {Text: `{"a"`}, {Text: ":1}"}}
	if len(got) != len(want) || got[0] != want[0] || got[1] != want[1] || got[2] != want[2] {
		t.Fatalf("deltas = %+v", got)
	}
	if body["stream"] != true || body["stream_options"].(map[string]any)["include_usage"] != true {
		t.Fatalf("request body = %v", body)
	}
}

// A long answer is not a stuck one: the total timeout of a whole answer must
// not cut a stream that keeps writing.
func TestStreamOutlivesTheTotalTimeout(t *testing.T) {
	resp, _, err := stream(t, func(w http.ResponseWriter, _ *http.Request) {
		for range 6 {
			events(w, `{"choices":[{"delta":{"content":"x"}}]}`)
			time.Sleep(20 * time.Millisecond)
		}
		events(w, `{"choices":[{"delta":{},"finish_reason":"stop"}]}`, `[DONE]`)
	}, openai.WithTimeout(50*time.Millisecond))
	if err != nil || resp.Content != "xxxxxx" {
		t.Fatalf("content = %q, err = %v", resp.Content, err)
	}
}

func TestStreamSaysWhenTheAnswerWasCut(t *testing.T) {
	resp, _, err := stream(t, func(w http.ResponseWriter, _ *http.Request) {
		events(w, `{"choices":[{"delta":{"content":"{"},"finish_reason":"length"}]}`, `[DONE]`)
	})
	if err != nil || !resp.Truncated {
		t.Fatalf("response = %+v, err = %v", resp, err)
	}

	// The connection drops before the model says it finished.
	_, _, err = stream(t, func(w http.ResponseWriter, _ *http.Request) {
		events(w, `{"choices":[{"delta":{"content":"{"}}]}`)
	})
	var te *model.TransientError
	if !errors.As(err, &te) {
		t.Fatalf("a half answer must not pass as a whole one: %v", err)
	}
}

// A model that never stops ends at the size limit, its reasoning included, and
// for good: the same call would do the same again.
func TestStreamEndsAModelThatNeverStops(t *testing.T) {
	_, _, err := stream(t, func(w http.ResponseWriter, r *http.Request) {
		for r.Context().Err() == nil {
			events(w, `{"choices":[{"delta":{"reasoning":"`+strings.Repeat("a", 100_000)+`"}}]}`)
		}
	})
	var fe *model.FatalError
	var te *model.TransientError
	if !errors.As(err, &fe) || errors.As(err, &te) || !strings.Contains(err.Error(), "refusing partial output") {
		t.Fatalf("err = %v, want a fatal error about the size", err)
	}
}

func TestStreamReportsAnErrorSentMidway(t *testing.T) {
	_, _, err := stream(t, func(w http.ResponseWriter, _ *http.Request) {
		events(w, `{"choices":[{"delta":{"content":"{"}}]}`, `{"error":{"message":"the server is overloaded"}}`)
	})
	if err == nil || !strings.Contains(err.Error(), "the server is overloaded") {
		t.Fatalf("err = %v", err)
	}
}

// Some compatible servers ignore "stream", and some refuse its options.
func TestStreamStillWorksWhereTheServerDoesNotStream(t *testing.T) {
	whole := `{"choices":[{"message":{"content":"ok"},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":2}}`
	for name, refuses := range map[string]bool{"ignores it": false, "refuses the options": true} {
		t.Run(name, func(t *testing.T) {
			resp, got, err := stream(t, func(w http.ResponseWriter, r *http.Request) {
				raw, _ := io.ReadAll(r.Body)
				if refuses && strings.Contains(string(raw), "stream_options") {
					http.Error(w, `{"detail":"extra fields not permitted"}`, http.StatusUnprocessableEntity)
					return
				}
				w.Header().Set("Content-Type", "application/json")
				_, _ = io.WriteString(w, whole)
			})
			if err != nil || resp.Content != "ok" || resp.OutputTokens != 2 {
				t.Fatalf("response = %+v, err = %v", resp, err)
			}
			if len(got) != 1 || got[0].Text != "ok" {
				t.Fatalf("deltas = %+v", got)
			}
		})
	}
}

func TestStreamKeepsTheErrorClasses(t *testing.T) {
	_, _, err := stream(t, func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Retry-After", "7")
		http.Error(w, "slow down", http.StatusTooManyRequests)
	})
	var te *model.TransientError
	if !errors.As(err, &te) || te.RetryAfter != 7*time.Second {
		t.Fatalf("err = %v", err)
	}
	_, _, err = stream(t, func(w http.ResponseWriter, _ *http.Request) {
		http.Error(w, "bad key", http.StatusUnauthorized)
	})
	var fe *model.FatalError
	if !errors.As(err, &fe) || !strings.Contains(err.Error(), "bad key") {
		t.Fatalf("err = %v", err)
	}
}
