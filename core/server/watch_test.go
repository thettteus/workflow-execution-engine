package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/engine"
	"github.com/thettteus/workflow-execution-engine/core/eventlog"
)

type fakePullGitHub struct {
	mu    sync.Mutex
	prs   []pullRequest
	files []pullRequestFile
}

func (f *fakePullGitHub) set(prs []pullRequest) { f.mu.Lock(); f.prs = prs; f.mu.Unlock() }

func (f *fakePullGitHub) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if strings.Contains(r.URL.Path, "/files") {
		_ = json.NewEncoder(w).Encode(f.files)
		return
	}
	if r.URL.Path != "/repos/acme/app/pulls" {
		http.NotFound(w, r)
		return
	}
	// Like GitHub, the ETag changes whenever any PR in the list changes.
	etag := `"pulls`
	for _, pr := range f.prs {
		etag += "-" + pr.Head.SHA
	}
	etag += `"`
	if r.Header.Get("If-None-Match") == etag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	w.Header().Set("ETag", etag)
	_ = json.NewEncoder(w).Encode(f.prs)
}

// fakeGitHub serves /repos/{owner}/{repo}/commits/{branch} with ETags.
type fakeGitHub struct {
	mu       sync.Mutex
	head     string
	requests int
}

func (f *fakeGitHub) set(sha string) { f.mu.Lock(); f.head = sha; f.mu.Unlock() }

func (f *fakeGitHub) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.requests++
	if r.URL.Path != "/repos/acme/app/commits/release/1.x" {
		http.NotFound(w, r)
		return
	}
	etag := `"` + f.head + `"`
	if r.Header.Get("If-None-Match") == etag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	w.Header().Set("ETag", etag)
	fmt.Fprint(w, f.head)
}

func sha(c byte) string { return strings.Repeat(string(c), 40) }

func watchServer(t *testing.T, ws, dir, github string) (*Server, *httptest.Server) {
	t.Helper()
	wf := &domain.Workflow{ID: "risk", Version: "1.0.0", Nodes: []domain.Node{{ID: "A"}}}
	var n atomic.Int64
	s := New(Config{
		Workspace: ws, Dir: dir, GitHubAPI: github, DefaultCache: engine.CacheOff,
		Assemble: sharedAssembler(ws, &countingExec{starts: map[string]int{}}, wf),
		NewID:    func(string) string { return fmt.Sprintf("risk-%d-%d", time.Now().UnixNano(), n.Add(1)) },
	})
	s.Reconcile()
	ts := httptest.NewServer(s.Handler())
	t.Cleanup(ts.Close)
	return s, ts
}

