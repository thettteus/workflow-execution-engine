package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/serialize"
	"github.com/thettteus/workflow-execution-engine/core/settings"
)

// Branch watches (REQ-ROUTE-12 `merge` kind, REQ-ROUTE-15) start a workflow
// when a GitHub branch receives new commits. The service polls the branch head
// read-only, records the first head as a baseline, and runs the watched library
// workflow with a compare URL from the last dispatched head to the new one.
//
// Config lives in watch/watches.json and the dispatch ledger in
// watch/state.json, both written temp-then-rename. A new head is claimed in the
// ledger before its run starts, and the run's params carry the trigger, so a
// restart can tell a started dispatch from one that never began.

const (
	watchDirName      = "watch"
	watchConfigFile   = "watches.json"
	watchStateFile    = "state.json"
	watchTick         = 15 * time.Second
	watchMaxRecords   = 50
	watchTokenEvery   = time.Minute
	watchNoTokenEvery = 5 * time.Minute // unauthenticated GitHub allows 60 requests an hour per IP
)

var (
	watchRepoPattern = regexp.MustCompile(`^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$`)
	commitSHAPattern = regexp.MustCompile(`^[0-9a-f]{40}([0-9a-f]{24})?$`)
	errUnknownWatch  = errors.New("unknown watch")
)

// Watch is one branch watch.
type Watch struct {
	ID       string `json:"id"`
	Repo     string `json:"repo"`
	Branch   string `json:"branch"`
	Workflow string `json:"workflow"` // workflow library entry id
	Input    string `json:"input"`    // workflow input that receives the compare URL
	// Connection is an optional change-source connection whose secret env var
	// holds a read-only GitHub token. The token is read per request, never stored.
	Connection     string    `json:"connection,omitempty"`
	DailyBudgetUSD float64   `json:"dailyBudgetUsd,omitempty"`
	Paused         bool      `json:"paused,omitempty"`
	CreatedAt      time.Time `json:"createdAt"`
}

// WatchRecord is one ledger entry: baseline, started, skipped, or failed.
type WatchRecord struct {
	At          time.Time `json:"at"`
	Kind        string    `json:"kind"`
	Commit      string    `json:"commit,omitempty"`
	Base        string    `json:"base,omitempty"`
	ExecutionID string    `json:"executionId,omitempty"`
	Reason      string    `json:"reason,omitempty"`
}

// WatchState is a watch's dispatch ledger and last check.
type WatchState struct {
	ETag          string        `json:"etag,omitempty"`
	Head          string        `json:"head,omitempty"`
	Dispatched    string        `json:"dispatched,omitempty"`
	LastCheckedAt time.Time     `json:"lastCheckedAt,omitempty"`
	LastError     string        `json:"lastError,omitempty"`
	Pending       *WatchRecord  `json:"pending,omitempty"`
	Records       []WatchRecord `json:"records,omitempty"`
}

// RunTrigger is recorded in the params of a run a watch started.
type RunTrigger struct {
	Watch  string `json:"watch"`
	Repo   string `json:"repo"`
	Branch string `json:"branch"`
	Commit string `json:"commit"`
	Base   string `json:"base"`
}

type watchView struct {
	Watch
	State WatchState `json:"state"`
	// CheckEverySeconds is the polling interval this watch gets.
	CheckEverySeconds int `json:"checkEverySeconds"`
}

func (s *Server) watchPath(name string) string {
	return filepath.Join(s.workspace, watchDirName, name)
}

// loadWatches reads config and ledger. Callers hold watchMu.
func (s *Server) loadWatches() ([]Watch, map[string]WatchState, error) {
	watches := []Watch{}
	states := map[string]WatchState{}
	for name, v := range map[string]any{watchConfigFile: &watches, watchStateFile: &states} {
		data, err := os.ReadFile(s.watchPath(name))
		if os.IsNotExist(err) {
			continue
		}
		if err != nil {
			return nil, nil, err
		}
		if err := json.Unmarshal(data, v); err != nil {
			return nil, nil, fmt.Errorf("server: decode %s: %w", name, err)
		}
	}
	return watches, states, nil
}

