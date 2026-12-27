package server

import (
	"maps"
	"strings"
	"sync"

	"github.com/thettteus/workflow-execution-engine/core/model"
)

// liveTail is how much of an unfinished answer a watching person receives.
const liveTail = 4000

// stepWriting is a frame of the live stream that is not an event: the end of
// what a step's model has written so far (REQ-RUNTIME-12). The log never holds it.
type stepWriting struct {
	Type     string `json:"type"` // always "StepWriting"
	NodeID   string `json:"nodeId"`
	Text     string `json:"text"`
	Thinking string `json:"thinking"`
	// Chars is the length of the whole text so far, thinking included.
	Chars int `json:"chars"`
}

// liveWords keeps what the steps of the runs in flight are writing.
type liveWords struct {
	mu   sync.Mutex
	runs map[string]map[string]stepWriting
}

func newLiveWords() *liveWords { return &liveWords{runs: map[string]map[string]stepWriting{}} }

// add is the engine's Scheduler.Live: an empty delta starts an attempt.
func (l *liveWords) add(execID, nodeID string, d model.Delta) {
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.runs[execID] == nil {
		l.runs[execID] = map[string]stepWriting{}
	}
	w := l.runs[execID][nodeID]
	switch {
	case d.Text == "":
		w = stepWriting{}
	case d.Thinking:
		w.Thinking = tail(w.Thinking + d.Text)
	default:
		w.Text = tail(w.Text + d.Text)
	}
	w.Type, w.NodeID, w.Chars = "StepWriting", nodeID, w.Chars+len([]rune(d.Text))
	l.runs[execID][nodeID] = w
}

func (l *liveWords) of(execID string) map[string]stepWriting {
	l.mu.Lock()
	defer l.mu.Unlock()
	return maps.Clone(l.runs[execID])
}

func (l *liveWords) done(execID string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.runs, execID)
}

// tail is the end of s, cut between characters.
func tail(s string) string {
	if len(s) <= liveTail {
		return s
	}
	return strings.ToValidUTF8(s[len(s)-liveTail:], "")
}
