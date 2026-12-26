// Package refusal puts a provider's error response into words, the same for
// every provider client.
package refusal

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
)

// Longer than this, an error body is a page and not a message.
const longest = 300

// Text says why a provider refused a call: the status, and the message in the
// body without the JSON around it. A body in no known shape is quoted as it is.
// It never sees headers (NFR-SEC-01).
func Text(status int, body []byte) string {
	said := strings.TrimSpace(string(body))
	type message struct {
		Message string `json:"message"`
	}
	var outer struct {
		message
		Error json.RawMessage `json:"error"`
	}
	if json.Unmarshal(body, &outer) == nil {
		// "error" is an object with the message, or the message itself.
		inner := message{Message: outer.Message}
		if json.Unmarshal(outer.Error, &inner.Message) != nil {
			_ = json.Unmarshal(outer.Error, &inner)
		}
		if inner.Message != "" {
			said = inner.Message
		}
	}
	if said == "" {
		said = http.StatusText(status)
	}
	if len(said) > longest {
		said = strings.ToValidUTF8(said[:longest], "") + "…"
	}
	return fmt.Sprintf("status %d: %s", status, said)
}
