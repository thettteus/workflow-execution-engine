package registry_test

import (
	"testing"

	"github.com/thettteus/workflow-execution-engine/core/registry"
)

func TestValidVersion(t *testing.T) {
	valid := []string{"0.0.0", "1.0.0", "1.2.3", "10.20.30", "1.0.0-alpha", "1.0.0-alpha.1", "1.0.0+build.5", "1.0.0-rc.1+exp.sha.5114f85"}
	for _, v := range valid {
		if !registry.ValidVersion(v) {
			t.Errorf("ValidVersion(%q) = false, want true", v)
		}
	}
	invalid := []string{"", "1", "1.0", "1.0.0.0", "v1.0.0", "1.0.x", "01.0.0", "1.0.0-", "latest", "1.0.0 "}
	for _, v := range invalid {
		if registry.ValidVersion(v) {
			t.Errorf("ValidVersion(%q) = true, want false", v)
		}
	}
}

func TestParseRef(t *testing.T) {
	id, ver, err := registry.ParseRef("reviewer@1.2.3")
	if err != nil {
		t.Fatalf("ParseRef(reviewer@1.2.3): %v", err)
	}
	if id != "reviewer" || ver != "1.2.3" {
		t.Errorf("ParseRef = (%q, %q), want (reviewer, 1.2.3)", id, ver)
	}

	for _, bad := range []string{"reviewer", "reviewer@", "@1.0.0", "reviewer@latest", "reviewer@1.0"} {
		if _, _, err := registry.ParseRef(bad); err == nil {
			t.Errorf("ParseRef(%q) = nil error, want an error", bad)
		}
	}
}

func TestVersionLess(t *testing.T) {
	ordered := []string{
		"latest", "1.0.0", "1.0.9", "1.0.10", "1.1.0-rc", "1.1.0-rc.2", "1.1.0-rc.10",
		"1.1.0-rc.final", "1.1.0", "1.1.0+build-1", "2.0.0", "999999999999999999999.0.0",
	}
	for i := 1; i < len(ordered); i++ {
		for j := 0; j < i; j++ {
			if !registry.VersionLess(ordered[j], ordered[i]) || registry.VersionLess(ordered[i], ordered[j]) {
				t.Errorf("want %q ordered before %q", ordered[j], ordered[i])
			}
		}
	}
}

func TestVersionBumps(t *testing.T) {
	if got, ok := registry.NextPatch("1.0.999999999999999999999-rc.1+build"); !ok || got != "1.0.1000000000000000000000" {
		t.Errorf("NextPatch = %q, %t; want 1.0.1000000000000000000000", got, ok)
	}
	if got, ok := registry.NextMinor("1.1.4-rc.1+build"); !ok || got != "1.2.0" {
		t.Errorf("NextMinor = %q, %t; want 1.2.0", got, ok)
	}
	if _, ok := registry.NextPatch("latest"); ok {
		t.Error("NextPatch accepted an invalid version")
	}
}