func TestBranchWatchStartsOneRunPerNewHeadAcrossRestart(t *testing.T) {
	gh := &fakeGitHub{head: sha('a')}
	ghs := httptest.NewServer(gh)
	defer ghs.Close()
	ws, dir := t.TempDir(), t.TempDir()
	s, ts := watchServer(t, ws, dir, ghs.URL)

	wf := libraryWorkflow("1.0.0")
	wf.Inputs = []domain.InputDecl{{Name: "compareUrl", Required: true}}
	libraryCall(t, ts, "POST", "/api/workflows", librarySaveRequest{Name: "change risk", Workflow: wf}, http.StatusCreated, nil)

	libraryCall(t, ts, "POST", "/api/watches", watchCreateRequest{Repo: "acme/app", Branch: "release/1.x", Workflow: "change-risk", Input: "missing"}, http.StatusBadRequest, nil)
	libraryCall(t, ts, "POST", "/api/watches", watchCreateRequest{Repo: "not a repo", Branch: "main", Workflow: "change-risk", Input: "compareUrl"}, http.StatusBadRequest, nil)

	var view watchView
	libraryCall(t, ts, "POST", "/api/watches", watchCreateRequest{Repo: "acme/app", Branch: "release/1.x", Workflow: "change-risk", Input: "compareUrl"}, http.StatusCreated, &view)
	if view.State.Dispatched != sha('a') || len(view.State.Records) != 1 || view.State.Records[0].Kind != "baseline" {
		t.Fatalf("first check must record a baseline and run nothing: %+v", view.State)
	}
	id := view.ID

	libraryCall(t, ts, "POST", "/api/watches/"+id+"/check", nil, http.StatusOK, &view)
	if len(view.State.Records) != 1 {
		t.Fatalf("an unchanged head must start nothing: %+v", view.State.Records)
	}

	gh.set(sha('b'))
	libraryCall(t, ts, "POST", "/api/watches/"+id+"/check", nil, http.StatusOK, &view)
	last := view.State.Records[len(view.State.Records)-1]
	if last.Kind != "started" || last.Commit != sha('b') || last.Base != sha('a') || last.ExecutionID == "" {
		t.Fatalf("new head must start a run: %+v", view.State.Records)
	}
	waitForState(t, eventlog.New(ws), last.ExecutionID, string(domain.ExecutionSucceeded))
	rp, err := s.readRunParams(last.ExecutionID)
	if err != nil {
		t.Fatal(err)
	}
	wantURL := ghs.URL + "/repos/acme/app/compare/" + sha('a') + "..." + sha('b')
	if rp.Inputs["compareUrl"] != wantURL || rp.Trigger == nil || rp.Trigger.Commit != sha('b') {
		t.Fatalf("run params = %+v, want input %s and trigger", rp, wantURL)
	}

	// A new process over the same workspace does not dispatch the head again.
	_, ts2 := watchServer(t, ws, dir, ghs.URL)
	libraryCall(t, ts2, "POST", "/api/watches/"+id+"/check", nil, http.StatusOK, &view)
	if n := len(view.State.Records); n != 2 {
		t.Fatalf("restart re-dispatched: %+v", view.State.Records)
	}
	var runs []ExecutionSummary
	libraryCall(t, ts2, "GET", "/api/executions", nil, http.StatusOK, &runs)
	if len(runs) != 1 || runs[0].Trigger == nil || runs[0].Trigger.Watch != id {
		t.Fatalf("history must link the run to its watch: %+v", runs)
	}

	paused := true
	libraryCall(t, ts2, "PATCH", "/api/watches/"+id, watchUpdateRequest{Paused: &paused}, http.StatusOK, nil)
	gh.set(sha('c'))
	libraryCall(t, ts2, "POST", "/api/watches/"+id+"/check", nil, http.StatusOK, &view)
	if len(view.State.Records) != 2 || view.State.Head != sha('c') {
		t.Fatalf("a paused watch observes but starts nothing: %+v", view.State)
	}
	libraryCall(t, ts2, "DELETE", "/api/watches/"+id, nil, http.StatusNoContent, nil)
	libraryCall(t, ts2, "POST", "/api/watches/"+id+"/check", nil, http.StatusNotFound, nil)
}

func TestBranchWatchHonorsDailySpendCap(t *testing.T) {
	gh := &fakeGitHub{head: sha('a')}
	ghs := httptest.NewServer(gh)
	defer ghs.Close()
	ws := t.TempDir()
	s, ts := watchServer(t, ws, t.TempDir(), ghs.URL)
	wf := libraryWorkflow("1.0.0")
	wf.Inputs = []domain.InputDecl{{Name: "compareUrl"}}
	libraryCall(t, ts, "POST", "/api/workflows", librarySaveRequest{Workflow: wf}, http.StatusCreated, nil)
	var view watchView
	libraryCall(t, ts, "POST", "/api/watches", watchCreateRequest{Repo: "acme/app", Branch: "release/1.x", Workflow: "demo", Input: "compareUrl", DailyBudgetUSD: 0.5}, http.StatusCreated, &view)

	// A run this watch started today already spent US$ 1.
	log := eventlog.New(ws)
	seed(t, log, "spent-1")
	appendEvent(t, log, "spent-1", domain.WorkerFinished, "A", map[string]any{"costUsd": 1.0})
	st := view.State
	st.Records = append(st.Records, WatchRecord{At: time.Now().UTC(), Kind: "started", Commit: sha('a'), ExecutionID: "spent-1"})
	if err := s.saveWatchState(view.ID, st); err != nil {
		t.Fatal(err)
	}

	gh.set(sha('b'))
	libraryCall(t, ts, "POST", "/api/watches/"+view.ID+"/check", nil, http.StatusOK, &view)
	last := view.State.Records[len(view.State.Records)-1]
	if last.Kind != "skipped" || !strings.Contains(last.Reason, "daily spend cap") || view.State.Dispatched != sha('a') {
		t.Fatalf("cap must skip and keep the base for later: %+v", view.State)
	}
}

