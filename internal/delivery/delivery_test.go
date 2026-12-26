package delivery

import (
	"context"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/KarvinNanda/relaydeck/internal/agent"
	"github.com/KarvinNanda/relaydeck/internal/notify"
	"github.com/KarvinNanda/relaydeck/internal/screen"
)

type dir map[string][]string

func (d dir) Folders(ws string) []string { return d[ws] }

type fakeAgents struct {
	mu          sync.Mutex
	running     bool
	status      agent.Status
	scr         screen.State
	pasted      bool
	pastedText  string // what the last paste put in the box
	typed       bool   // the user touched the input since the flag was cleared
	lastInput   time.Time
	clears      int
	typeOnPaste bool           // the user types while the paste is being injected
	scrSeq      []screen.State // consumed first, one per Screen call
	external    bool
	externalErr error
	runningExt  bool // a claude outside relaydeck is open on the running agent's folder
	startErr    error
	injectErr   error
	starts      int
	extCalls    int
	injected    [][]byte
}

func (f *fakeAgents) Running(ws, folder string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.running
}
func (f *fakeAgents) Status(ws, folder string) agent.Status {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.status
}
func (f *fakeAgents) Screen(ws, folder string) screen.State {
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.scrSeq) > 0 {
		s := f.scrSeq[0]
		f.scrSeq = f.scrSeq[1:]
		return s
	}
	if f.pasted {
		s := f.scr
		s.InputEmpty = false // the box holds the paste until Enter
		s.Draft = f.pastedText
		return s
	}
	return f.scr
}
func (f *fakeAgents) UserTyped(ws, folder string) (bool, time.Time) {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.typed, f.lastInput
}
func (f *fakeAgents) ClearTyped(ws, folder string, last time.Time) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.lastInput.Equal(last) {
		f.typed = false
		f.clears++
	}
}
func (f *fakeAgents) Start(ws, folder string) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.starts++
	return f.startErr
}
func (f *fakeAgents) ExternalOpen(ws, folder string) (bool, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.extCalls++
	return f.external, f.externalErr
}
func (f *fakeAgents) RunningExternal(ws, folder string) bool {
	f.mu.Lock()
	defer f.mu.Unlock()
	return f.runningExt
}
func (f *fakeAgents) Inject(ws, folder string, p []byte) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.injectErr != nil {
		return f.injectErr
	}
	if string(p) == "\x15" { // Ctrl-U clears the box
		f.pasted = false
		f.scr.InputEmpty = true
		f.scr.Draft = ""
	} else {
		f.pasted = string(p) != "\r"
		f.pastedText = strings.TrimSuffix(strings.TrimPrefix(string(p), "\x1b[200~"), "\x1b[201~")
		if f.typeOnPaste && string(p) != "\r" {
			f.typed = true
			f.lastInput = time.Now()
		}
	}
	f.injected = append(f.injected, append([]byte(nil), p...))
	return nil
}

func (f *fakeAgents) set(fn func(f *fakeAgents)) { f.mu.Lock(); defer f.mu.Unlock(); fn(f) }
func (f *fakeAgents) nInjected() int             { f.mu.Lock(); defer f.mu.Unlock(); return len(f.injected) }

// nudge1 is the nudge text for one unread message.
const nudge1 = "[relaydeck] 1 new message. Call read_messages."

var readyScreen = screen.State{InputVisible: true, InputEmpty: true}

type clock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *clock) now() time.Time { c.mu.Lock(); defer c.mu.Unlock(); return c.t }
func (c *clock) add(d time.Duration) {
	c.mu.Lock()
	c.t = c.t.Add(d)
	c.mu.Unlock()
}

type rig struct {
	r  *notify.Router
	fa *fakeAgents
	d  *Deliverer
	c  *clock
}

func newRig() *rig {
	n := 0
	c := &clock{t: time.Date(2026, 11, 17, 10, 0, 0, 0, time.UTC)}
	r := notify.NewRouter(dir{"ws": {"be", "fe"}}, c.now, func() string { n++; return fmt.Sprintf("m%d", n) })
	fa := &fakeAgents{running: true, status: agent.StatusIdle, scr: readyScreen}
	d, err := New(r, fa, 0, c.now, func() []Target { return []Target{{"ws", "fe"}} })
	if err != nil {
		panic(err)
	}
	d.log = slog.New(slog.NewTextHandler(io.Discard, nil))
	d.sleep = func(time.Duration) {}
	return &rig{r, fa, d, c}
}

func (g *rig) send(t *testing.T, body string) notify.Message {
	t.Helper()
	m, err := g.r.Send("ws", "be", "fe", body)
	if err != nil {
		t.Fatal(err)
	}
	return m
}

func (g *rig) state(id string) notify.State {
	for _, m := range g.r.Timeline("ws") {
		if m.ID == id {
			return m.State
		}
	}
	return ""
}

func (g *rig) tick() { g.d.Tick(context.Background()) }

// with builds a second Deliverer on the same router and clock with other Agents.
func (g *rig) with(a Agents) *Deliverer {
	d, err := New(g.r, a, 0, g.c.now, func() []Target { return []Target{{"ws", "fe"}} })
	if err != nil {
		panic(err)
	}
	d.log = slog.New(slog.NewTextHandler(io.Discard, nil))
	d.sleep = func(time.Duration) {}
	return d
}

// confirm plays the hook UserPromptSubmit (busy first, like hooks.go), lets
// the loop see it, then plays Stop (idle).
func (g *rig) confirm() {
	g.fa.set(func(f *fakeAgents) { f.status = agent.StatusBusy })
	g.d.PromptSubmitted("ws", "fe")
	g.tick()
	g.fa.set(func(f *fakeAgents) { f.status = agent.StatusIdle })
}

func TestIdleTargetGetsOneNudge(t *testing.T) {
	g := newRig()
	m := g.send(t, "secret body")
	g.tick()
	want := "\x1b[200~" + notify.Nudge([]notify.Message{m}) + "\x1b[201~"
	if g.fa.nInjected() != 2 || string(g.fa.injected[0]) != want || string(g.fa.injected[1]) != "\r" {
		t.Fatalf("injected %q", g.fa.injected)
	}
	if got := g.state(m.ID); got != notify.StateNudged {
		t.Fatalf("state %s", got)
	}
	if strings.Contains(string(g.fa.injected[0]), "secret body") {
		t.Fatal("body typed")
	}
}

func TestBusyTargetWaits(t *testing.T) {
	for _, s := range []agent.Status{agent.StatusBusy, agent.StatusAttention, agent.StatusStarting} {
		g := newRig()
		m := g.send(t, "x")
		g.fa.set(func(f *fakeAgents) { f.status = s })
		g.tick()
		if g.fa.nInjected() != 0 || g.state(m.ID) != notify.StateQueued {
			t.Fatalf("%s: injected or moved", s)
		}
	}
}

func TestStoppedTargetIsStarted(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.fa.set(func(f *fakeAgents) { f.running = false })
	g.tick()
	if g.fa.starts != 1 || g.fa.nInjected() != 0 || g.state(m.ID) != notify.StateQueued {
		t.Fatalf("starts %d", g.fa.starts)
	}
}

