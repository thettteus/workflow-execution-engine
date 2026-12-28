package author

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"

	"github.com/thettteus/workflow-execution-engine/core/model"
)

// sentText is everything one call sent to the model.
func sentText(msgs []model.Message) string {
	var b strings.Builder
	for _, m := range msgs {
		b.WriteString(m.Content)
	}
	return b.String()
}

// REQ-AUTHOR-10: the model reads first, gets what it asked for under its name,
// and then answers. The person hears about each thing, and the draft keeps the
// names.
func TestTheModelLooksBeforeItAnswers(t *testing.T) {
	s := &script{replies: []string{
		`{"look":[{"open":"file","name":"issue.md"},{"open":"file","name":".env"}]}`,
		`{"look":[{"open":"file","name":"issue.md"},{"open":"files"}]}`,
		example,
	}}
	req := request(s, "Triage the issue file.")
	var asked []string
	req.Look = func(_ context.Context, l Look) (string, error) {
		asked = append(asked, l.Open+" "+l.Name)
		if l.Name == ".env" {
			return "", errors.New("it can hold secrets")
		}
		return "text of " + l.Name, nil
	}
	var kinds []string
	var opened []Opened
	req.Progress = func(p Progress) {
		kinds = append(kinds, fmt.Sprint(p.Kind, p.Attempt))
		opened = append(opened, p.Opened...)
	}
	res, err := Draft(context.Background(), req)
	if err != nil || !res.Valid() {
		t.Fatalf("err = %v, problems = %v", err, res.Problems)
	}
	if want := []string{"file issue.md", "file .env", "files "}; !slices.Equal(asked, want) {
		t.Errorf("opened %q, want %q: nothing twice", asked, want)
	}
	if want := []string{"sent1", "answered1", "opened1", "sent1", "answered1", "opened1", "sent1", "answered1", "checked1"}; !slices.Equal(kinds, want) {
		t.Errorf("progress = %v, want %v: looking is not a failed attempt", kinds, want)
	}
	if len(opened) != 3 || opened[0].Bytes == 0 || opened[1].Refused != "it can hold secrets" {
		t.Errorf("opened = %+v", opened)
	}
	if want := []string{"file issue.md", "files of the project"}; !slices.Equal(res.Provenance.Opened, want) {
		t.Errorf("provenance = %q, want %q", res.Provenance.Opened, want)
	}
	last := sentText(s.sent[2])
	for _, want := range []string{`from "file issue.md"`, "text of issue.md", "Not opened: it can hold secrets"} {
		if !strings.Contains(last, want) {
			t.Errorf("the last call lacks %q", want)
		}
	}
	if strings.LastIndex(last, "Triage the issue file.") < strings.Index(last, "text of issue.md") {
		t.Error("the request must come after what was opened")
	}
}

// A model that only wants to read is stopped by each limit, and still gets to
// answer.
func TestLookingHasLimits(t *testing.T) {
	more := func(from, n int) string {
		var l []string
		for i := range n {
			l = append(l, fmt.Sprintf(`{"open":"file","name":"%d.md"}`, from+i))
		}
		return `{"look":[` + strings.Join(l, ",") + `]}`
	}
	oneByOne := func(rounds int) (l []string) {
		for i := range rounds {
			l = append(l, more(i, 1))
		}
		return append(l, example)
	}
	manyByMany := func(rounds int) (l []string) {
		for i := range rounds {
			l = append(l, more(i*maxLooksRound, maxLooksRound))
		}
		return append(l, example)
	}
	for name, tc := range map[string]struct {
		replies   []string
		size      int
		maxTokens int64
		opens     int
	}{
		"rounds": {oneByOne(maxLookRounds + 1), 10, 1_000_000, maxLookRounds},
		"things": {manyByMany(6), 10, 1_000_000, maxLooks},
		"text":   {manyByMany(2), 50_000, 1_000_000, 10}, // of 20,000 bytes each
		"budget": {oneByOne(3), 10, 800, 1},
	} {
		t.Run(name, func(t *testing.T) {
			s := &script{replies: tc.replies}
			req := request(s, "Triage.")
			req.MaxTokens = tc.maxTokens
			opens := 0
			req.Look = func(context.Context, Look) (string, error) {
				opens++
				return strings.Repeat("é", tc.size/2), nil
			}
			res, err := Draft(context.Background(), req)
			if err != nil || !res.Valid() {
				t.Fatalf("err = %v, problems = %v", err, res.Problems)
			}
			if opens != tc.opens {
				t.Errorf("opened %d, want %d", opens, tc.opens)
			}
			last := sentText(s.sent[len(s.sent)-1])
			if !strings.Contains(last, "You cannot open anything else.") {
				t.Error("the model must be told that it cannot open more")
			}
			if n := len(last); n > maxLookTotal+40_000 {
				t.Errorf("sent %d characters", n)
			}
		})
	}
}

