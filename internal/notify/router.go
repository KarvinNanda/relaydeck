// Package notify is the in-memory message store and hop-limit logic for agent
// to agent messages. It never touches processes or terminals.
package notify

import (
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"time"
	"unicode/utf8"
)

type State string

const (
	StateQueued           State = "queued"
	StateHeldExternal     State = "held_external"
	StateHeldDraft        State = "held_draft"
	StateNudged           State = "nudged"
	StateAwaitingApproval State = "awaiting_approval"
	// StateDelivered is set only by Read (the agent really pulled it), never by typing the nudge.
	StateDelivered State = "delivered"
	StateRejected  State = "rejected"
)

const (
	MaxBody  = 16 << 10
	HopLimit = 3
	// MaxPendingPerTarget caps unread messages (including held ones) per target agent.
	MaxPendingPerTarget = 50
	// MaxPendingOther caps how many of those may come from other workspaces, so
	// a linked workspace cannot block the messages of the own one.
	MaxPendingOther = 10
	// MaxFinishedPerWorkspace caps delivered and rejected messages kept per workspace.
	// The oldest are dropped when a new message arrives. Pending messages are never dropped.
	MaxFinishedPerWorkspace = 500
	// MaxRequeues caps how often one message goes back to queued after the agent
	// that read it exited. Past it the message stays delivered (poison message).
	MaxRequeues = 3
)

type Message struct {
	ID        string    `json:"id"`
	Workspace string    `json:"workspace"`      // of the receiver
	FromWS    string    `json:"from_workspace"` // of the sender
	From      string    `json:"from"`
	To        string    `json:"to"`
	Body      string    `json:"body"`
	Hop       int       `json:"hop"`
	Created   time.Time `json:"created"`
	State     State     `json:"state"`

	// reading is set while the agent has read the message but its turn has not
	// ended (see Confirm and Requeue). Such a message is never pruned.
	reading  bool
	requeues int
}

// crosses reports whether the message goes from one workspace to another.
func (m Message) crosses() bool { return m.FromWS != m.Workspace }

// Errors of Approve and Reject, so the HTTP layer can tell 404 from 409.
var (
	ErrUnknownMessage      = errors.New("unknown message")
	ErrNotAwaitingApproval = errors.New("not awaiting_approval")
)

// Directory lists the valid folder names of a workspace.
type Directory interface{ Folders(ws string) []string }

type agentKey struct{ ws, agent string }

type Router struct {
	// Log (may be nil) gets a warning when a message hits MaxRequeues.
	Log *slog.Logger

	dir   Directory
	now   func() time.Time
	newID func() string

	mu      sync.Mutex
	links   map[[2]string]bool // workspaces that may message each other, and whether the user approves each message
	msgs    []*Message         // creation order
	byID    map[string]*Message
	hop     map[agentKey]int
	closed  map[string]bool       // agent ids whose process is gone: later reads are untracked
	reads   map[string][]*Message // by agent id: read since that agent's last turn start, not yet confirmed
	subs    map[int]chan Message
	nextSub int
}

func NewRouter(dir Directory, now func() time.Time, newID func() string) *Router {
	return &Router{
		dir: dir, now: now, newID: newID,
		byID:   map[string]*Message{},
		hop:    map[agentKey]int{},
		reads:  map[string][]*Message{},
		closed: map[string]bool{},
		subs:   map[int]chan Message{},
	}
}

// Send validates and stores a message. The sender is not checked against the
// directory: the caller derives it from the agent token.
//
// to is a folder of ws, or "workspace/folder" for a linked workspace. An
// address without a link gets the same error as one that does not exist.
func (r *Router) Send(ws, from, to, body string) (Message, error) {
	var target Target
	var valid []string
	for _, t := range r.Targets(ws) {
		valid = append(valid, t.Address)
		if to == t.Address || to == t.WS+"/"+t.Folder {
			target = t
		}
	}
	unknown := fmt.Errorf("unknown folder %q; valid: %s", to, strings.Join(valid, ", "))
	if target.Folder == "" {
		return Message{}, unknown
	}
	if target.WS == ws && target.Folder == from {
		return Message{}, errors.New("cannot notify yourself")
	}
	if body == "" {
		return Message{}, errors.New("body is empty")
	}
	if len(body) > MaxBody {
		return Message{}, fmt.Errorf("body is %d bytes, the limit is %d", len(body), MaxBody)
	}
	if !utf8.ValidString(body) {
		return Message{}, errors.New("body is not valid UTF-8")
	}

	r.mu.Lock()
	defer r.mu.Unlock()
	ask, linked := r.links[pairOf(ws, target.WS)]
	if target.WS != ws && !linked {
		return Message{}, unknown // the link was removed since Targets
	}
	pending, other := 0, 0
	for _, o := range r.msgs {
		if o.Workspace == target.WS && o.To == target.Folder && waiting(o.State) {
			pending++
			if o.crosses() {
				other++
			}
		}
	}
	if pending >= MaxPendingPerTarget {
		return Message{}, fmt.Errorf("%q has %d unread messages; wait until it reads them", to, MaxPendingPerTarget)
	}
	if target.WS != ws && other >= MaxPendingOther {
		return Message{}, fmt.Errorf("%q has %d unread messages from other workspaces; wait until it reads them", to, MaxPendingOther)
	}
	hop := r.hop[agentKey{ws, from}] + 1
	state := StateQueued
	if hop >= HopLimit || (target.WS != ws && ask) {
		state = StateAwaitingApproval
	}
	m := &Message{Workspace: target.WS, FromWS: ws, From: from, To: target.Folder, Body: body, Hop: hop, State: state}
	m.Created = r.now()
	m.ID = r.newID()
	r.msgs = append(r.msgs, m)
	r.byID[m.ID] = m
	r.prune(m.Workspace)
	r.publish(*m)
	return *m, nil
}

