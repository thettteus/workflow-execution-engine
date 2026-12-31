package filesystem

import (
	"cmp"
	"context"
	"crypto/sha256"
	"encoding/gob"
	"encoding/hex"
	"errors"
	"fmt"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/thettteus/workflow-execution-engine/core/diagnostic"
	"github.com/thettteus/workflow-execution-engine/core/tool"
)

const (
	textsAtOnce   = 4     // in one request: the memory that a model server takes grows with this
	fusedFirst    = 50    // of each list, when lists are joined
	rerankedFirst = 40    // passages that the reranker reads, besides the chosen sections
	maxModelText  = 4_000 // characters of a passage that a model gets
)

// SearchModels call the models that a search names, on a server of the person's
// computer. Saved is the folder that keeps the numbers of each passage.
type SearchModels struct {
	Embed  func(ctx context.Context, model string, texts []string) ([][]float32, error)
	Rerank func(ctx context.Context, model, question string, texts []string) ([]float64, error)
	Saved  string
}

// SearchWith lets searches name models, and returns t.
func (t *Tool) SearchWith(m SearchModels) *Tool {
	t.models = m
	return t
}

// searchRecord is what the record of a run says about a search (REQ-TOOL-18): the
// models it called, and why each passage that it gave is there.
type searchRecord struct {
	Passages int            `json:"passages"` // in the folder
	Models   []*modelUse    `json:"models,omitempty"`
	Given    []givenPassage `json:"given"`
}

type modelUse struct {
	Use        string `json:"use"` // meaning, or order
	Model      string `json:"model"`
	Requests   int    `json:"requests"`
	Texts      int    `json:"texts"`
	Saved      int    `json:"saved,omitempty"` // passages that an earlier search had already sent
	DurationMs int64  `json:"durationMs"`
	started    time.Time
}

type givenPassage struct {
	Place string   `json:"place"`
	Under string   `json:"under"`
	By    []string `json:"by"` // section, words, meaning: what brought it
	Score *float64 `json:"score,omitempty"`
}

func (r *searchRecord) model(use, name string) *modelUse {
	m := &modelUse{Use: use, Model: name, started: time.Now()}
	r.Models = append(r.Models, m)
	return m
}

func (m *modelUse) asked(texts int) {
	m.Requests, m.Texts = m.Requests+1, m.Texts+texts
	m.DurationMs = time.Since(m.started).Milliseconds()
}

// failed stops the search: a run that was asked to use a model does not go on
// without it. To search by words alone, name no model.
func (m *modelUse) failed(err error) error {
	what := "the search could not compare meanings with " + m.Model
	if m.Use == "order" {
		what = "the search could not put the passages in order with " + m.Model
	}
	return diagnostic.Wrap(fmt.Errorf("%s: %w", what, err), diagnostic.KindProvider, "search_model_failed", "", "search."+m.Use, what,
		"start the model server and try again, or run the search without this model")
}

type ranked struct {
	warning string
	order   []int
	opened  []int            // the passages of the chosen sections, while they come first
	by      map[int][]string // what brought each passage
	score   map[int]float64  // of the reranker
	record  *searchRecord
}

