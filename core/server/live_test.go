package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/coder/websocket"

	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/engine"
	"github.com/thettteus/workflow-execution-engine/core/eventlog"
	"github.com/thettteus/workflow-execution-engine/core/model"
)

type execFunc func(ctx context.Context, req engine.NodeRequest) (engine.NodeResult, error)

func (f execFunc) Execute(ctx context.Context, req engine.NodeRequest) (engine.NodeResult, error) {
	return f(ctx, req)
}

// TestAStepIsWatchedWhileItWrites: a client that asks for words sees what the
// step's model wrote so far; the log and other clients do not (REQ-RUNTIME-12).
func TestAStepIsWatchedWhileItWrites(t *testing.T) {
	ws := t.TempDir()
	release := make(chan struct{})
	exec := execFunc(func(ctx context.Context, req engine.NodeRequest) (engine.NodeResult, error) {
		req.Live(model.Delta{Text: "hmm", Thinking: true})
		req.Live(model.Delta{Text: "the partial "})
		req.Live(model.Delta{Text: "answer"})
		select {
		case <-release:
		case <-ctx.Done():
		}
		return engine.NodeResult{Content: []byte(`{}`), Type: domain.ArtifactJSON}, ctx.Err()
	})
	wf := &domain.Workflow{ID: "w", Version: "1.0.0", Nodes: []domain.Node{{ID: "A"}}}
	s := New(Config{Workspace: ws, Assemble: sharedAssembler(ws, exec, wf), NewID: func(string) string { return "w-e1" }, DefaultCache: engine.CacheOff})
	ts := httptest.NewServer(s.Handler())
	defer ts.Close()
	post(t, ts.URL+"/api/run", `{"workflow":"w.yaml"}`)

	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	conn, _, err := websocket.Dial(ctx, "ws"+strings.TrimPrefix(ts.URL, "http")+"/api/executions/w-e1/events?words=1", nil)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = conn.CloseNow() }()
	for {
		_, data, err := conn.Read(ctx)
		if err != nil {
			t.Fatalf("the stream ended before the words came: %v", err)
		}
		var w stepWriting
		if err := json.Unmarshal(data, &w); err != nil {
			t.Fatal(err)
		}
		if w.Type == "StepWriting" && w.Text != "" {
			if w.NodeID != "A" || w.Text != "the partial answer" || w.Thinking != "hmm" || w.Chars != 21 {
				t.Errorf("frame = %+v", w)
			}
			break
		}
	}
	close(release)
	for _, ev := range readWS(t, ts.URL+"/api/executions/w-e1/events", 5*time.Second) {
		if ev.Type == "StepWriting" {
			t.Error("a client that did not ask for words received them")
		}
	}
	// That stream ends when the run is over, and its words go with it.
	if left := s.words.of("w-e1"); len(left) != 0 {
		t.Errorf("the server still keeps the words of a run that ended: %+v", left)
	}
}

// TestLiveWordsStaySmallAndCurrent: a person receives the end of a long answer,
// and the words of an attempt that starts over go away.
func TestLiveWordsStaySmallAndCurrent(t *testing.T) {
	l := newLiveWords()
	l.add("e1", "A", model.Delta{Text: strings.Repeat("é", 3000)})
	l.add("e1", "A", model.Delta{Text: "x"})
	if w := l.of("e1")["A"]; len(w.Text) > liveTail || !utf8.ValidString(w.Text) || !strings.HasSuffix(w.Text, "éx") || w.Chars != 3001 {
		t.Errorf("words = %d bytes, %d characters, valid %v", len(w.Text), w.Chars, utf8.ValidString(w.Text))
	}
	l.add("e1", "A", model.Delta{})
	if w := l.of("e1")["A"]; w.Text != "" || w.Chars != 0 {
		t.Errorf("a new attempt still shows %+v", w)
	}
}

// limitServer has a workflow of two steps, A then B, that cost 0.01 each. The
// limit of its runs comes from Settings.
type limitServer struct {
	*Server
	url  string // of the first run
	log  *eventlog.Log
	a, b atomic.Int32  // how often each step started
	fail atomic.Bool   // B fails
	hold chan struct{} // B waits for it, when set
}

