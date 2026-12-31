package filesystem_test

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
	"testing"

	"github.com/thettteus/workflow-execution-engine/core/tool/filesystem"
)

func run(t *testing.T, fs *filesystem.Tool, input string) (json.RawMessage, error) {
	t.Helper()
	return fs.Execute(context.Background(), json.RawMessage(input))
}

func TestReadWriteList(t *testing.T) {
	root := t.TempDir()
	fs := filesystem.New(root)

	if _, err := run(t, fs, `{"op":"write","path":"sub/a.txt","content":"hello"}`); err != nil {
		t.Fatalf("write: %v", err)
	}
	// Written under the root, in a created subdir.
	if got, err := os.ReadFile(filepath.Join(root, "sub", "a.txt")); err != nil || string(got) != "hello" {
		t.Fatalf("file not written correctly: %q err=%v", got, err)
	}

	out, err := run(t, fs, `{"op":"read","path":"sub/a.txt"}`)
	if err != nil {
		t.Fatalf("read: %v", err)
	}
	var rd struct {
		Content string `json:"content"`
	}
	_ = json.Unmarshal(out, &rd)
	if rd.Content != "hello" {
		t.Errorf("read content = %q, want hello", rd.Content)
	}

	out, err = run(t, fs, `{"op":"list","path":"sub"}`)
	if err != nil {
		t.Fatalf("list: %v", err)
	}
	if !containsName(out, "a.txt") {
		t.Errorf("list did not include a.txt: %s", out)
	}
}

// A PDF or an image is recorded whole; text stays text, in any character set.
func TestReadBinaryFile(t *testing.T) {
	root := t.TempDir()
	fs := filesystem.New(root)
	pdf := []byte("%PDF-1.4\n\xe2\xe3\xcf\xd3\x00")
	read := func(data []byte) (out struct{ Content, ContentBase64, ContentType string }) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(root, "file"), data, 0o644); err != nil {
			t.Fatal(err)
		}
		raw, err := run(t, fs, `{"op":"read","path":"file"}`)
		if err != nil {
			t.Fatalf("read: %v", err)
		}
		if err := json.Unmarshal(raw, &out); err != nil {
			t.Fatal(err)
		}
		return out
	}

	out := read(pdf)
	if got, err := base64.StdEncoding.DecodeString(out.ContentBase64); err != nil || !bytes.Equal(got, pdf) {
		t.Errorf("contentBase64 = %q (%v), want the bytes of the file", got, err)
	}
	if out.ContentType != "application/pdf" || out.Content != "" {
		t.Errorf("contentType = %q, content = %q", out.ContentType, out.Content)
	}
	if out := read([]byte("caf\xe9")); out.ContentBase64 != "" || out.Content == "" {
		t.Errorf("text in another character set became binary: %+v", out)
	}
}

// TestPathTraversalRejected is a core M1.5 acceptance test (REQ-TOOL-03): every
// escape attempt fails with an error, none reads outside the root.
func TestPathTraversalRejected(t *testing.T) {
	root := t.TempDir()
	fs := filesystem.New(root)

	// A secret living outside the root that must stay unreachable.
	outside := t.TempDir()
	secret := filepath.Join(outside, "passwd")
	if err := os.WriteFile(secret, []byte("root:x:0:0"), 0o644); err != nil {
		t.Fatal(err)
	}

	cases := map[string]string{
		"dot-dot traversal": `{"op":"read","path":"../../etc/passwd"}`,
		"absolute path":     `{"op":"read","path":"` + secret + `"}`,
		"dot-dot to secret": `{"op":"read","path":"../` + filepath.Base(outside) + `/passwd"}`,
	}
	for name, input := range cases {
		if _, err := run(t, fs, input); err == nil {
			t.Errorf("%s: expected rejection, got success", name)
		}
	}
}

// TestSymlinkEscapeRejected: a symlink inside the root pointing outside it cannot
// be used to read past the boundary (REQ-TOOL-03).
func TestSymlinkEscapeRejected(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("symlink semantics differ on Windows")
	}
	root := t.TempDir()
	outside := t.TempDir()
	if err := os.WriteFile(filepath.Join(outside, "secret.txt"), []byte("top secret"), 0o644); err != nil {
		t.Fatal(err)
	}
	// root/escape -> outside
	if err := os.Symlink(outside, filepath.Join(root, "escape")); err != nil {
		t.Fatal(err)
	}

	fs := filesystem.New(root)
	if _, err := run(t, fs, `{"op":"read","path":"escape/secret.txt"}`); err == nil {
		t.Error("reading through an escaping symlink must be rejected")
	}
	// A write through the symlink must also be rejected (no exfiltration outward).
	if _, err := run(t, fs, `{"op":"write","path":"escape/planted.txt","content":"x"}`); err == nil {
		t.Error("writing through an escaping symlink must be rejected")
	}
}

