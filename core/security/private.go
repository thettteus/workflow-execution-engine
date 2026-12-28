package security

import (
	"path"
	"path/filepath"
	"slices"
	"strings"
)

// privateNames are files and folders that hold keys, or WEE's and Git's own
// state, as patterns of path.Match in lower case.
var privateNames = []string{
	".git", ".workflow", ".ssh", ".aws", ".azure", ".gcloud", ".gnupg", ".kube", ".docker",
	".env*", "*.env", ".netrc", "_netrc", ".npmrc", ".yarnrc.yml", ".pypirc", ".pgpass", ".git-credentials", ".htpasswd",
	"*.pem", "*.key", "*.p8", "*.p12", "*.pfx", "*.jks", "*.keystore", "*.kdbx", "*.ppk",
	"id_rsa*", "id_dsa*", "id_ecdsa*", "id_ed25519*",
	"credentials", "credentials.*", "secrets", "secrets.*", "*.tfstate", "*.tfstate.*", "*.tfvars", "service-account*.json",
}

// IsPrivatePath reports whether a relative path names, or is inside, something
// that usually holds secrets. It goes by name: a secret inside an ordinary file
// is not one it can know about.
func IsPrivatePath(rel string) bool {
	return slices.ContainsFunc(strings.Split(strings.ToLower(filepath.ToSlash(rel)), "/"), func(name string) bool {
		return slices.ContainsFunc(privateNames, func(pattern string) bool {
			match, _ := path.Match(pattern, name)
			return match
		})
	})
}

// HideCredentials takes the values of the credentials in env, the ones
// IsCredentialName knows, out of text. A header's value has its scheme before
// the key, so each word of a value is hidden by itself.
func HideCredentials(text string, env []string) string {
	for _, kv := range env {
		name, value, _ := strings.Cut(kv, "=")
		if !IsCredentialName(name) {
			continue
		}
		for _, word := range strings.Fields(value) {
			if len(word) >= 8 { // a shorter one is a common word, such as Bearer
				text = strings.ReplaceAll(text, word, "[hidden]")
			}
		}
	}
	return text
}
