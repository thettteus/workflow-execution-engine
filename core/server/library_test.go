package server

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/thettteus/workflow-execution-engine/core/canonical"
	"github.com/thettteus/workflow-execution-engine/core/domain"
)

func libraryWorkflow(version string) domain.Workflow {
	return domain.Workflow{
		ID: "demo", Version: version,
		Nodes: []domain.Node{{ID: "review", Worker: "reviewer@1.0.0"}},
		Edges: []domain.Edge{},
	}
}

func libraryCall(t *testing.T, ts *httptest.Server, method, path string, body any, want int, out any) {
	t.Helper()
	var r io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		r = bytes.NewReader(b)
	}
	req, err := http.NewRequest(method, ts.URL+path, r)
	if err != nil {
		t.Fatal(err)
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != want {
		b, _ := io.ReadAll(resp.Body)
		t.Fatalf("%s %s = %d, want %d: %s", method, path, resp.StatusCode, want, b)
	}
	if out != nil {
		if err := json.NewDecoder(resp.Body).Decode(out); err != nil {
			t.Fatalf("decode %s %s: %v", method, path, err)
		}
	}
}

func TestLibraryLifecycleSurvivesRestart(t *testing.T) {
	ws, dir := t.TempDir(), t.TempDir()
	ts := httptest.NewServer(New(Config{Workspace: ws, Dir: dir}).Handler())

	var created LibraryEntry
	libraryCall(t, ts, "POST", "/api/workflows", librarySaveRequest{Name: "My Review", Workflow: libraryWorkflow("1.0.0")}, http.StatusCreated, &created)
	if created.ID != "my-review" || created.Name != "My Review" || len(created.Versions) != 1 {
		t.Fatalf("created = %+v", created)
	}
	if _, err := os.Stat(filepath.Join(dir, created.Path)); err != nil {
		t.Fatalf("entry path %q must be runnable from Dir: %v", created.Path, err)
	}
	firstHash := created.Hash

	var saved LibraryEntry
	libraryCall(t, ts, "PUT", "/api/workflows/my-review", librarySaveRequest{Workflow: libraryWorkflow("1.0.0")}, http.StatusOK, &saved)
	if len(saved.Versions) != 1 {
		t.Fatalf("an unchanged save must not add a version: %+v", saved.Versions)
	}
	libraryCall(t, ts, "PUT", "/api/workflows/my-review", librarySaveRequest{Workflow: libraryWorkflow("1.1.0")}, http.StatusOK, &saved)
	if len(saved.Versions) != 2 || saved.Version != "1.1.0" {
		t.Fatalf("second version not recorded: %+v", saved)
	}

	libraryCall(t, ts, "POST", "/api/workflows/my-review/rename", libraryNameRequest{Name: "Team review"}, http.StatusOK, nil)
	var dup LibraryEntry
	libraryCall(t, ts, "POST", "/api/workflows/my-review/duplicate", nil, http.StatusCreated, &dup)
	if dup.ID != "team-review-copy" || dup.Hash != saved.Hash || len(dup.Versions) != 2 {
		t.Fatalf("duplicate = %+v", dup)
	}
	ts.Close()

	// A new process over the same workspace sees the same library.
	ts = httptest.NewServer(New(Config{Workspace: ws, Dir: dir}).Handler())
	defer ts.Close()
	var list []LibraryEntry
	libraryCall(t, ts, "GET", "/api/workflows", nil, http.StatusOK, &list)
	if len(list) != 2 {
		t.Fatalf("list after restart = %+v", list)
	}
	var got libraryWorkflowResponse
	libraryCall(t, ts, "GET", "/api/workflows/my-review", nil, http.StatusOK, &got)
	if got.Entry.Name != "Team review" || got.Workflow.Version != "1.1.0" {
		t.Fatalf("get after restart = %+v", got)
	}
	libraryCall(t, ts, "GET", "/api/workflows/my-review/versions/"+firstHash, nil, http.StatusOK, &got)
	if h, _ := canonical.Hash(got.Workflow); h != firstHash || got.Workflow.Version != "1.0.0" {
		t.Fatalf("version %s read back as %s (%s)", firstHash, h, got.Workflow.Version)
	}

	libraryCall(t, ts, "DELETE", "/api/workflows/my-review", nil, http.StatusNoContent, nil)
	libraryCall(t, ts, "GET", "/api/workflows/my-review", nil, http.StatusNotFound, nil)
	libraryCall(t, ts, "GET", "/api/workflows/team-review-copy", nil, http.StatusOK, nil)
}