func TestExternalSessionHolds(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.fa.set(func(f *fakeAgents) { f.running = false; f.external = true })
	g.tick()
	if g.fa.starts != 0 || g.state(m.ID) != notify.StateHeldExternal {
		t.Fatalf("starts %d state %s", g.fa.starts, g.state(m.ID))
	}
}

func TestExternalOpenErrorHolds(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.fa.set(func(f *fakeAgents) { f.running = false; f.externalErr = errors.New("ps failed") })
	g.tick()
	if g.fa.starts != 0 || g.state(m.ID) != notify.StateHeldExternal {
		t.Fatalf("starts %d state %s", g.fa.starts, g.state(m.ID))
	}
}

func TestHeldExternalReleasedWhenClosed(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.fa.set(func(f *fakeAgents) { f.running = false; f.external = true })
	g.tick()
	g.fa.set(func(f *fakeAgents) { f.external = false })
	g.c.add(externalTTL) // a held answer is reused until its TTL ends
	g.tick()
	if g.fa.starts != 1 || g.state(m.ID) != notify.StateQueued {
		t.Fatalf("starts %d state %s", g.fa.starts, g.state(m.ID))
	}
}

func TestStartBackoff(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.fa.set(func(f *fakeAgents) { f.running = false; f.startErr = errors.New("boom") })
	g.tick()
	g.c.add(5 * time.Second)
	g.tick()
	if g.fa.starts != 1 {
		t.Fatalf("starts %d, want 1 inside backoff", g.fa.starts)
	}
	g.c.add(6 * time.Second)
	g.tick()
	if g.fa.starts != 2 || g.state(m.ID) != notify.StateQueued {
		t.Fatalf("starts %d state %s", g.fa.starts, g.state(m.ID))
	}
}

func TestDraftHolds(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.fa.set(func(f *fakeAgents) { f.scr = screen.State{InputVisible: true, InputEmpty: false}; f.typed = true })
	g.tick()
	if g.fa.nInjected() != 0 || g.state(m.ID) != notify.StateHeldDraft {
		t.Fatalf("state %s", g.state(m.ID))
	}
	g.fa.set(func(f *fakeAgents) { f.scr = readyScreen })
	g.tick()
	if g.fa.nInjected() != 2 || g.state(m.ID) != notify.StateNudged {
		t.Fatalf("state %s", g.state(m.ID))
	}
}

func TestOverlayWaits(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.fa.set(func(f *fakeAgents) { f.scr = screen.State{InputVisible: false} })
	g.tick()
	if g.fa.nInjected() != 0 || g.state(m.ID) != notify.StateQueued {
		t.Fatal("must wait")
	}
}

func TestTrustDialogWaits(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.fa.set(func(f *fakeAgents) { f.scr = screen.State{InputVisible: true, InputEmpty: true, Trust: true} })
	g.tick()
	if g.fa.nInjected() != 0 || g.state(m.ID) != notify.StateQueued {
		t.Fatal("must wait")
	}
}

func TestSwallowedNudgeRequeued(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.tick()
	g.c.add(2 * time.Second)
	g.tick()
	if g.state(m.ID) != notify.StateNudged {
		t.Fatal("too early")
	}
	g.c.add(2 * time.Second)
	g.tick()
	if g.state(m.ID) != notify.StateNudged || g.fa.nInjected() != 4 {
		// requeued and nudged again in the same tick, status never left idle
		t.Fatalf("state %s injected %d", g.state(m.ID), g.fa.nInjected())
	}
	if g.fa.nInjected() != 4 || g.state(m.ID) != notify.StateNudged {
		t.Fatalf("injected %d state %s", g.fa.nInjected(), g.state(m.ID))
	}
}

func TestPromptSubmittedKeepsNudged(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.tick()
	// The hook handler sets busy before PromptSubmitted, as hooks.go does.
	g.fa.set(func(f *fakeAgents) { f.status = agent.StatusBusy })
	g.d.PromptSubmitted("ws", "fe")
	g.c.add(10 * time.Second)
	g.tick()
	if g.state(m.ID) != notify.StateNudged || g.fa.nInjected() != 2 {
		t.Fatalf("state %s injected %d", g.state(m.ID), g.fa.nInjected())
	}
}

func TestDeliverNowSkipsDraftOnce(t *testing.T) {
	g := newRig()
	g.send(t, "x")
	g.fa.set(func(f *fakeAgents) { f.scr = screen.State{InputVisible: true, InputEmpty: false}; f.typed = true })
	g.tick()
	g.d.DeliverNow("ws", "fe")
	g.tick()
	if g.fa.nInjected() != 2 {
		t.Fatalf("injected %d", g.fa.nInjected())
	}
	// Second message, draft still there: held again (the ask was used up).
	m2 := g.send(t, "y")
	g.d.PromptSubmitted("ws", "fe")
	g.fa.set(func(f *fakeAgents) { f.status = agent.StatusIdle })
	g.tick()
	if g.fa.nInjected() != 2 || g.state(m2.ID) != notify.StateHeldDraft {
		t.Fatalf("injected %d state %s", g.fa.nInjected(), g.state(m2.ID))
	}
}

func TestAwaitingApprovalNotDelivered(t *testing.T) {
	g := newRig()
	// Build a chain be->fe, fe->be, be->fe: the third message reaches the hop limit.
	g.send(t, "a")
	g.r.Read("ws", "fe")
	if _, err := g.r.Send("ws", "fe", "be", "b"); err != nil {
		t.Fatal(err)
	}
	g.r.Read("ws", "be")
	m := g.send(t, "c")
	if m.State != notify.StateAwaitingApproval {
		t.Fatalf("state %s", m.State)
	}
	g.tick()
	if g.fa.nInjected() != 0 {
		t.Fatal("awaiting approval must not be nudged")
	}
	if err := g.r.Approve(m.ID); err != nil {
		t.Fatal(err)
	}
	g.tick()
	if g.fa.nInjected() != 2 || g.state(m.ID) != notify.StateNudged {
		t.Fatalf("state %s", g.state(m.ID))
	}
}

func TestTargetExitsWhileQueued(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.fa.set(func(f *fakeAgents) { f.status = agent.StatusBusy })
	g.tick()
	g.fa.set(func(f *fakeAgents) { f.running = false; f.status = agent.StatusStopped })
	g.tick()
	if g.state(m.ID) != notify.StateQueued || g.fa.starts != 1 {
		t.Fatalf("state %s starts %d", g.state(m.ID), g.fa.starts)
	}
}

func TestTwoMessagesOneNudge(t *testing.T) {
	g := newRig()
	a := g.send(t, "x")
	b := g.send(t, "y")
	g.tick()
	if g.fa.nInjected() != 2 {
		t.Fatalf("injected %d", g.fa.nInjected())
	}
	if g.state(a.ID) != notify.StateNudged || g.state(b.ID) != notify.StateNudged {
		t.Fatal("both must be nudged")
	}
}

func TestInjectErrorKeepsQueued(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.fa.set(func(f *fakeAgents) { f.injectErr = errors.New("pty closed") })
	g.tick()
	if g.state(m.ID) != notify.StateQueued {
		t.Fatalf("state %s", g.state(m.ID))
	}
}

