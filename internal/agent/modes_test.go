package agent

import (
	"regexp"
	"strconv"
	"strings"
	"testing"
)

// xtermModel applies DEC private mode sequences the way xterm.js 6 does
// (InputHandler setModePrivate/resetModePrivate): DECRST of any of 9, 1000,
// 1002, 1003 turns mouse reporting off; DECSET of one picks that protocol;
// DECSET 1006 or 1016 picks an encoding, DECRST of either goes back to the
// default one; 1005 and 1015 are not supported.
type xtermModel struct {
	proto, enc int
	on         map[int]bool
	alt        bool
}

var modeSeqRe = regexp.MustCompile(`\x1b\[\?([0-9;]+)([hl])`)

func (x *xtermModel) apply(s string) {
	if x.on == nil {
		x.on = map[int]bool{25: true}
	}
	for _, m := range modeSeqRe.FindAllStringSubmatch(s, -1) {
		set := m[2] == "h"
		for _, p := range strings.Split(m[1], ";") {
			n, _ := strconv.Atoi(p)
			switch n {
			case 9, 1000, 1002, 1003:
				if set {
					x.proto = n
				} else {
					x.proto = 0
				}
			case 1006, 1016:
				if set {
					x.enc = n
				} else {
					x.enc = 0
				}
			case 47, 1047, 1049:
				x.alt = set
			case 1005, 1015:
			default:
				x.on[n] = set
			}
		}
	}
}

func (x *xtermModel) state(tracked []int) string {
	var b strings.Builder
	b.WriteString("proto=" + strconv.Itoa(x.proto) + " enc=" + strconv.Itoa(x.enc))
	for _, n := range tracked {
		b.WriteString(" " + strconv.Itoa(n) + "=" + strconv.FormatBool(x.on[n]))
	}
	return b.String()
}

// What restore writes must put a fresh xterm in the same state as the whole
// stream did.
func TestModesRestoreMatchesXterm(t *testing.T) {
	others := []int{1, 25, 1004, 2004}
	for _, stream := range []string{
		"\x1b[?1000;1006h", // mouse 1000 only: must stay on
		"\x1b[?1000h\x1b[?1002h\x1b[?1003h\x1b[?1006h", // Claude Code
		"\x1b[?1002h\x1b[?1000l",                       // any DECRST turns mouse off
		"\x1b[?1003h\x1b[?1000h",                       // the last DECSET wins
		"\x1b[?1006h\x1b[?1016h\x1b[?1016l",            // DECRST of either encoding: default
		"\x1b[?1016h",
		"\x1b[?1005h\x1b[?1015h", // unsupported encodings change nothing
		"\x1b[?2004h\x1b[?25l\x1b[?1h\x1b[?1004h",
		"\x1b[?2004h\x1b[?2004l",
		"",
	} {
		var want, got xtermModel
		want.apply(stream)
		var m modes
		m.feed([]byte(stream))
		got.apply(string(m.restore()))
		if w, g := want.state(others), got.state(others); w != g {
			t.Errorf("stream %q: restore %q gives %s, want %s", stream, m.restore(), g, w)
		}
	}
}

func TestModesAltScreen(t *testing.T) {
	var m modes
	m.feed([]byte("\x1b[?1049h"))
	if !m.alt() {
		t.Fatal("alt screen not seen")
	}
	if strings.Contains(string(m.restore()), "1049") {
		t.Errorf("restore %q must not switch screens; Subscribe does that", m.restore())
	}
	m.feed([]byte("\x1b[?1049l"))
	if m.alt() {
		t.Fatal("leaving the alt screen not seen")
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
	m.feed([]byte("\x1b[?2004h\x1b[?25l\x1b[?1000h\x1bc"))
	var x xtermModel
	x.apply(string(m.restore()))
	if x.on[2004] || !x.on[25] || x.proto != 0 {
		t.Fatalf("RIS did not reset modes: restore %q", m.restore())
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