// prune drops the oldest delivered or rejected messages of ws beyond
// MaxFinishedPerWorkspace. Messages still being read are kept. Caller holds r.mu.
func (r *Router) prune(ws string) {
	finished := 0
	for _, m := range r.msgs {
		if m.Workspace == ws && finishedState(m.State) {
			finished++
		}
	}
	excess := finished - MaxFinishedPerWorkspace
	if excess <= 0 {
		return
	}
	kept := r.msgs[:0]
	for _, m := range r.msgs {
		if excess > 0 && m.Workspace == ws && finishedState(m.State) && !m.reading {
			delete(r.byID, m.ID)
			excess--
			continue
		}
		kept = append(kept, m)
	}
	for i := len(kept); i < len(r.msgs); i++ {
		r.msgs[i] = nil
	}
	r.msgs = kept
}

func finishedState(s State) bool { return s == StateDelivered || s == StateRejected }

// markRead marks m delivered and, with an agent id, remembers it for Confirm
// and Requeue. Caller holds r.mu.
func (r *Router) markRead(agentID string, m *Message) {
	m.State = StateDelivered
	if agentID == "" || r.closed[agentID] {
		return
	}
	m.reading = true
	r.reads[agentID] = append(r.reads[agentID], m)
}

// Confirm ends the turn of agent process agentID as far as reading goes: the
// messages it read are final and will not be requeued. Call it on the Stop
// hook and on a new UserPromptSubmit.
func (r *Router) Confirm(agentID string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for _, m := range r.reads[agentID] {
		m.reading = false
	}
	delete(r.reads, agentID)
}

// Requeue is for agent process agentID that exited before its turn ended: every
// message it read since the last Confirm goes back to queued, unless it was
// rejected meanwhile, and at most MaxRequeues times per message. The id is then
// closed: a read that arrives later for the same id is not tracked. The hop
// counter is left as it is.
func (r *Router) Requeue(agentID string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.closed[agentID] = true
	for _, m := range r.reads[agentID] {
		m.reading = false
		if m.State != StateDelivered {
			continue
		}
		if m.requeues >= MaxRequeues {
			if r.Log != nil {
				r.Log.Warn("message not requeued: requeue limit reached", "message_id", m.ID, "requeues", m.requeues)
			}
			continue
		}
		m.requeues++
		m.State = StateQueued
		if !r.allowed(m) {
			m.State = StateRejected
		}
		r.publish(*m)
	}
	delete(r.reads, agentID)
}

// Read is ReadN without a budget and without read tracking (no agent id): the
// messages are final at once. Production code uses ReadAs.
func (r *Router) Read(ws, agent string) []Message {
	msgs, _ := r.ReadAs(ws, agent, "", 1<<62)
	return msgs
}

// ReadN is ReadAs without read tracking.
func (r *Router) ReadN(ws, agent string, maxBytes int) (msgs []Message, remaining int) {
	return r.ReadAs(ws, agent, "", maxBytes)
}

// ReadAs returns the oldest pending (queued, held_draft, nudged) messages of
// folder `agent` while the sum of len(Envelope(m)) stays within maxBytes (always
// at least one), marks only those delivered, and reports how many remain pending
// for the next call. The caller's handling hop becomes the highest hop it read.
//
// With a non-empty agentID the messages stay requeueable until Confirm(agentID)
// (see Requeue). The id is the running agent process, not the folder, so an old
// process can never requeue what a newer process of the same folder read.
func (r *Router) ReadAs(ws, agent, agentID string, maxBytes int) (msgs []Message, remaining int) {
	r.mu.Lock()
	defer r.mu.Unlock()
	used, maxHop := 0, 0
	full := false
	for _, m := range r.msgs {
		if m.Workspace != ws || m.To != agent {
			continue
		}
		if m.State != StateQueued && m.State != StateHeldDraft && m.State != StateNudged {
			continue
		}
		size := len(Envelope(*m))
		if full || (len(msgs) > 0 && used+size > maxBytes) {
			// Strict FIFO: after the first message that does not fit, nothing later is taken.
			full = true
			remaining++
			continue
		}
		used += size
		r.markRead(agentID, m)
		if m.Hop > maxHop {
			maxHop = m.Hop
		}
		msgs = append(msgs, *m)
		r.publish(*m)
	}
	if len(msgs) > 0 {
		r.hop[agentKey{ws, agent}] = maxHop
	}
	return msgs, remaining
}

