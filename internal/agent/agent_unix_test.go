//go:build unix

package agent

import (
	"bytes"
	"os"
	"regexp"
	"strconv"
	"syscall"
	"testing"
	"time"

	"github.com/KarvinNanda/relaydeck/internal/launch"
)

func TestForcedStopKillsProcessGroup(t *testing.T) {
	m := newMgr(t, nil)
	a, err := m.Start("g", launch.Command{
		Argv: []string{"sh", "-c", `trap "" HUP; sleep 30 & echo CHILD:$!; wait`},
		Env:  os.Environ(), Dir: t.TempDir(),
	})
	if err != nil {
		t.Fatal(err)
	}
	replay, out, cancel := a.Subscribe()
	defer cancel()
	acc := collect(t, replay, out, "CHILD:")
	m2 := regexp.MustCompile(`CHILD:(\d+)`).FindSubmatch(bytes.TrimSpace(acc))
	pid, _ := strconv.Atoi(string(m2[1]))
	a.Stop(200 * time.Millisecond)
	deadline := time.Now().Add(3 * time.Second)
	for time.Now().Before(deadline) {
		if syscall.Kill(pid, 0) != nil {
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
	syscall.Kill(pid, syscall.SIGKILL)
	t.Fatal("grandchild survived a forced Stop")
}

// Outside the alt screen the replay is the raw scrollback, then the modes
// the output set, so a late terminal gets bracketed paste and mouse right.
func TestReplayOutsideAltScreenIsRawPlusModes(t *testing.T) {
	m := newMgr(t, nil)
	a := start(t, m, "a")
	r, o, c := a.Subscribe()
	collect(t, r, o, "READY")
	c()
	a.Inject([]byte("\x1b[?2004h\r"))
	replay, out, c2 := a.Subscribe()
	collect(t, replay, out, "ECHO:")
	c2()
	replay, _, c3 := a.Subscribe()
	defer c3()
	if !bytes.Contains(replay, []byte("READY")) || !bytes.HasSuffix(replay, []byte("\x1b[?2004h")) {
		t.Fatalf("replay = %q, want the scrollback and then the modes ending in ?2004h", replay)
	}
}

// In the alt screen a raw tail cannot rebuild the screen (Claude Code enters
// it once, at start, and then draws only what changed): the replay is a clean
// alt screen in the right modes, and Repaint makes the program redraw by
// moving the PTY one row and back (two SIGWINCHes).
func TestReplayInAltScreenAndRepaint(t *testing.T) {
	m := newMgr(t, nil)
	a := start(t, m, "a")
	replay, out, cancel := a.Subscribe()
	defer cancel()
	acc := collect(t, replay, out, "READY")
	if err := a.Repaint(); err != nil {
		t.Fatal(err)
	}
	time.Sleep(300 * time.Millisecond)
	if got := drain(out); bytes.Contains([]byte(got), []byte("SIZE:")) {
		t.Fatal("Repaint resized outside the alt screen")
	}
	a.Inject([]byte("alt\r"))
	acc = collect(t, acc, out, "ECHO:alt")

	r2, o2, c2 := a.Subscribe()
	defer c2()
	if !bytes.HasPrefix(r2, []byte("\x1b[?1049h\x1b[H\x1b[2J")) || bytes.Contains(r2, []byte("READY")) {
		t.Fatalf("alt replay = %q, want a clean alt screen and no raw scrollback", r2)
	}
	for _, want := range []string{"\x1b[?2004h", "\x1b[?1000h", "\x1b[?1006h"} {
		if !bytes.Contains(r2, []byte(want)) {
			t.Fatalf("alt replay %q lacks %q", r2, want)
		}
	}

	if err := a.Repaint(); err != nil {
		t.Fatal(err)
	}
	got := collect(t, nil, o2, "SIZE:120x40")
	if !bytes.Contains(got, []byte("SIZE:120x39")) {
		t.Fatalf("repaint output %q, want SIZE:120x39 then SIZE:120x40", got)
	}
	if c, r := a.screen.Size(); c != 120 || r != 40 {
		t.Fatalf("screen size %dx%d after Repaint, want 120x40", c, r)
	}
}

// A resize from the browser while Repaint runs must win: Repaint must not put
// the old size back after it.
func TestRepaintDoesNotUndoAConcurrentResize(t *testing.T) {
	m := newMgr(t, nil)
	a := start(t, m, "a")
	replay, out, cancel := a.Subscribe()
	defer cancel()
	acc := collect(t, replay, out, "READY")
	a.Inject([]byte("alt\r"))
	acc = collect(t, acc, out, "ECHO:alt")
	done := make(chan error, 1)
	go func() { done <- a.Repaint() }()
	time.Sleep(20 * time.Millisecond)
	if err := a.Resize(100, 30); err != nil {
		t.Fatal(err)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	got := collect(t, nil, out, "SIZE:100x30")
	time.Sleep(300 * time.Millisecond)
	got = append(got, drain(out)...)
	if i := bytes.LastIndex(got, []byte("SIZE:")); !bytes.HasPrefix(got[i:], []byte("SIZE:100x30")) {
		t.Fatalf("last size in %q is not 100x30", got)
	}
}

func drain(out <-chan []byte) string {
	var b []byte
	for {
		select {
		case p, ok := <-out:
			if !ok {
				return string(b)
			}
			b = append(b, p...)
		default:
			return string(b)
		}
	}
}
