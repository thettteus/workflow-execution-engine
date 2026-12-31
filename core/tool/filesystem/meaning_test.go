package filesystem_test

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/tool"
	"github.com/thettteus/workflow-execution-engine/core/tool/filesystem"
)

// meanings stands for an embedding model: a text about money points one way,
// one about time the other.
func meanings(asked *[]string, fail *error) func(context.Context, string, []string) ([][]float32, error) {
	return func(_ context.Context, _ string, texts []string) ([][]float32, error) {
		if fail != nil && *fail != nil {
			return nil, *fail
		}
		out := make([][]float32, len(texts))
		for i, t := range texts {
			*asked = append(*asked, t)
			out[i] = []float32{0.1, 1}
			if strings.Contains(t, "refund") || strings.Contains(t, "money back") {
				out[i] = []float32{1, 0.1}
			}
		}
		return out, nil
	}
}

type searched struct {
	Content string
	Matches int
	Warning string
	record  record
}

// record is what the ToolResult event of a search says besides its output.
type record struct {
	Search struct {
		Passages int
		Models   []struct {
			Use, Model             string
			Requests, Texts, Saved int
		}
		Given []struct {
			Place string
			By    []string
			Score *float64
		}
	}
}

// ask runs a search as a workflow does, and reads its record.
func ask(t *testing.T, fs *filesystem.Tool, input string) (searched, error) {
	t.Helper()
	var out searched
	raw, err := tool.Invoke(context.Background(), fs, []byte(`{"op":"search","path":"docs",`+input+`}`), func(kind domain.EventType, payload map[string]any) {
		if said, ok := payload["record"].(json.RawMessage); ok && kind == domain.ToolResult {
			if err := json.Unmarshal(said, &out.record); err != nil {
				t.Fatal(err)
			}
		}
	}, nil)
	if err != nil {
		return out, err
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		t.Fatal(err)
	}
	return out, nil
}

func searchFor(t *testing.T, fs *filesystem.Tool, input string) searched {
	t.Helper()
	out, err := ask(t, fs, input)
	if err != nil {
		t.Fatal(err)
	}
	return out
}