func TestReconcileSettlesClaimedWatchDispatch(t *testing.T) {
	ws := t.TempDir()
	s := New(Config{Workspace: ws})
	claimed := func(commit string) WatchState {
		return WatchState{Dispatched: sha('a'), Pending: &WatchRecord{Kind: "started", Commit: commit, Base: sha('a')}}
	}
	s.watchMu.Lock()
	err := s.saveWatches([]Watch{{ID: "ran"}, {ID: "never"}}, map[string]WatchState{"ran": claimed(sha('b')), "never": claimed(sha('c'))})
	s.watchMu.Unlock()
	if err != nil {
		t.Fatal(err)
	}
	if err := s.writeRunParams("exec-b", runParams{Workflow: "w.yaml", Trigger: &RunTrigger{Watch: "ran", Commit: sha('b')}}); err != nil {
		t.Fatal(err)
	}

	s.Reconcile()

	_, ran, _ := s.watchByID("ran")
	if ran.Pending != nil || ran.Dispatched != sha('b') || ran.Records[0].ExecutionID != "exec-b" {
		t.Fatalf("a started dispatch must be recorded: %+v", ran)
	}
	_, never, _ := s.watchByID("never")
	if never.Pending != nil || never.Dispatched != sha('a') || len(never.Records) != 0 {
		t.Fatalf("a dispatch that never started must be released: %+v", never)
	}
}

func TestPullRequestWatchAppliesGatesAndDeduplicatesHead(t *testing.T) {
	gh := &fakePullGitHub{}
	gh.set([]pullRequest{{Number: 7, HTMLURL: "https://github.com/acme/app/pull/7", Draft: true, Head: struct {
		SHA string `json:"sha"`
	}{SHA: sha('a')}}})
	ghs := httptest.NewServer(gh)
	defer ghs.Close()
	ws, dir := t.TempDir(), t.TempDir()
	_, ts := watchServer(t, ws, dir, ghs.URL)
	wf := libraryWorkflow("1.0.0")
	wf.Inputs = []domain.InputDecl{{Name: "prUrl", Required: true}}
	libraryCall(t, ts, "POST", "/api/workflows", librarySaveRequest{Workflow: wf}, http.StatusCreated, nil)
	var view watchView
	libraryCall(t, ts, "POST", "/api/watches", watchCreateRequest{Repo: "acme/app", Event: "pull_request", Workflow: "demo", Input: "prUrl", SkipDraft: true}, http.StatusCreated, &view)
	if len(view.State.Records) != 1 || view.State.Records[0].Kind != "skipped" {
		t.Fatalf("draft PR should be skipped: %+v", view.State.Records)
	}
	gh.set([]pullRequest{{Number: 7, HTMLURL: "https://github.com/acme/app/pull/7", Head: struct {
		SHA string `json:"sha"`
	}{SHA: sha('b')}}})
	libraryCall(t, ts, "POST", "/api/watches/"+view.ID+"/check", nil, http.StatusOK, &view)
	if len(view.State.Records) != 2 || view.State.Records[1].Kind != "started" {
		t.Fatalf("eligible PR should start once: %+v", view.State.Records)
	}
	waitForState(t, eventlog.New(ws), view.State.Records[1].ExecutionID, string(domain.ExecutionSucceeded))
	gh.set([]pullRequest{{Number: 7, HTMLURL: "https://github.com/acme/app/pull/7", Head: struct {
		SHA string `json:"sha"`
	}{SHA: sha('b')}}})
	libraryCall(t, ts, "POST", "/api/watches/"+view.ID+"/check", nil, http.StatusOK, &view)
	if len(view.State.Records) != 2 {
		t.Fatalf("same PR head was dispatched twice: %+v", view.State.Records)
	}
}