func TestRunTicksOnKick(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { g.d.Run(ctx); close(done) }()
	g.d.Kick()
	g.d.Kick()
	deadline := time.Now().Add(2 * time.Second)
	for g.state(m.ID) != notify.StateNudged && time.Now().Before(deadline) {
		time.Sleep(5 * time.Millisecond)
	}
	cancel()
	<-done
	if g.state(m.ID) != notify.StateNudged {
		t.Fatal("Run did not deliver")
	}
}

func TestNudgedTargetCrashesRequeued(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.tick()
	g.d.PromptSubmitted("ws", "fe")
	g.fa.set(func(f *fakeAgents) { f.running = false; f.status = agent.StatusStopped })
	g.tick()
	if g.state(m.ID) != notify.StateQueued || g.fa.starts != 1 {
		t.Fatalf("state %s starts %d", g.state(m.ID), g.fa.starts)
	}
	g.fa.set(func(f *fakeAgents) { f.running = true; f.status = agent.StatusIdle })
	g.tick()
	if g.state(m.ID) != notify.StateNudged || g.fa.nInjected() != 4 {
		t.Fatalf("state %s injected %d", g.state(m.ID), g.fa.nInjected())
	}
}

func TestDeliverNowBusyScreenWaits(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.fa.set(func(f *fakeAgents) { f.scr = screen.State{InputVisible: true, InputEmpty: false, Busy: true} })
	g.d.DeliverNow("ws", "fe")
	g.tick()
	if g.fa.nInjected() != 0 || g.state(m.ID) != notify.StateQueued {
		t.Fatalf("injected %d state %s", g.fa.nInjected(), g.state(m.ID))
	}
}

func TestDeliverNowExpires(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.fa.set(func(f *fakeAgents) { f.status = agent.StatusBusy })
	g.d.DeliverNow("ws", "fe")
	g.tick()
	g.c.add(6 * time.Second)
	g.fa.set(func(f *fakeAgents) {
		f.status = agent.StatusIdle
		f.scr = screen.State{InputVisible: true, InputEmpty: false}
		f.typed = true // the user typed this text
	})
	g.tick()
	if g.fa.nInjected() != 0 || g.state(m.ID) != notify.StateHeldDraft {
		t.Fatalf("injected %d state %s", g.fa.nInjected(), g.state(m.ID))
	}
}

func TestEnterSkippedWhenScreenChanges(t *testing.T) {
	cases := map[string]screen.State{
		"overlay": {InputVisible: false},
		"trust":   {InputVisible: true, InputEmpty: false, Trust: true},
		"busy":    {InputVisible: true, InputEmpty: false, Busy: true},
		"emptied": {InputVisible: true, InputEmpty: true},
	}
	for name, after := range cases {
		g := newRig()
		m := g.send(t, "x")
		g.fa.set(func(f *fakeAgents) { f.scrSeq = append([]screen.State{readyScreen}, repeat(after, 40)...) })
		g.tick()
		if g.fa.nInjected() != 1 || g.state(m.ID) != notify.StateQueued {
			t.Fatalf("%s: injected %d state %s", name, g.fa.nInjected(), g.state(m.ID))
		}
	}
}

func TestEnterSentWhenBoxHoldsPaste(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.fa.set(func(f *fakeAgents) {
		f.scrSeq = []screen.State{readyScreen, {InputVisible: true, InputEmpty: false, Draft: nudge1}}
	})
	g.tick()
	if g.fa.nInjected() != 2 || g.state(m.ID) != notify.StateNudged {
		t.Fatalf("injected %d state %s", g.fa.nInjected(), g.state(m.ID))
	}
}

// readerAgents reads the messages while the paste is injected, like an agent
// that calls read_messages by itself.
type readerAgents struct {
	*fakeAgents
	r *notify.Router
}

func (a readerAgents) Inject(ws, folder string, p []byte) error {
	a.r.Read(ws, folder)
	return a.fakeAgents.Inject(ws, folder, p)
}

func TestSetStateErrorSkipped(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	d := g.with(readerAgents{g.fa, g.r})
	g.fa.set(func(f *fakeAgents) {
		f.scrSeq = []screen.State{readyScreen, {InputVisible: true, InputEmpty: false, Draft: nudge1}}
	})
	d.Tick(context.Background())
	if g.state(m.ID) != notify.StateDelivered {
		t.Fatalf("state %s", g.state(m.ID))
	}
	d.Tick(context.Background())
	if g.fa.nInjected() != 2 {
		t.Fatalf("injected %d", g.fa.nInjected())
	}
}

func TestNewRequiresTargets(t *testing.T) {
	if _, err := New(nil, nil, 0, time.Now, nil); err == nil {
		t.Fatal("nil targets must fail")
	}
}

func repeat(s screen.State, n int) []screen.State {
	out := make([]screen.State, n)
	for i := range out {
		out[i] = s
	}
	return out
}

func TestNoSecondNudgeInsideWindow(t *testing.T) {
	g := newRig()
	m1 := g.send(t, "x")
	g.tick()
	m2 := g.send(t, "y")
	g.tick()
	if g.fa.nInjected() != 2 || g.state(m2.ID) != notify.StateQueued {
		t.Fatalf("injected %d state %s", g.fa.nInjected(), g.state(m2.ID))
	}
	g.d.PromptSubmitted("ws", "fe")
	g.fa.set(func(f *fakeAgents) { f.status = agent.StatusBusy })
	g.tick()
	g.fa.set(func(f *fakeAgents) { f.status = agent.StatusIdle })
	g.tick()
	if g.fa.nInjected() != 4 || g.state(m2.ID) != notify.StateNudged || g.state(m1.ID) != notify.StateNudged {
		t.Fatalf("injected %d state %s", g.fa.nInjected(), g.state(m2.ID))
	}
}

func TestEnterWaitsForPasteEcho(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.fa.set(func(f *fakeAgents) {
		// poll 0 is the pre-check; the paste shows up on the 3rd poll after it
		f.scrSeq = []screen.State{readyScreen, readyScreen, readyScreen, {InputVisible: true, InputEmpty: false, Draft: nudge1}}
	})
	g.tick()
	if g.fa.nInjected() != 2 || g.state(m.ID) != notify.StateNudged {
		t.Fatalf("injected %d state %s", g.fa.nInjected(), g.state(m.ID))
	}
}

func TestPasteNeverShownNoEnter(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.fa.set(func(f *fakeAgents) { f.scrSeq = repeat(readyScreen, 60) })
	g.tick()
	if g.fa.nInjected() != 1 || g.state(m.ID) != notify.StateQueued {
		t.Fatalf("injected %d state %s", g.fa.nInjected(), g.state(m.ID))
	}
}

func TestDeliverNowKeptWhenEnterSkipped(t *testing.T) {
	g := newRig()
	g.send(t, "x")
	g.fa.set(func(f *fakeAgents) {
		f.scr = screen.State{InputVisible: true, InputEmpty: false}
		f.typed = true // the user typed this text
		f.scrSeq = append([]screen.State{f.scr}, repeat(screen.State{InputVisible: false}, 60)...)
	})
	g.d.DeliverNow("ws", "fe")
	g.tick()
	if _, ok := g.d.deliverNow[Target{"ws", "fe"}]; !ok {
		t.Fatal("ask must survive a skipped Enter")
	}
}

