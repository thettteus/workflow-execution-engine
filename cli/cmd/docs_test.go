package cmd

import (
	"os"
	"regexp"
	"strings"
	"testing"

	"github.com/spf13/cobra"
)

var flagName = regexp.MustCompile(`--[a-z0-9-]+`)

// The UI's Docs view ships docs/cli-reference.md, so every command and flag
// the binary has must be on that page (REQ-UI-29).
func TestCLIReferenceCoversEveryCommandAndFlag(t *testing.T) {
	b, err := os.ReadFile("../../docs/cli-reference.md")
	if err != nil {
		t.Fatal(err)
	}
	doc := string(b)
	var walk func(*cobra.Command)
	walk = func(c *cobra.Command) {
		for _, sub := range c.Commands() {
			if sub.Hidden || sub.Name() == "help" || sub.Name() == "completion" {
				continue
			}
			path := sub.CommandPath()
			if !strings.Contains(doc, path) {
				t.Errorf("docs/cli-reference.md does not mention %q", path)
			}
			// FlagUsages leaves hidden flags out.
			for _, flag := range flagName.FindAllString(sub.LocalFlags().FlagUsages(), -1) {
				if flag != "--help" && !strings.Contains(doc, flag) {
					t.Errorf("docs/cli-reference.md does not document %s %s", path, flag)
				}
			}
			walk(sub)
		}
	}
	walk(newRootCmd())
}
