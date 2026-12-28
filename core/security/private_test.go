package security

import "testing"

func TestPrivatePaths(t *testing.T) {
	for _, p := range []string{".env", ".ENV", "app/.env.local", "prod.env", ".git/config", "a/.git/hooks/x", ".workflow/settings.json", "certs/server.PEM", "id_rsa", ".ssh/known_hosts", "infra/terraform.tfstate.backup", "config/secrets.yaml", "secrets/db", ".npmrc"} {
		if !IsPrivatePath(p) {
			t.Errorf("%s must be private", p)
		}
	}
	for _, p := range []string{".", "README.md", ".github/workflows/go.yml", ".gitignore", "core/security/env.go", "environment.md", "keyboard.ts", "docs/secret-names.md"} {
		if IsPrivatePath(p) {
			t.Errorf("%s must not be private", p)
		}
	}
}

func TestHideCredentials(t *testing.T) {
	env := []string{"GITHUB_AUTH_HEADER=Bearer ghp_abcdef123", "OPENAI_API_KEY=sk-1234567890", "HOME=/Users/somebody", "SHORT_KEY=abc"}
	got := HideCredentials("Bearer ghp_abcdef123, sk-1234567890, /Users/somebody, abc", env)
	if want := "Bearer [hidden], [hidden], /Users/somebody, abc"; got != want {
		t.Fatalf("got %q, want %q", got, want)
	}
}