func guides(t *testing.T) string {
	t.Helper()
	root := t.TempDir()
	if err := os.Mkdir(filepath.Join(root, "docs"), 0o755); err != nil {
		t.Fatal(err)
	}
	for name, text := range map[string]string{
		"a.md": "# Orders\nCan my parcel be sent again?",
		"b.md": "# Payments\nEvery refund is paid in five days.",
		"c.md": "# Hours\nThe office opens at nine.",
	} {
		if err := os.WriteFile(filepath.Join(root, "docs", name), []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	return root
}

func first(content string) string {
	return strings.Split(content, "\n")[3]
}

// TestSearchByMeaning verifies REQ-TOOL-12: other words than the document, and
// only a passage that changed goes to the model again.
func TestSearchByMeaning(t *testing.T) {
	root, kept := guides(t), t.TempDir()
	const query = `"query":"Can my money back arrive?"`
	const helped = query + `,"embedding":"local-omlx:e","questionPrefix":"Query: "`
	if words := searchFor(t, filesystem.New(root), query); strings.Contains(words.Content, "docs/b.md") {
		t.Fatalf("words alone found it, so the test shows nothing: %s", words.Content)
	}

	var asked []string
	models := filesystem.SearchModels{Embed: meanings(&asked, nil), Saved: kept}
	got := searchFor(t, filesystem.New(root).SearchWith(models), helped)
	if !strings.Contains(got.Content, "docs/b.md:2") || got.Warning != "" {
		t.Fatalf("by meaning = %+v", got)
	}
	if len(asked) != 4 || asked[0] != "Query: Can my money back arrive?" {
		t.Fatalf("asked %q, want the question with its prefix and three passages", asked)
	}
	said := got.record.Search
	if len(said.Models) != 1 || said.Models[0].Model != "local-omlx:e" || said.Models[0].Use != "meaning" || said.Models[0].Requests != 2 || said.Models[0].Texts != 4 || said.Passages != 3 {
		t.Fatalf("record = %+v", said)
	}
	if len(said.Given) != 3 || !slices.Equal(said.Given[0].By, []string{"words", "meaning"}) || said.Given[1].Place != "docs/b.md:2" || !slices.Equal(said.Given[1].By, []string{"meaning"}) {
		t.Fatalf("the record of the passages = %+v", said.Given)
	}

	if err := os.WriteFile(filepath.Join(root, "docs", "c.md"), []byte("# Hours\nThe office opens at ten."), 0o644); err != nil {
		t.Fatal(err)
	}
	asked = nil
	again := searchFor(t, filesystem.New(root).SearchWith(models), helped)
	if len(asked) != 2 || !strings.Contains(asked[1], "at ten") || again.record.Search.Models[0].Saved != 2 {
		t.Fatalf("after one change it asked for %q, want the question and the changed passage: %+v", asked, again.record)
	}

	files, _ := filepath.Glob(filepath.Join(kept, "*"))
	if len(files) != 1 {
		t.Fatalf("kept files = %v, want one", files)
	}
	if err := os.WriteFile(files[0], []byte("damaged"), 0o644); err != nil {
		t.Fatal(err)
	}
	if again := searchFor(t, filesystem.New(root).SearchWith(models), helped); again.Warning != "" || !strings.Contains(again.Content, "docs/b.md:2") {
		t.Fatalf("with a damaged file = %+v", again)
	}
}

// TestSearchOrderedByAReranker verifies REQ-TOOL-13, without an embedding model.
func TestSearchOrderedByAReranker(t *testing.T) {
	var question string
	models := filesystem.SearchModels{Rerank: func(_ context.Context, _, q string, texts []string) ([]float64, error) {
		question = q
		out := make([]float64, len(texts))
		for i, t := range texts {
			if strings.Contains(t, "refund") {
				out[i] = 1
			}
		}
		return out, nil
	}}
	got := searchFor(t, filesystem.New(guides(t)).SearchWith(models), `"query":["Can my parcel wait?", ["A refund is paid."]],"reranker":"local-omlx:r"`)
	if first(got.Content) != "docs/b.md:2" || question != "Can my parcel wait?" {
		t.Fatalf("got %+v for %q", got, question)
	}
	if given := got.record.Search.Given[0]; given.Score == nil || *given.Score != 1 || got.record.Search.Models[0].Use != "order" {
		t.Fatalf("record = %+v", got.record)
	}
}

// TestSearchReranksChosenSections verifies REQ-TOOL-15: with a reranker, a
// section that was a wrong choice does not stay above the passage that answers.
func TestSearchReranksChosenSections(t *testing.T) {
	models := filesystem.SearchModels{Rerank: func(_ context.Context, _, _ string, texts []string) ([]float64, error) {
		out := make([]float64, len(texts))
		for i, t := range texts {
			if strings.Contains(t, "refund") {
				out[i] = 1
			}
		}
		return out, nil
	}}
	run := func(query, section string) searched {
		t.Helper()
		return searchFor(t, filesystem.New(guides(t)).SearchWith(models), `"query":"`+query+`","sections":"`+section+`","reranker":"local-omlx:r"`)
	}
	// "parcel" is not in the passage about refunds: only the choice brings it.
	if got := run("parcel", "docs/b.md"); first(got.Content) != "docs/b.md:2" || !slices.Equal(got.record.Search.Given[0].By, []string{"section"}) {
		t.Errorf("a right choice: %+v", got)
	}
	if got := run("refund", "docs/c.md"); first(got.Content) != "docs/b.md:2" {
		t.Errorf("a wrong choice stays above the answer: first %q", first(got.Content))
	}
	if got := run("parcel", "docs/none.md"); !strings.Contains(got.Warning, "docs/none.md") {
		t.Errorf("warning = %q", got.Warning)
	}
}

// TestSearchRerankInParts verifies REQ-TOOL-13: small requests, and each score
// goes to its own passage.
func TestSearchRerankInParts(t *testing.T) {
	root := t.TempDir()
	if err := os.Mkdir(filepath.Join(root, "docs"), 0o755); err != nil {
		t.Fatal(err)
	}
	for i := range 99 {
		text := fmt.Sprintf("# Page\nA parcel. %s number-%d.", strings.Repeat("More words. ", i%9), i)
		if err := os.WriteFile(filepath.Join(root, "docs", fmt.Sprintf("p%02d.md", i)), []byte(text), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	read, most := 0, 0
	models := filesystem.SearchModels{Rerank: func(_ context.Context, _, _ string, texts []string) ([]float64, error) {
		read, most = read+len(texts), max(most, len(texts))
		out := make([]float64, len(texts))
		for i, t := range texts {
			if strings.Contains(t, "number-3.") {
				out[i] = 1
			}
		}
		return out, nil
	}}
	got := searchFor(t, filesystem.New(root).SearchWith(models), `"query":"parcel","reranker":"local-omlx:r"`)
	if first(got.Content) != "docs/p03.md:2" || read != 40 || most != 4 {
		t.Fatalf("read %d, at most %d in a request, first %q", read, most, first(got.Content))
	}
}

// TestSearchStopsWhenAModelFails verifies REQ-TOOL-12: a search that names a
// model does not go on without it, and its record says how far it got.
func TestSearchStopsWhenAModelFails(t *testing.T) {
	const query = `"query":"Can my parcel be sent?"`
	off := errors.New("oMLX did not answer")
	var asked []string
	models := filesystem.SearchModels{
		Embed: meanings(&asked, &off), Saved: t.TempDir(),
		Rerank: func(context.Context, string, string, []string) ([]float64, error) { return nil, off },
	}
	for field, use := range map[string]string{"embedding": "meaning", "reranker": "order"} {
		got, err := ask(t, filesystem.New(guides(t)).SearchWith(models), query+`,"`+field+`":"local-omlx:m"`)
		if err == nil || !strings.Contains(err.Error(), "oMLX did not answer") || !strings.Contains(err.Error(), "local-omlx:m") {
			t.Errorf("%s: err = %v", field, err)
		}
		if called := got.record.Search.Models; len(called) != 1 || called[0].Use != use || called[0].Requests != 1 {
			t.Errorf("%s: record = %+v", field, got.record)
		}
		if _, err := ask(t, filesystem.New(guides(t)), query+`,"`+field+`":"local-omlx:m"`); err == nil {
			t.Errorf("%s: a program without model servers searched as if it had one", field)
		}
	}
	// A name left empty, as an input of the run can be, is no model.
	if got := searchFor(t, filesystem.New(guides(t)), query+`,"embedding":"","reranker":" "`); len(got.record.Search.Models) != 0 || !slices.Equal(got.record.Search.Given[0].By, []string{"words"}) {
		t.Errorf("by words alone: %+v", got.record)
	}
}
