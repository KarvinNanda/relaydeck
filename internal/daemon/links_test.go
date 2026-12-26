package daemon

import (
	"errors"
	"os"
	"strings"
	"testing"

	"github.com/KarvinNanda/relaydeck/internal/config"
	"github.com/KarvinNanda/relaydeck/internal/notify"
)

// linkEnv has the workspaces w (folders of newEnv), v and x (one folder each).
func linkEnv(t *testing.T) *testEnv {
	t.Helper()
	e := newEnv(t, nil)
	for _, ws := range []string{"v", "x"} {
		if err := e.d.AddWorkspace(ws); err != nil {
			t.Fatal(err)
		}
		if _, err := e.d.AddFolder(ws, config.Folder{Name: "a", Path: t.TempDir()}); err != nil {
			t.Fatal(err)
		}
	}
	return e
}

func TestSetAndRemoveLink(t *testing.T) {
	e := linkEnv(t)
	send := func() (notify.Message, error) { return e.d.router.Send("w", "a", "v/a", "hi") }
	if _, err := send(); err == nil {
		t.Fatal("off by default")
	}
	if err := e.d.SetLink("w", "v", true); err != nil {
		t.Fatal(err)
	}
	if m, err := send(); err != nil || m.State != notify.StateAwaitingApproval {
		t.Fatalf("ask: %+v %v", m, err)
	}
	if err := e.d.SetLink("v", "w", false); err != nil { // the same pair, other order
		t.Fatal(err)
	}
	if got := e.d.State().Links; len(got) != 1 || got[0] != (LinkState{A: "v", B: "w", Ask: false}) {
		t.Fatalf("state: %+v", got)
	}
	if m, err := send(); err != nil || m.State != notify.StateQueued {
		t.Fatalf("allow: %+v %v", m, err)
	}
	if err := e.d.RemoveLink("w", "v"); err != nil {
		t.Fatal(err)
	}
	if _, err := send(); err == nil {
		t.Fatal("removed")
	}
	for _, m := range e.d.router.Timeline("v") {
		if m.State != notify.StateRejected {
			t.Errorf("%s is still %s", m.ID, m.State)
		}
	}
	if err := e.d.RemoveLink("w", "v"); !errors.Is(err, ErrNotFound) {
		t.Errorf("second remove: %v", err)
	}
	if err := e.d.SetLink("w", "nope", true); !errors.Is(err, ErrNotFound) {
		t.Errorf("unknown workspace: %v", err)
	}
	if err := e.d.SetLink("w", "w", true); !errors.Is(err, ErrInvalid) {
		t.Errorf("itself: %v", err)
	}
}

func TestLinksAreUsedFromTheStart(t *testing.T) {
	e := newEnv(t, func(o *Options) {
		o.Config.Workspaces = append(o.Config.Workspaces, config.Workspace{Name: "v", Folders: []config.Folder{{Name: "z", Path: t.TempDir()}}})
		o.Config.Links = []config.Link{{Between: [2]string{"w", "v"}}}
	})
	if m, err := e.d.router.Send("w", "a", "v/z", "hi"); err != nil || m.State != notify.StateAwaitingApproval {
		t.Fatalf("%+v %v", m, err)
	}
}

func TestHandEditedLinksCountAfterTheNextSave(t *testing.T) {
	e := linkEnv(t)
	if err := e.d.SetLink("w", "v", false); err != nil {
		t.Fatal(err)
	}
	path := e.d.opts.ConfigPath
	data, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	cut := strings.Index(string(data), "links:")
	if cut < 0 {
		t.Fatalf("no links in\n%s", data)
	}
	if err := os.WriteFile(path, data[:cut], 0o600); err != nil {
		t.Fatal(err)
	}
	if err := e.d.AddWorkspace("later"); err != nil {
		t.Fatal(err)
	}
	if _, err := e.d.router.Send("w", "a", "v/a", "hi"); err == nil {
		t.Fatal("the link was removed by hand")
	}
}

func TestANewWorkspaceDoesNotGetTheLinksOfAnOldOne(t *testing.T) {
	e := linkEnv(t)
	if err := e.d.SetLink("v", "x", false); err != nil {
		t.Fatal(err)
	}
	if err := e.d.RemoveWorkspace("v"); err != nil {
		t.Fatal(err)
	}
	if err := e.d.AddWorkspace("v"); err != nil {
		t.Fatal(err)
	}
	if _, err := e.d.AddFolder("v", config.Folder{Name: "a", Path: t.TempDir()}); err != nil {
		t.Fatal(err)
	}
	if _, err := e.d.router.Send("v", "a", "x/a", "hi"); err == nil || len(e.d.State().Links) != 0 {
		t.Fatalf("got %v, links %+v", err, e.d.State().Links)
	}
}

// v/a and x/a have the same folder name: the approval belongs to x/a only.
func TestApprovalCountBelongsToTheReceiver(t *testing.T) {
	e := linkEnv(t)
	if err := e.d.SetLink("v", "x", true); err != nil {
		t.Fatal(err)
	}
	if _, err := e.d.router.Send("v", "a", "x/a", "hi"); err != nil {
		t.Fatal(err)
	}
	for _, w := range e.d.State().Workspaces {
		want := 0
		if w.Name == "x" {
			want = 1
		}
		for _, f := range w.Folders {
			if f.AwaitingApproval != want && f.Name == "a" {
				t.Errorf("%s/%s: %d, want %d", w.Name, f.Name, f.AwaitingApproval, want)
			}
		}
	}
}
