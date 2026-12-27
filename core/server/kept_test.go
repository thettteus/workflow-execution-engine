package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func callKept(t *testing.T, s *Server, method, path, body string) (int, string) {
	t.Helper()
	rec := httptest.NewRecorder()
	s.Handler().ServeHTTP(rec, httptest.NewRequest(method, path, strings.NewReader(body)))
	return rec.Code, rec.Body.String()
}

// REQ-AUTHOR-12: a conversation outlives the server, and a window that did not
// see the last version cannot write over it.
func TestConversationsAreKeptInTheProject(t *testing.T) {
	ws := t.TempDir()
	s := New(Config{Workspace: ws})
	const path = "/api/assistant/conversations/a-1"

	code, body := callKept(t, s, "PUT", path, `{"rev":"","value":{"turns":[{"text":"First"}]}}`)
	var saved struct{ Rev string }
	if err := json.Unmarshal([]byte(body), &saved); code != 200 || err != nil || saved.Rev == "" {
		t.Fatalf("save: %d %s", code, body)
	}
	if code, _ := callKept(t, s, "PUT", path, `{"rev":"","value":{"turns":[]}}`); code != http.StatusConflict {
		t.Fatalf("a window that saw nothing wrote over it: %d", code)
	}
	if code, body := callKept(t, s, "PUT", path, fmt.Sprintf(`{"rev":%q,"value":{"turns":[{"text":"Second"}]}}`, saved.Rev)); code != 200 {
		t.Fatalf("save again: %d %s", code, body)
	}
	if code, _ := callKept(t, s, "PUT", path, fmt.Sprintf(`{"rev":%q,"value":{}}`, saved.Rev)); code != http.StatusConflict {
		t.Fatalf("an old version wrote over a new one: %d", code)
	}

	// A broken file hides nothing else, and stays.
	broken := filepath.Join(ws, "assistant", "conversations", "b-2.json")
	if err := os.WriteFile(broken, []byte("{"), 0o600); err != nil {
		t.Fatal(err)
	}
	s = New(Config{Workspace: ws})
	code, body = callKept(t, s, "GET", "/api/assistant/conversations", "")
	if code != 200 || !strings.Contains(body, "Second") || strings.Contains(body, "b-2") {
		t.Fatalf("list: %d %s", code, body)
	}
	if code, _ := callKept(t, s, "DELETE", path, ""); code != http.StatusNoContent {
		t.Fatalf("delete: %d", code)
	}
	if _, body := callKept(t, s, "GET", "/api/assistant/conversations", ""); strings.TrimSpace(body) != "[]" {
		t.Fatalf("after deleting: %s", body)
	}
	if _, err := os.Stat(broken); err != nil {
		t.Fatal(err)
	}
}

func TestKeptFilesStayInTheirFolder(t *testing.T) {
	ws := t.TempDir()
	put(t, ws, "settings.json", `{"a":1}`)
	s := New(Config{Workspace: ws})
	for _, path := range []string{"/api/assistant/conversations/..%2F..%2Fsettings", "/api/assistant/other/a", "/api/assistant/conversations/A.B"} {
		if code, _ := callKept(t, s, "PUT", path, `{"value":{}}`); code != http.StatusNotFound {
			t.Errorf("PUT %s: %d", path, code)
		}
		if code, _ := callKept(t, s, "DELETE", path, ""); code != http.StatusNotFound {
			t.Errorf("DELETE %s: %d", path, code)
		}
	}
	for _, body := range []string{`{`, `{"value":3}`, `{}`} {
		if code, _ := callKept(t, s, "PUT", "/api/assistant/conversations/a", body); code != http.StatusBadRequest {
			t.Errorf("%s: %d", body, code)
		}
	}
}

// REQ-AUTHOR-15: notes go with every request, so they are few and short.
func TestNotesHaveLimits(t *testing.T) {
	s := New(Config{Workspace: t.TempDir()})
	keep := func(id, text string) int {
		value, _ := json.Marshal(map[string]any{"value": map[string]string{"text": text}})
		code, _ := callKept(t, s, "PUT", "/api/assistant/notes/"+id, string(value))
		return code
	}
	if keep("n", " ") != 400 || keep("n", strings.Repeat("é", mostNoteChars+1)) != 400 {
		t.Fatal("an empty or a long note was kept")
	}
	for i := range mostNotes {
		if code := keep(fmt.Sprintf("n-%02d", i), strings.Repeat("é", mostNoteChars)); code != 200 {
			t.Fatalf("note %d: %d", i, code)
		}
	}
	if keep("n-99", "one more") != 400 {
		t.Fatal("more notes than fit were kept")
	}
}

func put(t *testing.T, root, name, text string) {
	t.Helper()
	path := filepath.Join(root, name)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(text), 0o644); err != nil {
		t.Fatal(err)
	}
}