// blockingAgents blocks every Inject until release is closed, like a slow PTY
// write, and signals entered on the first one.
type blockingAgents struct {
	*fakeAgents
	entered chan struct{}
	release chan struct{}
}

func (a blockingAgents) Inject(ws, folder string, p []byte) error {
	select {
	case a.entered <- struct{}{}:
	default:
	}
	<-a.release
	return a.fakeAgents.Inject(ws, folder, p)
}

// returnsDuringTick checks that call returns while Tick is blocked inside
// sendNudge (a slow PTY write). Hook and UI requests must not wait for Tick.
func returnsDuringTick(t *testing.T, call func(d *Deliverer)) {
	t.Helper()
	g := newRig()
	g.send(t, "x")
	ba := blockingAgents{g.fa, make(chan struct{}, 1), make(chan struct{})}
	d := g.with(ba)
	tickDone := make(chan struct{})
	go func() { d.Tick(context.Background()); close(tickDone) }()
	select {
	case <-ba.entered:
	case <-time.After(2 * time.Second):
		close(ba.release)
		t.Fatal("Tick never reached Inject")
	}
	done := make(chan struct{})
	go func() { call(d); close(done) }()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		close(ba.release)
		t.Fatal("call waited for Tick")
	}
	close(ba.release)
	<-tickDone
}

func TestPromptSubmittedDoesNotWaitForTick(t *testing.T) {
	returnsDuringTick(t, func(d *Deliverer) { d.PromptSubmitted("ws", "fe") })
}

func TestDeliverNowDoesNotWaitForTick(t *testing.T) {
	returnsDuringTick(t, func(d *Deliverer) { d.DeliverNow("ws", "fe") })
}

// promptNoWait calls PromptSubmitted from inside a running Tick. If it ever
// waits for Tick, the test fails after a timeout instead of hanging.
func promptNoWait(t *testing.T, d *Deliverer) {
	t.Helper()
	done := make(chan struct{})
	go func() { d.PromptSubmitted("ws", "fe"); close(done) }()
	select {
	case <-done:
	case <-time.After(2 * time.Second):
		t.Error("PromptSubmitted waited for Tick")
	}
}

// hookAgents runs hook after each Inject, like a hook request that arrives
// while the delivery loop is still typing.
type hookAgents struct {
	*fakeAgents
	hook func(p []byte)
}

func (a hookAgents) Inject(ws, folder string, p []byte) error {
	err := a.fakeAgents.Inject(ws, folder, p)
	a.hook(p)
	return err
}

func TestPromptBeforeNudgeDoesNotConfirm(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	fired := false
	var d *Deliverer
	d = g.with(hookAgents{g.fa, func(p []byte) {
		if string(p) != "\r" && !fired {
			fired = true
			// A late hook for an older prompt lands during the paste,
			// before the nudge time is recorded.
			promptNoWait(t, d)
			g.c.add(100 * time.Millisecond)
		}
	}})
	d.Tick(context.Background())
	g.c.add(time.Second)
	d.Tick(context.Background())
	if g.fa.nInjected() != 2 || g.state(m.ID) != notify.StateNudged {
		t.Fatalf("stale prompt confirmed the nudge: injected %d state %s", g.fa.nInjected(), g.state(m.ID))
	}
	if _, ok := d.nudges[Target{"ws", "fe"}]; !ok {
		t.Fatal("nudge must still wait for its confirmation")
	}
	g.c.add(3 * time.Second)
	d.Tick(context.Background())
	// Swallowed: requeued and nudged again in the same tick.
	if g.fa.nInjected() != 4 || g.state(m.ID) != notify.StateNudged {
		t.Fatalf("injected %d state %s", g.fa.nInjected(), g.state(m.ID))
	}
}

func TestPromptRightAfterEnterConfirms(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	fired := false
	var d *Deliverer
	d = g.with(hookAgents{g.fa, func(p []byte) {
		if string(p) == "\r" && !fired {
			fired = true
			// The hook fires within milliseconds of Enter.
			promptNoWait(t, d)
			g.c.add(100 * time.Millisecond)
		}
	}})
	d.Tick(context.Background())
	g.fa.set(func(f *fakeAgents) { f.status = agent.StatusBusy })
	g.c.add(5 * time.Second)
	d.Tick(context.Background())
	if g.state(m.ID) != notify.StateNudged {
		t.Fatalf("confirmed nudge treated as swallowed: state %s", g.state(m.ID))
	}
}

func TestConfirmedNudgeRenudgedOnce(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.tick()
	g.confirm()
	g.tick()
	if g.fa.nInjected() != 4 || g.state(m.ID) != notify.StateNudged {
		t.Fatalf("want one re-nudge: injected %d state %s", g.fa.nInjected(), g.state(m.ID))
	}
	g.confirm()
	g.tick()
	g.tick()
	if g.fa.nInjected() != 4 || g.state(m.ID) != notify.StateNudged {
		t.Fatalf("want no second re-nudge: injected %d state %s", g.fa.nInjected(), g.state(m.ID))
	}
	g.r.Read("ws", "fe")
	g.tick()
	if n := len(g.d.renudged[Target{"ws", "fe"}]); n != 0 {
		t.Fatalf("renudged not pruned: %d", n)
	}
}

func TestRenudgeWaitsForConfirmation(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.tick()
	g.c.add(time.Second)
	g.tick() // nudge not confirmed yet: no re-nudge
	if g.fa.nInjected() != 2 || g.state(m.ID) != notify.StateNudged {
		t.Fatalf("injected %d state %s", g.fa.nInjected(), g.state(m.ID))
	}
}

func TestRenudgeCountsOldAndNew(t *testing.T) {
	g := newRig()
	old := g.send(t, "x")
	g.tick()
	g.confirm()
	g.tick() // re-nudge used
	g.confirm()
	m := g.send(t, "y")
	g.tick()
	if g.fa.nInjected() != 6 {
		t.Fatalf("injected %d", g.fa.nInjected())
	}
	want := "\x1b[200~[relaydeck] 2 new messages. Call read_messages.\x1b[201~"
	if got := string(g.fa.injected[4]); got != want {
		t.Fatalf("nudge %q, want %q", got, want)
	}
	if g.state(old.ID) != notify.StateNudged || g.state(m.ID) != notify.StateNudged {
		t.Fatal("both must be nudged")
	}
}

func TestDeliverNowIncludesNudged(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.tick()
	g.confirm()
	g.tick() // re-nudge used
	g.confirm()
	g.tick()
	if g.fa.nInjected() != 4 {
		t.Fatalf("injected %d", g.fa.nInjected())
	}
	g.d.DeliverNow("ws", "fe")
	g.tick()
	if g.fa.nInjected() != 6 || g.state(m.ID) != notify.StateNudged {
		t.Fatalf("injected %d state %s", g.fa.nInjected(), g.state(m.ID))
	}
}

