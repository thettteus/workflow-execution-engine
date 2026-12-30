package filesystem

import (
	"cmp"
	"context"
	"fmt"
	"io/fs"
	"math"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
)

const (
	maxSearchFile  = 1 << 20 // a larger file is not a document a person wrote
	maxPassage     = 12      // lines: many short passages hold the answer more often than a few long ones
	maxPassageText = 1_500   // characters: in some documents a paragraph is one long line
	maxPassageLine = 4_000   // characters
	headingStep    = " > "
	usualFound     = 16_000 // characters of all the passages, about 4,000 tokens: what a small model reads well
)

var (
	documentRe = regexp.MustCompile(`(?i)\.(mdx?|txt|rst|adoc)$`)
	wordRe     = regexp.MustCompile(`[\p{L}\p{N}]+`)
	fenceRe    = regexp.MustCompile("^\\s*(```|~~~)")
	headingRe  = regexp.MustCompile(`^#{1,6}\s`)
)

type passage struct {
	file   string
	under  string // the headings it is under, from the top one
	first  int    // number of the first line of text
	lines  []string
	text   string // what it is searched by: its file, headings and lines
	counts map[string]int
	length int
	score  float64
}

// found is the result of a search.
type found struct {
	Content string `json:"content"`
	Matches int    `json:"matches"`
	Warning string `json:"warning,omitempty"`
}

// wanted is what a search was asked for.
type wanted struct {
	query          []string // the question first, then texts that could be its answer
	sections       []string // to give before what the search finds
	skip           string   // the content of an earlier search
	limit          int      // characters of all the passages
	embedding      string   // the models that help, as "server:model"
	reranker       string
	questionPrefix string // what the embedding model gets before the question
}

// search finds the passages of the documents under dir that best match the
// query, each with its file and lines, up to limit characters, and says how many
// matched (REQ-TOOL-11). The first text of the query is the question.
// It ranks as search engines do (BM25): a rare word counts more, and a long
// passage counts less. The models that the step names come after (ADR 0035).
// The sections, chosen from the contents, come before what the search found, and
// what skip has is left out.
// shortcut: it reads every document each time, which suits a few thousand pages; build an index beyond that.
func (t *Tool) search(ctx context.Context, dir, rel string, want wanted) (found, error) {
	asked := searchWords(strings.Join(want.query, "\n"))
	if len(asked) == 0 {
		return found{}, fmt.Errorf("filesystem: search needs at least one word in query")
	}
	all, err := t.documents(ctx, dir, rel)
	if err != nil {
		return found{}, err
	}

	slices.Sort(asked)
	rank(all, slices.Compact(asked))
	var best []int // places in all
	for i, p := range all {
		if p.score > 0 {
			best = append(best, i)
		}
	}
	slices.SortStableFunc(best, func(a, b int) int { return cmp.Compare(all[b].score, all[a].score) })
	want.limit = cmp.Or(want.limit, usualFound)
	res, err := t.ranking(ctx, dir, all, best, want)
	if err != nil {
		return found{}, fmt.Errorf("filesystem: search %q: %w", rel, err)
	}

	how := "the best match first"
	if len(res.opened) > 0 {
		how = "the sections that were chosen first, then the best match"
	}

	var out strings.Builder
	given := 0
	for _, i := range res.order {
		b := all[i].String()
		if given > 0 && out.Len()+len(b) > want.limit {
			break
		}
		out.WriteString(b)
		res.note(i, all[i])
		given++
	}
	return found{
		Content: fmt.Sprintf("%d passages of %d, %s.\n%s", given, len(all), how, out.String()),
		Matches: len(res.order),
		Warning: res.warning,
	}, nil
}

