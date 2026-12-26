package anthropic_test

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/thettteus/workflow-execution-engine/core/model"
	"github.com/thettteus/workflow-execution-engine/core/model/anthropic"
)

func stream(t *testing.T, handler http.HandlerFunc) (model.Response, string, error) {
	t.Helper()
	srv := httptest.NewServer(handler)
	defer srv.Close()
	c := anthropic.New(anthropic.WithBaseURL(srv.URL), anthropic.WithAPIKey("k")).(model.Streamer)
	var got strings.Builder
	resp, err := c.Stream(context.Background(), []model.Message{{Role: model.RoleUser, Content: "hi"}}, model.Params{Model: "m"},
		func(d model.Delta) {
			if d.Thinking {
				got.WriteString("(" + d.Text + ")")
				return
			}
			got.WriteString(d.Text)
		})
	return resp, got.String(), err
}

func events(w http.ResponseWriter, lines ...string) {
	w.Header().Set("Content-Type", "text/event-stream; charset=utf-8")
	for _, l := range lines {
		var head struct {
			Type string `json:"type"`
		}
		_ = json.Unmarshal([]byte(l), &head)
		_, _ = io.WriteString(w, "event: "+head.Type+"\ndata: "+l+"\n\n")
	}
}

func TestStreamHandsOverTheTextAsItIsWritten(t *testing.T) {
	var body map[string]any
	resp, got, err := stream(t, func(w http.ResponseWriter, r *http.Request) {
		_ = json.NewDecoder(r.Body).Decode(&body)
		events(w,
			`{"type":"message_start","message":{"usage":{"input_tokens":25,"output_tokens":1}}}`,
			`{"type":"ping"}`,
			`{"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"Hm."}}`,
			`{"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":"{\"a\""}}`,
			`{"type":"content_block_delta","index":1,"delta":{"type":"text_delta","text":":1}"}}`,
			`{"type":"message_delta","delta":{"stop_reason":"end_turn"},"usage":{"output_tokens":15}}`,
			`{"type":"message_stop"}`)
	})
	if err != nil {
		t.Fatal(err)
	}
	if got != `(Hm.){"a":1}` || resp.Content != `{"a":1}` || resp.InputTokens != 25 || resp.OutputTokens != 15 || resp.Truncated {
		t.Fatalf("text = %q, response = %+v", got, resp)
	}
	if body["stream"] != true {
		t.Fatalf("request body = %v", body)
	}
}

func TestStreamSaysWhenTheAnswerWasCutOrFailed(t *testing.T) {
	resp, _, err := stream(t, func(w http.ResponseWriter, _ *http.Request) {
		events(w,
			`{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"{"}}`,
			`{"type":"message_delta","delta":{"stop_reason":"max_tokens"},"usage":{"output_tokens":4096}}`,
			`{"type":"message_stop"}`)
	})
	if err != nil || !resp.Truncated {
		t.Fatalf("response = %+v, err = %v", resp, err)
	}
	_, _, err = stream(t, func(w http.ResponseWriter, _ *http.Request) {
		events(w, `{"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}`)
	})
	if err == nil || !strings.Contains(err.Error(), "Overloaded") {
		t.Fatalf("err = %v", err)
	}
	if _, _, err = stream(t, func(w http.ResponseWriter, _ *http.Request) {
		events(w, `{"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"{"}}`)
	}); err == nil {
		t.Fatal("a half answer must not pass as a whole one")
	}
}
