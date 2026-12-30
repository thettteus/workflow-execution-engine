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
	usualFound     = 16_000  // characters of all the passages, about 4,000 tokens: what a small model reads well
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
	counts map[string]int
	length int
	score  float64
}

// search finds the passages of the documents under dir that best match query,
// each with its file and lines, up to limit characters, and says how many matched
// (REQ-TOOL-11).
// It ranks as search engines do (BM25): a rare word counts more, and a long
// passage counts less.
// shortcut: it reads every document each time, which suits a few thousand pages; build an index beyond that.
func (t *Tool) search(ctx context.Context, dir, rel, query string, limit int) (content string, matches int, err error) {
	asked := searchWords(query)
	if len(asked) == 0 {
		return "", 0, fmt.Errorf("filesystem: search needs at least one word in query")
	}
	root := t.realRoot()
	var all []passage
	err = filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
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
		return "", 0, fmt.Errorf("filesystem: search %q: %w", rel, err)
	}
	if len(all) == 0 {
		return "", 0, fmt.Errorf("filesystem: %q has no document to search: .md, .mdx, .txt, .rst or .adoc", rel)
	}

	slices.Sort(asked)
	rank(all, slices.Compact(asked))
	best := slices.DeleteFunc(slices.Clone(all), func(p passage) bool { return p.score <= 0 })
	matches = len(best)
	slices.SortStableFunc(best, func(a, b passage) int { return cmp.Compare(b.score, a.score) })

	var out strings.Builder
	given := 0
	for _, p := range best {
		b := p.String()
		if given > 0 && out.Len()+len(b) > cmp.Or(limit, usualFound) {
			break
		}
		out.WriteString(b)
		given++
	}
	return fmt.Sprintf("%d passages of %d, the best match first.\n%s", given, len(all), out.String()), matches, nil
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
	title := ""
	for _, line := range lines {
		if strings.TrimSpace(line) != "" {
			title = strings.TrimSpace(strings.TrimLeft(line, "# "))
			break
		}
	}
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
		under := cmp.Or(strings.Join(slices.DeleteFunc(slices.Clone(levels[:]), func(h string) bool { return h == "" }), " > "), title)
		p := passage{file: file, under: under, first: first, lines: part, counts: map[string]int{}}
		for _, w := range searchWords(file + "\n" + under + "\n" + strings.Join(part, "\n")) {
			p.counts[w]++
			p.length++
		}
		out = append(out, p)
	}
	return out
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
