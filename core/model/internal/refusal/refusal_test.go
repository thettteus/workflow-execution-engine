package refusal_test

import (
	"strings"
	"testing"

	"github.com/thettteus/workflow-execution-engine/core/model/internal/refusal"
)

func TestTextSaysWhatTheProviderSaid(t *testing.T) {
	for name, tc := range map[string]struct {
		status int
		body   string
		want   string
	}{
		"error object":       {401, `{"error":{"message":"Incorrect API key provided: sk-***abcd.","type":"invalid_request_error","code":"invalid_api_key"}}`, "status 401: Incorrect API key provided: sk-***abcd."},
		"typed error":        {404, `{"type":"error","error":{"type":"not_found_error","message":"model: x"}}`, "status 404: model: x"},
		"error text":         {404, `{"error":"model 'x' not found"}`, "status 404: model 'x' not found"},
		"message":            {422, `{"object":"error","message":"context length exceeded"}`, "status 422: context length exceeded"},
		"no message in it":   {400, `{"error":{"code":7}}`, `status 400: {"error":{"code":7}}`},
		"not JSON":           {502, " upstream is down\n", "status 502: upstream is down"},
		"nothing":            {503, "", "status 503: Service Unavailable"},
		"cut on whole runes": {500, strings.Repeat("é", 400), "status 500: " + strings.Repeat("é", 150) + "…"},
	} {
		if got := refusal.Text(tc.status, []byte(tc.body)); got != tc.want {
			t.Errorf("%s: got %q, want %q", name, got, tc.want)
		}
	}
}