// One round cannot open more than the next call has room for.
func TestARoundFitsInTheBudget(t *testing.T) {
	s := &script{replies: []string{`{"look":[{"open":"file","name":"1"},{"open":"file","name":"2"},{"open":"file","name":"3"}]}`, example}}
	req := request(s, "Triage.")
	req.MaxTokens = 20_500 // half of it, less the call made and the same again, is 10,000
	req.Look = func(context.Context, Look) (string, error) { return strings.Repeat("x", 50_000), nil }
	var opened []Opened
	req.Progress = func(p Progress) { opened = append(opened, p.Opened...) }
	if _, err := Draft(context.Background(), req); err != nil {
		t.Fatal(err)
	}
	if len(opened) != 3 || opened[0].Bytes != 20_000 || opened[1].Bytes != 10_000 || opened[2].Refused == "" {
		t.Fatalf("opened = %+v", opened)
	}
}

// REQ-AUTHOR-14: a later request starts from what earlier ones opened, as it is
// now, and what cannot be opened any more is not mentioned.
func TestWhatWasOpenedStaysKnown(t *testing.T) {
	s := &script{replies: []string{`{"look":[{"open":"file","name":"a.md"}]}`, example}}
	req := request(s, "Triage.")
	req.Known = []Look{{Open: "file", Name: "a.md"}, {Open: "file", Name: "gone.md"}, {Open: "file", Name: "b.md"}, {Open: "file", Name: "c.md"}}
	opens := 0
	req.Look = func(_ context.Context, l Look) (string, error) {
		opens++
		if l.Name == "gone.md" {
			return "", errors.New("there is nothing with that name")
		}
		return l.Name + strings.Repeat("x", 18_000), nil
	}
	var first Progress
	req.Progress = func(p Progress) {
		if first.Kind == "" {
			first = p
		}
	}
	res, err := Draft(context.Background(), req)
	if err != nil || !res.Valid() {
		t.Fatalf("err = %v, problems = %v", err, res.Problems)
	}
	if opens != 3 {
		t.Errorf("opened %d: a.md is known, and c.md does not fit", opens)
	}
	if len(first.Opened) != 2 || first.Opened[0].Of.Name != "a.md" || !first.Opened[1].Cut {
		t.Errorf("the person sees %+v", first.Opened)
	}
	if sent := sentText(s.sent[0]); !strings.Contains(sent, "a.mdxxx") || strings.Contains(sent, "gone.md") {
		t.Error("the first call must have what is known, and nothing about what is gone")
	}
	sizes := 0
	for _, p := range first.Parts {
		sizes += p.Bytes
	}
	if all := len(sentText(s.sent[0])); sizes > all || sizes < all*9/10 {
		t.Errorf("the parts add up to %d of %d", sizes, all)
	}
}

// REQ-AUTHOR-16: the model says what it will do, and may ask before it drafts.
func TestTheModelPlansAndAsks(t *testing.T) {
	base := exampleBundle(t)
	s := &script{replies: []string{
		`{"plan":["Find the labels","Write the step"],"look":[{"open":"search","name":"label"}]}`,
		`{"ask":{"question":"Which labels?","options":["The ones on GitHub","New ones"]},"remember":" Labels are in Portuguese. ","removedSteps":["classify"]}`,
	}}
	req := request(s, "Use our labels.")
	req.Base, req.Talks = &base, true
	req.Look = func(_ context.Context, l Look) (string, error) { return l.Open + l.Name, nil }
	var plan []string
	req.Progress = func(p Progress) { plan = append(plan, p.Plan...) }
	res, err := Draft(context.Background(), req)
	if err != nil {
		t.Fatal(err)
	}
	if len(plan) != 2 || res.Ask == nil || len(res.Ask.Options) != 2 || res.Remember != "Labels are in Portuguese." {
		t.Fatalf("plan = %v, result = %+v", plan, res)
	}
	if !res.Unchanged || len(res.Changes) != 0 || len(res.Draft.Workflow.Nodes) != len(base.Workflow.Nodes) {
		t.Error("a question changes nothing")
	}

	// One option is no question, and nobody is there to answer the command line.
	s = &script{replies: []string{`{"ask":{"question":"Which?","options":["This"]}}`, `{"reply":"Done."}`}}
	req = request(s, "Use our labels.")
	req.Base, req.Talks = &base, true
	if res, err := Draft(context.Background(), req); err != nil || res.Ask != nil || res.Provenance.Attempts != 2 {
		t.Fatalf("err = %v, result = %+v", err, res)
	}
	req.Talks = false
	req.Client = &script{replies: []string{`{"ask":{"question":"Which?","options":["This","That"]}}`, `{"reply":"Done."}`}}
	if res, err := Draft(context.Background(), req); err != nil || res.Ask != nil {
		t.Fatalf("err = %v, result = %+v", err, res)
	}
}

