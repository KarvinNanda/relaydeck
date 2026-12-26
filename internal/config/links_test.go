package config

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func linkConfig(links ...Link) *Config {
	return &Config{Port: DefaultPort, Workspaces: []Workspace{{Name: "shop"}, {Name: "blog"}, {Name: "tools"}}, Links: links}
}

func TestValidateLinks(t *testing.T) {
	ok := linkConfig(Link{Between: [2]string{"shop", "blog"}}, Link{Between: [2]string{"shop", "tools"}, SkipApproval: true})
	if err := ok.Validate(); err != nil {
		t.Fatal(err)
	}
	for name, tc := range map[string]struct {
		links []Link
		want  string
	}{
		"itself":              {[]Link{{Between: [2]string{"shop", "shop"}}}, "two different workspaces"},
		"unknown":             {[]Link{{Between: [2]string{"shop", "nope"}}}, `unknown workspace "nope"`},
		"empty":               {[]Link{{}}, "unknown workspace"},
		"twice, other order":  {[]Link{{Between: [2]string{"shop", "blog"}}, {Between: [2]string{"blog", "shop"}, SkipApproval: true}}, "duplicate link"},
		"twice, sorted first": {[]Link{{Between: [2]string{"blog", "shop"}}, {Between: [2]string{"shop", "blog"}}}, "duplicate link"},
	} {
		if err := linkConfig(tc.links...).Validate(); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%s: got %v, want %q", name, err, tc.want)
		}
	}
}

func TestLinksInTheFile(t *testing.T) {
	path := filepath.Join(t.TempDir(), "config.yaml")
	write := func(s string) {
		t.Helper()
		if err := os.WriteFile(path, []byte(s), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	const head = "port: 7341\nworkspaces:\n  - name: shop\n    folders: []\n  - name: blog\n    folders: []\n"
	write(head + "links:\n  - between: [shop, blog]\n")
	c, err := Load(path)
	if err != nil {
		t.Fatal(err)
	}
	// A missing skip_approval must mean: ask.
	if len(c.Links) != 1 || c.Links[0].SkipApproval {
		t.Fatalf("%+v", c.Links)
	}
	// Another change keeps the links, also one that was added by hand meanwhile.
	write(head + "links:\n  - between: [shop, blog]\n    skip_approval: true\n")
	if err := c.Update(path, func(c *Config) error { c.SetWorkspaces(append(c.Workspaces, Workspace{Name: "tools"})); return nil }); err != nil {
		t.Fatal(err)
	}
	if again, err := Load(path); err != nil || len(again.Links) != 1 || !again.Links[0].SkipApproval || len(again.Workspaces) != 3 {
		t.Fatalf("%+v %v", again, err)
	}
	for _, bad := range []string{"  - between: [shop]\n", "  - between: [shop, blog, shop]\n", "  - between: [shop, blog]\n    skip_aproval: true\n"} {
		write(head + "links:\n" + bad)
		if _, err := Load(path); err == nil {
			t.Errorf("must be refused: %q", bad)
		}
	}
}

func TestNoLinksWritesNoLinksKey(t *testing.T) {
	path := filepath.Join(t.TempDir(), "config.yaml")
	if err := linkConfig().Save(path); err != nil {
		t.Fatal(err)
	}
	if data, _ := os.ReadFile(path); strings.Contains(string(data), "links") {
		t.Fatalf("an older build refuses this file:\n%s", data)
	}
}

func TestARemovedWorkspaceTakesItsLinksAlong(t *testing.T) {
	c := linkConfig(Link{Between: [2]string{"shop", "blog"}, SkipApproval: true}, Link{Between: [2]string{"blog", "tools"}})
	c.SetWorkspaces([]Workspace{{Name: "blog"}, {Name: "tools"}})
	if len(c.Links) != 1 || c.Links[0].Between != [2]string{"blog", "tools"} {
		t.Fatalf("%+v", c.Links)
	}
	// A new workspace with the old name starts without a link.
	c.SetWorkspaces(append(c.Workspaces, Workspace{Name: "shop"}))
	if len(c.Links) != 1 {
		t.Fatalf("%+v", c.Links)
	}
}

func TestSetAndRemoveLink(t *testing.T) {
	c := linkConfig()
	c.SetLink("tools", "shop", true)
	c.SetLink("shop", "blog", false)
	c.SetLink("shop", "tools", false) // changes the first one
	c.SetLink("tools", "blog", true)
	want := []Link{{Between: [2]string{"blog", "shop"}}, {Between: [2]string{"blog", "tools"}, SkipApproval: true}, {Between: [2]string{"shop", "tools"}}}
	if !slices.Equal(c.Links, want) {
		t.Fatalf("%+v", c.Links)
	}
	if !c.RemoveLink("shop", "blog") || c.RemoveLink("shop", "blog") || len(c.Links) != 2 {
		t.Fatalf("%+v", c.Links)
	}
}

func TestUpdateErrorLeavesLinksUnchanged(t *testing.T) {
	path := filepath.Join(t.TempDir(), "config.yaml")
	c := linkConfig(Link{Between: [2]string{"shop", "blog"}})
	err := c.Update(path, func(c *Config) error { c.Links[0].SkipApproval = true; c.Links = append(c.Links, Link{}); return nil })
	if err == nil || len(c.Links) != 1 || c.Links[0].SkipApproval {
		t.Fatalf("%+v %v", c.Links, err)
	}
}