func containsName(listOutput json.RawMessage, name string) bool {
	var out struct {
		Entries []struct {
			Name string `json:"name"`
		} `json:"entries"`
	}
	_ = json.Unmarshal(listOutput, &out)
	for _, e := range out.Entries {
		if e.Name == name {
			return true
		}
	}
	return false
}

// TestSearch is REQ-TOOL-11: the passage about the words comes first, with the
// numbers its lines have in the file.
func TestSearch(t *testing.T) {
	root := t.TempDir()
	write := func(name, text string) {
		t.Helper()
		if err := os.MkdirAll(filepath.Dir(filepath.Join(root, name)), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(filepath.Join(root, name), []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("docs/limits.md", "# Limits\n\n## Rate\n\nA key sends 300 requests a minute.\n\n```sh\n# not a heading\n```\n\n## Size\n\nOne megabyte.\n")
	write("docs/deep/billing.txt", "Billing\n\nEach plan has a price.\n")
	write("docs/.hidden.md", "requests requests requests\n")
	write("docs/data.json", `{"requests": 1}`)
	write("empty/data.json", `{}`)

	search := func(path string, query any) (string, float64, error) {
		in, _ := json.Marshal(map[string]any{"op": "search", "path": path, "query": query})
		raw, err := filesystem.New(root).Execute(context.Background(), in)
		var out struct {
			Content string
			Matches float64
		}
		if err == nil {
			err = json.Unmarshal(raw, &out)
		}
		return out.Content, out.Matches, err
	}

	got, matches, err := search("docs", "request, minute")
	want := "1 passages of 3, the best match first.\n\n# Limits > Rate\ndocs/limits.md:5-9\nA key sends 300 requests a minute.\n```sh\n# not a heading\n```\n"
	if err != nil || got != want || matches != 1 {
		t.Errorf("search = %q (%v matches), %v\nwant %q", got, matches, err, want)
	}
	if got, matches, err := search("docs", "zebra"); err != nil || matches != 0 || !strings.HasPrefix(got, "0 passages of 3") {
		t.Errorf("no match = %q, %v, %v", got, matches, err)
	}
	// The texts of a list count together, also those of a list inside it.
	if got, matches, err := search("docs", []any{"price", []string{"megabyte", "zebra"}}); err != nil || matches != 2 {
		t.Errorf("a list of texts = %q, %v, %v", got, matches, err)
	}
	// The path and the headings above a passage are words of it.
	if got, _, err := search("docs", "limits size"); err != nil || !strings.HasPrefix(got[strings.Index(got, "#"):], "# Limits > Size\n") {
		t.Errorf("a heading = %q, %v", got, err)
	}
	for _, c := range [][2]any{{"docs", " ,. "}, {"docs", nil}, {"docs", []string{}}, {"empty", "request"}, {"nowhere", "request"}, {"..", "request"}} {
		if got, _, err := search(c[0].(string), c[1]); err == nil {
			t.Errorf("search(%q, %q) = %q, want an error", c[0], c[1], got)
		}
	}
}

// TestSearchGivesALimitedText is the other half of REQ-TOOL-11: passages are
// short, and together they fit in the request of an AI step.
func TestSearchGivesALimitedText(t *testing.T) {
	root := t.TempDir()
	type result struct {
		Content string
		Matches int
	}
	search := func(text, options string) (out result) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(root, "plans.md"), []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
		raw, err := filesystem.New(root).Execute(context.Background(), []byte(`{"op":"search","path":".","query":"price"`+options+`}`))
		if err == nil {
			err = json.Unmarshal(raw, &out)
		}
		if err != nil {
			t.Fatal(err)
		}
		return out
	}
	text := "# Plans\n" + strings.Repeat("A plan "+strings.Repeat("has a price ", 8)+"\n", 600)
	if out := search(text, `,"maxCharacters":4000`); len(out.Content) > 4_100 || len(out.Content) < 2_000 {
		t.Errorf("%d characters, want at most 4,000", len(out.Content))
	}
	// A paragraph on one long line is a passage of its own.
	if out := search(strings.Repeat(strings.Repeat("a price ", 250)+"\n", 3), ""); out.Matches != 3 || !strings.Contains(out.Content, "\nplans.md:2\n") {
		t.Errorf("three long lines gave %d passages", out.Matches)
	}
	out := search(text, "")
	if out.Matches != 51 || len(out.Content) > 16_100 || len(out.Content) < 14_000 {
		t.Errorf("%d matches in %d characters, want 51 matches and about 16,000 characters", out.Matches, len(out.Content))
	}
	if passage := strings.Split(out.Content, "\n\n")[1]; strings.Count(passage, "\n") > 13 || !strings.HasPrefix(passage, "# Plans\nplans.md:") {
		t.Errorf("a passage has its heading, its place and at most 12 lines:\n%s", passage)
	}
}

// TestContentsAndSections is REQ-TOOL-14 and REQ-TOOL-15: a model reads the
// contents, chooses sections, and the search gives them first.
func TestContentsAndSections(t *testing.T) {
	root := t.TempDir()
	write := func(name, text string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(root, name), []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	write("billing.md", "# Billing\n\nYou pay each month.\n\n## Refunds\n\n### In the first week\n\nWe give the money back.\n\n## Taxes\n\nTaxes are added.\n")
	write("notes.txt", "Just a text\n\nwith no heading\n")
	write("vision.md", "---\ntitle: 'Our vision'\n---\n\nWe keep it simple.\n")
	run := func(input string) (out struct{ Content, Warning string }) {
		t.Helper()
		raw, err := filesystem.New(root).Execute(context.Background(), []byte(input))
		if err == nil {
			err = json.Unmarshal(raw, &out)
		}
		if err != nil {
			t.Fatal(err)
		}
		return out
	}
	all := "billing.md\n  Billing\n    Refunds\n      In the first week\n    Taxes\nnotes.txt\n  Just a text\nvision.md\n  Our vision\n"
	for limit, want := range map[int]string{
		1000: all,
		95:   "billing.md\n  Billing\n    Refunds\n    Taxes\nnotes.txt\n  Just a text\nvision.md\n  Our vision\n",
		35:   "billing.md\nnotes.txt\nvision.md\n",
		15:   "billing.md\n",
	} {
		out := run(fmt.Sprintf(`{"op":"contents","path":".","maxCharacters":%d}`, limit))
		if out.Content != want || (out.Warning != "") != (limit == 15) {
			t.Errorf("contents in %d characters = %q, warning %q\nwant %q", limit, out.Content, out.Warning, want)
		}
	}

	// "taxes" matches another passage best. The chosen sections still come first,
	// in the order they were chosen, and nothing comes twice.
	out := run(`{"op":"search","path":".","query":"taxes","sections":["notes.txt",["Billing.md >  refunds"],"billing.md > Prices"]}`)
	var places []string
	for _, p := range strings.Split(out.Content, "\n\n")[1:] {
		places = append(places, strings.Split(p, "\n")[1])
	}
	if want := []string{"notes.txt:1-3", "billing.md:9", "billing.md:13"}; !slices.Equal(places, want) {
		t.Errorf("places = %q, want %q", places, want)
	}
	if out.Warning != "No section has this name: billing.md > Prices" {
		t.Errorf("warning = %q", out.Warning)
	}

	// A second search leaves out what the first one gave, also in a chosen section.
	seen, _ := json.Marshal(out.Content[:strings.Index(out.Content, "# Billing > Taxes")])
	out = run(`{"op":"search","path":".","query":"taxes","sections":"billing.md","skip":` + string(seen) + `}`)
	if strings.Contains(out.Content, "money back") || strings.Contains(out.Content, "notes.txt") || !strings.Contains(out.Content, "Taxes are added.") || !strings.Contains(out.Content, "You pay") || out.Warning != "" {
		t.Errorf("after the first search = %q, warning %q", out.Content, out.Warning)
	}

	// A long page leaves room for the next section, and keeps its own order.
	write("long.md", "# Long\n"+strings.Repeat("Many words about nothing in this line.\n", 400)+"The zebra is here.\n")
	out = run(`{"op":"search","path":".","query":"zebra","sections":["long.md","billing.md > Taxes"],"maxCharacters":8000}`)
	if zebra, taxes := strings.Index(out.Content, "The zebra is here."), strings.Index(out.Content, "Taxes are added."); zebra < 0 || taxes < zebra || taxes > 3_000 {
		t.Errorf("zebra at %d, taxes at %d, want both in the first 3,000 characters", zebra, taxes)
	}
}

func TestSearchStaysInTheWorkspace(t *testing.T) {
	outside, root := t.TempDir(), t.TempDir()
	if err := os.WriteFile(filepath.Join(outside, "private.md"), []byte("secret plan\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(root, "own.md"), []byte("a plan\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	for name, target := range map[string]string{"file.md": filepath.Join(outside, "private.md"), "folder": outside} {
		if err := os.Symlink(target, filepath.Join(root, name)); err != nil {
			t.Skip("symlinks are not supported here")
		}
	}
	raw, err := filesystem.New(root).Execute(context.Background(), []byte(`{"op":"search","path":".","query":"secret plan"}`))
	if err != nil || strings.Contains(string(raw), "secret") || !strings.Contains(string(raw), "own.md") {
		t.Errorf("search = %s, %v, want only own.md", raw, err)
	}
}