// UserPrompt records that the user typed in the agent's panel: a new turn, hop 0.
func (r *Router) UserPrompt(ws, agent string) {
	r.mu.Lock()
	defer r.mu.Unlock()
	delete(r.hop, agentKey{ws, agent})
}

// Pending lists messages to the agent that are not yet read, oldest first.
func (r *Router) Pending(ws, agent string) []Message {
	r.mu.Lock()
	defer r.mu.Unlock()
	var out []Message
	for _, m := range r.msgs {
		if m.Workspace != ws || m.To != agent {
			continue
		}
		switch m.State {
		case StateQueued, StateHeldExternal, StateHeldDraft, StateNudged:
			out = append(out, *m)
		}
	}
	return out
}

// inFlight reports whether s is a state a message can be in while waiting to be read.
func inFlight(s State) bool {
	switch s {
	case StateQueued, StateHeldExternal, StateHeldDraft, StateNudged:
		return true
	}
	return false
}

// waiting reports whether nobody has read the message yet and somebody still can.
func waiting(s State) bool { return inFlight(s) || s == StateAwaitingApproval }

// SetState moves a message between the in-flight states (queued, held_external,
// held_draft, nudged). It refuses any other current or target state: delivered is
// reachable only through Read, queued from awaiting_approval only through Approve,
// rejected only through Reject. This keeps a stale snapshot from reviving a
// delivered message or skipping the user's approval.
func (r *Router) SetState(id string, s State) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	m, ok := r.byID[id]
	if !ok {
		return fmt.Errorf("unknown message %q", id)
	}
	if !inFlight(m.State) || !inFlight(s) {
		return fmt.Errorf("cannot change message %q from %s to %s", id, m.State, s)
	}
	m.State = s
	r.publish(*m)
	return nil
}

// Approve moves an awaiting_approval message to queued.
func (r *Router) Approve(id string) error { return r.resolve(id, StateQueued) }

// Reject moves an awaiting_approval message to rejected.
func (r *Router) Reject(id string) error { return r.resolve(id, StateRejected) }

func (r *Router) resolve(id string, to State) error {
	r.mu.Lock()
	defer r.mu.Unlock()
	m, ok := r.byID[id]
	if !ok {
		return fmt.Errorf("%w %q", ErrUnknownMessage, id)
	}
	if m.State != StateAwaitingApproval {
		return fmt.Errorf("message %q is %s, %w", id, m.State, ErrNotAwaitingApproval)
	}
	m.State = to
	r.publish(*m)
	return nil
}

// Drop rejects every message to folder to of ws that is still waiting (in
// flight or awaiting approval), for a folder that was removed from the
// config: nothing can read them any more. It returns how many it rejected.
// Delivered messages stay as they are.
func (r *Router) Drop(ws, to string) int {
	r.mu.Lock()
	defer r.mu.Unlock()
	n := 0
	for _, m := range r.msgs {
		if m.Workspace != ws || m.To != to || !waiting(m.State) {
			continue
		}
		m.State = StateRejected
		r.publish(*m)
		n++
	}
	return n
}

// Timeline returns every message to or from the workspace, oldest first.
func (r *Router) Timeline(ws string) []Message {
	r.mu.Lock()
	defer r.mu.Unlock()
	var out []Message
	for _, m := range r.msgs {
		if m.Workspace == ws || m.FromWS == ws {
			out = append(out, *m)
		}
	}
	return out
}

// Subscribe returns a channel (capacity 64) that gets a copy of every created or
// changed message. A full channel misses events; the subscriber can re-read Timeline.
// The cancel func removes and closes the channel and is safe to call twice.
func (r *Router) Subscribe() (<-chan Message, func()) {
	r.mu.Lock()
	defer r.mu.Unlock()
	id := r.nextSub
	r.nextSub++
	ch := make(chan Message, 64)
	r.subs[id] = ch
	return ch, func() {
		r.mu.Lock()
		defer r.mu.Unlock()
		if c, ok := r.subs[id]; ok {
			delete(r.subs, id)
			close(c)
		}
	}
}

// publish must be called with r.mu held.
func (r *Router) publish(m Message) {
	for _, ch := range r.subs {
		select {
		case ch <- m:
		default:
		}
	}
}
