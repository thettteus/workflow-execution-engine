package author

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"

	"github.com/thettteus/workflow-execution-engine/core/domain"
	"github.com/thettteus/workflow-execution-engine/core/policy"
)

// What a Look can open.
const (
	LookFiles  = "files"  // the names of the files in the folder Name
	LookFile   = "file"   // the text of the file Name
	LookSearch = "search" // the lines that have the text Name
	LookDiff   = "diff"   // the changes not committed
	LookRuns   = "runs"   // the last runs of the workflow
	LookRun    = "run"    // the run Name
)

// The limits of one request (ADR 0032). It is the budget that ends a search: half
// of it is for the answer. Every round sends the whole request again, with what
// was opened so far. The others stop a model that opens without end when its
// budget is large.
const (
	maxLookRounds = 12
	maxLooks      = 40
	maxLooksRound = 8
	maxLookBytes  = 20_000  // of one thing
	maxLookTotal  = 200_000 // of all of them
	maxKnownTotal = 30_000  // of what earlier requests opened
	bytesPerToken = 3       // fewer than usual, so that a guess is not too low
)

// Look is one thing the model asks to open before it answers. It can only name
// something to read: there is no way to ask for a change.
type Look struct {
	Open string `json:"open"`
	Name string `json:"name,omitempty"`
}

// title names a look for the person and, beside its text, for the model.
func (l Look) title() string {
	switch l.Open {
	case LookFiles:
		if l.Name == "" || l.Name == "." {
			return "files of the project"
		}
		return "files in " + l.Name
	case LookSearch:
		return fmt.Sprintf("search for %q", l.Name)
	case LookDiff:
		return "changes not committed"
	case LookRuns:
		return "past runs"
	}
	return l.Open + " " + l.Name
}

// Opened is one thing the model asked to open, and what came of it.
type Opened struct {
	Name string `json:"name"`
	// Of is what was asked, to open it again.
	Of    Look `json:"of"`
	Bytes int  `json:"bytes,omitempty"`
	// Cut means the model got only the start of it.
	Cut bool `json:"cut,omitempty"`
	// Refused is why it was not opened.
	Refused string `json:"refused,omitempty"`
}

// looking is what one request opened so far.
type looking struct {
	rounds, count, bytes int
	last                 int64 // tokens the last call sent
	items                []policy.Item
	after                []int // how many items there were after each round
}

// room is how many bytes the request may still open: the next call sends
// everything again, and has to fit in the half of the budget that is for looking.
func (l *looking) room(req Request, p Provenance) int {
	if req.MaxCostUSD > 0 && p.CostUSD >= req.MaxCostUSD/2 {
		return 0
	}
	room := maxLookTotal - l.bytes
	if req.MaxTokens > 0 {
		tokens := req.MaxTokens/2 - p.InputTokens - p.OutputTokens - l.last
		room = min(room, int(tokens)*bytesPerToken)
	}
	return max(0, room)
}

// left is how many more things the request may open.
func (l *looking) left(req Request, p Provenance) int {
	if req.Look == nil || l.rounds >= maxLookRounds || l.room(req, p) == 0 {
		return 0
	}
	return max(0, maxLooks-l.count)
}

// open opens what the model asked for, up to the limits, and keeps what the
// next call sends: each text under its name, or the reason there is none.
func (l *looking) open(ctx context.Context, req Request, p Provenance, asked []Look) []Opened {
	room := l.room(req, p)
	out := []Opened{}
	for _, a := range asked {
		o := Opened{Name: a.title(), Of: a}
		if l.has(o.Name) {
			continue // the model has it already
		}
		text, err := "", errors.New("this request cannot open anything else")
		if room > 0 && l.count < maxLooks {
			text, err = req.Look(ctx, a)
		}
		l.count++
		if err != nil {
			o.Refused = err.Error()
			text = "Not opened: " + o.Refused
		} else {
			text = l.cut(&o, text, room)
			room -= o.Bytes
		}
		l.add(o, text)
		out = append(out, o)
	}
	l.rounds++
	l.after = append(l.after, len(l.items))
	return out
}

