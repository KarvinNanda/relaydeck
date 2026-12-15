package agent

import (
	"bytes"
	"errors"
	"log/slog"
	"os"
	"sync"
	"sync/atomic"
	"time"

	"github.com/KarvinNanda/relaydeck/internal/screen"
	"github.com/aymanbagabas/go-pty"
)

const (
	scrollbackSize = 1 << 20
	subBuffer      = 256
	replyBuffer    = 64
	defaultCols    = 120
	defaultRows    = 40
	// defaultInjectTimeout bounds one Inject. A healthy PTY takes a write at
	// once; only a hung process with a full input buffer blocks.
	defaultInjectTimeout = 2 * time.Second
	// exitConfirmPolls and exitConfirmEvery bound the wait for "/exit" to
	// show in the input box before Stop sends Enter (2 s; usually a few ms).
	exitConfirmPolls = 80
	exitConfirmEvery = 25 * time.Millisecond
)

// Agent is one running process inside a PTY.
type Agent struct {
	id  string
	dir string
	log *slog.Logger

	pty pty.Pty
	// ptyResize resizes the PTY. It is a field so a test can see the order of
	// the two resizes in Resize without replacing a.pty under the reader.
	ptyResize func(cols, rows int) error
	cmd       *pty.Cmd
	screen    *screen.Screen
	ring      *ring
	modes     modes // terminal modes in the output; guarded by mu, like ring

	// sizeMu orders Resize and Repaint, so a Repaint never puts back a size
	// that a Resize replaced while it ran.
	sizeMu sync.Mutex
	// redrawn, when set, is closed by publish at the next full clear
	// (ESC [ 2 J) in the output; Repaint waits on it. Guarded by mu.
	redrawn chan struct{}

	onUserEnter func(id string)
	emit        func(Event)
	reply       *replyWriter

	mu       sync.Mutex
	status   Status
	subs     map[*subscriber]struct{}
	exitCode int
	stopped  bool

	// injectTimeout bounds one Inject. Zero means defaultInjectTimeout.
	injectTimeout time.Duration
	injectMu      sync.Mutex // one injected write at a time, in order

	// touched is set by every user input through Write that is not only
	// neutral terminal chatter, and cleared by ResetTyped (a prompt was
	// submitted) or ClearTypedIf (empty box, user quiet). See UserTyped.
	typedMu   sync.Mutex
	touched   bool
	lastInput time.Time
	lastEnter time.Time // when the last Enter (CR) in user input was written

	replyCh   chan []byte
	done      chan struct{} // closed when the process is gone and output is drained
	readDone  chan struct{}
	closeOnce sync.Once
}

type subscriber struct {
	ch     chan []byte
	closed bool
}

// ID returns the agent id.
func (a *Agent) ID() string { return a.id }

// Status returns the current status.
func (a *Agent) Status() Status {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.status
}

// Done is closed once the process has exited and its output is drained.
func (a *Agent) Done() <-chan struct{} { return a.done }

// ExitCode returns the exit code. It is only meaningful after Done is closed.
func (a *Agent) ExitCode() int {
	a.mu.Lock()
	defer a.mu.Unlock()
	return a.exitCode
}

// replyWriter forwards emulator query replies to the PTY, but only while no
// browser is attached (an attached xterm.js answers the same queries). It
// never blocks: the Screen drain goroutine calls it. waitLoop closes the
// Screen once the process is gone, which ends that goroutine. Until then the
// goroutine holds this writer, so the Agent is held through an atomic pointer
// that waitLoop clears; then a removed Agent can be freed.
type replyWriter struct{ a atomic.Pointer[Agent] }

func (w *replyWriter) Write(p []byte) (int, error) {
	a := w.a.Load()
	if a == nil {
		return len(p), nil
	}
	a.mu.Lock()
	attached := len(a.subs) > 0
	a.mu.Unlock()
	if !attached {
		select {
		case a.replyCh <- append([]byte(nil), p...):
		default:
		}
	}
	return len(p), nil
}

func (a *Agent) replyLoop() {
	for {
		select {
		case p := <-a.replyCh:
			a.pty.Write(p)
		case <-a.done:
			return
		}
	}
}

// readLoopGap, when set (tests only), runs between the two steps of
// readLoop, to stand in for a busy machine that runs the second one late.
var readLoopGap func()

func (a *Agent) readLoop() {
	defer close(a.readDone)
	buf := make([]byte, 32*1024)
	for {
		n, err := a.pty.Read(buf)
		if n > 0 {
			chunk := append([]byte(nil), buf[:n]...)
			// The screen first: whoever has seen these bytes (a subscriber,
			// Stop waiting for its /exit echo) must find them on the screen
			// too, even when the machine is busy (#108).
			a.screen.Write(chunk)
			if readLoopGap != nil {
				readLoopGap()
			}
			a.publish(chunk)
		}
		if err != nil {
			return
		}
	}
}