func newLimitServer(t *testing.T) *limitServer {
	t.Helper()
	ws := t.TempDir()
	l := &limitServer{log: eventlog.New(ws)}
	exec := execFunc(func(_ context.Context, req engine.NodeRequest) (engine.NodeResult, error) {
		if req.Node.ID == "A" {
			l.a.Add(1)
		} else {
			l.b.Add(1)
			if l.hold != nil {
				<-l.hold
			}
			if l.fail.Load() {
				return engine.NodeResult{}, errors.New("boom")
			}
		}
		return engine.NodeResult{Content: []byte(`{}`), Type: domain.ArtifactJSON, CostUSD: 0.01}, nil
	})
	wf := &domain.Workflow{ID: "w", Version: "1.0.0", Nodes: []domain.Node{{ID: "A"}, {ID: "B"}}, Edges: []domain.Edge{{From: "A", To: "B"}}}
	var runs atomic.Int32
	l.Server = New(Config{Workspace: ws, Assemble: sharedAssembler(ws, exec, wf), NewID: func(string) string { return fmt.Sprintf("w-e%d", runs.Add(1)) }, DefaultCache: engine.CacheOff})
	ts := httptest.NewServer(l.Handler())
	t.Cleanup(ts.Close)
	l.url = ts.URL + "/api/executions/w-e1"
	return l
}

// limit sets the limit Settings give.
func (l *limitServer) limit(t *testing.T, usd float64) {
	t.Helper()
	set, _ := l.settings.Load()
	set.DefaultBudgetUSD = usd
	if err := l.settings.Save(set); err != nil {
		t.Fatal(err)
	}
}

func (l *limitServer) run(t *testing.T) {
	t.Helper()
	if got := post(t, strings.TrimSuffix(l.url, "/executions/w-e1")+"/run", `{"workflow":"w.yaml"}`); got != http.StatusOK {
		t.Fatalf("run: status %d", got)
	}
}

// ends waits until the run id has stopped times times, and wants its state then.
func (l *limitServer) ends(t *testing.T, id string, times int, want domain.ExecutionState) {
	t.Helper()
	for range 600 {
		events, _ := l.log.ReadAll(id)
		stops := 0
		for _, ev := range events {
			if ev.Type == domain.ExecutionFinished {
				stops++
			}
		}
		if stops >= times && !l.runs.running(id) {
			if got := summarize(id, events).State; got != string(want) {
				t.Fatalf("%s ended %q, want %q", id, got, want)
			}
			return
		}
		time.Sleep(5 * time.Millisecond)
	}
	t.Fatalf("%s did not stop %d times", id, times)
}

// TestRetryWithARaisedLimit: the person raises the limit a run stopped at, and
// the same run goes on. Settings do not take the choice back, and they still
// answer for the next run (REQ-BUDGET-06, ADR 0030).
func TestRetryWithARaisedLimit(t *testing.T) {
	l := newLimitServer(t)
	l.limit(t, 0.01)
	l.run(t)
	l.ends(t, "w-e1", 1, domain.ExecutionFailed)

	for body, why := range map[string]string{
		`{"budget":{"maxCostUsd":0.01}}`:  "a limit already reached",
		`{"budget":{"maxTokens":1000}}`:   "a limit the run does not have",
		`{"budget":{"maxTokens":1000.5}}`: "a body the server cannot read",
	} {
		if got := post(t, l.url+"/retry", body); got != http.StatusBadRequest {
			t.Errorf("%s: status %d, want 400", why, got)
		}
	}
	if got := post(t, l.url+"/retry", `{"budget":{"maxCostUsd":0.05}}`); got != http.StatusOK {
		t.Fatalf("raise: status %d", got)
	}
	l.ends(t, "w-e1", 2, domain.ExecutionSucceeded)
	if l.a.Load() != 1 || l.b.Load() != 1 {
		t.Errorf("A started %d times and B %d, want each once", l.a.Load(), l.b.Load())
	}

	l.limit(t, 1)
	if got := post(t, l.url+"/reexecute", ``); got != http.StatusOK {
		t.Fatalf("run again: status %d", got)
	}
	l.ends(t, "w-e2", 1, domain.ExecutionSucceeded)
	if rp, _ := l.readRunParams("w-e2"); rp.BudgetUSD != 1 || !rp.BudgetFromSettings {
		t.Errorf("the next run has the limit %v (from Settings: %v), want the 1 they say now", rp.BudgetUSD, rp.BudgetFromSettings)
	}
}