// again opens what earlier requests of the conversation opened, as it is now.
// What is gone or closed by now is left out without a word: nobody asked for it
// this time.
func (l *looking) again(ctx context.Context, req Request, known []Look) []Opened {
	if req.Look == nil {
		return nil
	}
	var out []Opened
	for _, k := range known[:min(len(known), maxLooksRound)] {
		o := Opened{Name: k.title(), Of: k}
		room := min(maxKnownTotal-l.bytes, l.room(req, Provenance{}))
		if room <= 0 || l.has(o.Name) {
			continue
		}
		text, err := req.Look(ctx, k)
		if err != nil {
			continue
		}
		l.add(o, l.cut(&o, text, room))
		out = append(out, o)
	}
	if len(out) > 0 {
		l.after = append(l.after, len(l.items))
	}
	return out
}

func (l *looking) has(name string) bool {
	return slices.ContainsFunc(l.items, func(i policy.Item) bool { return i.FromNode == name })
}

func (l *looking) add(o Opened, text string) {
	l.items = append(l.items, policy.Item{FromNode: o.Name, Type: domain.ArtifactMarkdown, Content: []byte(text)})
}

// cut keeps what fits of a text, and says in it when that is not all.
func (l *looking) cut(o *Opened, text string, room int) string {
	if most := min(maxLookBytes, room); len(text) > most {
		o.Cut = true
		text = strings.ToValidUTF8(text[:most], "")
	}
	o.Bytes = len(text)
	l.bytes += len(text)
	if o.Cut {
		text += "\n(Cut here: this is only the start.)"
	}
	return text
}

// ends is where each round ended, after the before items sent ahead of them.
func (l *looking) ends(before int) []int {
	out := make([]int, 0, len(l.after))
	for _, n := range l.after {
		out = append(out, before+n)
	}
	return out
}

// context is what was opened, and what the model may still do about it.
func (l *looking) context(left int) []policy.Item {
	if len(l.items) == 0 {
		return nil
	}
	say := "You cannot open anything else. Answer the person now, and say in \"reply\" what you could not see."
	if left > 0 {
		say = fmt.Sprintf("You can open %d more, or answer the person.", left)
	}
	return append(slices.Clone(l.items), policy.Item{FromNode: "what you can still open", Type: domain.ArtifactMarkdown, Content: []byte(say)})
}

var lookSchema = map[string]any{
	"type":     "array",
	"maxItems": maxLooksRound,
	"items": map[string]any{
		"type":                 "object",
		"additionalProperties": false,
		"required":             []any{"open"},
		"properties": map[string]any{
			"open": map[string]any{"enum": []any{LookFiles, LookFile, LookSearch, LookDiff, LookRuns, LookRun}},
			"name": map[string]any{"type": "string"},
		},
	},
}

var lookRule = fmt.Sprintf(`You can open things in the person's project before you answer. Do it only when the answer depends on something you have not seen, such as the format of a file, what changed in the code or why a run failed. To do it, return only "plan" and "look", without "reply" or any change. "plan" is what you will do to answer this request, in two to five short steps for the person to follow, in the language of the description; return it again only when it changes. "look" is a list of {"open","name"}. "open" is one of: "files" for the names of the files in a folder ("name" is the folder, or empty for the whole project); "search" for the lines of the project that have a text, in any case ("name" is the text, as it is written there); "file" for the text of a file ("name" is its path from the project folder); "diff" for the changes not committed; "runs" for the last runs of this workflow; "run" for one of them ("name" is its id). What you open comes back in the context. Ask for up to %d things at once, and go on until you know enough: a search or a list first, then the files that matter. Never guess what is in a file you could open.`, maxLooksRound)