func TestNudgedStaysNudgedBehindDraft(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.tick()
	g.confirm()
	g.fa.set(func(f *fakeAgents) { f.scr = screen.State{InputVisible: true, InputEmpty: false}; f.typed = true })
	g.tick()
	if g.fa.nInjected() != 2 || g.state(m.ID) != notify.StateNudged {
		t.Fatalf("injected %d state %s", g.fa.nInjected(), g.state(m.ID))
	}
}

func TestRenudgedPrunedWhenRead(t *testing.T) {
	g := newRig()
	a := g.send(t, "x")
	b := g.send(t, "y")
	g.tick()
	g.confirm()
	g.tick() // both re-nudged: both marked
	tg := Target{"ws", "fe"}
	if r := g.d.renudged[tg]; !r[a.ID] || !r[b.ID] {
		t.Fatalf("marks %v", r)
	}
	// The agent reads only the oldest message (byte budget of 1).
	if msgs, left := g.r.ReadN("ws", "fe", 1); len(msgs) != 1 || msgs[0].ID != a.ID || left != 1 {
		t.Fatalf("ReadN got %d, left %d", len(msgs), left)
	}
	g.tick()
	if r := g.d.renudged[tg]; r[a.ID] || !r[b.ID] || len(r) != 1 {
		t.Fatalf("after read marks %v, want only %s", r, b.ID)
	}
}

func TestRenudgeMarkSurvivesRestart(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.tick()
	g.confirm()
	g.tick() // re-nudge used
	g.confirm()
	if g.fa.nInjected() != 4 || !g.d.renudged[Target{"ws", "fe"}][m.ID] {
		t.Fatalf("setup: injected %d marks %v", g.fa.nInjected(), g.d.renudged)
	}
	// The agent exits: the message is requeued and the agent is started.
	g.fa.set(func(f *fakeAgents) { f.running = false; f.status = agent.StatusStopped })
	g.tick()
	if g.state(m.ID) != notify.StateQueued || g.fa.starts != 1 {
		t.Fatalf("state %s starts %d", g.state(m.ID), g.fa.starts)
	}
	// The new process is idle: one nudge, sent for a queued message.
	g.fa.set(func(f *fakeAgents) { f.running = true; f.status = agent.StatusIdle })
	g.tick()
	if g.fa.nInjected() != 6 || g.state(m.ID) != notify.StateNudged {
		t.Fatalf("injected %d state %s", g.fa.nInjected(), g.state(m.ID))
	}
	// Confirmed, idle again, still unread: the mark still holds, no more nudges.
	g.confirm()
	g.tick()
	g.tick()
	if g.fa.nInjected() != 6 || g.state(m.ID) != notify.StateNudged {
		t.Fatalf("injected %d state %s", g.fa.nInjected(), g.state(m.ID))
	}
}

func TestDeliverNowTTLFromAsk(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.fa.set(func(f *fakeAgents) { f.scr = screen.State{InputVisible: true, InputEmpty: false}; f.typed = true })
	g.d.DeliverNow("ws", "fe")
	g.c.add(6 * time.Second) // no tick saw the ask before it expired
	g.tick()
	if g.fa.nInjected() != 0 || g.state(m.ID) != notify.StateHeldDraft {
		t.Fatalf("expired ask used: injected %d state %s", g.fa.nInjected(), g.state(m.ID))
	}
}

// enters counts the Enter keys sent, one per nudge.
func (f *fakeAgents) enters() int {
	f.mu.Lock()
	defer f.mu.Unlock()
	n := 0
	for _, p := range f.injected {
		if string(p) == "\r" {
			n++
		}
	}
	return n
}

// A hook that never confirms must not cause nudges forever: after 3 nudges
// the message stays nudged and is left alone. DeliverNow still works.
func TestSwallowedNudgeIsCapped(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	for i := 0; i < 12; i++ {
		g.tick()
		g.c.add(4 * time.Second) // past the confirm window, no prompt ever arrives
	}
	if got := g.fa.enters(); got != 3 {
		t.Fatalf("nudges = %d, want 3", got)
	}
	if g.state(m.ID) != notify.StateNudged {
		t.Fatalf("state = %s, want nudged", g.state(m.ID))
	}
	g.d.DeliverNow("ws", "fe")
	g.tick()
	if got := g.fa.enters(); got != 4 {
		t.Fatalf("DeliverNow nudges = %d, want 4", got)
	}
}

// panicOnceAgents panics in its first Running call, then behaves normally.
type panicOnceAgents struct {
	*fakeAgents
	once sync.Once
}

func (a *panicOnceAgents) Running(ws, folder string) bool {
	a.once.Do(func() { panic("boom") })
	return a.fakeAgents.Running(ws, folder)
}

// A panic in one Tick is logged and does not stop Run or leave mu locked.
func TestRunSurvivesTickPanic(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	var logs strings.Builder
	d := g.with(&panicOnceAgents{fakeAgents: g.fa})
	d.log = slog.New(slog.NewJSONHandler(&logs, nil))
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { d.Run(ctx); close(done) }()
	for i := 0; i < 400 && g.state(m.ID) != notify.StateNudged; i++ {
		d.Kick() // the first Tick panics, a later one delivers
		time.Sleep(5 * time.Millisecond)
	}
	cancel()
	<-done
	if g.state(m.ID) != notify.StateNudged {
		t.Fatal("Run stopped after a Tick panic")
	}
	if !strings.Contains(logs.String(), "tick panic") || !strings.Contains(logs.String(), "stack") {
		t.Fatalf("panic not logged with a stack: %s", logs.String())
	}
}

func (f *fakeAgents) nExtCalls() int { f.mu.Lock(); defer f.mu.Unlock(); return f.extCalls }

// A live process whose hook status stuck at stopped or starting (a SessionEnd
// after a SessionStart on /clear, a lost SessionStart) must not stall
// delivery for good: after a while the screen decides.
func TestStuckStatusFallsBackToScreen(t *testing.T) {
	for _, s := range []agent.Status{agent.StatusStopped, agent.StatusStarting} {
		g := newRig()
		m := g.send(t, "x")
		g.fa.set(func(f *fakeAgents) { f.status = s })
		g.tick()
		g.c.add(stuckStatusAfter - time.Second)
		g.tick()
		if g.fa.nInjected() != 0 || g.state(m.ID) != notify.StateQueued {
			t.Fatalf("%s: delivered before the wait was over", s)
		}
		g.c.add(2 * time.Second)
		g.tick()
		if g.fa.nInjected() != 2 || g.state(m.ID) != notify.StateNudged {
			t.Fatalf("%s: injected %d state %s", s, g.fa.nInjected(), g.state(m.ID))
		}
	}
}

// busy and attention are never overridden: the screen cannot tell a prompt
// the user must answer.
func TestStuckStatusDoesNotOverrideBusy(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.fa.set(func(f *fakeAgents) { f.status = agent.StatusBusy })
	g.tick()
	g.c.add(10 * stuckStatusAfter)
	g.tick()
	if g.fa.nInjected() != 0 || g.state(m.ID) != notify.StateQueued {
		t.Fatalf("injected %d state %s", g.fa.nInjected(), g.state(m.ID))
	}
}

