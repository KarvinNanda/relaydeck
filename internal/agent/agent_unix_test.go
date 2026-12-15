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

// Outside the alt screen the replay is the modes the output set, then the
// raw scrollback. The modes go first: the scrollback can end inside an escape
// sequence, and live output continues it; an ESC written after it would cut
// the sequence and its rest would print as text.
func TestReplayOutsideAltScreenIsModesThenRaw(t *testing.T) {
	m := newMgr(t, nil)
	a := start(t, m, "a")
	r, o, c := a.Subscribe()
	collect(t, r, o, "READY")
	c()
	a.Inject([]byte("\x1b[?2004h\r"))
	replay, out, c2 := a.Subscribe()
	collect(t, replay, out, "ECHO:")
	c2()
	a.mu.Lock()
	ring := a.ring.Bytes()
	a.mu.Unlock()
	replay, _, c3 := a.Subscribe()
	defer c3()
	if !bytes.HasSuffix(replay, ring) || !bytes.HasPrefix(replay, []byte("\x1b[?1")) || !bytes.Contains(replay[:len(replay)-len(ring)], []byte("\x1b[?2004h")) {
		t.Fatalf("replay = %q, want the modes (with ?2004h) and then the scrollback %q", replay, ring)
	}
}

// A stopped agent's last screen stays readable: the alt branch needs a live
// program to repaint, so a stopped agent gets the raw scrollback.
func TestReplayOfStoppedAgentInAltScreenIsRaw(t *testing.T) {
	m := newMgr(t, nil)
	a := start(t, m, "a")
	r, o, c := a.Subscribe()
	acc := collect(t, r, o, "READY")
	a.Inject([]byte("alt\r"))
	collect(t, acc, o, "ECHO:alt")
	c()
	a.Inject([]byte("quit\r"))
	select {
	case <-a.Done():
	case <-time.After(5 * time.Second):
		t.Fatal("agent did not exit")
	}
	replay, _, c2 := a.Subscribe()
	defer c2()
	if bytes.HasPrefix(replay, []byte(altReplay)) || !bytes.Contains(replay, []byte("READY")) {
		t.Fatalf("stopped agent replay = %q, want the raw scrollback", replay)
	}
	if err := a.Repaint(); err != nil {
		t.Fatalf("Repaint on a stopped agent: %v", err)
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

// A program that reads the size late (a busy Node event loop) must still see
// the step: Repaint waits for its redraw before it puts the size back.
// With a fixed gap both reads would return the final size and nothing would
// be drawn again.
func TestRepaintWaitsForTheProgramToReadTheStep(t *testing.T) {
	m := newMgr(t, nil)
	a := start(t, m, "a")
	replay, out, cancel := a.Subscribe()
	defer cancel()
	acc := collect(t, replay, out, "READY")
	a.Inject([]byte("alt\r"))
	acc = collect(t, acc, out, "ECHO:alt")
	a.Inject([]byte("slow\r"))
	collect(t, acc, out, "ECHO:slow")
	if err := a.Repaint(); err != nil {
		t.Fatal(err)
	}
	got := collect(t, nil, out, "SIZE:120x40")
	if !bytes.Contains(got, []byte("SIZE:120x39")) {
		t.Fatalf("repaint output %q, want SIZE:120x39 before SIZE:120x40", got)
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
	// A slow program keeps Repaint waiting about 400 ms for the redraw, so
	// the Resize below surely lands while Repaint runs.
	a.Inject([]byte("slow\r"))
	collect(t, acc, out, "ECHO:slow")
	done := make(chan error, 1)
	go func() { done <- a.Repaint() }()
	time.Sleep(100 * time.Millisecond)
	t0 := time.Now()
	if err := a.Resize(100, 30); err != nil {
		t.Fatal(err)
	}
	if waited := time.Since(t0); waited < 150*time.Millisecond {
		t.Fatalf("Resize returned after %v: it did not wait for Repaint, so the test proves nothing", waited)
	}
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	got := collect(t, nil, out, "SIZE:100x30")
	time.Sleep(600 * time.Millisecond) // a late SIGWINCH would show up here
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