// documents cuts every document under dir into passages, in the order of their
// files and lines.
func (t *Tool) documents(ctx context.Context, dir, rel string) ([]passage, error) {
	root := t.realRoot()
	var all []passage
	err := filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if err := ctx.Err(); err != nil {
			return err
		}
		if path != dir && (strings.HasPrefix(d.Name(), ".") || d.Name() == "node_modules") {
			if d.IsDir() {
				return filepath.SkipDir
			}
			return nil
		}
		// A link is not followed: it can lead out of the workspace.
		if !d.Type().IsRegular() || !documentRe.MatchString(d.Name()) {
			return nil
		}
		if info, err := d.Info(); err != nil || info.Size() > maxSearchFile {
			return err
		}
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		name, err := filepath.Rel(root, path)
		if err != nil {
			return err
		}
		all = append(all, passagesOf(filepath.ToSlash(name), string(data))...)
		return nil
	})
	if err != nil {
		return nil, fmt.Errorf("filesystem: search %q: %w", rel, err)
	}
	if len(all) == 0 {
		return nil, fmt.Errorf("filesystem: %q has no document to search: .md, .mdx, .txt, .rst or .adoc", rel)
	}
	return all, nil
}

// contents lists the pages under dir with their headings, as the table of
// contents of a book, up to limit characters (REQ-TOOL-14). When it is too long,
// the deepest headings are left out first, and then the last pages.
func (t *Tool) contents(ctx context.Context, dir, rel string, limit int) (found, error) {
	all, err := t.documents(ctx, dir, rel)
	if err != nil {
		return found{}, err
	}
	limit = cmp.Or(limit, usualFound)
	pages := 0
	for i, p := range all {
		if i == 0 || p.file != all[i-1].file {
			pages++
		}
	}
	for depth := 6; ; depth-- {
		text := outline(all, depth)
		if len(text) <= limit {
			return found{Content: text, Matches: pages}, nil
		}
		if depth == 0 {
			cut := strings.LastIndexByte(text[:limit], '\n') + 1
			return found{Content: text[:cut], Matches: pages,
				Warning: fmt.Sprintf("Only %d of the %d pages fit in %d characters.", strings.Count(text[:cut], "\n"), pages, limit)}, nil
		}
	}
}

// outline has a line for each page and, under it, one for each heading down to depth.
func outline(all []passage, depth int) string {
	var b strings.Builder
	var open []string // the page and the headings that the last line is under
	for _, p := range all {
		path := append([]string{p.file}, strings.Split(p.under, headingStep)...)
		path = path[:min(depth+1, len(path))]
		same := 0
		for same < min(len(open), len(path)) && open[same] == path[same] {
			same++
		}
		for i := same; i < len(path); i++ {
			b.WriteString(strings.Repeat("  ", i) + path[i] + "\n")
		}
		if same < len(path) {
			open = path
		}
	}
	return b.String()
}

// openSections puts the passages of the sections first, in the order they were
// asked for, and says which sections are not there. A section is written as in
// docs/prices.md > Discounts, and a page alone is all of it. A long one gives its
// best passages, in the order of the page, so it leaves room for the others.
func openSections(all []passage, order []int, sections []string, skip string, limit int) (first []int, missing []string) {
	if len(sections) == 0 {
		return nil, nil
	}
	best := slices.Clone(order)
	listed := make([]bool, len(all))
	for _, i := range order {
		listed[i] = true
	}
	for i := range all { // a section that was asked for does not have to share a word
		if !listed[i] && !all[i].seen(skip) {
			best = append(best, i)
		}
	}
	taken := map[int]bool{}
	for _, section := range sections {
		if !slices.ContainsFunc(all, func(p passage) bool { return p.in(section) }) {
			missing = append(missing, section)
		}
		var some []int
		size := 0
		for _, i := range best {
			if !all[i].in(section) {
				continue
			}
			if n := len(all[i].String()); !taken[i] && (len(some) == 0 || size+n <= limit) {
				some, size, taken[i] = append(some, i), size+n, true
			}
		}
		slices.Sort(some)
		first = append(first, some...)
	}
	return first, missing
}

// in says if the passage is in the section, whatever the case and the spaces of its name.
func (p passage) in(section string) bool {
	plain := func(s string) string { return strings.ToLower(strings.Join(strings.Fields(s), " ")) }
	page, heading, _ := strings.Cut(section, strings.TrimSpace(headingStep))
	if plain(page) != plain(p.file) {
		return false
	}
	return plain(heading) == "" || strings.Contains(headingStep+plain(p.under)+headingStep, headingStep+plain(heading)+headingStep)
}

