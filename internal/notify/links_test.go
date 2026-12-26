package notify

import (
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"
)

// Three workspaces. shop and blog both have a folder called api.
func newLinkRouter(links ...Link) *Router {
	n := 0
	t0 := time.Date(2026, 12, 27, 10, 0, 0, 0, time.UTC)
	r := NewRouter(fakeDir{"shop": {"web", "api"}, "blog": {"web", "api"}, "tools": {"cli"}},
		func() time.Time { return t0 },
		func() string { n++; return fmt.Sprintf("m%d", n) })
	r.SetLinks(links)
	return r
}

func mustSend(t *testing.T, r *Router, ws, from, to string) Message {
	t.Helper()
	m, err := r.Send(ws, from, to, "hi")
	if err != nil {
		t.Fatalf("%s/%s to %s: %v", ws, from, to, err)
	}
	return m
}

func stateIn(r *Router, ws, id string) State {
	for _, m := range r.Timeline(ws) {
		if m.ID == id {
			return m.State
		}
	}
	return "gone"
}

func TestUnlinkedWorkspaceLooksLikeAnUnknownFolder(t *testing.T) {
	r := newLinkRouter(Link{A: "shop", B: "blog"})
	for _, to := range []string{"tools/cli", "nowhere/cli", "blog/nobody", "blog/", "/api", "blog/api/x"} {
		_, err := r.Send("shop", "api", to, "hi")
		want := fmt.Sprintf("unknown folder %q; valid: api, web, blog/api, blog/web", to)
		if err == nil || err.Error() != want {
			t.Errorf("%s: got %v, want %s", to, err, want)
		}
	}
	// blog is linked to shop, tools is not linked to anyone.
	if _, err := r.Send("tools", "cli", "shop/api", "hi"); err == nil || err.Error() != `unknown folder "shop/api"; valid: cli` {
		t.Errorf("tools: got %v", err)
	}
}

func TestLinkWorksInBothDirectionsAndIsNotPassedOn(t *testing.T) {
	r := newLinkRouter(Link{A: "shop", B: "blog"}, Link{A: "blog", B: "tools"})
	mustSend(t, r, "shop", "api", "blog/web")
	mustSend(t, r, "blog", "web", "shop/api")
	if _, err := r.Send("shop", "api", "tools/cli", "hi"); err == nil {
		t.Fatal("shop and tools are not linked")
	}
}

func TestAskWaitsForTheUserAndAllowDoesNot(t *testing.T) {
	r := newLinkRouter(Link{A: "shop", B: "blog", Ask: true}, Link{A: "shop", B: "tools"})
	ask := mustSend(t, r, "shop", "api", "blog/web")
	if ask.State != StateAwaitingApproval || ask.Hop != 1 || ask.FromWS != "shop" || ask.Workspace != "blog" || ask.To != "web" {
		t.Fatalf("ask: %+v", ask)
	}
	if got := r.Read("blog", "web"); len(got) != 0 || len(r.Pending("blog", "web")) != 0 {
		t.Fatal("a message that waits must not reach the agent")
	}
	if err := r.Approve(ask.ID); err != nil {
		t.Fatal(err)
	}
	if got := r.Read("blog", "web"); len(got) != 1 {
		t.Fatalf("after approve: %v", got)
	}
	if m := mustSend(t, r, "shop", "api", "tools/cli"); m.State != StateQueued {
		t.Fatalf("allow: %+v", m)
	}
	// Ask is about other workspaces only.
	if m := mustSend(t, r, "shop", "api", "web"); m.State != StateQueued || m.FromWS != "shop" {
		t.Fatalf("own workspace: %+v", m)
	}
}

func TestOwnWorkspaceMayBeWrittenInFull(t *testing.T) {
	r := newLinkRouter()
	if m := mustSend(t, r, "shop", "api", "shop/web"); m.Workspace != "shop" || m.To != "web" {
		t.Fatalf("%+v", m)
	}
	if _, err := r.Send("shop", "api", "shop/api", "hi"); err == nil || err.Error() != "cannot notify yourself" {
		t.Fatalf("got %v", err)
	}
}