// publish stores the chunk in the scrollback and sends it to subscribers under
// one lock, so a new subscriber's replay and live output never overlap or
// leave a gap.
func (a *Agent) publish(chunk []byte) {
	a.mu.Lock()
	defer a.mu.Unlock()
	a.ring.Write(chunk)
	a.modes.feed(chunk)
	if a.redrawn != nil && bytes.Contains(chunk, fullClear) {
		close(a.redrawn)
		a.redrawn = nil
	}
	for s := range a.subs {
		select {
		case s.ch <- chunk:
		default:
			// Slow subscriber: drop it. The UI reconnects and gets the replay.
			a.dropLocked(s)
		}
	}
}

func (a *Agent) dropLocked(s *subscriber) {
	if s.closed {
		return
	}
	s.closed = true
	close(s.ch)
	delete(a.subs, s)
}

// waitLoop waits for the process, drains output, then reports "stopped".
func (a *Agent) waitLoop() {
	a.cmd.Wait()
	code := -1
	if ps := a.cmd.ProcessState; ps != nil {
		code = ps.ExitCode()
	}
	// Let the reader drain what is already buffered, then close the PTY to
	// unblock it if the slave side is still held open.
	select {
	case <-a.readDone:
	case <-time.After(200 * time.Millisecond):
	}
	a.pty.Close()
	<-a.readDone
	a.screen.Close() // the reader is done, so nothing writes to the screen now

	a.mu.Lock()
	a.exitCode = code
	a.status = StatusStopped
	a.stopped = true
	for s := range a.subs {
		a.dropLocked(s)
	}
	// Emit under a.mu, before done closes: SetStatus does the same, so no
	// status event for this agent can follow "stopped", and a restart (which
	// needs done closed) cannot be overtaken by this event.
	a.emit(Event{AgentID: a.id, Status: StatusStopped, ExitCode: &code})
	close(a.done)
	a.reply.a.Store(nil) // no replies after exit; lets a removed Agent be freed
	a.mu.Unlock()
	a.log.Info("agent stopped", "agent_id", a.id, "exit_code", code)
}

// ErrInjectTimeout is returned when the PTY did not accept an injected write
// in time (a hung process with a full input buffer).
var ErrInjectTimeout = errors.New("agent: write to the PTY timed out")

// ErrStopped is returned when writing to an agent whose process is gone.
var ErrStopped = errors.New("agent: process has stopped")

func (a *Agent) isStopped() bool {
	select {
	case <-a.done:
		return true
	default:
		return false
	}
}

// enters counts the Enter presses in one write and gives the index of the
// last one, or -1. A CR right after ESC is Meta+Enter, which Claude Code reads
// as a newline in the input box (the panel sends it for Shift+Enter and
// Ctrl+Enter), so it is typing, not Enter. Nothing is read across writes: the
// panel sends ESC CR in one write.
func enters(p []byte) (n, last int) {
	last = -1
	for i, b := range p {
		if b == '\r' && (i == 0 || p[i-1] != 0x1b) {
			n++
			last = i
		}
	}
	return n, last
}

// Write sends user keystrokes to the PTY. Each Enter (see enters) fires the
// OnUserEnter callback. It also records whether typed text is waiting for
// Enter (see UserTyped).
func (a *Agent) Write(p []byte) error {
	if a.isStopped() {
		return ErrStopped
	}
	// The flag goes up before the bytes reach the PTY: the echo can come
	// back to the screen before this function returns, and the delivery loop
	// must not see that text as something the user never touched. Write only
	// ever sets the flag, so concurrent writers cannot lose an update.
	n, last := enters(p)
	if !neutralOnly(p) {
		a.typedMu.Lock()
		now := time.Now()
		a.touched = true
		a.lastInput = now
		if i := last; i >= 0 {
			a.lastEnter = now
			if i < len(p)-1 {
				// Bytes follow the Enter in this write: they are newer.
				a.lastEnter = now.Add(-time.Nanosecond)
			}
		}
		a.typedMu.Unlock()
	}
	if _, err := a.pty.Write(p); err != nil {
		return err
	}
	if a.onUserEnter != nil {
		for i := n; i > 0; i-- {
			a.onUserEnter(a.id)
		}
	}
	return nil
}