func TestLibraryRunSetupSurvivesRestartAndVersionConflict(t *testing.T) {
	ws, dir := t.TempDir(), t.TempDir()
	ts := httptest.NewServer(New(Config{Workspace: ws, Dir: dir}).Handler())
	defer func() { ts.Close() }()
	const path = "/api/workflows/demo"
	wf := libraryWorkflow("1.0.0")
	wf.Inputs = []domain.InputDecl{{Name: "filePath", Required: true}}
	var entry LibraryEntry
	libraryCall(t, ts, "POST", "/api/workflows", librarySaveRequest{Workflow: wf}, http.StatusCreated, &entry)
	initialHash := entry.Hash
	setup := LibraryRunSetup{
		Model:  &RunModel{Provider: "local-mlx", Model: "qwen-4b"},
		Inputs: map[string]string{"filePath": "go.mod"},
	}
	libraryCall(t, ts, "PUT", path+"/run-setup", setup, http.StatusOK, &entry)
	libraryCall(t, ts, "PUT", path+"/run-setup", LibraryRunSetup{Inputs: map[string]string{"unknown": "value"}}, http.StatusBadRequest, nil)
	libraryCall(t, ts, "PUT", path+"/run-setup", LibraryRunSetup{}, http.StatusOK, nil)

	wf.Version = "1.1.0"
	libraryCall(t, ts, "PUT", path, librarySaveRequest{Workflow: wf, ExpectedHash: initialHash}, http.StatusOK, &entry)
	// A lost response can be retried with the old hash if the saved content matches.
	libraryCall(t, ts, "PUT", path, librarySaveRequest{Workflow: wf, ExpectedHash: initialHash}, http.StatusOK, nil)
	wf.Version = "1.2.0"
	libraryCall(t, ts, "PUT", path, librarySaveRequest{Workflow: wf, ExpectedHash: initialHash}, http.StatusConflict, nil)

	ts.Close()
	ts = httptest.NewServer(New(Config{Workspace: ws, Dir: dir}).Handler())
	var detail libraryWorkflowResponse
	libraryCall(t, ts, "GET", path, nil, http.StatusOK, &detail)
	got := detail.Entry.RunSetup
	if got == nil || got.Model != nil || got.Inputs["filePath"] != "go.mod" || detail.Workflow.Version != "1.1.0" {
		t.Fatalf("saved setup or definition changed across restart: %+v, version %s", got, detail.Workflow.Version)
	}
}

func TestLibraryRejectsInvalidWorkflowsAndPaths(t *testing.T) {
	ts := httptest.NewServer(New(Config{Workspace: t.TempDir(), Dir: t.TempDir()}).Handler())
	defer ts.Close()

	bad := libraryWorkflow("1.0.0")
	bad.Edges = []domain.Edge{{From: "review", To: "missing"}}
	libraryCall(t, ts, "POST", "/api/workflows", librarySaveRequest{Workflow: bad}, http.StatusBadRequest, nil)

	libraryCall(t, ts, "GET", "/api/workflows/..%2F..%2Fsettings", nil, http.StatusNotFound, nil)
	libraryCall(t, ts, "POST", "/api/workflows", librarySaveRequest{Workflow: libraryWorkflow("1.0.0")}, http.StatusCreated, nil)
	libraryCall(t, ts, "GET", "/api/workflows/demo/versions/..%2Fmeta", nil, http.StatusNotFound, nil)
	libraryCall(t, ts, "POST", "/api/workflows/demo/rename", libraryNameRequest{Name: "  "}, http.StatusBadRequest, nil)
}

