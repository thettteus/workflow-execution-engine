package server

import (
	"bytes"
	"context"
	"errors"
	"fmt"
	"io"
	"maps"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/thettteus/workflow-execution-engine/core/author"
	"github.com/thettteus/workflow-execution-engine/core/replay"
	"github.com/thettteus/workflow-execution-engine/core/security"
	"github.com/thettteus/workflow-execution-engine/core/tool/filesystem"
)

// What the assistant may open (REQ-AUTHOR-10, ADR 0032): the folder the
// workflow's own steps work in, without what usually holds secrets, and the past
// runs of that workflow. Everything here reads. An error is a sentence for the
// person and the model, so it never carries a path outside the project.

const (
	mostFileBytes = 64 << 10 // read of one file; authoring sends less
	mostSearched  = 1 << 20  // of each file, in a search
	mostMatches   = 100
	mostLine      = 200 // characters of a line that matches
	mostNames     = 500 // in a list of files
	mostDiffFiles = 200
	mostRuns      = 10
	mostOutput    = 4000 // of one step, in a run
)

var (
	errPrivate = errors.New("it can hold secrets, so the assistant never opens it")
	errNoGit   = errors.New("the project is not in a Git repository with a commit")
)

// look returns what opens things for a request about e, nil for a workflow that
// is not saved.
func (s *Server) look(e *LibraryEntry) func(context.Context, author.Look) (string, error) {
	return func(ctx context.Context, l author.Look) (text string, err error) {
		switch l.Open {
		case author.LookRuns:
			text, err = s.pastRuns(e)
		case author.LookRun:
			text, err = s.pastRun(e, l.Name)
		default:
			var p project
			if p, err = s.project(e); err != nil {
				return "", err
			}
			switch l.Open {
			case author.LookFiles:
				text, err = p.files(l.Name)
			case author.LookFile:
				text, err = p.file(l.Name, mostFileBytes)
			case author.LookSearch:
				text, err = p.search(ctx, l.Name)
			case author.LookDiff:
				text, err = p.diff(ctx)
			default:
				err = errors.New("it is not something the assistant can open")
			}
		}
		if err != nil {
			return "", err
		}
		if strings.Contains(text, "PRIVATE KEY-----") {
			return "", errPrivate
		}
		return security.HideCredentials(text, os.Environ()), nil
	}
}

// handleAuthorFile shows the person a file the assistant read or named, by the
// same rules.
func (s *Server) handleAuthorFile(w http.ResponseWriter, r *http.Request) {
	var entry *LibraryEntry
	if id := r.URL.Query().Get("libraryId"); id != "" {
		e, err := s.readLibraryEntry(id)
		if err != nil {
			libraryError(w, err)
			return
		}
		entry = &e
	}
	text, err := s.look(entry)(r.Context(), author.Look{Open: author.LookFile, Name: r.URL.Query().Get("name")})
	if err != nil {
		http.Error(w, err.Error(), http.StatusNotFound)
		return
	}
	writeJSON(w, http.StatusOK, map[string]string{"text": text})
}

// project is the folder the steps of a workflow read and write.
type project struct {
	root  string // absolute, without symbolic links
	state string // WEE's own folder, "" when the project is inside it
}

func (s *Server) project(e *LibraryEntry) (project, error) {
	if s.toolAccess == nil {
		return project{}, errors.New("this server does not say which folder the project is in")
	}
	ref := "workflow.yaml" // a new workflow works in the folder the server runs in
	if e != nil {
		ref = e.Path
	}
	access, err := s.toolAccess(ref)
	if err != nil {
		return project{}, errors.New("the project folder of this workflow is not set")
	}
	root, err := filepath.EvalSymlinks(access.WorkspaceRoot)
	if err != nil {
		return project{}, errors.New("the project folder of this workflow does not exist")
	}
	p := project{root: root}
	if state, err := filepath.Abs(s.workspace); err == nil {
		if state, err = filepath.EvalSymlinks(state); err == nil && !within(state, root) {
			p.state = state
		}
	}
	return p, nil
}

