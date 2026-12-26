package sse

import (
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

// A quiet stream is stuck. The error says so instead of "context canceled".
func TestOpenEndsASilentStream(t *testing.T) {
	stop := make(chan struct{})
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = io.WriteString(w, "data: one\n\n")
		w.(http.Flusher).Flush()
		<-stop
	}))
	defer srv.Close()
	defer close(stop)
	req, _ := http.NewRequest(http.MethodGet, srv.URL, nil)
	resp, err := Open(&http.Client{Timeout: time.Hour}, req, 50*time.Millisecond)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	var got []string
	err = Events(resp.Body, func(data []byte) error { got = append(got, string(data)); return nil })
	if len(got) != 1 || got[0] != "one" {
		t.Fatalf("events = %q", got)
	}
	if err == nil || !strings.Contains(err.Error(), "nothing for 50ms") {
		t.Fatalf("err = %v", err)
	}
}