// ranking puts the passages in the order they are given, starting from byWords:
// the places of the ones that share words with the query, the best first.
//
// The chosen sections come first. A reranker reads them with the best of the
// others, and then its order counts: a section can be a wrong choice.
func (t *Tool) ranking(ctx context.Context, dir string, all []passage, byWords []int, want wanted) (ranked, error) {
	res := ranked{order: byWords, by: map[int][]string{}, score: map[int]float64{}, record: &searchRecord{Passages: len(all)}}
	tool.Note(ctx, "search", res.record) // also when a model fails
	lists := [][]int{byWords}
	names := []string{"words"}
	if want.embedding != "" {
		use := res.record.model("meaning", want.embedding)
		near, err := t.byMeaning(ctx, dir, all, want, use)
		if ctx.Err() != nil {
			return res, ctx.Err()
		}
		if err != nil {
			return res, use.failed(err)
		}
		lists = append(lists, near...)
		res.order = join(lists)
		names = append(names, "meaning", "meaning")
	}

	if want.skip != "" {
		res.order = slices.DeleteFunc(slices.Clone(res.order), func(i int) bool { return all[i].seen(want.skip) })
	}
	opened, missing := openSections(all, res.order, want.sections, want.skip, want.limit/4)
	if len(missing) > 0 {
		res.warning = "No section has this name: " + strings.Join(missing, "; ")
	}
	res.opened = opened
	res.order = append(slices.Clone(opened), slices.DeleteFunc(slices.Clone(res.order), func(i int) bool { return slices.Contains(opened, i) })...)
	for i, list := range append([][]int{opened}, lists...) {
		name := append([]string{"section"}, names...)[i]
		if i > 0 && want.embedding != "" {
			list = list[:min(fusedFirst, len(list))] // what the lists were joined from
		}
		for _, p := range list {
			if !slices.Contains(res.by[p], name) {
				res.by[p] = append(res.by[p], name)
			}
		}
	}

	if want.reranker == "" || len(res.order) == 0 {
		return res, nil
	}
	use := res.record.model("order", want.reranker)
	first := slices.Clone(res.order[:min(rerankedFirst+len(res.opened), len(res.order))])
	read := make([]string, len(first))
	for i, p := range first {
		read[i] = forModel(all[p].text)
	}
	scores, err := t.rerank(ctx, want, read, use)
	if ctx.Err() != nil {
		return res, ctx.Err()
	}
	if err != nil {
		return res, use.failed(err)
	}
	for i, p := range first {
		res.score[p] = scores[i]
	}
	slices.SortStableFunc(first, func(a, b int) int { return cmp.Compare(res.score[b], res.score[a]) })
	res.order = append(first, res.order[len(first):]...)
	res.opened = nil
	return res, nil
}

// note writes down a passage that the search gave.
func (r *ranked) note(i int, p passage) {
	given := givenPassage{Place: place(p.file, p.first, p.first+len(p.lines)-1), Under: p.under, By: r.by[i]}
	if score, ok := r.score[i]; ok {
		given.Score = &score
	}
	r.record.Given = append(r.record.Given, given)
}

var errNoSearchModels = errors.New("this program has no model server for a search")

// rerank asks for the scores in small requests. The shortest texts go together,
// as a server makes every text of a request as long as the longest one.
func (t *Tool) rerank(ctx context.Context, want wanted, read []string, use *modelUse) ([]float64, error) {
	if t.models.Rerank == nil {
		return nil, errNoSearchModels
	}
	order := make([]int, len(read))
	for i := range order {
		order[i] = i
	}
	slices.SortStableFunc(order, func(a, b int) int { return cmp.Compare(len(read[a]), len(read[b])) })
	out := make([]float64, len(read))
	for part := range slices.Chunk(order, textsAtOnce) {
		some := make([]string, len(part))
		for i, p := range part {
			some[i] = read[p]
		}
		scores, err := t.models.Rerank(ctx, want.reranker, want.query[0], some)
		use.asked(len(some))
		if err != nil {
			return nil, err
		}
		for i, p := range part {
			out[p] = scores[i]
		}
	}
	return out, nil
}

// byMeaning gives the passages closest to the question, and the ones closest to
// any of the texts that could be its answer.
func (t *Tool) byMeaning(ctx context.Context, dir string, all []passage, want wanted, use *modelUse) ([][]int, error) {
	if t.models.Embed == nil {
		return nil, errNoSearchModels
	}
	embed := func(texts []string) ([][]float32, error) {
		numbers, err := t.models.Embed(ctx, want.embedding, texts)
		use.asked(len(texts))
		return numbers, err
	}
	asked, err := embed([]string{want.questionPrefix + want.query[0]})
	if err != nil {
		return nil, err
	}
	numbers, err := t.numbers(dir, all, want.embedding, len(asked[0]), embed, use)
	if err != nil {
		return nil, err
	}
	lists := [][]int{closest(numbers, asked)}
	if len(want.query) > 1 {
		answers, err := embed(want.query[1:])
		if err != nil {
			return nil, err
		}
		lists = append(lists, closest(numbers, answers))
	}
	return lists, nil
}

