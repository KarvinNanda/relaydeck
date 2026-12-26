package daemon

import (
	"context"
	"encoding/json"
	"errors"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/KarvinNanda/relaydeck/internal/agent"
	"github.com/KarvinNanda/relaydeck/internal/hook"
)

// Claude Code runs no hook when the user approves a permission prompt. The
// footer "esc to interrupt" comes back, and the poll makes the agent busy.
func TestApprovedPromptTurnsBusy(t *testing.T) {
	needPTY(t)
	e := newEnv(t, func(o *Options) { o.ResumedEvery = 20 * time.Millisecond })
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { e.d.Run(ctx); close(done) }()
	defer func() { cancel(); <-done }()
	if err := e.d.StartAgent("w", "a", "", false); err != nil {
		t.Fatal(err)
	}
	id := e.agentID(t, "a")
	a, _ := e.d.Agent("w", "a")
	eventually(t, "the input box", func() bool { return a.ScreenState().InputVisible })
	e.d.onHook(id, hook.Report{Event: "Notification", NotificationType: "permission_prompt"})
	time.Sleep(200 * time.Millisecond) // ten polls with no busy footer
	if got := a.Status(); got != agent.StatusAttention {
		t.Fatalf("status = %s while the agent still waits, want attention", got)
	}
	if err := a.Inject([]byte("busy\r")); err != nil {
		t.Fatal(err)
	}
	eventually(t, "busy after the approval", func() bool { return a.Status() == agent.StatusBusy })
}

// One reading is not enough: a half drawn screen can still show the footer.
func TestAttentionNeedsTwoBusyReadings(t *testing.T) {
	needPTY(t)
	e := newEnv(t, nil)
	if err := e.d.StartAgent("w", "a", "", false); err != nil {
		t.Fatal(err)
	}
	id := e.agentID(t, "a")
	a, _ := e.d.Agent("w", "a")
	screenIs := func(line string, busy bool) {
		t.Helper()
		if err := a.Inject([]byte(line + "\r")); err != nil {
			t.Fatal(err)
		}
		eventually(t, "screen "+line, func() bool { return a.ScreenState().Busy == busy })
	}
	eventually(t, "the input box", func() bool { return a.ScreenState().InputVisible })
	e.d.onHook(id, hook.Report{Event: "Notification", NotificationType: "permission_prompt"})

	screenIs("busy", true)
	seen := e.d.checkResumed(nil)
	if got := a.Status(); got != agent.StatusAttention {
		t.Fatalf("status = %s after one reading, want attention", got)
	}
	screenIs("noprompt", false)
	seen = e.d.checkResumed(seen)
	screenIs("busy", true)
	seen = e.d.checkResumed(seen)
	if got := a.Status(); got != agent.StatusAttention {
		t.Fatalf("status = %s, readings were not in a row, want attention", got)
	}
	e.d.checkResumed(seen)
	if got := a.Status(); got != agent.StatusBusy {
		t.Fatalf("status = %s after two readings in a row, want busy", got)
	}
}

// After Esc a waiting message must not start a new turn at once.
func TestInterruptHookHoldsDelivery(t *testing.T) {
	needPTY(t)
	e := newEnv(t, nil)
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() { e.d.Run(ctx); close(done) }()
	defer func() { cancel(); <-done }()
	if err := e.d.StartAgent("w", "a", "", false); err != nil {
		t.Fatal(err)
	}
	id := e.agentID(t, "a")
	a, _ := e.d.Agent("w", "a")
	eventually(t, "the input box", func() bool { return a.ScreenState().InputVisible })
	e.d.onHook(id, hook.Report{Event: "UserPromptSubmit"})
	if _, err := e.d.router.Send("w", "b", "a", "hello"); err != nil {
		t.Fatal(err)
	}
	e.d.onHook(id, hook.Report{Event: "Interrupt"})
	time.Sleep(1500 * time.Millisecond) // more than one delivery tick
	if got := e.lines(id); got != "" {
		t.Fatalf("typed into the agent right after Esc: %q", got)
	}
}

// Claude Code before 2.1.335 stops at a "Settings Warning" dialog on every
// start when the settings name a hook event it does not know.
func TestInterruptHookOnlyWhenClaudeKnowsIt(t *testing.T) {
	needPTY(t)
	for _, tc := range []struct {
		name, version string
		err           error
		want          bool
	}{
		{"new", "2.1.335 (Claude Code)", nil, true},
		{"old", "2.1.334 (Claude Code)", nil, false},
		{"unknown", "", errors.New("no version"), false},
	} {
		t.Run(tc.name, func(t *testing.T) {
			e := newEnv(t, func(o *Options) {
				o.ClaudeVersion = func(context.Context) (string, error) { return tc.version, tc.err }
			})
			if err := e.d.StartAgent("w", "a", "", false); err != nil {
				t.Fatal(err)
			}
			b, err := os.ReadFile(filepath.Join(e.opts.RuntimeRoot, e.agentID(t, "a"), "settings.json"))
			if err != nil {
				t.Fatal(err)
			}
			var s struct{ Hooks map[string]any }
			if err := json.Unmarshal(b, &s); err != nil {
				t.Fatal(err)
			}
			if _, got := s.Hooks["Interrupt"]; got != tc.want {
				t.Fatalf("Interrupt registered = %v, want %v", got, tc.want)
			}
		})
	}
}

// Esc with a prompt in the queue: Claude Code starts the queued prompt at once
// and runs no UserPromptSubmit for it (that one ran when it was queued).
func TestQueuedPromptAfterInterruptTurnsBusy(t *testing.T) {
	needPTY(t)
	e := newEnv(t, nil)
	if err := e.d.StartAgent("w", "a", "", false); err != nil {
		t.Fatal(err)
	}
	id := e.agentID(t, "a")
	a, _ := e.d.Agent("w", "a")
	eventually(t, "the input box", func() bool { return a.ScreenState().InputVisible })
	if err := a.Inject([]byte("busy\r")); err != nil {
		t.Fatal(err)
	}
	eventually(t, "the busy footer", func() bool { return a.ScreenState().Busy })
	twice := func() { e.d.checkResumed(e.d.checkResumed(nil)) }

	e.d.onHook(id, hook.Report{Event: "UserPromptSubmit"})
	e.d.onHook(id, hook.Report{Event: "Interrupt"})
	twice()
	if got := a.Status(); got != agent.StatusBusy {
		t.Fatalf("status = %s while the queued prompt runs, want busy", got)
	}
	// After Stop the footer can stay for as long as other Stop hooks run. No
	// hook would end a busy set here, so Stop must win.
	e.d.onHook(id, hook.Report{Event: "Stop"})
	twice()
	if got := a.Status(); got != agent.StatusIdle {
		t.Fatalf("status = %s after Stop, want idle", got)
	}
}