func TestImportTemplateTwiceKeepsBothCopies(t *testing.T) {
	templatesDir := t.TempDir()
	if err := os.WriteFile(filepath.Join(templatesDir, "demo.tar"), testBundle(t), 0o644); err != nil {
		t.Fatal(err)
	}
	s, _ := fastServerWithTemplates(t, templatesDir)
	ts := httptest.NewServer(s.Handler())
	defer ts.Close()

	var first, second importTemplateResponse
	libraryCall(t, ts, "POST", "/api/templates/demo/import", nil, http.StatusOK, &first)
	libraryCall(t, ts, "POST", "/api/templates/demo/import", nil, http.StatusOK, &second)
	if first.LibraryID != "demo" || second.LibraryID != "demo-2" || first.WorkflowPath == second.WorkflowPath {
		t.Fatalf("imports = %q (%s), %q (%s)", first.LibraryID, first.WorkflowPath, second.LibraryID, second.WorkflowPath)
	}
	var list []LibraryEntry
	libraryCall(t, ts, "GET", "/api/workflows", nil, http.StatusOK, &list)
	if len(list) != 2 {
		t.Fatalf("library = %+v", list)
	}
}

// TestLibraryWorksWithARelativeDir: wee serve defaults to --dir "." and
// --workspace ".workflow", and either may be absolute instead; saving a
// workflow must still work, and its path must resolve from that dir.
func TestLibraryWorksWithARelativeDir(t *testing.T) {
	dir := t.TempDir()
	prev, err := os.Getwd()
	if err != nil {
		t.Fatal(err)
	}
	if err := os.Chdir(dir); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = os.Chdir(prev) })
	for name, cfg := range map[string]Config{
		"absolute workspace": {Workspace: t.TempDir(), Dir: "."},
		"relative workspace": {Workspace: ".workflow", Dir: "."},
		"absolute dir":       {Workspace: ".workflow", Dir: dir},
	} {
		t.Run(name, func(t *testing.T) {
			ts := httptest.NewServer(New(cfg).Handler())
			defer ts.Close()
			var created LibraryEntry
			libraryCall(t, ts, "POST", "/api/workflows", librarySaveRequest{Name: "Relative", Workflow: libraryWorkflow("1.0.0")}, http.StatusCreated, &created)
			if _, err := os.Stat(filepath.Join(dir, created.Path)); err != nil {
				t.Fatalf("entry path %q must be runnable from Dir: %v", created.Path, err)
			}
		})
	}
}

func TestLibraryGetReportsToolAccess(t *testing.T) {
	var gotRef string
	ts := httptest.NewServer(New(Config{Workspace: t.TempDir(), Dir: t.TempDir(), ToolAccess: func(ref string) (ToolAccess, error) {
		gotRef = ref
		return ToolAccess{WorkspaceRoot: "/work/here", Commands: []string{"go"}, Hosts: []string{}}, nil
	}}).Handler())
	defer ts.Close()
	var created LibraryEntry
	libraryCall(t, ts, "POST", "/api/workflows", librarySaveRequest{Name: "Files", Workflow: libraryWorkflow("1.0.0")}, http.StatusCreated, &created)
	var got libraryWorkflowResponse
	libraryCall(t, ts, "GET", "/api/workflows/files", nil, http.StatusOK, &got)
	if got.Access == nil || got.Access.WorkspaceRoot != "/work/here" || len(got.Access.Commands) != 1 || got.Access.Hosts == nil || gotRef != created.Path {
		t.Fatalf("access = %+v for ref %q, want /work/here and [go] for %q", got.Access, gotRef, created.Path)
	}
}
