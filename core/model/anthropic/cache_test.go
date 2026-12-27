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

// REQ-BUDGET-07: Anthropic keeps a prompt only when asked, up to the block that
// asks, and counts what it kept apart from input_tokens. Budgets need all of it.
func TestAPromptThatRepeatsIsKept(t *testing.T) {
	var body string
	usage := `{"input_tokens":10,"cache_read_input_tokens":300,"cache_creation_input_tokens":40,"output_tokens":5}`
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		body = string(b)
		if strings.Contains(body, `"stream":true`) {
			w.Header().Set("Content-Type", "text/event-stream")
			_, _ = io.WriteString(w, "data: {\"type\":\"message_start\",\"message\":{\"usage\":"+usage+"}}\n\n"+
				"data: {\"type\":\"message_delta\",\"delta\":{},\"usage\":{\"output_tokens\":5}}\n\ndata: {\"type\":\"message_stop\"}\n\n")
			return
		}
		_, _ = io.WriteString(w, `{"content":[{"type":"text","text":"ok"}],"usage":`+usage+`}`)
	}))
	defer srv.Close()
	c := anthropic.New(anthropic.WithBaseURL(srv.URL), anthropic.WithAPIKey("k")).(model.Streamer)
	msgs := []model.Message{
		{Role: model.RoleSystem, Content: "rules", Reuse: []int{5}},
		{Role: model.RoleUser, Content: "base|talk|file|ask", Reuse: []int{5, 5, 10, 15}},
	}
	check := func(r model.Response, err error) {
		t.Helper()
		if err != nil || r.InputTokens != 350 || r.CachedTokens != 300 || r.CacheWriteTokens != 40 || r.OutputTokens != 5 {
			t.Fatalf("response = %+v, err = %v", r, err)
		}
		var got struct {
			System   json.RawMessage
			Messages []struct{ Content json.RawMessage }
		}
		if err := json.Unmarshal([]byte(body), &got); err != nil {
			t.Fatal(err)
		}
		if want := `[{"type":"text","text":"rules","cache_control":{"type":"ephemeral"}}]`; string(got.System) != want {
			t.Errorf("system = %s", got.System)
		}
		if want := `[{"type":"text","text":"base|","cache_control":{"type":"ephemeral"}},{"type":"text","text":"talk|"},{"type":"text","text":"file|","cache_control":{"type":"ephemeral"}},{"type":"text","text":"ask"}]`; string(got.Messages[0].Content) != want {
			t.Errorf("content = %s", got.Messages[0].Content)
		}
	}
	check(c.Complete(context.Background(), msgs, model.Params{Model: "m"}))
	check(c.Stream(context.Background(), msgs, model.Params{Model: "m"}, func(model.Delta) {}))

	// A call nobody repeats pays nothing for keeping it.
	msgs[0].Reuse, msgs[1].Reuse = nil, nil
	if _, err := c.Complete(context.Background(), msgs, model.Params{Model: "m"}); err != nil || strings.Contains(body, "cache_control") {
		t.Errorf("err = %v, body = %s", err, body)
	}
}