// Inject sends daemon input (the nudge) to the PTY. It never fires
// OnUserEnter.
//
// The write runs in its own goroutine and Inject gives up after the inject
// timeout with ErrInjectTimeout, because a hung process with a full input
// buffer blocks a PTY write for good, and the delivery loop calls Inject
// under its lock. Writes are ordered by injectMu. A write that is still
// queued when its Inject gave up is dropped, so a late nudge is never typed
// after the caller moved on. The one write already blocked in the PTY ends
// when the PTY closes (waitLoop closes it once the process is gone).
func (a *Agent) Inject(p []byte) error {
	if a.isStopped() {
		return ErrStopped
	}
	var abandoned atomic.Bool
	res := make(chan error, 1)
	go func() {
		a.injectMu.Lock()
		defer a.injectMu.Unlock()
		if abandoned.Load() {
			res <- ErrInjectTimeout
			return
		}
		_, err := a.pty.Write(p)
		res <- err
	}()
	timeout := a.injectTimeout
	if timeout <= 0 {
		timeout = defaultInjectTimeout
	}
	timer := time.NewTimer(timeout)
	defer timer.Stop()
	select {
	case err := <-res:
		return err
	case <-timer.C:
		abandoned.Store(true)
		return ErrInjectTimeout
	}
}

// ScreenState returns the current reading of the terminal screen.
func (a *Agent) ScreenState() screen.State { return a.screen.State() }

// HasDraft reports whether the input box shows text. That text may be a
// prompt suggestion the user never typed: use UserTyped to tell.
func (a *Agent) HasDraft() bool {
	st := a.screen.State()
	return st.InputVisible && !st.InputEmpty
}

// UserTyped reports whether the user touched the input through Write since
// the flag was last cleared. Claude Code draws a prompt suggestion in the empty
// box as plain text, so the screen alone cannot tell a draft from a
// suggestion. Any key counts (text, paste, Enter, Esc, arrows, Ctrl and Alt
// keys), because Claude Code can put text in the box itself after a key (history
// recall, an image paste, a slash menu). Only focus, mouse and terminal query
// replies do not count. Enter does not clear it. Inject never changes it.
func (a *Agent) UserTyped() bool {
	a.typedMu.Lock()
	defer a.typedMu.Unlock()
	return a.touched
}

// LastInput returns when the user last touched the input through Write (the
// zero time if never).
func (a *Agent) LastInput() time.Time {
	_, last := a.TypedState()
	return last
}

// TypedState returns the flag and the last input time in one locked reading.
func (a *Agent) TypedState() (bool, time.Time) {
	a.typedMu.Lock()
	defer a.typedMu.Unlock()
	return a.touched, a.lastInput
}

// ResetTyped clears the flag when the agent's own UserPromptSubmit hook fires:
// a prompt was really submitted. It clears only if nothing was typed after the
// last Enter. A prompt queued while the agent was busy is submitted later, and
// a draft the user typed in between must stay a draft.
func (a *Agent) ResetTyped() {
	a.typedMu.Lock()
	if !a.lastInput.After(a.lastEnter) {
		a.touched = false
	}
	a.typedMu.Unlock()
}

// ClearTypedIf clears the flag only if the last input is still the one the
// caller saw, so input that arrived after its reading is never wiped. It
// reports whether it cleared.
func (a *Agent) ClearTypedIf(last time.Time) bool {
	a.typedMu.Lock()
	defer a.typedMu.Unlock()
	if !a.lastInput.Equal(last) {
		return false
	}
	a.touched = false
	return true
}

// Resize resizes the PTY and the screen emulator.
func (a *Agent) Resize(cols, rows uint16) error {
	a.sizeMu.Lock()
	defer a.sizeMu.Unlock()
	// The screen goes first: the PTY resize sends SIGWINCH, Claude Code
	// redraws at once, and that output must land on the new size.
	a.screen.Resize(int(cols), int(rows))
	return a.ptyResize(int(cols), int(rows))
}

// repaintWait is the longest Repaint keeps the PTY one row smaller while it
// waits for the program's redraw. The program must read the first size before
// the second change: Claude Code (like Node) compares the size it reads on
// SIGWINCH with the last one and does nothing when they match, so two quick
// changes cancel out. Node reads the size only when its event loop gets to
// the signal, which a big render can delay, so a fixed gap is not enough.
const repaintWait = time.Second

// fullClear is how Claude Code starts its redraw after a resize.
var fullClear = []byte("\x1b[2J")

