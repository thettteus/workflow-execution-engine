package security

import (
	"regexp"
	"slices"
	"strings"
)

var credentialName = regexp.MustCompile(`^[A-Z][A-Z0-9_]*_(KEY|TOKEN|AUTH_HEADER|SECRET|PASSWORD)$`)

// IsCredentialName reports whether name is shaped like a credential's variable.
func IsCredentialName(name string) bool { return credentialName.MatchString(name) }

// CommandEnv is env, what a command a workflow runs would get, without the
// credentials: only the ones allow names stay (REQ-TOOL-10). The keys saved in
// Settings live in this process's environment too. Pass the command's own
// Environ, which knows its folder (PWD).
func CommandEnv(env, allow []string) []string {
	return slices.DeleteFunc(env, func(kv string) bool {
		name, _, _ := strings.Cut(kv, "=")
		return IsCredentialName(name) && !slices.Contains(allow, name)
	})
}