// String is the passage under its headings and its place, as in docs/prices.md:12-20.
func (p passage) String() string {
	var b strings.Builder
	fmt.Fprintf(&b, "\n# %s\n%s\n", p.under, place(p.file, p.first, p.first+len(p.lines)-1))
	for _, line := range p.lines {
		if strings.TrimSpace(line) == "" {
			continue
		}
		if r := []rune(line); len(r) > maxPassageLine {
			line = string(r[:maxPassageLine])
		}
		b.WriteString(line + "\n")
	}
	return b.String()
}

// seen says if the passage is in text, the content of an earlier search.
func (p passage) seen(text string) bool {
	return strings.Contains(text, "\n"+place(p.file, p.first, p.first+len(p.lines)-1)+"\n")
}

func place(file string, first, last int) string {
	if first == last {
		return fmt.Sprintf("%s:%d", file, first)
	}
	return fmt.Sprintf("%s:%d-%d", file, first, last)
}

// passagesOf cuts a file at each heading, and a long part again. The words of
// its path and of the headings above it count for every passage.
func passagesOf(file, text string) []passage {
	lines := strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n")
	title := titleOf(file, lines)
	var levels [7]string // the heading of each level that is open
	var out []passage
	from, size, code := 0, 0, false
	for i := 1; i <= len(lines); i++ {
		if fenceRe.MatchString(lines[i-1]) {
			code = !code
		}
		size += len(lines[i-1])
		heading := i < len(lines) && !code && headingRe.MatchString(lines[i])
		if i < len(lines) && !heading && i-from < maxPassage && size < maxPassageText {
			continue
		}
		part := lines[from:i]
		first := from + 1
		from, size = i, 0
		if headingRe.MatchString(part[0]) {
			name := strings.TrimLeft(part[0], "#")
			level := len(part[0]) - len(name)
			levels[level] = strings.TrimSpace(name)
			clear(levels[level+1:])
			part, first = part[1:], first+1 // under has it
		}
		for len(part) > 0 && strings.TrimSpace(part[0]) == "" {
			part, first = part[1:], first+1
		}
		for len(part) > 0 && strings.TrimSpace(part[len(part)-1]) == "" {
			part = part[:len(part)-1]
		}
		if len(part) == 0 {
			continue
		}
		under := cmp.Or(strings.Join(slices.DeleteFunc(slices.Clone(levels[:]), func(h string) bool { return h == "" }), headingStep), title)
		p := passage{file: file, under: under, first: first, lines: part, counts: map[string]int{}}
		p.text = file + "\n" + under + "\n" + strings.Join(part, "\n")
		for _, w := range searchWords(p.text) {
			p.counts[w]++
			p.length++
		}
		out = append(out, p)
	}
	return out
}

// titleOf is the first line of a page, or the title in the settings that some
// pages have between two lines of dashes.
func titleOf(file string, lines []string) string {
	settings := false
	for _, line := range lines {
		line = strings.TrimSpace(line)
		title, named := strings.CutPrefix(line, "title:")
		switch {
		case line == "---" && settings:
			return file
		case line == "---":
			settings = true
		case settings && named:
			return strings.Trim(title, ` "'`)
		case !settings && line != "":
			return strings.TrimSpace(strings.TrimLeft(line, "# "))
		}
	}
	return file
}

func rank(all []passage, asked []string) {
	total := 0
	for _, p := range all {
		total += p.length
	}
	mean := math.Max(1, float64(total)/float64(len(all)))
	for _, word := range asked {
		found := 0
		for _, p := range all {
			if p.counts[word] > 0 {
				found++
			}
		}
		rare := math.Log(1 + (float64(len(all)-found)+0.5)/(float64(found)+0.5))
		for i := range all {
			times := float64(all[i].counts[word])
			all[i].score += rare * times * 2.2 / (times + 1.2*(0.25+0.75*float64(all[i].length)/mean))
		}
	}
}

// searchWords are the words of a text in small letters. An "s" at the end does
// not make a different word.
func searchWords(text string) []string {
	words := wordRe.FindAllString(strings.ToLower(text), -1)
	for i, w := range words {
		if len([]rune(w)) > 3 {
			words[i] = strings.TrimSuffix(w, "s")
		}
	}
	return words
}
