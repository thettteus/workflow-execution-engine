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
	"strconv"
	"strings"
	"time"

	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/serialize"
	"github.com/thettteus/workflow-execution-engine/core/settings"
)

// GitHub watches (REQ-ROUTE-12, REQ-ROUTE-15, REQ-ROUTE-16) start a workflow
// when a branch receives new commits, a pull request changes, an issue is opened,
// or a CI run fails. For a branch, the service polls the head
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
	watchMaxSeen      = 1000
	watchTokenEvery   = time.Minute
	watchNoTokenEvery = 5 * time.Minute // unauthenticated GitHub allows 60 requests an hour per IP
)

var (
	watchRepoPattern = regexp.MustCompile(`^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$`)
	commitSHAPattern = regexp.MustCompile(`^[0-9a-f]{40}([0-9a-f]{24})?$`)
	errUnknownWatch  = errors.New("unknown watch")
	watchEvents      = []string{"merge", "pull_request", "issue", "workflow_failure"}
)

// Watch is one GitHub watch.
type Watch struct {
	ID       string `json:"id"`
	Repo     string `json:"repo"`
	Event    string `json:"event,omitempty"` // merge (default), pull_request, issue, or workflow_failure
	Branch   string `json:"branch,omitempty"`
	Workflow string `json:"workflow"` // workflow library entry id
	Input    string `json:"input"`    // workflow input that receives the compare URL
	// Connection is an optional change-source connection whose secret env var
	// holds a read-only GitHub token. The token is read per request, never stored.
	Connection          string    `json:"connection,omitempty"`
	DailyBudgetUSD      float64   `json:"dailyBudgetUsd,omitempty"`
	SkipDraft           bool      `json:"skipDraft,omitempty"`
	SkipBots            bool      `json:"skipBots,omitempty"`
	SkipDocsOnly        bool      `json:"skipDocsOnly,omitempty"`
	MaxDiffLines        int       `json:"maxDiffLines,omitempty"`
	ExplorationFraction float64   `json:"explorationFraction,omitempty"`
	Paused              bool      `json:"paused,omitempty"`
	CreatedAt           time.Time `json:"createdAt"`
}

// WatchRecord is one ledger entry: baseline, started, skipped, or failed.
type WatchRecord struct {
	At          time.Time `json:"at"`
	Kind        string    `json:"kind"`
	Commit      string    `json:"commit,omitempty"`
	Base        string    `json:"base,omitempty"`
	ExecutionID string    `json:"executionId,omitempty"`
	Reason      string    `json:"reason,omitempty"`
	Key         string    `json:"key,omitempty"`
	URL         string    `json:"url,omitempty"`
}

type pullRequestState struct {
	Head string `json:"head"`
}

// WatchState is a watch's dispatch ledger and last check.
type WatchState struct {
	ETag          string                      `json:"etag,omitempty"`
	Head          string                      `json:"head,omitempty"`
	Dispatched    string                      `json:"dispatched,omitempty"`
	LastCheckedAt time.Time                   `json:"lastCheckedAt,omitempty"`
	LastError     string                      `json:"lastError,omitempty"`
	Pending       *WatchRecord                `json:"pending,omitempty"`
	PullRequests  map[string]pullRequestState `json:"pullRequests,omitempty"`
	// Since and Seen belong to the issue and workflow_failure kinds: the time of
	// the newest event at the first check, and the keys settled after it.
	Since   *time.Time    `json:"since,omitempty"`
	Seen    []string      `json:"seen,omitempty"`
	Records []WatchRecord `json:"records,omitempty"`
}