// Without Look the model is not offered it, and an answer that asks anyway gets
// nothing.
func TestAModelThatMayNotLookGetsNothing(t *testing.T) {
	s := &script{replies: []string{`{"look":[{"open":"file","name":"a"}]}`, example}}
	res, err := Draft(context.Background(), request(s, "Triage."))
	if err != nil || !res.Valid() || res.Provenance.Opened != nil {
		t.Fatalf("err = %v, result = %+v", err, res)
	}
	if strings.Contains(sentText(s.sent[0]), `"look"`) {
		t.Error("the first call offers to look")
	}
}

func TestARequestThatOnlyLooksEndsWithAReason(t *testing.T) {
	s := &script{replies: []string{`{"look":[{"open":"runs"}]}`}}
	req := request(s, "Why?")
	req.MaxTokens = 301 // two calls: one looks, the other asks again and is told no
	req.MaxAttempts = 1
	req.Look = func(context.Context, Look) (string, error) { return "none", nil }
	res, err := Draft(context.Background(), req)
	if err == nil && len(res.Problems) == 0 {
		t.Fatalf("result = %+v, want a reason", res)
	}
}

// REQ-BUDGET-07: what a call says the next one repeats is there byte for byte, or
// the provider keeps it for nothing. Each call marks where the one before it did,
// which is how Anthropic finds it.
func TestEachCallRepeatsWhatTheOneBeforeKept(t *testing.T) {
	base := exampleBundle(t)
	s := &script{replies: []string{
		`{"look":[{"open":"file","name":"a.md"},{"open":"file","name":"b.md"}]}`,
		`{"look":[{"open":"diff"}]}`,
		"not json",
		`{"reply":"It is fine."}`,
	}}
	req := request(s, "Is it fine?")
	req.Base = &base
	req.Context = []Note{{Name: "The conversation so far", Content: "Person: hello"}}
	req.Look = func(_ context.Context, l Look) (string, error) { return "text of " + l.Open + l.Name, nil }
	if res, err := Draft(context.Background(), req); err != nil || !res.Valid() {
		t.Fatalf("err = %v, problems = %v", err, res.Problems)
	}
	for i, msgs := range s.sent {
		if n := len(msgs[0].Reuse); n != 1 || msgs[0].Reuse[0] != len(msgs[0].Content) {
			t.Fatalf("call %d: the rules are not marked", i+1)
		}
		if want := min(i+2, 4); len(msgs[1].Reuse) != want {
			t.Fatalf("call %d marks %v, want %d places", i+1, msgs[1].Reuse, want)
		}
		if i == 0 {
			continue
		}
		before := s.sent[i-1]
		kept := before[1].Content[:before[1].Reuse[len(before[1].Reuse)-1]]
		if msgs[0].Content != before[0].Content || !strings.HasPrefix(msgs[1].Content, kept) {
			t.Errorf("call %d does not repeat what call %d kept", i+1, i)
		}
		if !slices.Contains(msgs[1].Reuse, len(kept)) {
			t.Errorf("call %d does not mark where call %d did", i+1, i)
		}
	}
	if first := s.sent[0][1]; strings.Contains(first.Content[:first.Reuse[0]], "Person: hello") {
		t.Error("the next request repeats the workflow, but not the conversation as it was")
	}
	if last := s.sent[1][1]; !strings.Contains(last.Content[:last.Reuse[2]], "text of fileb.md") || strings.Contains(last.Content[:last.Reuse[2]], "Is it fine?") {
		t.Error("the files are kept and the request is not")
	}
}