// numbers gives the numbers of each passage. They are kept in a file for each
// folder and model, so only a passage that changed goes to the model again.
// Deleting the file loses nothing.
func (t *Tool) numbers(dir string, all []passage, model string, size int, embed func([]string) ([][]float32, error), use *modelUse) ([][]float32, error) {
	name := sha256.Sum256([]byte(model + "\n" + dir))
	path := filepath.Join(t.models.Saved, hex.EncodeToString(name[:16])+".gob")
	saved := map[[32]byte][]float32{}
	if f, err := os.Open(path); err == nil {
		if gob.NewDecoder(f).Decode(&saved) != nil {
			saved = map[[32]byte][]float32{} // a damaged file is made again
		}
		f.Close()
	}

	keys := make([][32]byte, len(all))
	now := map[[32]byte][]float32{}
	var missing []int
	for i, p := range all {
		keys[i] = sha256.Sum256([]byte(p.text))
		if _, seen := now[keys[i]]; seen {
			continue
		}
		v := saved[keys[i]]
		if len(v) != size {
			v = nil
			missing = append(missing, i)
		}
		now[keys[i]] = v
	}
	use.Saved = len(now) - len(missing)
	var failed error
	for part := range slices.Chunk(missing, textsAtOnce) {
		read := make([]string, len(part))
		for i, p := range part {
			read[i] = forModel(all[p].text)
		}
		got, err := embed(read)
		if err != nil {
			failed = err
			break
		}
		for i, p := range part {
			now[keys[p]] = got[i]
		}
	}
	for k, v := range now {
		if v == nil {
			delete(now, k)
		}
	}
	// What was done before a failure is kept: a large folder goes on from there.
	if len(missing) > 0 && len(now) > 0 || len(now) < len(saved) && failed == nil {
		if err := save(path, now); err != nil {
			return nil, fmt.Errorf("the numbers of the passages could not be saved: %w", err)
		}
	}
	if failed != nil {
		return nil, failed
	}
	out := make([][]float32, len(all))
	for i, k := range keys {
		if out[i] = now[k]; len(out[i]) != size {
			return nil, errors.New("it answered with a different amount of numbers for each text")
		}
	}
	return out, nil
}

func save(path string, numbers map[[32]byte][]float32) error {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), "*.tmp") // two runs can save at once
	if err != nil {
		return err
	}
	defer os.Remove(tmp.Name())
	if err := gob.NewEncoder(tmp).Encode(numbers); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(tmp.Name(), path)
}

// closest orders the passages by how near they are to any of the texts.
func closest(passages, texts [][]float32) []int {
	near := make([]float64, len(passages))
	order := make([]int, len(passages))
	for i, p := range passages {
		order[i], near[i] = i, math.Inf(-1)
		for _, t := range texts {
			near[i] = max(near[i], cosine(p, t))
		}
	}
	slices.SortStableFunc(order, func(a, b int) int { return cmp.Compare(near[b], near[a]) })
	return order
}

func cosine(a, b []float32) float64 {
	if len(a) != len(b) {
		return -1
	}
	var ab, aa, bb float64
	for i := range a {
		x, y := float64(a[i]), float64(b[i])
		ab, aa, bb = ab+x*y, aa+x*x, bb+y*y
	}
	if aa == 0 || bb == 0 {
		return -1
	}
	return ab / math.Sqrt(aa*bb)
}

// join makes one list of several: a passage near the top of more than one wins
// (reciprocal rank fusion, with its usual constant).
func join(lists [][]int) []int {
	score := map[int]float64{}
	var out []int
	for _, list := range lists {
		for at, p := range list[:min(fusedFirst, len(list))] {
			if _, seen := score[p]; !seen {
				out = append(out, p)
			}
			score[p] += 1 / float64(61+at)
		}
	}
	slices.SortStableFunc(out, func(a, b int) int { return cmp.Compare(score[b], score[a]) })
	return out
}

func forModel(text string) string {
	if r := []rune(text); len(r) > maxModelText {
		return string(r[:maxModelText])
	}
	return text
}

// texts are the texts of a query: one, or a list that can hold lists.
func texts(query any) []string {
	switch q := query.(type) {
	case string:
		if strings.TrimSpace(q) != "" {
			return []string{q}
		}
	case []any:
		var out []string
		for _, item := range q {
			out = append(out, texts(item)...)
		}
		return out
	}
	return nil
}