// A nudge whose Enter was swallowed stays in the box and reads as a draft.
// DeliverNow must clear it with Ctrl-U instead of pasting a second nudge
// after it.
func TestDeliverNowClearsStrandedNudge(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.tick() // paste, Enter
	nudgeText := notify.Nudge([]notify.Message{m})
	// The Enter was swallowed: the text is still in the box.
	g.fa.set(func(f *fakeAgents) {
		f.scr = screen.State{InputVisible: true, InputEmpty: false, Draft: nudgeText}
	})
	g.c.add(confirmWindow)
	g.tick() // swallowed: requeued, then held as a draft
	if g.state(m.ID) != notify.StateHeldDraft {
		t.Fatalf("state %s", g.state(m.ID))
	}
	g.d.DeliverNow("ws", "fe")
	g.tick()
	got := make([]string, 0, 5)
	for _, p := range g.fa.injected {
		got = append(got, string(p))
	}
	want := []string{"\x1b[200~" + nudgeText + "\x1b[201~", "\r", "\x15", "\x1b[200~" + nudgeText + "\x1b[201~", "\r"}
	if strings.Join(got, "|") != strings.Join(want, "|") {
		t.Fatalf("injected %q, want %q", got, want)
	}
}

// A draft the user typed is not ours: no Ctrl-U, the existing DeliverNow
// behavior stays.
func TestDeliverNowKeepsUserDraft(t *testing.T) {
	g := newRig()
	g.send(t, "x")
	g.fa.set(func(f *fakeAgents) {
		f.scr = screen.State{InputVisible: true, InputEmpty: false, Draft: "half typed thought"}
		f.typed = true // the user typed this text
	})
	g.d.DeliverNow("ws", "fe")
	g.tick()
	for _, p := range g.fa.injected {
		if string(p) == "\x15" {
			t.Fatal("Ctrl-U sent over a draft the user typed")
		}
	}
	if g.fa.nInjected() != 2 {
		t.Fatalf("injected %d", g.fa.nInjected())
	}
}

// If Ctrl-U does not empty the box, nothing is pasted on top of it.
func TestDeliverNowStrandedNudgeNotCleared(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.tick()
	nudgeText := notify.Nudge([]notify.Message{m})
	g.fa.set(func(f *fakeAgents) {
		f.scr = screen.State{InputVisible: true, InputEmpty: false, Draft: nudgeText}
		f.scrSeq = repeat(f.scr, 60) // the box never empties
	})
	g.c.add(confirmWindow)
	g.tick()
	g.d.DeliverNow("ws", "fe")
	before := g.fa.nInjected()
	g.tick()
	if got := g.fa.nInjected() - before; got != 1 { // only the Ctrl-U
		t.Fatalf("injected %d after DeliverNow, want only Ctrl-U", got)
	}
}

// asks and prompts for a target that targets() no longer lists are dropped.
func TestTickPrunesUnlistedTargets(t *testing.T) {
	g := newRig()
	g.d.DeliverNow("ws", "gone")
	g.d.PromptSubmitted("ws", "gone")
	g.tick()
	g.d.pmu.Lock()
	defer g.d.pmu.Unlock()
	if len(g.d.asks) != 0 || len(g.d.prompts) != 0 {
		t.Fatalf("asks %d prompts %d, want 0", len(g.d.asks), len(g.d.prompts))
	}
}

// A held external session is not re-checked on every tick: the check starts
// a process and scans all processes, under the delivery lock.
func TestExternalOpenIsCached(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.fa.set(func(f *fakeAgents) { f.running = false; f.external = true })
	for i := 0; i < 4; i++ {
		g.tick()
		g.c.add(time.Second)
	}
	if n := g.fa.nExtCalls(); n != 1 {
		t.Fatalf("ExternalOpen called %d times in 4 ticks, want 1", n)
	}
	if g.state(m.ID) != notify.StateHeldExternal {
		t.Fatalf("state %s", g.state(m.ID))
	}
	g.c.add(externalTTL)
	g.tick()
	if n := g.fa.nExtCalls(); n != 2 {
		t.Fatalf("ExternalOpen called %d times after the TTL, want 2", n)
	}
	// The user closes the terminal session: after the TTL the target starts.
	g.fa.set(func(f *fakeAgents) { f.external = false })
	g.c.add(externalTTL)
	g.tick()
	if g.fa.starts != 1 || g.state(m.ID) != notify.StateQueued {
		t.Fatalf("starts %d state %s", g.fa.starts, g.state(m.ID))
	}
}

// A stuck timer left over from an earlier message must not count for a new
// one: after the pending messages are gone the timer is forgotten.
func TestStuckTimerForgottenWhenNothingPending(t *testing.T) {
	g := newRig()
	g.send(t, "x")
	g.fa.set(func(f *fakeAgents) { f.status = agent.StatusStopped })
	g.tick() // the timer starts
	g.r.Read("ws", "fe")
	g.tick() // nothing pending any more
	g.c.add(2 * stuckStatusAfter)
	g.tick()
	m := g.send(t, "y")
	g.tick()
	if g.fa.nInjected() != 0 || g.state(m.ID) != notify.StateQueued {
		t.Fatalf("injected %d state %s: the old timer counted for the new message", g.fa.nInjected(), g.state(m.ID))
	}
	g.c.add(stuckStatusAfter + time.Second)
	g.tick()
	if g.fa.nInjected() != 2 {
		t.Fatalf("injected %d after a full wait", g.fa.nInjected())
	}
}

// The timer is also forgotten on the other early returns (a nudge waiting for
// its confirmation, nothing to nudge).
func TestStuckTimerForgottenWhenWaiting(t *testing.T) {
	g := newRig()
	g.send(t, "x")
	g.tick() // nudged, waiting for confirmation
	g.fa.set(func(f *fakeAgents) { f.status = agent.StatusStopped })
	g.tick() // waiting: returns before effectiveStatus
	if _, ok := g.d.stuck[Target{"ws", "fe"}]; ok {
		t.Fatal("stuck timer set on a path that does not use the status")
	}
}

// lastNudge is the text that reached the PTY. A failed paste leaves nothing.
func TestLastNudgeSetOnlyAfterPasteSucceeds(t *testing.T) {
	g := newRig()
	g.send(t, "x")
	g.fa.set(func(f *fakeAgents) { f.injectErr = errors.New("pty closed") })
	g.tick()
	if got := g.d.lastNudge[Target{"ws", "fe"}]; got != "" {
		t.Fatalf("lastNudge = %q after a failed paste", got)
	}
}

const suggestion = "cek pesan dari api lagi"

// Claude Code draws a prompt suggestion in the empty box as plain text. The
// user never typed it, so it is not a draft: the nudge is pasted.
func TestSuggestionIsNotDraft(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.fa.set(func(f *fakeAgents) {
		f.scr = screen.State{InputVisible: true, InputEmpty: false, Draft: suggestion}
	})
	g.tick()
	if g.state(m.ID) != notify.StateNudged || g.fa.nInjected() != 2 || g.fa.enters() != 1 {
		t.Fatalf("state %s injected %q", g.state(m.ID), g.fa.injected)
	}
}

