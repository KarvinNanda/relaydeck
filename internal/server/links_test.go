package server

import (
	"net/http"
	"strings"
	"testing"

	"github.com/KarvinNanda/relaydeck/internal/config"
)

func TestLinkRoutes(t *testing.T) {
	r := newRig(t, nil)
	if err := r.d.AddWorkspace("v"); err != nil {
		t.Fatal(err)
	}
	if code, body := r.api(t, "GET", "/api/state", nil); code != 200 || !strings.Contains(body, `"links":[]`) {
		t.Fatalf("state = %d %s", code, body)
	}
	if code, body := r.api(t, "PUT", "/api/links/w/v", map[string]bool{"ask": true}); code != 204 || body != "" {
		t.Fatalf("put = %d %s", code, body)
	}
	if _, body := r.api(t, "GET", "/api/state", nil); !strings.Contains(body, `"links":[{"a":"v","b":"w","ask":true}]`) {
		t.Fatalf("state: %s", body)
	}
	if code, _ := r.do(t, "DELETE", "/api/links/w/v", "", "", nil); code != 401 || len(r.d.State().Links) != 1 {
		t.Fatalf("delete without a token = %d", code)
	}
	for _, tc := range []struct {
		method, path, body string
		want               int
	}{
		{"PUT", "/api/links/w/v", `{}`, 400}, // a missing "ask" must never mean "do not ask"
		{"PUT", "/api/links/w/v", `{"ask":null}`, 400},
		{"PUT", "/api/links/w/v", ``, 400},
		{"PUT", "/api/links/w/w", `{"ask":true}`, 400},
		{"PUT", "/api/links/w/zz", `{"ask":true}`, 404},
		{"DELETE", "/api/links/w/zz", ``, 404},
		{"DELETE", "/api/links/v/w", ``, 204},
		{"DELETE", "/api/links/v/w", ``, 404},
	} {
		if code, body := r.raw(t, tc.method, tc.path, tc.body); code != tc.want {
			t.Errorf("%s %s %s = %d %s, want %d", tc.method, tc.path, tc.body, code, body, tc.want)
		}
	}
}

// An agent that knows its own token must not be able to open the wall itself.
func TestAgentCannotChangeLinks(t *testing.T) {
	needPTY(t)
	r := newRig(t, nil)
	if err := r.d.AddWorkspace("v"); err != nil {
		t.Fatal(err)
	}
	if _, err := r.d.AddFolder("v", config.Folder{Name: "z", Path: t.TempDir()}); err != nil {
		t.Fatal(err)
	}
	startAgent(t, r, "a")
	a, _ := r.d.Agent("w", "a")
	tok := r.info(t, a.ID()).Token
	if code, _ := r.do(t, "PUT", "/api/links/w/v", "", tok, map[string]bool{"ask": false}); code != http.StatusUnauthorized {
		t.Fatalf("agent token = %d, want 401", code)
	}
	if code, body := r.tool(t, tok, "list_folders", nil); code != 200 || strings.Contains(body, "v/z") {
		t.Fatalf("unlinked workspace shown: %d %s", code, body)
	}
	if err := r.d.SetLink("w", "v", true); err != nil {
		t.Fatal(err)
	}
	if _, body := r.tool(t, tok, "list_folders", nil); !strings.Contains(body, "v/z (stopped) (another workspace, the user approves each message)") {
		t.Fatalf("list_folders: %s", body)
	}
	if _, body := r.tool(t, tok, "notify", map[string]string{"target": "v/z", "message": "x"}); !strings.Contains(body, "waiting for the user to approve") || strings.Contains(body, "hop limit") {
		t.Fatalf("notify: %s", body)
	}
	// Nothing may start before the user approves.
	if _, running := r.d.Agent("v", "z"); running {
		t.Fatal("a message that waits started the agent")
	}
}
