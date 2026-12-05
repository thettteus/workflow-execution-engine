package filesystem

import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestUnifiedDiffShowsOnlyTheChangeWithContext(t *testing.T) {
	before := "a\nb\nc\nd\ne\nf\ng\nh\ni\nj\n"
	after := "a\nb\nc\nd\nE\nf\ng\nh\ni\nj\nk\n"
	want := "--- a/x.go\n+++ b/x.go\n" +
		"@@ -2,9 +2,10 @@\n b\n c\n d\n-e\n+E\n f\n g\n h\n i\n j\n+k\n"
	if got := unifiedDiff("x.go", before, after); got != want {
		t.Fatalf("diff:\n%s\nwant:\n%s", got, want)
	}
	if got := unifiedDiff("x.go", before, before); got != "" {
		t.Fatalf("equal files diff = %q, want empty", got)
	}
}

func TestUnifiedDiffSplitsDistantChanges(t *testing.T) {
	var lines []string
	for i := 0; i < 30; i++ {
		lines = append(lines, string(rune('a'+i%26)))
	}
	before := strings.Join(lines, "\n") + "\n"
	lines[1], lines[25] = "X", "Y"
	got := unifiedDiff("f", before, strings.Join(lines, "\n")+"\n")
	if n := strings.Count(got, "@@ -"); n != 2 {
		t.Fatalf("hunks = %d, want 2:\n%s", n, got)
	}
	if !strings.Contains(got, "@@ -1,5 +1,5 @@\n a\n-b\n+X\n") || !strings.Contains(got, "@@ -23,7 +23,7 @@\n w\n x\n y\n-z\n+Y\n") {
		t.Fatalf("unexpected hunks:\n%s", got)
	}
}

func TestDescribeWriteCarriesTheDiffAgainstTheCurrentFile(t *testing.T) {
	root := t.TempDir()
	if err := os.WriteFile(filepath.Join(root, "main.go"), []byte("package main\n\nfunc main() {}\n"), 0o644); err != nil {
		t.Fatal(err)
	}
	tl := New(root)
	in, _ := json.Marshal(map[string]string{"op": "write", "path": "main.go", "content": "package main\n\nfunc main() { run() }\n"})
	m, err := tl.DescribeMutation(in)
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(m.Diff, "-func main() {}\n+func main() { run() }\n") {
		t.Fatalf("diff = %q", m.Diff)
	}
	in, _ = json.Marshal(map[string]string{"op": "write", "path": "new.txt", "content": "hello\n"})
	if m, _ := tl.DescribeMutation(in); m.Diff != "--- /dev/null\n+++ b/new.txt\n@@ -0,0 +1,1 @@\n+hello\n" {
		t.Fatalf("new file diff = %q", m.Diff)
	}
}