// The same text, typed by the user, is a draft.
func TestTypedTextIsDraft(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.fa.set(func(f *fakeAgents) {
		f.scr = screen.State{InputVisible: true, InputEmpty: false, Draft: suggestion}
		f.typed = true
	})
	g.tick()
	if g.state(m.ID) != notify.StateHeldDraft || g.fa.nInjected() != 0 {
		t.Fatalf("state %s injected %q", g.state(m.ID), g.fa.injected)
	}
}

// With a suggestion already in the box, "box not empty" proves nothing about
// the paste. Enter waits until the box shows the nudge itself.
func TestEnterWaitsForNudgeNotSuggestion(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	sug := screen.State{InputVisible: true, InputEmpty: false, Draft: suggestion}
	nudgeShown := screen.State{InputVisible: true, InputEmpty: false, Draft: notify.Nudge([]notify.Message{m})}
	g.fa.set(func(f *fakeAgents) {
		f.scr = sug
		// poll 0 is the pre-check; the paste lands after 3 polls of the suggestion
		f.scrSeq = append(repeat(sug, 4), nudgeShown)
	})
	g.tick()
	if g.fa.enters() != 1 || g.state(m.ID) != notify.StateNudged {
		t.Fatalf("enters %d state %s", g.fa.enters(), g.state(m.ID))
	}
	if n := len(g.fa.scrSeq); n != 0 {
		t.Fatalf("Enter went out with %d screens unread: it did not wait for the nudge", n)
	}
}

// If only the suggestion stays on screen, the paste did not land: no Enter.
func TestSuggestionStaysNoEnter(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	sug := screen.State{InputVisible: true, InputEmpty: false, Draft: suggestion}
	g.fa.set(func(f *fakeAgents) { f.scrSeq = repeat(sug, 60) })
	g.tick()
	if g.fa.enters() != 0 || g.state(m.ID) != notify.StateQueued {
		t.Fatalf("enters %d state %s", g.fa.enters(), g.state(m.ID))
	}
}

// The nudge text in the box must be the whole nudge: a nudge that landed after
// other text is not confirmed.
func TestEnterNotSentWhenBoxHoldsNudgePlusText(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	mixed := screen.State{InputVisible: true, InputEmpty: false, Draft: suggestion + " " + notify.Nudge([]notify.Message{m})}
	g.fa.set(func(f *fakeAgents) { f.scrSeq = append([]screen.State{readyScreen}, repeat(mixed, 60)...) })
	g.tick()
	if g.fa.enters() != 0 || g.state(m.ID) != notify.StateQueued {
		t.Fatalf("enters %d state %s", g.fa.enters(), g.state(m.ID))
	}
}

// Review fix: the flag is cleared when the box is empty and the user has been
// quiet for typedQuiet. Input 1 s ago keeps it.
func TestEmptyBoxAndQuietClearsTypedFlag(t *testing.T) {
	g := newRig()
	g.send(t, "x")
	g.fa.set(func(f *fakeAgents) { f.typed = true; f.lastInput = g.c.now().Add(-typedQuiet) })
	g.tick() // first reading: the nudge is sent, the flag stays
	if typed, _ := g.fa.UserTyped("ws", "fe"); !typed {
		t.Fatal("flag cleared on the first quiet reading")
	}
	g.confirm()
	g.send(t, "y")
	g.tick() // second reading with the same last input
	if typed, _ := g.fa.UserTyped("ws", "fe"); typed {
		t.Fatal("flag kept although the box is empty and the user was quiet on two readings")
	}
}

// One quiet reading is not enough: the user may have typed between them.
func TestQuietClearNeedsSameLastInputTwice(t *testing.T) {
	g := newRig()
	g.send(t, "x")
	g.fa.set(func(f *fakeAgents) { f.typed = true; f.lastInput = g.c.now().Add(-time.Minute) })
	g.tick()
	g.confirm()
	g.fa.set(func(f *fakeAgents) { f.lastInput = g.c.now().Add(-30 * time.Second) }) // typed in between
	g.send(t, "y")
	g.tick()
	if typed, _ := g.fa.UserTyped("ws", "fe"); !typed {
		t.Fatal("flag cleared although the last input changed between the readings")
	}
}

// A tick between a keystroke and its echo sees an empty box. Input within the
// last 2 s holds the message anyway.
func TestRecentInputHoldsEvenWhenBoxReadsEmpty(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.fa.set(func(f *fakeAgents) { f.typed = true; f.lastInput = g.c.now().Add(-500 * time.Millisecond) })
	g.tick()
	if g.fa.nInjected() != 0 || g.state(m.ID) != notify.StateHeldDraft {
		t.Fatalf("injected %d state %s", g.fa.nInjected(), g.state(m.ID))
	}
}

// The user typed while the paste was landing: Enter would submit their text
// with the nudge. No Enter; the nudge stays in the box and holds the message.
func TestEnterSkippedWhenUserTypesAfterPaste(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.fa.set(func(f *fakeAgents) { f.typeOnPaste = true })
	g.tick()
	if g.fa.enters() != 0 || g.state(m.ID) != notify.StateQueued {
		t.Fatalf("enters %d state %s", g.fa.enters(), g.state(m.ID))
	}
	g.fa.set(func(f *fakeAgents) { f.typeOnPaste = false })
	g.tick()
	if g.fa.nInjected() != 1 || g.state(m.ID) != notify.StateHeldDraft {
		t.Fatalf("injected %d state %s: the nudge was pasted again or not held", g.fa.nInjected(), g.state(m.ID))
	}
}

func TestEmptyBoxRecentInputKeepsTypedFlag(t *testing.T) {
	g := newRig()
	g.send(t, "x")
	g.fa.set(func(f *fakeAgents) { f.typed = true; f.lastInput = g.c.now().Add(-time.Second) })
	g.tick()
	if typed, _ := g.fa.UserTyped("ws", "fe"); !typed {
		t.Fatal("flag cleared although the user typed 1 s ago")
	}
}

// A box with text and a quiet user is NOT cleared: the text may be a draft.
func TestTextInBoxKeepsTypedFlagEvenWhenQuiet(t *testing.T) {
	g := newRig()
	g.send(t, "x")
	g.fa.set(func(f *fakeAgents) {
		f.scr = screen.State{InputVisible: true, InputEmpty: false, Draft: "half typed"}
		f.typed = true
		f.lastInput = g.c.now().Add(-time.Hour)
	})
	g.tick()
	if typed, _ := g.fa.UserTyped("ws", "fe"); !typed || g.fa.nInjected() != 0 {
		t.Fatalf("typed %v injected %d", typed, g.fa.nInjected())
	}
}