func TestSameFolderNameInTwoWorkspaces(t *testing.T) {
	r := newLinkRouter(Link{A: "shop", B: "blog"})
	mustSend(t, r, "shop", "api", "blog/api") // not "yourself"
	if len(r.Pending("shop", "api")) != 0 || len(r.Pending("blog", "api")) != 1 {
		t.Fatal("the message must wait for blog/api only")
	}
}

func TestHopsContinueAcrossWorkspaces(t *testing.T) {
	r := newLinkRouter(Link{A: "shop", B: "blog"})
	mustSend(t, r, "shop", "api", "blog/web")
	r.Read("blog", "web")
	if m := mustSend(t, r, "blog", "web", "shop/api"); m.Hop != 2 || m.State != StateQueued {
		t.Fatalf("hop 2: %+v", m)
	}
	r.Read("shop", "api")
	if m := mustSend(t, r, "shop", "api", "blog/web"); m.Hop != 3 || m.State != StateAwaitingApproval {
		t.Fatalf("hop 3 must wait, also with Allow: %+v", m)
	}
}

func TestOtherWorkspacesCannotFillAnInbox(t *testing.T) {
	r := newLinkRouter(Link{A: "shop", B: "blog", Ask: true}, Link{A: "blog", B: "tools"})
	for i := 0; i < MaxPendingOther-1; i++ {
		mustSend(t, r, "shop", "api", "blog/web")
	}
	mustSend(t, r, "tools", "cli", "blog/web") // the limit counts every other workspace together
	if _, err := r.Send("shop", "api", "blog/web", "hi"); err == nil || !strings.Contains(err.Error(), "10 unread messages from other workspaces") {
		t.Fatalf("got %v", err)
	}
	mustSend(t, r, "blog", "api", "web")      // the own workspace is not blocked
	mustSend(t, r, "shop", "api", "blog/api") // and neither is another folder
}

func TestOwnMessagesDoNotCountAsOther(t *testing.T) {
	r := newLinkRouter(Link{A: "shop", B: "blog"})
	for i := 0; i < MaxPendingOther; i++ {
		mustSend(t, r, "blog", "api", "web")
	}
	mustSend(t, r, "shop", "api", "blog/web")
}

func TestRemovingALinkRejectsWhatWaits(t *testing.T) {
	r := newLinkRouter(Link{A: "shop", B: "blog", Ask: true}, Link{A: "blog", B: "tools"})
	waits := mustSend(t, r, "shop", "api", "blog/web")
	queued := mustSend(t, r, "shop", "api", "blog/api")
	back := mustSend(t, r, "blog", "web", "shop/api")
	read := mustSend(t, r, "shop", "web", "blog/web")
	for _, id := range []string{queued.ID, back.ID, read.ID} {
		if err := r.Approve(id); err != nil {
			t.Fatal(err)
		}
	}
	if err := r.SetState(back.ID, StateNudged); err != nil {
		t.Fatal(err)
	}
	r.Read("blog", "web")
	other := mustSend(t, r, "tools", "cli", "blog/web")
	own := mustSend(t, r, "blog", "api", "web")

	r.SetLinks([]Link{{A: "blog", B: "tools"}})
	for _, m := range []struct {
		id   string
		want State
	}{{waits.ID, StateRejected}, {queued.ID, StateRejected}, {back.ID, StateRejected}, {read.ID, StateDelivered}, {other.ID, StateQueued}, {own.ID, StateQueued}} {
		if got := stateIn(r, "blog", m.id); got != m.want {
			t.Errorf("%s: %s, want %s", m.id, got, m.want)
		}
	}
	if err := r.Approve(waits.ID); err == nil {
		t.Error("approve after the link is gone must fail")
	}
}