// within reports whether path is dir or inside it.
func within(dir, path string) bool {
	rel, err := filepath.Rel(dir, path)
	return err == nil && filepath.IsLocal(rel)
}

func (p project) private(rel string) bool {
	return security.IsPrivatePath(rel) || (p.state != "" && within(p.state, filepath.Join(p.root, rel)))
}

// resolve is where name is, with its links followed: neither the name nor what
// it leads to may be private.
func (p project) resolve(name string) (string, error) {
	path, err := filesystem.New(p.root).Resolve(name)
	if err != nil {
		return "", errors.New("it is outside the project folder")
	}
	rel, err := filepath.Rel(p.root, path)
	if err != nil || p.private(filepath.Clean(name)) || p.private(rel) {
		return "", errPrivate
	}
	return path, nil
}

// files lists the names under a folder, the nearest first, so a cut list still
// shows the shape of the project.
func (p project) files(name string) (string, error) {
	start, err := p.resolve(name)
	if err != nil {
		return "", err
	}
	var out strings.Builder
	count := 0
	for queue := []string{start}; len(queue) > 0; queue = queue[1:] {
		entries, err := os.ReadDir(queue[0])
		if err != nil && queue[0] == start {
			return "", unreadable(err)
		}
		for _, e := range entries {
			path := filepath.Join(queue[0], e.Name())
			rel, err := filepath.Rel(p.root, path)
			if err != nil || p.private(rel) {
				continue
			}
			if count++; count > mostNames {
				out.WriteString("(There are more. Ask for the files of one folder to see them.)\n")
				return out.String(), nil
			}
			out.WriteString(filepath.ToSlash(rel))
			if e.IsDir() {
				out.WriteString("/")
				if e.Name() != "node_modules" && !strings.HasPrefix(e.Name(), ".") {
					queue = append(queue, path)
				}
			}
			out.WriteString("\n")
		}
	}
	if count == 0 {
		return "(No files.)", nil
	}
	return out.String(), nil
}

func (p project) file(name string, most int64) (string, error) {
	path, err := p.resolve(name)
	if err != nil {
		return "", err
	}
	// Opening a pipe or a device would wait or never end.
	if st, err := os.Stat(path); err != nil {
		return "", unreadable(err)
	} else if !st.Mode().IsRegular() {
		return "", errors.New("it is not a file")
	}
	f, err := os.Open(path)
	if err != nil {
		return "", unreadable(err)
	}
	defer func() { _ = f.Close() }()
	data, err := io.ReadAll(io.LimitReader(f, most))
	if err != nil {
		return "", unreadable(err)
	}
	if bytes.IndexByte(data, 0) >= 0 {
		return "", errors.New("it is not a text file")
	}
	return string(data), nil
}

// search finds the lines that have a text, in any case. A file with a private key
// in it is not searched: its lines, one at a time, no longer look like one.
func (p project) search(ctx context.Context, words string) (string, error) {
	want := strings.ToLower(strings.TrimSpace(words))
	if len(want) < 2 {
		return "", errors.New("a search needs at least two characters")
	}
	ctx, cancel := context.WithTimeout(ctx, 20*time.Second)
	defer cancel()
	names, err := p.searchable(ctx)
	if err != nil {
		return "", err
	}
	var out strings.Builder
	count := 0
	for _, name := range names {
		if ctx.Err() != nil {
			out.WriteString("(The search took too long and stopped here.)\n")
			return out.String(), nil
		}
		text, err := p.file(name, mostSearched)
		if err != nil || strings.Contains(text, "PRIVATE KEY-----") {
			continue
		}
		for i, line := range strings.Split(text, "\n") {
			if !strings.Contains(strings.ToLower(line), want) {
				continue
			}
			if count++; count > mostMatches {
				out.WriteString("(There are more. Search for something longer to see fewer.)\n")
				return out.String(), nil
			}
			line = strings.TrimSpace(line)
			if runes := []rune(line); len(runes) > mostLine {
				line = string(runes[:mostLine]) + "…"
			}
			fmt.Fprintf(&out, "%s:%d: %s\n", name, i+1, line)
		}
	}
	if count == 0 {
		return "(No line has it.)", nil
	}
	return out.String(), nil
}