// RunTrigger is recorded in the params of a run a watch started.
type RunTrigger struct {
	Watch  string `json:"watch"`
	Event  string `json:"event,omitempty"`
	Repo   string `json:"repo"`
	Branch string `json:"branch"`
	Commit string `json:"commit"`
	Base   string `json:"base"`
	Number int    `json:"number,omitempty"`
	Key    string `json:"key,omitempty"`
	URL    string `json:"url,omitempty"`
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
	if err == nil && watchEvent(w) == "merge" {
		sha, etag, notModified, err = s.github.head(w.Repo, w.Branch, st.ETag, token)
	}
	if err != nil {
		st.LastError = err.Error()
		return st, s.saveWatchState(id, st)
	}
	st.LastError = ""
	if watchEvent(w) == "pull_request" {
		prs, pullETag, unchanged, pullErr := s.github.pullRequests(w.Repo, st.ETag, token)
		if pullErr != nil {
			st.LastError = pullErr.Error()
			return st, s.saveWatchState(id, st)
		}
		if !unchanged && !s.advancePullRequests(w, &st, prs, now, token) {
			st.ETag = pullETag
		}
		return st, s.saveWatchState(id, st)
	}
	if event := watchEvent(w); event == "issue" || event == "workflow_failure" {
		events, listETag, unchanged, listErr := s.github.events(event, w.Repo, st.ETag, token)
		if listErr != nil {
			st.LastError = listErr.Error()
			return st, s.saveWatchState(id, st)
		}
		if !unchanged && !s.advanceEvents(w, &st, events, now) {
			st.ETag = listETag
		}
		return st, s.saveWatchState(id, st)
	}
	if !notModified {
		st.ETag, st.Head = etag, sha
	}
	s.advanceWatch(w, &st, now)
	return st, s.saveWatchState(id, st)
}