// Repaint makes a full-screen program draw its whole screen again. A
// terminal that attaches while the program is in the alt screen gets a clean
// alt screen as its replay (see Subscribe), then this. The PTY goes one row
// smaller, and back once the program has cleared the screen for that size
// (or after repaintWait), so the program gets SIGWINCH twice and reads two
// different sizes; Claude Code answers each resize with a clear and a full
// redraw. The screen emulator keeps the real size. Outside the alt screen it
// does nothing: the raw replay is shown there.
func (a *Agent) Repaint() error {
	a.mu.Lock()
	alt, stopped := a.modes.alt(), a.stopped
	a.mu.Unlock()
	if !alt || stopped {
		return nil
	}
	a.sizeMu.Lock()
	defer a.sizeMu.Unlock()
	cols, rows := a.screen.Size()
	tmp := rows - 1
	if tmp < 1 {
		tmp = rows + 1
	}
	redrawn := make(chan struct{})
	a.mu.Lock()
	a.redrawn = redrawn
	a.mu.Unlock()
	if err := a.ptyResize(cols, tmp); err != nil {
		return a.stoppedOr(err)
	}
	select {
	case <-redrawn:
	case <-time.After(repaintWait):
		a.mu.Lock()
		if a.redrawn == redrawn {
			a.redrawn = nil
		}
		a.mu.Unlock()
	}
	return a.stoppedOr(a.ptyResize(cols, rows))
}

// stoppedOr returns ErrStopped instead of err when the agent stopped, so a
// PTY closed under a running call does not read as a failure.
func (a *Agent) stoppedOr(err error) error {
	if err != nil && a.isStopped() {
		return ErrStopped
	}
	return err
}

// altReplay starts a terminal in a clean alt screen, cursor at the top.
const altReplay = "\x1b[?1049h\x1b[H\x1b[2J"

// Subscribe returns the replay for a new terminal and a channel with later
// output. The channel is closed when the agent stops, when cancel is called,
// or when the subscriber is too slow.
//
// Outside the alt screen, and for a stopped agent, the replay is the terminal
// modes the output set, then the scrollback. In the alt screen it is a clean
// alt screen in those modes, with no scrollback: Claude Code enters the alt screen once, at start,
// and then draws only what changed, so a tail of its output rebuilds a broken
// screen (rows missing or left over, modes lost). The caller then calls
// Repaint, and the program draws the real screen.
func (a *Agent) Subscribe() (replay []byte, out <-chan []byte, cancel func()) {
	s := &subscriber{ch: make(chan []byte, subBuffer)}
	a.mu.Lock()
	if a.modes.alt() && !a.stopped {
		// A clean alt screen; Repaint makes the program draw it all.
		replay = append([]byte(altReplay), a.modes.restore()...)
	} else {
		// The modes go before the scrollback: the scrollback can end
		// inside an escape sequence that live output continues, and an
		// ESC after it would cut that sequence. Any mode the scrollback
		// itself sets still ends at its final value. A stopped agent
		// cannot repaint, so it keeps its raw last screen.
		replay = append(a.modes.restore(), a.ring.Bytes()...)
	}
	if a.stopped {
		s.closed = true
		close(s.ch)
	} else {
		a.subs[s] = struct{}{}
	}
	a.mu.Unlock()
	return replay, s.ch, func() {
		a.mu.Lock()
		a.dropLocked(s)
		a.mu.Unlock()
	}
}

// Stop asks the agent to exit with /exit, then kills it after grace. It
// returns once the process is gone.
func (a *Agent) Stop(grace time.Duration) error {
	if a.isStopped() {
		return nil
	}
	// The writes can block (full input buffer), so they must not delay the
	// grace timer. Once the process is killed, waitLoop closes the PTY, which
	// releases a blocked write.
	go func() {
		if a.Inject([]byte("/exit")) != nil {
			return
		}
		// The screen was read a few ms before this point. A dialog that
		// opened in the gap would take the Enter as a choice, so the box
		// must show exactly "/exit" before Enter. Otherwise kill.
		if !a.exitTyped() {
			a.log.Warn("agent: /exit not shown in the input box, killing instead of typing Enter", "agent_id", a.id)
			a.Kill()
			return
		}
		a.Inject([]byte("\r"))
	}()
	select {
	case <-a.done:
		return nil
	case <-time.After(grace):
	}
	return a.Kill()
}

// exitTyped polls until the input box shows exactly "/exit". It gives up
// early when the trust dialog is on screen.
func (a *Agent) exitTyped() bool {
	for i := 0; i < exitConfirmPolls; i++ {
		st := a.screen.State()
		if st.Trust {
			return false
		}
		if st.InputVisible && st.Draft == "/exit" {
			return true
		}
		time.Sleep(exitConfirmEvery)
	}
	return false
}

// Kill ends the process tree at once without typing anything, and returns
// once the process is gone. Use it when /exit could join a draft.
func (a *Agent) Kill() error {
	if a.isStopped() {
		return nil
	}
	var err error
	if p := a.cmd.Process; p != nil {
		if err = killTree(p); errors.Is(err, os.ErrProcessDone) {
			err = nil
		}
	}
	<-a.done
	return err
}
