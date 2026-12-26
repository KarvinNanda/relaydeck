package launch

import "testing"

func TestKnowsInterrupt(t *testing.T) {
	for v, want := range map[string]bool{
		"2.1.335 (Claude Code)":   true,
		"2.1.358 (Claude Code)\n": true,
		"2.2.0 (Claude Code)":     true,
		"3.0.0":                   true,
		"2.1.334 (Claude Code)":   false,
		"2.0.999 (Claude Code)":   false,
		"1.9.400":                 false,
		"":                        false,
		"some error text":         false,
		"2.1":                     false,
	} {
		if got := KnowsInterrupt(v); got != want {
			t.Errorf("KnowsInterrupt(%q) = %v, want %v", v, got, want)
		}
	}
}
