package notify

import "sort"

// Link lets the agents of workspaces A and B message each other, in both
// directions. With Ask, the user approves every message between them.
type Link struct {
	A, B string
	Ask  bool
}

// Target is a folder that an agent can send to.
type Target struct {
	WS, Folder string
	Address    string // the target of notify: "folder", or "workspace/folder" in a linked workspace
	Ask        bool   // every message waits for the user's approval
}

// pairOf is the key of a link, the same for both orders.
func pairOf(a, b string) [2]string {
	if a > b {
		a, b = b, a
	}
	return [2]string{a, b}
}

// SetLinks replaces the links. In the same step it rejects every unread
// message between two workspaces that are not linked any more, so nothing is
// left that could still be approved or delivered. Send stores a message under
// the same lock, so none can slip in behind it.
func (r *Router) SetLinks(links []Link) {
	r.mu.Lock()
	defer r.mu.Unlock()
	r.links = make(map[[2]string]bool, len(links))
	for _, l := range links {
		r.links[pairOf(l.A, l.B)] = l.Ask
	}
	for _, m := range r.msgs {
		if waiting(m.State) && !r.allowed(m) {
			m.State = StateRejected
			r.publish(*m)
		}
	}
}

// allowed reports whether m may still be delivered as far as links go. Caller
// holds r.mu.
func (r *Router) allowed(m *Message) bool {
	_, linked := r.links[pairOf(m.FromWS, m.Workspace)]
	return linked || !m.crosses()
}

// Targets lists the folders an agent of ws can address: those of ws first (the
// agent itself included), then those of linked workspaces. Each part is sorted.
func (r *Router) Targets(ws string) []Target {
	r.mu.Lock()
	ask := map[string]bool{}
	var others []string
	for pair, a := range r.links {
		for i, name := range pair {
			if name == ws {
				other := pair[1-i]
				ask[other] = a
				others = append(others, other)
			}
		}
	}
	r.mu.Unlock() // the directory takes its own lock
	sort.Strings(others)

	var out []Target
	for _, name := range append([]string{ws}, others...) {
		folders := append([]string(nil), r.dir.Folders(name)...)
		sort.Strings(folders)
		for _, f := range folders {
			t := Target{WS: name, Folder: f, Address: f, Ask: ask[name]}
			if name != ws {
				t.Address = name + "/" + f
			}
			out = append(out, t)
		}
	}
	return out
}