func TestPullRequestGatesAndExploration(t *testing.T) {
	gh := &fakePullGitHub{files: []pullRequestFile{{Filename: "docs/readme.md", Additions: 2, Deletions: 3}}}
	ghs := httptest.NewServer(gh)
	defer ghs.Close()
	s := New(Config{Workspace: t.TempDir(), GitHubAPI: ghs.URL})
	pr := pullRequest{Number: 4, Head: struct {
		SHA string `json:"sha"`
	}{SHA: sha('d')}}
	reason, err := s.pullRequestGate(Watch{Repo: "acme/app", SkipDocsOnly: true}, pr, "")
	if err != nil || reason != "docs-only change" {
		t.Fatalf("docs gate = %q, %v", reason, err)
	}
	if !exploreKey("stable-key", 1) || exploreKey("stable-key", 0) {
		t.Fatal("exploration fraction bounds are incorrect")
	}
	if !isDocumentationPath("docs/readme.md") || isDocumentationPath("src/main.go") {
		t.Fatal("documentation path classification is incorrect")
	}
}

func pr(number int, head byte) pullRequest {
	p := pullRequest{Number: number, HTMLURL: fmt.Sprintf("https://github.com/acme/app/pull/%d", number)}
	p.Head.SHA = sha(head)
	return p
}

func startedPR(records []WatchRecord, number int) *WatchRecord {
	for i := range records {
		if records[i].Kind == "started" && strings.HasSuffix(records[i].URL, fmt.Sprintf("/pull/%d", number)) {
			return &records[i]
		}
	}
	return nil
}

// A PR left waiting behind an active run, or behind a pause, must still be
// dispatched later even though GitHub's PR list (and its ETag) never changes.
func TestPullRequestWatchDispatchesDeferredPRs(t *testing.T) {
	gh := &fakePullGitHub{}
	gh.set([]pullRequest{pr(7, 'a'), pr(8, 'b')})
	ghs := httptest.NewServer(gh)
	defer ghs.Close()
	ws, dir := t.TempDir(), t.TempDir()
	_, ts := watchServer(t, ws, dir, ghs.URL)
	wf := libraryWorkflow("1.0.0")
	wf.Inputs = []domain.InputDecl{{Name: "prUrl", Required: true}}
	libraryCall(t, ts, "POST", "/api/workflows", librarySaveRequest{Workflow: wf}, http.StatusCreated, nil)
	var view watchView
	libraryCall(t, ts, "POST", "/api/watches", watchCreateRequest{Repo: "acme/app", Event: "pull_request", Workflow: "demo", Input: "prUrl"}, http.StatusCreated, &view)
	first := startedPR(view.State.Records, 7)
	if first == nil {
		t.Fatalf("PR 7 should start: %+v", view.State.Records)
	}
	waitForState(t, eventlog.New(ws), first.ExecutionID, string(domain.ExecutionSucceeded))
	libraryCall(t, ts, "POST", "/api/watches/"+view.ID+"/check", nil, http.StatusOK, &view)
	second := startedPR(view.State.Records, 8)
	if second == nil {
		t.Fatalf("PR 8 waited behind PR 7 and was never dispatched: %+v", view.State.Records)
	}
	waitForState(t, eventlog.New(ws), second.ExecutionID, string(domain.ExecutionSucceeded))

	paused := true
	libraryCall(t, ts, "PATCH", "/api/watches/"+view.ID, watchUpdateRequest{Paused: &paused}, http.StatusOK, nil)
	gh.set([]pullRequest{pr(7, 'a'), pr(8, 'b'), pr(9, 'c')})
	libraryCall(t, ts, "POST", "/api/watches/"+view.ID+"/check", nil, http.StatusOK, &view)
	if startedPR(view.State.Records, 9) != nil {
		t.Fatalf("a paused watch started a run: %+v", view.State.Records)
	}
	paused = false
	libraryCall(t, ts, "PATCH", "/api/watches/"+view.ID, watchUpdateRequest{Paused: &paused}, http.StatusOK, nil)
	libraryCall(t, ts, "POST", "/api/watches/"+view.ID+"/check", nil, http.StatusOK, &view)
	third := startedPR(view.State.Records, 9)
	if third == nil {
		t.Fatalf("PR 9 seen while paused was never dispatched after resume: %+v", view.State.Records)
	}
	waitForState(t, eventlog.New(ws), third.ExecutionID, string(domain.ExecutionSucceeded))
}

