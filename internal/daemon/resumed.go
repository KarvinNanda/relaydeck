package daemon

import (
	"context"
	"os/exec"
	"time"

	"github.com/KarvinNanda/relaydeck/internal/agent"
	"github.com/KarvinNanda/relaydeck/internal/launch"
)

// pollResumed runs checkResumed every ResumedEvery until ctx ends.
func (d *Daemon) pollResumed(ctx context.Context) {
	t := time.NewTicker(d.opts.ResumedEvery)
	defer t.Stop()
	var seen map[string]bool
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		seen = d.checkResumed(seen)
	}
}

// checkResumed turns an agent busy when it works again without a hook that
// says so. The footer "esc to interrupt" is the only sign in two cases:
//   - the user approved a permission prompt (the status is attention)
//   - the user pressed Esc with a prompt in the queue (the status is idle
//     after Interrupt): Claude Code starts the queued prompt at once, and its
//     UserPromptSubmit already ran when it was queued
//
// An agent that is idle after Stop is left alone: the footer stays while
// other Stop hooks run, and no later hook would end a busy set then.
//
// seen holds the agents whose footer showed it at the last check, and the
// result is seen for the next one: two readings in a row are needed, because
// a half drawn screen can still show the old footer.
func (d *Daemon) checkResumed(seen map[string]bool) map[string]bool {
	next := map[string]bool{}
	for _, t := range d.targets() {
		a := d.running(t)
		if a == nil {
			continue
		}
		st := a.Status()
		_, interrupted := d.interrupted.Load(a.ID())
		if st != agent.StatusAttention && !(st == agent.StatusIdle && interrupted) {
			continue
		}
		if !a.ScreenState().Busy {
			continue
		}
		if !seen[a.ID()] {
			next[a.ID()] = true
			continue
		}
		d.mgr.SwapStatus(a.ID(), st, agent.StatusBusy)
	}
	return next
}

// knowsInterrupt asks the installed Claude Code for its version. It runs at
// every agent start, because Claude Code can update while the daemon runs.
func (d *Daemon) knowsInterrupt() bool {
	ctx, cancel := context.WithTimeout(context.Background(), claudeVersionTimeout)
	defer cancel()
	v, err := d.opts.ClaudeVersion(ctx)
	if err != nil {
		d.log.Warn("claude version unknown, starting without the Interrupt hook", "err", err)
		return false
	}
	return launch.KnowsInterrupt(v)
}

func claudeVersion(ctx context.Context) (string, error) {
	out, err := exec.CommandContext(ctx, "claude", "--version").Output()
	return string(out), err
}