// searchable lists the files of the project: the ones Git knows or would add, or
// all of them without Git.
func (p project) searchable(ctx context.Context) ([]string, error) {
	if names, _, err := p.changed(ctx, "ls-files", "--cached", "--others", "--exclude-standard", "-z"); err == nil {
		return names, nil
	}
	var names []string
	err := filepath.WalkDir(p.root, func(path string, d os.DirEntry, err error) error {
		rel, relErr := filepath.Rel(p.root, path)
		switch {
		case ctx.Err() != nil:
			return filepath.SkipAll
		case rel == ".":
			return err
		case err != nil || relErr != nil:
			return nil
		case d.IsDir() && (p.private(rel) || d.Name() == "node_modules" || strings.HasPrefix(d.Name(), ".")):
			return filepath.SkipDir
		case d.Type().IsRegular() && !p.private(rel):
			names = append(names, filepath.ToSlash(rel))
		}
		return nil
	})
	if err != nil {
		return nil, unreadable(err)
	}
	return names, nil
}

func unreadable(err error) error {
	if errors.Is(err, os.ErrNotExist) {
		return errors.New("there is nothing with that name in the project")
	}
	return errors.New("it cannot be read")
}

// diff is what changed in the project since the last commit, staged or not, and
// the names of the new files. Git is asked for the names first, so the same rule
// decides about them as about files.
func (p project) diff(ctx context.Context) (string, error) {
	names, hidden, err := p.changed(ctx, "diff", "--no-renames", "--relative", "--name-only", "-z", "HEAD")
	if err != nil {
		return "", err
	}
	added, more, err := p.changed(ctx, "ls-files", "--others", "--exclude-standard", "-z")
	if err != nil {
		return "", err
	}
	var out strings.Builder
	if hidden += more; hidden > 0 {
		fmt.Fprintf(&out, "(Changed files that can hold secrets, not shown: %d.)\n", hidden)
	}
	if len(added) > 0 {
		shown := added[:min(len(added), mostDiffFiles)]
		fmt.Fprintf(&out, "New files, not in Git yet: %s\n", strings.Join(shown, ", "))
	}
	if len(names) > mostDiffFiles {
		fmt.Fprintf(&out, "(The first %d of %d changed files.)\n", mostDiffFiles, len(names))
		names = names[:mostDiffFiles]
	}
	if len(names) > 0 {
		text, err := p.git(ctx, append([]string{"diff", "--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--relative", "HEAD", "--"}, names...)...)
		if err != nil {
			return "", err
		}
		out.WriteString(text)
	}
	if out.Len() == 0 {
		return "(Nothing changed since the last commit.)", nil
	}
	return out.String(), nil
}

// changed runs a Git command that lists files, and leaves out the private ones.
func (p project) changed(ctx context.Context, args ...string) (names []string, hidden int, err error) {
	out, err := p.git(ctx, args...)
	if err != nil {
		return nil, 0, err
	}
	for _, name := range strings.Split(strings.TrimSuffix(out, "\x00"), "\x00") {
		switch {
		case name == "":
		case p.private(name):
			hidden++
		default:
			names = append(names, name)
		}
	}
	return names, hidden, nil
}

// git runs one reading command in the project. It takes no lock, takes names as
// they are written, and starts no program the repository sets for watching files.
func (p project) git(ctx context.Context, args ...string) (string, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "git", append([]string{"--no-optional-locks", "--literal-pathspecs", "-c", "core.fsmonitor=false"}, args...)...)
	cmd.Dir = p.root
	cmd.Env = security.CommandEnv(cmd.Environ(), nil)
	out, err := cmd.Output()
	if err != nil {
		return "", errNoGit
	}
	return string(out), nil
}