func watchEvent(w Watch) string {
	if w.Event == "" {
		return "merge"
	}
	return w.Event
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

// advancePullRequests starts a run for each new PR head, one at a time. It
// returns true when an open PR was left for a later check (paused, a run
// active, budget spent, or an error), so the caller must not store the list's
// ETag: a 304 on the next poll would otherwise hide that PR for good.
func (s *Server) advancePullRequests(w Watch, st *WatchState, prs []pullRequest, now time.Time, token string) (deferred bool) {
	if w.Paused {
		return true
	}
	if st.PullRequests == nil {
		st.PullRequests = map[string]pullRequestState{}
	}
	slices.SortFunc(prs, func(a, b pullRequest) int { return a.Number - b.Number })
	for _, pr := range prs {
		if pr.Number <= 0 || !commitSHAPattern.MatchString(pr.Head.SHA) {
			continue
		}
		number := strconv.Itoa(pr.Number)
		if st.PullRequests[number].Head == pr.Head.SHA {
			continue
		}
		if s.watchRunActive(*st) {
			return true
		}
		key := fmt.Sprintf("%s/%d/%s", w.Repo, pr.Number, pr.Head.SHA)
		reason, gateErr := s.pullRequestGate(w, pr, token)
		if gateErr != nil {
			addWatchRecord(st, WatchRecord{At: now, Kind: "failed", Commit: pr.Head.SHA, Key: key, URL: pr.HTMLURL, Reason: gateErr.Error()})
			deferred = true
			continue
		}
		if reason != "" && !exploreKey(key, w.ExplorationFraction) {
			st.PullRequests[number] = pullRequestState{Head: pr.Head.SHA}
			addWatchRecord(st, WatchRecord{At: now, Kind: "skipped", Commit: pr.Head.SHA, Key: key, URL: pr.HTMLURL, Reason: reason})
			continue
		}
		if !s.dispatchEvent(w, st, watchedEvent{Key: key, Number: pr.Number, Commit: pr.Head.SHA, URL: pr.HTMLURL}, reason, now) {
			return true
		}
		st.PullRequests[number] = pullRequestState{Head: pr.Head.SHA}
	}
	return deferred
}

// watchedEvent is one thing on GitHub that starts at most one run.
type watchedEvent struct {
	Key    string
	Number int
	Commit string
	URL    string
	At     time.Time
	Bot    bool
}

// dispatchEvent starts the run for one event and records it, or records why it
// could not. It returns false when the event must be tried again later. gated is
// the rule that would have skipped the event, when exploration runs it anyway.
func (s *Server) dispatchEvent(w Watch, st *WatchState, ev watchedEvent, gated string, now time.Time) bool {
	rec := WatchRecord{At: now, Kind: "started", Commit: ev.Commit, Key: ev.Key, URL: ev.URL}
	refuse := func(kind, reason string) bool {
		rec.Kind, rec.Reason = kind, reason
		addWatchRecord(st, rec)
		return false
	}
	if w.DailyBudgetUSD > 0 {
		if spent := s.watchSpentToday(*st, now); spent >= w.DailyBudgetUSD {
			return refuse("skipped", fmt.Sprintf("daily spend cap reached (US$ %.4f of %.4f)", spent, w.DailyBudgetUSD))
		}
	}
	entry, err := s.readLibraryEntry(w.Workflow)
	if err != nil {
		return refuse("failed", fmt.Sprintf("workflow %q is not in the library", w.Workflow))
	}
	if gated != "" {
		rec.Kind, rec.Reason = "exploration", gated
	}
	pending := rec
	st.Pending = &pending
	if err := s.saveWatchState(w.ID, *st); err != nil {
		st.Pending = nil
		st.LastError = "record dispatch: " + err.Error()
		return false
	}
	trigger := &RunTrigger{Watch: w.ID, Event: watchEvent(w), Repo: w.Repo, Commit: ev.Commit, Number: ev.Number, Key: ev.Key, URL: ev.URL}
	execID, _, err := s.startRun(runRequest{Workflow: entry.Path, Inputs: map[string]string{w.Input: ev.URL}}, trigger)
	st.Pending = nil
	if err != nil {
		return refuse("failed", err.Error())
	}
	rec.ExecutionID = execID
	addWatchRecord(st, rec)
	return true
}

// advanceEvents starts a run for each issue or failed CI run that appeared since
// the first check, oldest first and one at a time. Like advancePullRequests, it
// returns true when an event was left for a later check.
//
// shortcut: only the newest 100 events are read per check, so a burst larger
// than that between two checks loses the oldest; page through the list if a
// watched repository is that busy.
func (s *Server) advanceEvents(w Watch, st *WatchState, events []watchedEvent, now time.Time) (deferred bool) {
	slices.SortFunc(events, func(a, b watchedEvent) int { return a.At.Compare(b.At) })
	if st.Since == nil {
		// First observation: remember what is already there, run nothing.
		since := time.Time{}
		for _, ev := range events {
			since = ev.At
			st.Seen = append(st.Seen, ev.Key)
		}
		st.Since = &since
		addWatchRecord(st, WatchRecord{At: now, Kind: "baseline"})
		return false
	}
	if w.Paused {
		return true
	}
	for _, ev := range events {
		// Older events can resurface when newer ones leave the list.
		if ev.At.Before(*st.Since) || slices.Contains(st.Seen, ev.Key) {
			continue
		}
		if s.watchRunActive(*st) {
			return true
		}
		gated := ""
		if w.SkipBots && ev.Bot {
			gated = "bot author"
		}
		if gated != "" && !exploreKey(ev.Key, w.ExplorationFraction) {
			addWatchRecord(st, WatchRecord{At: now, Kind: "skipped", Commit: ev.Commit, Key: ev.Key, URL: ev.URL, Reason: gated})
		} else if !s.dispatchEvent(w, st, ev, gated, now) {
			return true
		}
		st.see(ev.Key)
	}
	return false
}

func (st *WatchState) see(key string) {
	st.Seen = append(st.Seen, key)
	if n := len(st.Seen); n > watchMaxSeen {
		st.Seen = st.Seen[n-watchMaxSeen:]
	}
}

func (s *Server) pullRequestGate(w Watch, pr pullRequest, token string) (string, error) {
	if w.SkipDraft && pr.Draft {
		return "draft pull request", nil
	}
	if w.SkipBots && pr.User.bot() {
		return "bot author", nil
	}
	if w.MaxDiffLines > 0 || w.SkipDocsOnly {
		files, err := s.github.pullRequestFiles(w.Repo, pr.Number, token)
		if err != nil {
			return "", err
		}
		// shortcut: only the first page of 100 files is read, so lines is a lower
		// bound and a 100-file PR never counts as docs-only; page through the
		// files if big PRs must be gated exactly.
		lines := 0
		docsOnly := len(files) > 0 && len(files) < 100
		for _, f := range files {
			lines += f.Additions + f.Deletions
			if !isDocumentationPath(f.Filename) {
				docsOnly = false
			}
		}
		if w.SkipDocsOnly && docsOnly {
			return "docs-only change", nil
		}
		if w.MaxDiffLines > 0 && lines > w.MaxDiffLines {
			return fmt.Sprintf("diff over limit (%d > %d lines)", lines, w.MaxDiffLines), nil
		}
	}
	return "", nil
}

func isDocumentationPath(path string) bool {
	lower := strings.ToLower(path)
	if strings.HasPrefix(lower, "docs/") || strings.HasPrefix(lower, "documentation/") || strings.HasPrefix(lower, ".github/") {
		return true
	}
	for _, ext := range []string{".md", ".mdx", ".txt", ".rst", ".adoc"} {
		if strings.HasSuffix(lower, ext) {
			return true
		}
	}
	return false
}

func exploreKey(key string, fraction float64) bool {
	if fraction <= 0 {
		return false
	}
	if fraction >= 1 {
		return true
	}
	var sum uint64
	for _, b := range []byte(key) {
		sum = sum*131 + uint64(b)
	}
	return float64(sum%1000000)/1000000 < fraction
}

// addWatchRecord appends r unless it repeats the newest record, keeping the
// ledger bounded and a persistent skip or failure from flooding it.
func addWatchRecord(st *WatchState, r WatchRecord) {
	if n := len(st.Records); n > 0 {
		last := st.Records[n-1]
		if last.Kind == r.Kind && last.Commit == r.Commit && last.Key == r.Key && last.Reason == r.Reason && r.ExecutionID == "" {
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
		if r := st.Records[i]; r.Kind == "started" || r.Kind == "exploration" {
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
		if (r.Kind == "started" || r.Kind == "exploration") && ry == y && rm == m && rd == d {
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
				rp.Trigger.Watch == id && rp.Trigger.Commit == p.Commit && (rp.Trigger.Key == "" || rp.Trigger.Key == p.Key) {
				p.ExecutionID = execID
				addWatchRecord(&st, p)
				if st.Since != nil {
					st.see(p.Key)
				} else if rp.Trigger.Event == "pull_request" && rp.Trigger.Number > 0 {
					if st.PullRequests == nil {
						st.PullRequests = map[string]pullRequestState{}
					}
					st.PullRequests[strconv.Itoa(rp.Trigger.Number)] = pullRequestState{Head: p.Commit}
				} else {
					st.Dispatched = p.Commit
				}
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
	Repo                string  `json:"repo"`
	Event               string  `json:"event,omitempty"`
	Branch              string  `json:"branch"`
	Workflow            string  `json:"workflow"`
	Input               string  `json:"input"`
	Connection          string  `json:"connection,omitempty"`
	DailyBudgetUSD      float64 `json:"dailyBudgetUsd,omitempty"`
	SkipDraft           bool    `json:"skipDraft,omitempty"`
	SkipBots            bool    `json:"skipBots,omitempty"`
	SkipDocsOnly        bool    `json:"skipDocsOnly,omitempty"`
	MaxDiffLines        int     `json:"maxDiffLines,omitempty"`
	ExplorationFraction float64 `json:"explorationFraction,omitempty"`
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
	case !slices.Contains(watchEvents, watchEvent(Watch{Event: req.Event})):
		return errors.New("event must be " + strings.Join(watchEvents, ", "))
	case req.Event == "issue" || req.Event == "workflow_failure":
		if req.Branch != "" || req.SkipDraft || req.SkipDocsOnly || req.MaxDiffLines != 0 {
			return fmt.Errorf("branch, skipDraft, skipDocsOnly, and maxDiffLines do not apply to %s watches", req.Event)
		}
	case req.Event != "pull_request" && !validBranch(req.Branch):
		return errors.New("branch is not a valid branch name")
	case req.DailyBudgetUSD < 0:
		return errors.New("dailyBudgetUsd must not be negative")
	case req.MaxDiffLines < 0:
		return errors.New("maxDiffLines must not be negative")
	case req.ExplorationFraction < 0 || req.ExplorationFraction > 1:
		return errors.New("explorationFraction must be between 0 and 1")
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
	if req.Event == "" {
		req.Event = "merge"
	}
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
	subject := req.Branch
	if subject == "" {
		subject = req.Event
	}
	base, id := slugify(req.Repo+"-"+subject), ""
	for n := 1; id == ""; n++ {
		id = base
		if n > 1 {
			id = fmt.Sprintf("%s-%d", base, n)
		}
		if slices.ContainsFunc(watches, func(w Watch) bool { return w.ID == id }) {
			id = ""
		}
	}
	wt := Watch{ID: id, Repo: req.Repo, Event: req.Event, Branch: req.Branch, Workflow: req.Workflow, Input: req.Input,
		Connection: req.Connection, DailyBudgetUSD: req.DailyBudgetUSD, SkipDraft: req.SkipDraft, SkipBots: req.SkipBots,
		SkipDocsOnly: req.SkipDocsOnly, MaxDiffLines: req.MaxDiffLines, ExplorationFraction: req.ExplorationFraction, CreatedAt: time.Now().UTC()}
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

type pullRequest struct {
	Number  int    `json:"number"`
	HTMLURL string `json:"html_url"`
	Draft   bool   `json:"draft"`
	Head    struct {
		SHA string `json:"sha"`
	} `json:"head"`
	User githubUser `json:"user"`
}

type githubUser struct {
	Login string `json:"login"`
	Type  string `json:"type"`
}

func (u githubUser) bot() bool {
	return strings.EqualFold(u.Type, "Bot") || strings.HasSuffix(strings.ToLower(u.Login), "[bot]")
}

type pullRequestFile struct {
	Filename  string `json:"filename"`
	Additions int    `json:"additions"`
	Deletions int    `json:"deletions"`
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
	setGitHubHeaders(req, token)
	req.Header.Set("Accept", "application/vnd.github.sha")
	if etag != "" {
		req.Header.Set("If-None-Match", etag)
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
	default:
		return "", "", false, githubStatusError(resp.StatusCode)
	}
}

func (g githubClient) pullRequests(repo, etag, token string) ([]pullRequest, string, bool, error) {
	var prs []pullRequest
	newETag, notModified, err := g.list("/repos/"+repo+"/pulls?state=open&sort=updated&direction=desc&per_page=100", etag, token, &prs)
	return prs, newETag, notModified, err
}

// events lists the newest issues or failed CI runs. GitHub returns pull requests
// among the issues; they are left out.
func (g githubClient) events(kind, repo, etag, token string) (events []watchedEvent, newETag string, notModified bool, err error) {
	if kind == "issue" {
		var issues []struct {
			Number      int        `json:"number"`
			HTMLURL     string     `json:"html_url"`
			CreatedAt   time.Time  `json:"created_at"`
			User        githubUser `json:"user"`
			PullRequest *struct{}  `json:"pull_request"`
		}
		newETag, notModified, err = g.list("/repos/"+repo+"/issues?state=all&sort=created&direction=desc&per_page=100", etag, token, &issues)
		for _, it := range issues {
			if it.PullRequest == nil && it.Number > 0 {
				events = append(events, watchedEvent{Key: fmt.Sprintf("%s/%d", repo, it.Number), Number: it.Number, URL: it.HTMLURL, At: it.CreatedAt, Bot: it.User.bot()})
			}
		}
		return events, newETag, notModified, err
	}
	var runs struct {
		WorkflowRuns []struct {
			ID         int64      `json:"id"`
			RunAttempt int        `json:"run_attempt"`
			HTMLURL    string     `json:"html_url"`
			HeadSHA    string     `json:"head_sha"`
			UpdatedAt  time.Time  `json:"updated_at"`
			Actor      githubUser `json:"actor"`
		} `json:"workflow_runs"`
	}
	newETag, notModified, err = g.list("/repos/"+repo+"/actions/runs?status=failure&per_page=100", etag, token, &runs)
	for _, run := range runs.WorkflowRuns {
		events = append(events, watchedEvent{Key: fmt.Sprintf("%s/%d/%d", repo, run.ID, run.RunAttempt), Commit: run.HeadSHA, URL: run.HTMLURL, At: run.UpdatedAt, Bot: run.Actor.bot()})
	}
	return events, newETag, notModified, err
}

// list GETs one page of a GitHub collection into v. A matching etag yields
// notModified and leaves v alone.
func (g githubClient) list(path, etag, token string, v any) (newETag string, notModified bool, err error) {
	req, err := http.NewRequest(http.MethodGet, g.base+path, nil)
	if err != nil {
		return "", false, err
	}
	setGitHubHeaders(req, token)
	if etag != "" {
		req.Header.Set("If-None-Match", etag)
	}
	resp, err := g.http.Do(req)
	if err != nil {
		return "", false, fmt.Errorf("GitHub request failed: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode == http.StatusNotModified {
		return etag, true, nil
	}
	if resp.StatusCode != http.StatusOK {
		return "", false, githubStatusError(resp.StatusCode)
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 16<<20)).Decode(v); err != nil {
		return "", false, fmt.Errorf("decode GitHub response: %w", err)
	}
	return resp.Header.Get("ETag"), false, nil
}

func (g githubClient) pullRequestFiles(repo string, number int, token string) ([]pullRequestFile, error) {
	path := fmt.Sprintf("%s/repos/%s/pulls/%d/files?per_page=100", g.base, repo, number)
	req, err := http.NewRequest(http.MethodGet, path, nil)
	if err != nil {
		return nil, err
	}
	setGitHubHeaders(req, token)
	resp, err := g.http.Do(req)
	if err != nil {
		return nil, fmt.Errorf("GitHub request failed: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return nil, githubStatusError(resp.StatusCode)
	}
	var files []pullRequestFile
	if err := json.NewDecoder(io.LimitReader(resp.Body, 8<<20)).Decode(&files); err != nil {
		return nil, fmt.Errorf("decode GitHub pull request files: %w", err)
	}
	return files, nil
}

func setGitHubHeaders(req *http.Request, token string) {
	req.Header.Set("Accept", "application/vnd.github+json")
	req.Header.Set("User-Agent", "wee") // vocab-allow: HTTP header name
	req.Header.Set("X-GitHub-Api-Version", "2022-11-28")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
}

func githubStatusError(status int) error {
	switch status {
	case http.StatusNotFound, http.StatusUnprocessableEntity:
		return errors.New("repository, branch, or event not found; a private repository needs a connection with a read token")
	case http.StatusForbidden, http.StatusTooManyRequests:
		return fmt.Errorf("GitHub refused the request (%d), usually a rate limit; add a connection with a token", status)
	default:
		return fmt.Errorf("GitHub returned %d", status)
	}
}