// saveWatches writes config and ledger. Callers hold watchMu.
func (s *Server) saveWatches(watches []Watch, states map[string]WatchState) error {
	if err := os.MkdirAll(s.watchPath(""), 0o755); err != nil {
		return fmt.Errorf("server: create watch dir: %w", err)
	}
	for name, v := range map[string]any{watchConfigFile: watches, watchStateFile: states} {
		data, err := json.MarshalIndent(v, "", "  ")
		if err != nil {
			return err
		}
		if err := atomicWrite(s.watchPath(name), data); err != nil {
			return err
		}
	}
	return nil
}

func (s *Server) saveWatchState(id string, st WatchState) error {
	s.watchMu.Lock()
	defer s.watchMu.Unlock()
	watches, states, err := s.loadWatches()
	if err != nil {
		return err
	}
	if !slices.ContainsFunc(watches, func(w Watch) bool { return w.ID == id }) {
		return errUnknownWatch // deleted while it was being checked
	}
	states[id] = st
	return s.saveWatches(watches, states)
}

func (s *Server) watchByID(id string) (Watch, WatchState, error) {
	s.watchMu.Lock()
	defer s.watchMu.Unlock()
	watches, states, err := s.loadWatches()
	if err != nil {
		return Watch{}, WatchState{}, err
	}
	for _, w := range watches {
		if w.ID == id {
			return w, states[id], nil
		}
	}
	return Watch{}, WatchState{}, errUnknownWatch
}

func (s *Server) watchToken(w Watch) (string, error) {
	if w.Connection == "" {
		return "", nil
	}
	cfg, err := s.settings.Load()
	if err != nil {
		return "", err
	}
	for _, c := range cfg.Connections {
		if c.ID == w.Connection {
			if c.SecretEnv == "" {
				return "", nil
			}
			return os.Getenv(c.SecretEnv), nil
		}
	}
	return "", fmt.Errorf("connection %q no longer exists", w.Connection)
}

func (s *Server) watchInterval(w Watch) time.Duration {
	if tok, err := s.watchToken(w); err == nil && tok != "" {
		return watchTokenEvery
	}
	return watchNoTokenEvery
}