// runsOf lists the recorded runs of a saved workflow, the newest first.
func (s *Server) runsOf(e *LibraryEntry) ([]ExecutionSummary, error) {
	if e == nil {
		return nil, errors.New("this workflow is not saved yet, so it has no runs")
	}
	var runs []ExecutionSummary
	for _, id := range s.listExecutionIDs() {
		if sum := s.summarize(id); sum.WorkflowPath == filepath.Clean(e.Path) {
			runs = append(runs, sum)
		}
	}
	slices.SortFunc(runs, func(a, b ExecutionSummary) int { return strings.Compare(b.StartedAt, a.StartedAt) })
	return runs, nil
}

func (s *Server) pastRuns(e *LibraryEntry) (string, error) {
	runs, err := s.runsOf(e)
	if err != nil {
		return "", err
	}
	if len(runs) == 0 {
		return "(This workflow has not run yet.)", nil
	}
	var out strings.Builder
	for _, r := range runs[:min(len(runs), mostRuns)] {
		fmt.Fprintf(&out, "- %s: %s, version %s, started %s, took %s, cost $%.4f", r.ID, r.State, r.Version, r.StartedAt, time.Duration(r.DurationMs)*time.Millisecond, r.SpentCostUSD)
		if r.StepTest != "" {
			fmt.Fprintf(&out, ", a test of the step %s alone", r.StepTest)
		}
		if r.FailedStep != "" {
			fmt.Fprintf(&out, ", failed at %s: %s", r.FailedStep, r.FailureReason)
		}
		out.WriteString("\n")
	}
	if len(runs) > mostRuns {
		fmt.Fprintf(&out, "(The last %d of %d.)\n", mostRuns, len(runs))
	}
	return out.String(), nil
}

// pastRun says how each step of one run ended and what it returned. The run has
// to be one of this workflow, which also keeps the id from being a path.
func (s *Server) pastRun(e *LibraryEntry, id string) (string, error) {
	runs, err := s.runsOf(e)
	if err != nil {
		return "", err
	}
	i := slices.IndexFunc(runs, func(r ExecutionSummary) bool { return r.ID == id })
	if i < 0 {
		return "", errors.New("this workflow has no run with that id")
	}
	tl, err := replay.NewAuditor(s.log, s.store).Audit(id)
	if err != nil {
		return "", errors.New("the record of this run cannot be read")
	}
	var out strings.Builder
	fmt.Fprintf(&out, "Run %s of version %s: %s.\n", id, runs[i].Version, runs[i].State)
	if step := runs[i].StepTest; step != "" {
		fmt.Fprintf(&out, "It tested the step %s alone, with what the steps before it returned in an earlier run.\n", step)
	}
	for _, name := range slices.Sorted(maps.Keys(tl.Inputs)) {
		fmt.Fprintf(&out, "Input %s: %s\n", name, tl.Inputs[name])
	}
	for _, n := range tl.Workflow.Nodes {
		rec, ran := tl.Nodes[n.ID]
		if !ran {
			fmt.Fprintf(&out, "\n%s: did not run\n", n.ID)
			continue
		}
		fmt.Fprintf(&out, "\n%s: %s\n", n.ID, rec.State)
		if rec.Err != "" {
			fmt.Fprintf(&out, "Error: %s\n", rec.Err)
		}
		switch {
		case len(rec.Content) == 0:
		case !utf8.Valid(rec.Content):
			out.WriteString("Returned something that is not text.\n")
		case len(rec.Content) > mostOutput:
			fmt.Fprintf(&out, "Returned, only the start:\n%s\n", strings.ToValidUTF8(string(rec.Content[:mostOutput]), ""))
		default:
			fmt.Fprintf(&out, "Returned:\n%s\n", rec.Content)
		}
	}
	return out.String(), nil
}