// TestARaiseFromTheCommandLineStands: `wee run --resume --budget` recorded a
// raise. A later resume in the app does not go back to the limit of Settings.
func TestARaiseFromTheCommandLineStands(t *testing.T) {
	l := newLimitServer(t)
	l.limit(t, 0.01)
	l.run(t)
	l.ends(t, "w-e1", 1, domain.ExecutionFailed)
	asm, _ := l.assemble("", nil)
	if err := asm.Scheduler.RaiseBudget("w-e1", domain.Budget{MaxCostUSD: 0.05}); err != nil {
		t.Fatal(err)
	}
	if got := post(t, l.url+"/retry", ``); got != http.StatusOK {
		t.Fatalf("resume: status %d", got)
	}
	l.ends(t, "w-e1", 2, domain.ExecutionSucceeded)
}

// TestARaiseCountsFromTheLimitInForce: Settings went down after the run started,
// so a limit below its first one can still be a raise.
func TestARaiseCountsFromTheLimitInForce(t *testing.T) {
	l := newLimitServer(t)
	l.limit(t, 0.05)
	l.fail.Store(true)
	l.run(t)
	l.ends(t, "w-e1", 1, domain.ExecutionFailed)

	l.limit(t, 0.01)
	l.fail.Store(false)
	post(t, l.url+"/retry", ``)
	l.ends(t, "w-e1", 2, domain.ExecutionFailed) // A alone spent the new limit
	if got := post(t, l.url+"/retry", `{"budget":{"maxCostUsd":0.03}}`); got != http.StatusOK {
		t.Fatalf("raise: status %d", got)
	}
	l.ends(t, "w-e1", 3, domain.ExecutionSucceeded)
}

// TestOnlyOneResumeStarts: a double click, or two windows, resume one run.
func TestOnlyOneResumeStarts(t *testing.T) {
	l := newLimitServer(t)
	l.limit(t, 0.01)
	l.run(t)
	l.ends(t, "w-e1", 1, domain.ExecutionFailed)
	l.hold = make(chan struct{})

	statuses := make(chan int, 8)
	for range cap(statuses) {
		go func() {
			resp, err := http.Post(l.url+"/retry", "application/json", strings.NewReader(`{"budget":{"maxCostUsd":0.05}}`))
			if err != nil {
				statuses <- 0
				return
			}
			_ = resp.Body.Close()
			statuses <- resp.StatusCode
		}()
	}
	got := map[int]int{}
	for range cap(statuses) {
		got[<-statuses]++
	}
	close(l.hold)
	l.ends(t, "w-e1", 2, domain.ExecutionSucceeded)
	if got[http.StatusOK] != 1 || got[http.StatusConflict] != cap(statuses)-1 || l.b.Load() != 1 {
		t.Errorf("statuses = %v, B started %d times; want one resume", got, l.b.Load())
	}
}

// TestARaiseAloneStartsNothing: the raise is recorded before the resume it is
// for. When that resume never starts, the run is still the one that stopped.
func TestARaiseAloneStartsNothing(t *testing.T) {
	ws := t.TempDir()
	log := eventlog.New(ws)
	const id = "w-e1"
	seed(t, log, id)
	appendEvent(t, log, id, domain.ExecutionStarted, "", map[string]any{"workflow": "w", "version": "1.0.0"})
	appendEvent(t, log, id, domain.BudgetExceeded, "", map[string]any{"dimension": "cost"})
	appendEvent(t, log, id, domain.ExecutionFinished, "", map[string]any{"state": "failed"})
	appendEvent(t, log, id, domain.BudgetRaised, "", map[string]any{"maxCostUsd": 0.05})

	s := New(Config{Workspace: ws})
	s.Reconcile()
	if got := s.summarize(id); got.State != "failed" || got.FailureReason != "Budget limit reached" {
		t.Errorf("summary = %+v, want the run that stopped at its limit", got)
	}
	ts := httptest.NewServer(s.Handler())
	defer ts.Close()
	start := time.Now()
	if got := readWS(t, ts.URL+"/api/executions/"+id+"/events", 5*time.Second); len(got) != 4 || time.Since(start) > 4*time.Second {
		t.Errorf("%d events in %s, want the 4 recorded ones and the end of the stream", len(got), time.Since(start))
	}
}