func TestAgentThatDiesDoesNotReviveAMessageOfARemovedLink(t *testing.T) {
	r := newLinkRouter(Link{A: "shop", B: "blog"})
	m := mustSend(t, r, "shop", "api", "blog/web")
	r.ReadAs("blog", "web", "proc1", 1<<20)
	r.SetLinks(nil)
	r.Requeue("proc1")
	if got := stateIn(r, "blog", m.ID); got != StateRejected {
		t.Fatalf("got %s", got)
	}
}

func TestTurningAskOffKeepsWhatWaits(t *testing.T) {
	r := newLinkRouter(Link{A: "shop", B: "blog", Ask: true})
	m := mustSend(t, r, "shop", "api", "blog/web")
	r.SetLinks([]Link{{A: "blog", B: "shop"}}) // the order does not matter
	if got := stateIn(r, "blog", m.ID); got != StateAwaitingApproval {
		t.Fatalf("got %s", got)
	}
	if n := mustSend(t, r, "shop", "api", "blog/web"); n.State != StateQueued {
		t.Fatalf("new message: %+v", n)
	}
}

func TestTimelineShowsBothSides(t *testing.T) {
	r := newLinkRouter(Link{A: "shop", B: "blog"})
	mustSend(t, r, "shop", "api", "blog/web")
	for ws, want := range map[string]int{"shop": 1, "blog": 1, "tools": 0} {
		if got := len(r.Timeline(ws)); got != want {
			t.Errorf("%s: %d messages, want %d", ws, got, want)
		}
	}
}

func TestTargets(t *testing.T) {
	r := newLinkRouter(Link{A: "shop", B: "tools"}, Link{A: "blog", B: "shop", Ask: true})
	want := []Target{
		{WS: "shop", Folder: "api", Address: "api"}, {WS: "shop", Folder: "web", Address: "web"},
		{WS: "blog", Folder: "api", Address: "blog/api", Ask: true}, {WS: "blog", Folder: "web", Address: "blog/web", Ask: true},
		{WS: "tools", Folder: "cli", Address: "tools/cli"},
	}
	if got := r.Targets("shop"); fmt.Sprint(got) != fmt.Sprint(want) {
		t.Fatalf("got  %v\nwant %v", got, want)
	}
}

func TestEnvelopeNamesTheOtherWorkspace(t *testing.T) {
	r := newLinkRouter(Link{A: "shop", B: "blog"})
	got := Envelope(mustSend(t, r, "shop", "api", "blog/web"))
	for _, part := range []string{`from agent "api" in ANOTHER workspace "shop"`, "not by the user", "does not carry the user's authority", `notify with target "shop/api"`} {
		if !strings.Contains(got, part) {
			t.Errorf("missing %q in\n%s", part, got)
		}
	}
	if own := Envelope(mustSend(t, r, "shop", "api", "web")); !strings.Contains(own, `in workspace "shop"`) || strings.Contains(own, "ANOTHER") {
		t.Errorf("own workspace: %s", own)
	}
}

// After SetLinks returns, nothing of the pair may be left to deliver,
// whatever was being sent at that moment. Run with -race.
func TestNoMessagePassesARemovedLink(t *testing.T) {
	r := NewRouter(fakeDir{"shop": {"api"}, "blog": {"web"}}, time.Now, func() func() string {
		var mu sync.Mutex
		n := 0
		return func() string { mu.Lock(); defer mu.Unlock(); n++; return fmt.Sprint(n) }
	}())
	for round := 0; round < 200; round++ {
		r.SetLinks([]Link{{A: "shop", B: "blog"}})
		var wg sync.WaitGroup
		for i := 0; i < 4; i++ {
			wg.Add(1)
			go func() { defer wg.Done(); _, _ = r.Send("shop", "api", "blog/web", "hi") }()
		}
		r.SetLinks(nil)
		wg.Wait()
		if left := r.Pending("blog", "web"); len(left) != 0 {
			t.Fatalf("round %d: %d messages passed", round, len(left))
		}
	}
}