// fakeEventGitHub serves an issue list and a failed CI run list, newest first.
type fakeEventGitHub struct {
	mu     sync.Mutex
	issues []map[string]any
	runs   []map[string]any
}

func (f *fakeEventGitHub) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	f.mu.Lock()
	defer f.mu.Unlock()
	var body any
	switch r.URL.Path {
	case "/repos/acme/app/issues":
		body = f.issues
	case "/repos/acme/app/actions/runs":
		if r.URL.Query().Get("status") != "failure" {
			http.Error(w, "want failed runs only", http.StatusBadRequest)
			return
		}
		body = map[string]any{"workflow_runs": f.runs}
	default:
		http.NotFound(w, r)
		return
	}
	data, _ := json.Marshal(body)
	etag := fmt.Sprintf(`"%x"`, len(data))
	if r.Header.Get("If-None-Match") == etag {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	w.Header().Set("ETag", etag)
	_, _ = w.Write(data)
}

func (f *fakeEventGitHub) add(kind string, items ...map[string]any) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if kind == "issue" {
		f.issues = append(items, f.issues...)
	} else {
		f.runs = append(items, f.runs...)
	}
}

func issueItem(number, minute int) map[string]any {
	return map[string]any{"number": number, "html_url": fmt.Sprintf("https://github.com/acme/app/issues/%d", number),
		"created_at": time.Date(2026, 12, 1, 10, minute, 0, 0, time.UTC), "user": map[string]any{"login": "ana", "type": "User"}}
}

func failedRun(id, attempt, minute int) map[string]any {
	return map[string]any{"id": id, "run_attempt": attempt, "head_sha": sha('a'), "html_url": fmt.Sprintf("https://github.com/acme/app/actions/runs/%d", id),
		"updated_at": time.Date(2026, 12, 1, 10, minute, 0, 0, time.UTC), "actor": map[string]any{"login": "ana", "type": "User"}}
}

func startedURLs(records []WatchRecord) (urls []string) {
	for _, r := range records {
		if r.Kind == "started" {
			urls = append(urls, r.URL)
		}
	}
	return urls
}

