package daemon

import (
	"github.com/KarvinNanda/relaydeck/internal/agent"
	"github.com/KarvinNanda/relaydeck/internal/hook"
)

// onHook handles one hook report (ruling 5). The hook client gives up after
// 2 s, so this stays quick: it only sets state and calls Kick, never Tick.
// The identity comes from the agent token (auth.AgentID), never the body.
func (d *Daemon) onHook(agentID string, r hook.Report) {
	t, ok := d.reg.owner(agentID)
	if !ok {
		return
	}
	st, ok := hook.StatusFor(r)
	if !ok {
		return
	}
	if r.Event == "SessionEnd" && r.SessionID != "" {
		// Each hook is its own process, so after /clear or /resume the old
		// session's SessionEnd can land after the new SessionStart. It says
		// nothing about the session that runs now.
		if _, f, err := d.folderSnapshot(t.WS, t.Folder); err == nil && f.SessionID != "" && f.SessionID != r.SessionID {
			return
		}
	}
	if hook.Leaving(r) {
		// The process is gone in about half a second and then reads stopped.
		// Until then the last status stays, so the UI does not show an agent
		// that starts. Delivery must not type into it (agentsAdapter.Status).
		d.leaving.Store(agentID, true)
		d.interrupted.Delete(agentID)
		return
	}
	d.leaving.Delete(agentID)
	if r.Event == "Stop" || r.Event == "UserPromptSubmit" {
		// The turn that read the messages ended, or the agent moved on to a
		// new turn: the messages it read are final.
		d.router.Confirm(agentID)
	}
	if r.Event == "Interrupt" {
		// Before the status turns idle, so no Tick sees idle without it.
		d.deliv.Interrupted(t.WS, t.Folder)
		d.interrupted.Store(agentID, true)
	} else {
		d.interrupted.Delete(agentID)
	}
	if r.Event == "UserPromptSubmit" {
		// Busy first, so a Tick between the two calls cannot see "idle"
		// and nudge again while the prompt that confirms the nudge runs.
		d.mgr.SetStatus(agentID, agent.StatusBusy)
		// A prompt was really submitted: whatever the user touched before it
		// is no longer a draft.
		if a, ok := d.mgr.Get(agentID); ok {
			a.ResetTyped()
		}
		d.deliv.PromptSubmitted(t.WS, t.Folder)
	} else {
		d.mgr.SetStatus(agentID, agent.Status(st))
	}
	if r.Event == "SessionStart" {
		// /clear and /resume inside the agent move it to another session.
		d.setSessionID(t.WS, t.Folder, r.SessionID)
	}
	d.deliv.Kick()
}
