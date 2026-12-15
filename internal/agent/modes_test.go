package agent

import (
	"strings"
	"testing"
)

func TestModesTrackDECPrivateModes(t *testing.T) {
	var m modes
	m.feed([]byte("\x1b[?1049h\x1b[?1000;1006h\x1b[?2004h\x1b[?25l"))
	if !m.alt() {
		t.Fatal("alt screen not seen")
	}
	got := string(m.restore())
	for _, want := range []string{"\x1b[?1000h", "\x1b[?1006h", "\x1b[?2004h", "\x1b[?25l", "\x1b[?1002l", "\x1b[?1004l", "\x1b[?1l"} {
		if !strings.Contains(got, want) {
			t.Errorf("restore %q lacks %q", got, want)
		}
	}
	if strings.Contains(got, "1049") {
		t.Errorf("restore %q must not switch screens; Subscribe does that", got)
	}
	m.feed([]byte("\x1b[?1049l\x1b[?1000l"))
	if m.alt() || strings.Contains(string(m.restore()), "\x1b[?1000h") {
		t.Fatalf("reset not seen: alt=%v %q", m.alt(), m.restore())
	}
}

// A PTY read can end anywhere, also inside a sequence.
func TestModesSequenceSplitAcrossWrites(t *testing.T) {
	seq := "x\x1b[?1049h\x1b[?2004hy"
	for i := 1; i < len(seq); i++ {
		var m modes
		m.feed([]byte(seq[:i]))
		m.feed([]byte(seq[i:]))
		if !m.alt() || !strings.Contains(string(m.restore()), "\x1b[?2004h") {
			t.Fatalf("split at %d: alt=%v restore=%q", i, m.alt(), m.restore())
		}
	}
}

func TestModesAltScreenVariantsAndReset(t *testing.T) {
	for _, on := range []string{"\x1b[?47h", "\x1b[?1047h", "\x1b[?1049h"} {
		var m modes
		m.feed([]byte(on))
		if !m.alt() {
			t.Fatalf("%q: alt not seen", on)
		}
		m.feed([]byte("\x1bc")) // RIS: full reset
		if m.alt() {
			t.Fatalf("%q: RIS did not leave the alt screen", on)
		}
	}
	var m modes
	m.feed([]byte("\x1b[?2004h\x1b[?25l\x1bc"))
	if got := string(m.restore()); !strings.Contains(got, "\x1b[?2004l") || !strings.Contains(got, "\x1b[?25h") {
		t.Fatalf("RIS did not reset modes: %q", got)
	}
}

// Other sequences, other CSI finals and untracked modes change nothing, and
// junk never grows the carry without bound.
func TestModesIgnoresOtherSequences(t *testing.T) {
	var m modes
	m.feed([]byte("\x1b[2J\x1b[?2026h\x1b[?2026l\x1b[>5u\x1b[<u\x1b[?u\x1b[?1049$p"))
	if m.alt() {
		t.Fatal("alt set by an unrelated sequence")
	}
	m.feed([]byte("\x1b[?" + strings.Repeat("1", 10000)))
	if len(m.carry) > maxModeCarry {
		t.Fatalf("carry grew to %d", len(m.carry))
	}
	m.feed([]byte("h\x1b[?2004h"))
	if !strings.Contains(string(m.restore()), "\x1b[?2004h") {
		t.Fatal("tracking did not recover after an overlong sequence")
	}
}