// Each issue and each attempt of a failed CI run starts exactly one run, what was
// there before the watch starts none, and a restart starts none again (REQ-ROUTE-16).
func TestEventWatchStartsOneRunPerKeyAcrossRestart(t *testing.T) {
	pullRequest := issueItem(8, 8)
	pullRequest["pull_request"] = map[string]any{"url": "x"}
	fromBot := issueItem(9, 9)
	fromBot["user"] = map[string]any{"login": "renovate[bot]", "type": "Bot"}
	for event, tc := range map[string]struct {
		before, after []map[string]any
		want          []string
		skipped       int
	}{
		"issue": {
			before: []map[string]any{issueItem(6, 6)},
			// Issue 2 is old: it can surface when newer items leave the list.
			after:   []map[string]any{issueItem(10, 10), fromBot, pullRequest, issueItem(7, 7), issueItem(2, 2)},
			want:    []string{"https://github.com/acme/app/issues/7", "https://github.com/acme/app/issues/10"},
			skipped: 1,
		},
		"workflow_failure": {
			before: []map[string]any{failedRun(51, 1, 6)},
			after:  []map[string]any{failedRun(51, 2, 9), failedRun(52, 1, 8), failedRun(40, 1, 2)},
			want:   []string{"https://github.com/acme/app/actions/runs/52", "https://github.com/acme/app/actions/runs/51"},
		},
	} {
		t.Run(event, func(t *testing.T) {
			gh := &fakeEventGitHub{}
			gh.add(event, tc.before...)
			ghs := httptest.NewServer(gh)
			defer ghs.Close()
			ws, dir := t.TempDir(), t.TempDir()
			s, ts := watchServer(t, ws, dir, ghs.URL)
			wf := libraryWorkflow("1.0.0")
			wf.Inputs = []domain.InputDecl{{Name: "url", Required: true}}
			libraryCall(t, ts, "POST", "/api/workflows", librarySaveRequest{Workflow: wf}, http.StatusCreated, nil)
			libraryCall(t, ts, "POST", "/api/watches", watchCreateRequest{Repo: "acme/app", Event: event, Branch: "main", Workflow: "demo", Input: "url"}, http.StatusBadRequest, nil)

			var view watchView
			libraryCall(t, ts, "POST", "/api/watches", watchCreateRequest{Repo: "acme/app", Event: event, Workflow: "demo", Input: "url", SkipBots: true}, http.StatusCreated, &view)
			if len(view.State.Records) != 1 || view.State.Records[0].Kind != "baseline" {
				t.Fatalf("the first check must run nothing: %+v", view.State.Records)
			}
			check := func(ts *httptest.Server) {
				t.Helper()
				libraryCall(t, ts, "POST", "/api/watches/"+view.ID+"/check", nil, http.StatusOK, &view)
				if last := view.State.Records[len(view.State.Records)-1]; last.Kind == "started" {
					waitForState(t, eventlog.New(ws), last.ExecutionID, string(domain.ExecutionSucceeded))
				}
			}

			gh.add(event, tc.after...)
			check(ts) // one run at a time, so the second event waits for the next check
			check(ts)
			if got := startedURLs(view.State.Records); strings.Join(got, " ") != strings.Join(tc.want, " ") {
				t.Fatalf("started %v, want %v", got, tc.want)
			}
			first := view.State.Records[1]
			if rp, err := s.readRunParams(first.ExecutionID); err != nil || rp.Inputs["url"] != tc.want[0] || rp.Trigger.Event != event || rp.Trigger.Key != first.Key {
				t.Fatalf("run params = %+v, %v", rp, err)
			}

			// A process that died after starting a run, before recording it.
			st := view.State
			lost := st.Records[len(st.Records)-1]
			st.Records, st.Pending = st.Records[:len(st.Records)-1], &WatchRecord{Kind: "started", Commit: lost.Commit, Key: lost.Key, URL: lost.URL}
			st.Seen, st.ETag = st.Seen[:len(st.Seen)-1], ""
			if err := s.saveWatchState(view.ID, st); err != nil {
				t.Fatal(err)
			}
			_, ts2 := watchServer(t, ws, dir, ghs.URL)
			check(ts2)
			check(ts2)
			if got := startedURLs(view.State.Records); len(got) != len(tc.want) {
				t.Fatalf("restart started a run again: %v", got)
			}
			if view.State.Records[len(view.State.Records)-1].ExecutionID != lost.ExecutionID {
				t.Fatalf("the lost run was not linked: %+v", view.State.Records)
			}
			skipped := 0
			for _, r := range view.State.Records {
				if r.Kind == "skipped" {
					skipped++
				}
			}
			if skipped != tc.skipped {
				t.Fatalf("skipped %d, want %d: %+v", skipped, tc.skipped, view.State.Records)
			}
		})
	}
}