// After an unconfirmed paste the nudge sits in the box. The next tick must not
// paste it again, with or without other text around it.
func TestUnconfirmedNudgeInBoxIsNotPastedAgain(t *testing.T) {
	for name, draft := range map[string]string{"alone": nudge1, "with text": suggestion + " " + nudge1} {
		g := newRig()
		m := g.send(t, "x")
		shown := screen.State{InputVisible: true, InputEmpty: false, Draft: draft, Busy: true}
		g.fa.set(func(f *fakeAgents) { f.scrSeq = append([]screen.State{readyScreen}, repeat(shown, 60)...) })
		g.tick() // pasted, never confirmed
		if g.fa.nInjected() != 1 {
			t.Fatalf("%s: injected %d after the first tick", name, g.fa.nInjected())
		}
		g.fa.set(func(f *fakeAgents) {
			f.scr = screen.State{InputVisible: true, InputEmpty: false, Draft: draft}
			f.pasted = false
			f.scrSeq = nil
		})
		g.tick()
		g.tick()
		if g.fa.nInjected() != 1 || g.state(m.ID) != notify.StateHeldDraft {
			t.Fatalf("%s: injected %d state %s, want one paste and held_draft", name, g.fa.nInjected(), g.state(m.ID))
		}
	}
}

// The paste is confirmed only by the exact nudge for the current count.
func TestTwoMessageNudgeNeedsExactMatch(t *testing.T) {
	g := newRig()
	g.send(t, "x")
	m2 := g.send(t, "y")
	old := screen.State{InputVisible: true, InputEmpty: false, Draft: nudge1}
	g.fa.set(func(f *fakeAgents) { f.scrSeq = append([]screen.State{readyScreen}, repeat(old, 60)...) })
	g.tick()
	if g.fa.enters() != 0 || g.state(m2.ID) != notify.StateQueued {
		t.Fatalf("enters %d state %s: a 1-message nudge confirmed a 2-message paste", g.fa.enters(), g.state(m2.ID))
	}
}

// Deliver now clears a stranded nudge only when the box holds exactly the
// nudge, never text around it.
func TestDeliverNowDoesNotClearNudgePlusText(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.tick()
	g.fa.set(func(f *fakeAgents) {
		f.scr = screen.State{InputVisible: true, InputEmpty: false, Draft: "my words " + notify.Nudge([]notify.Message{m})}
		f.pasted = false
	})
	g.c.add(confirmWindow)
	g.tick()
	g.d.DeliverNow("ws", "fe")
	g.tick()
	for _, p := range g.fa.injected {
		if string(p) == "\x15" {
			t.Fatal("Ctrl-U sent over nudge plus user text")
		}
	}
}

// A box narrow enough to wrap our nudge reads as two lines (#95). It is still
// our nudge: held as a draft, never pasted a second time.
func TestWrappedNudgeIsNotPastedAgain(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.tick() // paste, Enter
	nudgeText := notify.Nudge([]notify.Message{m})
	i := strings.LastIndex(nudgeText, " ")
	wrapped := nudgeText[:i] + "\n" + nudgeText[i+1:]
	g.fa.set(func(f *fakeAgents) {
		f.scr = screen.State{InputVisible: true, InputEmpty: false, Draft: wrapped}
	})
	g.c.add(confirmWindow)
	n := g.fa.nInjected()
	g.tick()
	g.tick()
	if g.state(m.ID) != notify.StateHeldDraft {
		t.Fatalf("state %s, want held_draft", g.state(m.ID))
	}
	if got := g.fa.nInjected(); got != n {
		t.Fatalf("injected %d more writes, want none", got-n)
	}
}

// The agent runs in relaydeck and the same folder or session is also open in
// a claude outside it (#89). The two do not sync, so a nudge would split the
// session history: the messages are held until the outside claude closes.
func TestRunningExternalHolds(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.fa.set(func(f *fakeAgents) { f.runningExt = true })
	g.tick()
	if g.fa.nInjected() != 0 || g.state(m.ID) != notify.StateHeldExternal {
		t.Fatalf("injected %d state %s, want nothing typed and held_external", g.fa.nInjected(), g.state(m.ID))
	}
	g.d.DeliverNow("ws", "fe") // the user cannot push it through either
	g.tick()
	if g.fa.nInjected() != 0 || g.state(m.ID) != notify.StateHeldExternal {
		t.Fatalf("after DeliverNow: injected %d state %s", g.fa.nInjected(), g.state(m.ID))
	}
	g.fa.set(func(f *fakeAgents) { f.runningExt = false })
	g.tick()
	if g.fa.nInjected() != 2 || g.state(m.ID) != notify.StateNudged {
		t.Fatalf("after close: injected %d state %s, want the nudge", g.fa.nInjected(), g.state(m.ID))
	}
	if g.fa.starts != 0 {
		t.Fatalf("starts %d for a running agent", g.fa.starts)
	}
}

// A message that was already nudged is held too, and is not nudged again
// while the outside claude is open.
func TestRunningExternalHoldsNudged(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.tick() // nudged
	if g.state(m.ID) != notify.StateNudged {
		t.Fatalf("state %s", g.state(m.ID))
	}
	n := g.fa.nInjected()
	g.fa.set(func(f *fakeAgents) { f.runningExt = true })
	g.c.add(confirmWindow)
	g.tick()
	g.tick()
	if g.state(m.ID) != notify.StateHeldExternal || g.fa.nInjected() != n {
		t.Fatalf("state %s, %d more writes", g.state(m.ID), g.fa.nInjected()-n)
	}
}

// Esc ends a turn and leaves the agent idle with an empty box. A nudge right
// then would start a new turn just after the user stopped one, so messages
// wait interruptHold.
func TestInterruptHoldsMessages(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.d.Interrupted("ws", "fe")
	g.tick()
	g.c.add(interruptHold - time.Second)
	g.tick()
	if g.fa.nInjected() != 0 || g.state(m.ID) != notify.StateQueued {
		t.Fatalf("nudged during the hold: %q, state %s", g.fa.injected, g.state(m.ID))
	}
	g.c.add(time.Second)
	g.tick()
	if g.state(m.ID) != notify.StateNudged {
		t.Fatalf("state after the hold %s, want nudged", g.state(m.ID))
	}
}

// The user's next prompt ends the hold: they have moved on, and the message
// goes out when that turn is over.
func TestPromptEndsInterruptHold(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.d.Interrupted("ws", "fe")
	g.tick()
	g.confirm()
	g.tick()
	if g.state(m.ID) != notify.StateNudged {
		t.Fatalf("state %s, want nudged", g.state(m.ID))
	}
}

// Deliver now is the user's own request, so it does not wait for the hold.
func TestDeliverNowIgnoresInterruptHold(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.d.Interrupted("ws", "fe")
	g.tick()
	g.d.DeliverNow("ws", "fe")
	g.tick()
	if g.state(m.ID) != notify.StateNudged {
		t.Fatalf("state %s, want nudged", g.state(m.ID))
	}
}

// The hold belongs to the process that was interrupted, not to the folder.
func TestInterruptHoldEndsWithTheProcess(t *testing.T) {
	g := newRig()
	m := g.send(t, "x")
	g.d.Interrupted("ws", "fe")
	g.fa.set(func(f *fakeAgents) { f.running = false })
	g.tick()
	g.fa.set(func(f *fakeAgents) { f.running = true })
	g.tick()
	if g.state(m.ID) != notify.StateNudged {
		t.Fatalf("state %s, want nudged", g.state(m.ID))
	}
}
