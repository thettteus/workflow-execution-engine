package filesystem

import (
	"fmt"
	"strings"
)

// maxDiffBytes bounds the file sizes a write's review diff is computed for.
const maxDiffBytes = 512 << 10

// maxAlignCells bounds the line-alignment table for the changed middle of a
// file; a larger middle is shown as one replaced block, still a correct diff.
const maxAlignCells = 1 << 20

type diffOp struct {
	kind byte // ' ' keep, '-' delete, '+' insert
	text string
}

// unifiedDiff returns the unified diff (three lines of context) that turns
// before into after, or "" when they are equal. The common prefix and suffix
// are trimmed first and the middle is aligned by longest common subsequence.
// shortcut: a change in the final newline alone is not shown; it is visible in
// the write's full content.
func unifiedDiff(path, before, after string) string {
	a, b := splitLines(before), splitLines(after)
	pre := 0
	for pre < len(a) && pre < len(b) && a[pre] == b[pre] {
		pre++
	}
	suf := 0
	for suf < len(a)-pre && suf < len(b)-pre && a[len(a)-1-suf] == b[len(b)-1-suf] {
		suf++
	}
	if pre == len(a) && pre == len(b) {
		return ""
	}
	ops := make([]diffOp, 0, len(a)+len(b))
	for _, l := range a[:pre] {
		ops = append(ops, diffOp{' ', l})
	}
	ops = append(ops, alignLines(a[pre:len(a)-suf], b[pre:len(b)-suf])...)
	for _, l := range a[len(a)-suf:] {
		ops = append(ops, diffOp{' ', l})
	}
	from := "a/" + path
	if before == "" {
		from = "/dev/null"
	}
	return fmt.Sprintf("--- %s\n+++ b/%s\n", from, path) + hunks(ops)
}

func splitLines(s string) []string {
	if s == "" {
		return nil
	}
	return strings.Split(strings.TrimSuffix(s, "\n"), "\n")
}

func alignLines(a, b []string) []diffOp {
	n, m := len(a), len(b)
	ops := make([]diffOp, 0, n+m)
	if n*m > maxAlignCells {
		for _, l := range a {
			ops = append(ops, diffOp{'-', l})
		}
		for _, l := range b {
			ops = append(ops, diffOp{'+', l})
		}
		return ops
	}
	// lcs[i][j] is the longest common subsequence of a[i:] and b[j:].
	lcs := make([][]int32, n+1)
	for i := range lcs {
		lcs[i] = make([]int32, m+1)
	}
	for i := n - 1; i >= 0; i-- {
		for j := m - 1; j >= 0; j-- {
			if a[i] == b[j] {
				lcs[i][j] = lcs[i+1][j+1] + 1
			} else {
				lcs[i][j] = max(lcs[i+1][j], lcs[i][j+1])
			}
		}
	}
	i, j := 0, 0
	for i < n && j < m {
		switch {
		case a[i] == b[j]:
			ops = append(ops, diffOp{' ', a[i]})
			i, j = i+1, j+1
		case lcs[i+1][j] >= lcs[i][j+1]:
			ops = append(ops, diffOp{'-', a[i]})
			i++
		default:
			ops = append(ops, diffOp{'+', b[j]})
			j++
		}
	}
	for ; i < n; i++ {
		ops = append(ops, diffOp{'-', a[i]})
	}
	for ; j < m; j++ {
		ops = append(ops, diffOp{'+', b[j]})
	}
	return ops
}

// hunks renders ops as unified-diff hunks with three lines of context,
// merging changes that are at most six unchanged lines apart.
func hunks(ops []diffOp) string {
	const context = 3
	// oldAt[i] and newAt[i] count the old and new lines before ops[i].
	oldAt, newAt := make([]int, len(ops)+1), make([]int, len(ops)+1)
	for i, o := range ops {
		oldAt[i+1], newAt[i+1] = oldAt[i], newAt[i]
		if o.kind != '+' {
			oldAt[i+1]++
		}
		if o.kind != '-' {
			newAt[i+1]++
		}
	}
	var out strings.Builder
	for i := 0; i < len(ops); {
		for i < len(ops) && ops[i].kind == ' ' {
			i++
		}
		if i == len(ops) {
			break
		}
		start, end := max(0, i-context), i
		for {
			for end < len(ops) && ops[end].kind != ' ' {
				end++
			}
			next := end
			for next < len(ops) && ops[next].kind == ' ' && next-end <= 2*context {
				next++
			}
			if next < len(ops) && ops[next].kind != ' ' {
				end = next
				continue
			}
			break
		}
		stop := min(len(ops), end+context)
		oldN, newN := oldAt[stop]-oldAt[start], newAt[stop]-newAt[start]
		fmt.Fprintf(&out, "@@ -%d,%d +%d,%d @@\n", hunkStart(oldAt[start], oldN), oldN, hunkStart(newAt[start], newN), newN)
		for _, o := range ops[start:stop] {
			out.WriteByte(o.kind)
			out.WriteString(o.text)
			out.WriteByte('\n')
		}
		i = stop
	}
	return out.String()
}

// hunkStart is the 1-based first line of a hunk side, or the line before it
// when that side is empty, as unified diffs write it.
func hunkStart(before, count int) int {
	if count == 0 {
		return before
	}
	return before + 1
}