// runWatches polls every due, unpaused watch until ctx ends. ListenAndServe
// starts it once the listener is bound.
func (s *Server) runWatches(ctx context.Context) {
	t := time.NewTicker(watchTick)
	defer t.Stop()
	for {
		s.checkDueWatches()
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}

func (s *Server) checkDueWatches() {
	s.watchMu.Lock()
	watches, states, err := s.loadWatches()
	s.watchMu.Unlock()
	if err != nil {
		return
	}
	now := time.Now()
	for _, w := range watches {
		if !w.Paused && now.Sub(states[w.ID].LastCheckedAt) >= s.watchInterval(w) {
			_, _ = s.checkWatch(w.ID)
		}
	}
}

// checkWatch polls one watch and dispatches a run for a new head. Checks are
// serialized so a scheduled and a manual check never dispatch the same head.
func (s *Server) checkWatch(id string) (WatchState, error) {
	s.watchCheckMu.Lock()
	defer s.watchCheckMu.Unlock()
	w, st, err := s.watchByID(id)
	if err != nil {
		return WatchState{}, err
	}
	now := time.Now().UTC()
	st.LastCheckedAt = now
	token, err := s.watchToken(w)
	var sha, etag string
	notModified := false
	if err == nil {
		sha, etag, notModified, err = s.github.head(w.Repo, w.Branch, st.ETag, token)
	}
	if err != nil {
		st.LastError = err.Error()
		return st, s.saveWatchState(id, st)
	}
	st.LastError = ""
	if !notModified {
		st.ETag, st.Head = etag, sha
	}
	s.advanceWatch(w, &st, now)
	return st, s.saveWatchState(id, st)
}

// advanceWatch decides what a known head means for the ledger.
func (s *Server) advanceWatch(w Watch, st *WatchState, now time.Time) {
	switch {
	case st.Head == "" || st.Head == st.Dispatched || w.Paused:
		return
	case st.Dispatched == "":
		// First observation: record the head, run nothing (no backfill).
		st.Dispatched = st.Head
		addWatchRecord(st, WatchRecord{At: now, Kind: "baseline", Commit: st.Head})
		return
	case s.watchRunActive(*st):
		// The next dispatch compares from the last dispatched head, so commits
		// that land while a run is active are covered by that run's successor.
		return
	}
	if w.DailyBudgetUSD > 0 {
		if spent := s.watchSpentToday(*st, now); spent >= w.DailyBudgetUSD {
			addWatchRecord(st, WatchRecord{At: now, Kind: "skipped", Commit: st.Head, Base: st.Dispatched,
				Reason: fmt.Sprintf("daily spend cap reached (US$ %.4f of %.4f)", spent, w.DailyBudgetUSD)})
			return
		}
	}
	entry, err := s.readLibraryEntry(w.Workflow)
	if err != nil {
		addWatchRecord(st, WatchRecord{At: now, Kind: "failed", Commit: st.Head, Base: st.Dispatched,
			Reason: fmt.Sprintf("workflow %q is not in the library", w.Workflow)})
		return
	}
	trigger := &RunTrigger{Watch: w.ID, Repo: w.Repo, Branch: w.Branch, Commit: st.Head, Base: st.Dispatched}
	st.Pending = &WatchRecord{At: now, Kind: "started", Commit: st.Head, Base: st.Dispatched}
	if err := s.saveWatchState(w.ID, *st); err != nil {
		st.Pending = nil
		st.LastError = "record dispatch: " + err.Error()
		return
	}
	execID, _, err := s.startRun(runRequest{
		Workflow: entry.Path,
		Inputs:   map[string]string{w.Input: s.github.compareURL(w.Repo, st.Dispatched, st.Head)},
	}, trigger)
	st.Pending = nil
	if err != nil {
		addWatchRecord(st, WatchRecord{At: now, Kind: "failed", Commit: st.Head, Base: st.Dispatched, Reason: err.Error()})
		return
	}
	addWatchRecord(st, WatchRecord{At: now, Kind: "started", Commit: st.Head, Base: st.Dispatched, ExecutionID: execID})
	st.Dispatched = st.Head
}

// addWatchRecord appends r unless it repeats the newest record, keeping the
// ledger bounded and a persistent skip or failure from flooding it.
func addWatchRecord(st *WatchState, r WatchRecord) {
	if n := len(st.Records); n > 0 {
		last := st.Records[n-1]
		if last.Kind == r.Kind && last.Commit == r.Commit && last.Reason == r.Reason && r.ExecutionID == "" {
			return
		}
	}
	st.Records = append(st.Records, r)
	if len(st.Records) > watchMaxRecords {
		st.Records = st.Records[len(st.Records)-watchMaxRecords:]
	}
}

func (s *Server) watchRunActive(st WatchState) bool {
	for i := len(st.Records) - 1; i >= 0; i-- {
		if r := st.Records[i]; r.Kind == "started" {
			return s.runs.running(r.ExecutionID)
		}
	}
	return false
}

func (s *Server) watchSpentToday(st WatchState, now time.Time) float64 {
	y, m, d := now.UTC().Date()
	total := 0.0
	for _, r := range st.Records {
		ry, rm, rd := r.At.UTC().Date()
		if r.Kind == "started" && ry == y && rm == m && rd == d {
			total += s.summarize(r.ExecutionID).SpentCostUSD
		}
	}
	return total
}

// reconcileWatches settles a dispatch a prior process claimed but did not
// finish recording. The run params carry the trigger, so a claimed head either
// has a run (record it) or never started (release it for the next check).
func (s *Server) reconcileWatches() {
	s.watchMu.Lock()
	defer s.watchMu.Unlock()
	watches, states, err := s.loadWatches()
	if err != nil {
		return
	}
	changed := false
	for id, st := range states {
		if st.Pending == nil {
			continue
		}
		p := *st.Pending
		st.Pending = nil
		for _, execID := range s.listExecutionIDs() {
			if rp, err := s.readRunParams(execID); err == nil && rp.Trigger != nil &&
				rp.Trigger.Watch == id && rp.Trigger.Commit == p.Commit {
				p.ExecutionID = execID
				addWatchRecord(&st, p)
				st.Dispatched = p.Commit
				break
			}
		}
		states[id] = st
		changed = true
	}
	if changed {
		_ = s.saveWatches(watches, states)
	}
}

type watchCreateRequest struct {
	Repo           string  `json:"repo"`
	Branch         string  `json:"branch"`
	Workflow       string  `json:"workflow"`
	Input          string  `json:"input"`
	Connection     string  `json:"connection,omitempty"`
	DailyBudgetUSD float64 `json:"dailyBudgetUsd,omitempty"`
}

func validBranch(b string) bool {
	if b == "" || len(b) > 255 || strings.Contains(b, "..") || strings.HasPrefix(b, "/") ||
		strings.HasPrefix(b, "-") || strings.HasSuffix(b, "/") {
		return false
	}
	for _, r := range b {
		if r <= ' ' || r == 0x7f || strings.ContainsRune(`~^:?*[\`, r) {
			return false
		}
	}
	return true
}

func (s *Server) validateWatch(req watchCreateRequest) error {
	switch {
	case !watchRepoPattern.MatchString(req.Repo):
		return errors.New("repo must be owner/name")
	case !validBranch(req.Branch):
		return errors.New("branch is not a valid branch name")
	case req.DailyBudgetUSD < 0:
		return errors.New("dailyBudgetUsd must not be negative")
	}
	if _, err := s.readLibraryEntry(req.Workflow); err != nil {
		return fmt.Errorf("workflow %q is not in the library", req.Workflow)
	}
	data, err := os.ReadFile(filepath.Join(s.libraryEntryDir(req.Workflow), "workflow.yaml"))
	if err != nil {
		return err
	}
	var wf domain.Workflow
	if err := serialize.UnmarshalYAML(data, &wf); err != nil {
		return err
	}
	if !slices.ContainsFunc(wf.Inputs, func(in domain.InputDecl) bool { return in.Name == req.Input }) {
		return fmt.Errorf("workflow %q declares no input %q", req.Workflow, req.Input)
	}
	if req.Connection != "" {
		cfg, err := s.settings.Load()
		if err != nil {
			return err
		}
		if !slices.ContainsFunc(cfg.Connections, func(c settings.Connection) bool {
			return c.ID == req.Connection && c.Kind == settings.ConnectionKindChangeSource
		}) {
			return fmt.Errorf("connection %q is not a change-source connection", req.Connection)
		}
	}
	return nil
}

func (s *Server) handleWatchList(w http.ResponseWriter, _ *http.Request) {
	s.watchMu.Lock()
	watches, states, err := s.loadWatches()
	s.watchMu.Unlock()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	out := make([]watchView, 0, len(watches))
	for _, wt := range watches {
		out = append(out, s.viewWatch(wt, states[wt.ID]))
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) viewWatch(w Watch, st WatchState) watchView {
	return watchView{Watch: w, State: st, CheckEverySeconds: int(s.watchInterval(w) / time.Second)}
}

// handleWatchCreate saves a watch and checks it once, so the response shows the
// baseline head or why the branch could not be read.
func (s *Server) handleWatchCreate(w http.ResponseWriter, r *http.Request) {
	var req watchCreateRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid request body", http.StatusBadRequest)
		return
	}
	req.Repo, req.Branch = strings.TrimSpace(req.Repo), strings.TrimSpace(req.Branch)
	if err := s.validateWatch(req); err != nil {
		http.Error(w, err.Error(), http.StatusBadRequest)
		return
	}
	s.watchMu.Lock()
	watches, states, err := s.loadWatches()
	if err != nil {
		s.watchMu.Unlock()
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	base, id := slugify(req.Repo+"-"+req.Branch), ""
	for n := 1; id == ""; n++ {
		id = base
		if n > 1 {
			id = fmt.Sprintf("%s-%d", base, n)
		}
		if slices.ContainsFunc(watches, func(w Watch) bool { return w.ID == id }) {
			id = ""
		}
	}
	wt := Watch{ID: id, Repo: req.Repo, Branch: req.Branch, Workflow: req.Workflow, Input: req.Input,
		Connection: req.Connection, DailyBudgetUSD: req.DailyBudgetUSD, CreatedAt: time.Now().UTC()}
	watches = append(watches, wt)
	err = s.saveWatches(watches, states)
	s.watchMu.Unlock()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	st, _ := s.checkWatch(id)
	writeJSON(w, http.StatusCreated, s.viewWatch(wt, st))
}

type watchUpdateRequest struct {
	Paused         *bool    `json:"paused,omitempty"`
	DailyBudgetUSD *float64 `json:"dailyBudgetUsd,omitempty"`
}

func (s *Server) handleWatchUpdate(w http.ResponseWriter, r *http.Request) {
	var req watchUpdateRequest
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "invalid request body", http.StatusBadRequest)
		return
	}
	if req.DailyBudgetUSD != nil && *req.DailyBudgetUSD < 0 {
		http.Error(w, "dailyBudgetUsd must not be negative", http.StatusBadRequest)
		return
	}
	s.watchMu.Lock()
	defer s.watchMu.Unlock()
	watches, states, err := s.loadWatches()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	i := slices.IndexFunc(watches, func(wt Watch) bool { return wt.ID == r.PathValue("id") })
	if i < 0 {
		http.Error(w, errUnknownWatch.Error(), http.StatusNotFound)
		return
	}
	if req.Paused != nil {
		watches[i].Paused = *req.Paused
	}
	if req.DailyBudgetUSD != nil {
		watches[i].DailyBudgetUSD = *req.DailyBudgetUSD
	}
	if err := s.saveWatches(watches, states); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	writeJSON(w, http.StatusOK, s.viewWatch(watches[i], states[watches[i].ID]))
}

func (s *Server) handleWatchDelete(w http.ResponseWriter, r *http.Request) {
	s.watchMu.Lock()
	defer s.watchMu.Unlock()
	watches, states, err := s.loadWatches()
	if err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	id := r.PathValue("id")
	i := slices.IndexFunc(watches, func(wt Watch) bool { return wt.ID == id })
	if i < 0 {
		http.Error(w, errUnknownWatch.Error(), http.StatusNotFound)
		return
	}
	watches = slices.Delete(watches, i, i+1)
	delete(states, id)
	if err := s.saveWatches(watches, states); err != nil {
		http.Error(w, err.Error(), http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) handleWatchCheck(w http.ResponseWriter, r *http.Request) {
	st, err := s.checkWatch(r.PathValue("id"))
	if errors.Is(err, errUnknownWatch) {
		http.Error(w, err.Error(), http.StatusNotFound)
		return
	}
	wt, st2, err2 := s.watchByID(r.PathValue("id"))
	if err2 != nil {
		http.Error(w, err2.Error(), http.StatusNotFound)
		return
	}
	if err == nil {
		st = st2
	}
	writeJSON(w, http.StatusOK, s.viewWatch(wt, st))
}

// githubClient reads branch heads. It never writes to GitHub.
type githubClient struct {
	base string
	http *http.Client
}

func newGitHubClient(base string) githubClient {
	if base == "" {
		base = "https://api.github.com"
	}
	return githubClient{base: strings.TrimRight(base, "/"), http: &http.Client{Timeout: 10 * time.Second}}
}

func escapeRef(ref string) string {
	parts := strings.Split(ref, "/")
	for i, p := range parts {
		parts[i] = url.PathEscape(p)
	}
	return strings.Join(parts, "/")
}

// compareURL is the GitHub compare API URL change sources such as change-risk
// accept as their input.
func (g githubClient) compareURL(repo, base, head string) string {
	return g.base + "/repos/" + repo + "/compare/" + base + "..." + head
}

// head returns the branch's head commit. A matching etag yields notModified,
// which GitHub does not count against an authenticated rate limit.
func (g githubClient) head(repo, branch, etag, token string) (sha, newETag string, notModified bool, err error) {
	req, err := http.NewRequest(http.MethodGet, g.base+"/repos/"+repo+"/commits/"+escapeRef(branch), nil)
	if err != nil {
		return "", "", false, err
	}
	req.Header.Set("Accept", "application/vnd.github.sha")
	req.Header.Set("User-Agent", "wee") // vocab-allow: HTTP header name
	req.Header.Set("X-GitHub-Api-Version", "2022-11-28")
	if etag != "" {
		req.Header.Set("If-None-Match", etag)
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	resp, err := g.http.Do(req)
	if err != nil {
		return "", "", false, fmt.Errorf("GitHub request failed: %w", err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 4096))
	switch {
	case resp.StatusCode == http.StatusNotModified:
		return "", etag, true, nil
	case resp.StatusCode == http.StatusOK:
		sha = strings.TrimSpace(string(body))
		if !commitSHAPattern.MatchString(sha) {
			return "", "", false, errors.New("GitHub returned an unexpected commit id")
		}
		return sha, resp.Header.Get("ETag"), false, nil
	case resp.StatusCode == http.StatusNotFound || resp.StatusCode == http.StatusUnprocessableEntity:
		return "", "", false, errors.New("branch or repository not found; a private repository needs a connection with a read token")
	case resp.StatusCode == http.StatusForbidden || resp.StatusCode == http.StatusTooManyRequests:
		return "", "", false, fmt.Errorf("GitHub refused the request (%d), usually a rate limit; add a connection with a token", resp.StatusCode)
	default:
		return "", "", false, fmt.Errorf("GitHub returned %d", resp.StatusCode)
	}
}
