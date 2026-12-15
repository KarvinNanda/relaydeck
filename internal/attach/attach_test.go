package attach

import (
	"bytes"
	"errors"
	"io"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// Smallest headers that http.DetectContentType recognizes, padded with zeros.
func img(kind string, size int) []byte {
	var head []byte
	switch kind {
	case "png":
		head = []byte("\x89PNG\x0D\x0A\x1A\x0A")
	case "jpg":
		head = []byte("\xFF\xD8\xFF\xE0")
	case "gif":
		head = []byte("GIF89a")
	case "webp":
		head = []byte("RIFF\x00\x00\x00\x00WEBPVP8 ")
	}
	b := make([]byte, size)
	copy(b, head)
	return b
}

func files(t *testing.T, dir string) []string {
	t.Helper()
	es, err := os.ReadDir(dir)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		t.Fatal(err)
	}
	var out []string
	for _, e := range es {
		out = append(out, e.Name())
	}
	return out
}

func TestSaveImageTypes(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "attachments")
	for kind, ext := range map[string]string{"png": ".png", "jpg": ".jpg", "gif": ".gif", "webp": ".webp"} {
		data := img(kind, 2048)
		p, _, err := Save(dir, bytes.NewReader(data), "", MaxFile, MaxTotal)
		if err != nil {
			t.Fatalf("%s: %v", kind, err)
		}
		if filepath.Dir(p) != dir || !strings.HasSuffix(p, ext) || !filepath.IsAbs(p) {
			t.Fatalf("%s: path %q", kind, p)
		}
		got, err := os.ReadFile(p)
		if err != nil || !bytes.Equal(got, data) {
			t.Fatalf("%s: content differs (%v)", kind, err)
		}
		if runtime.GOOS != "windows" {
			if fi, _ := os.Stat(p); fi.Mode().Perm() != 0o600 {
				t.Fatalf("%s: file mode %v", kind, fi.Mode().Perm())
			}
			if fi, _ := os.Stat(dir); fi.Mode().Perm() != 0o700 {
				t.Fatalf("dir mode %v", fi.Mode().Perm())
			}
		}
	}
}

// Any file can be attached (#NN): a PDF, a spreadsheet, plain text. The saved
// name keeps the user's file name after a random prefix, so the agent sees
// what it is.
func TestSaveAnyFile(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "attachments")
	for name, data := range map[string][]byte{
		"Laporan Q3.pdf": append([]byte("%PDF-1.4\n"), make([]byte, 3000)...),
		"data.xlsx":      append([]byte("PK\x03\x04"), make([]byte, 3000)...),
		"notes.csv":      []byte("a,b\n1,2\n"),
		"diagram.svg":    []byte(`<svg xmlns="http://www.w3.org/2000/svg"></svg>`),
		"README":         []byte("just text"),
	} {
		p, n, err := Save(dir, bytes.NewReader(data), name, MaxFile, MaxTotal)
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		want := strings.ReplaceAll(name, " ", "_")
		if filepath.Dir(p) != dir || !filepath.IsAbs(p) || !nameRe.MatchString(filepath.Base(p)) || !strings.HasSuffix(p, "-"+want) {
			t.Fatalf("%s: path %q, want <prefix>-%s in %s", name, p, want, dir)
		}
		if got, err := os.ReadFile(p); err != nil || !bytes.Equal(got, data) || n != int64(len(data)) {
			t.Fatalf("%s: content differs (%v, n=%d)", name, err, n)
		}
		if runtime.GOOS != "windows" {
			if fi, _ := os.Stat(p); fi.Mode().Perm() != 0o600 {
				t.Fatalf("%s: file mode %v", name, fi.Mode().Perm())
			}
		}
	}
}

// nameRe is every name Save may write: 16 hex, a dash, then letters, digits,
// dot, dash and underscore only.
var nameRe = regexp.MustCompile(`^[0-9a-f]{16}-[\p{L}\p{N}._-]+$`)

// The client chooses the file name, and the returned path is pasted into the
// terminal as a bracketed paste. So the name can never hold a path part, a
// control character (ESC [ 201 ~ would end the paste and type the rest), a
// shell or format character, or start with a dot or a dash.
func TestSaveNameIsSanitized(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "attachments")
	for _, c := range []struct{ in, want string }{
		{"../../etc/passwd", "passwd"},
		{`C:\Users\x\evil.txt`, "evil.txt"},
		{"a\x1b[201~b\r\nrm -rf ~.txt", "a_201_b_rm_-rf_.txt"},
		{".bashrc", "bashrc"},
		{"-rf", "rf"},
		{"", "file"},
		{"...", "file"},
		{"\u202Egnp.exe", "gnp.exe"},
		{"Résumé (final).pdf", "Résumé_final_.pdf"},
		{"$(whoami)`id`.txt", "whoami_id_.txt"},
		{"name.", "name"},
		{strings.Repeat("a", 300) + ".pdf", strings.Repeat("a", 60) + ".pdf"},
		{"x." + strings.Repeat("b", 70), "x." + strings.Repeat("b", 58)},
		{"Re\u0301sume\u0301.pdf", "Résumé.pdf"},
	} {
		p, _, err := Save(dir, strings.NewReader("hello"), c.in, MaxFile, MaxTotal)
		if err != nil {
			t.Fatalf("%q: %v", c.in, err)
		}
		base := filepath.Base(p)
		if filepath.Dir(p) != dir || !nameRe.MatchString(base) || base[17:] != c.want {
			t.Fatalf("%q: saved as %q, want <prefix>-%s in %s", c.in, base, c.want, dir)
		}
	}
}

// An image keeps the type its bytes show, whatever its name says, so Claude
// Code turns the path into [Image #N]. A file whose name claims an image type
// but whose bytes are not one gets ".bin" added, so Claude Code does not try
// to read it as an image.
func TestSaveImageTypeFromContent(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "attachments")
	for _, c := range []struct {
		data []byte
		name string
		want string
	}{
		{img("png", 100), "shot.jpg", "-shot.png"},
		{img("jpg", 100), "photo.JPEG", "-photo.jpg"},
		{img("png", 100), "", "-image.png"},
		{img("gif", 100), "anim", "-anim.gif"},
		{[]byte("not an image"), "fake.png", "-fake.png.bin"},
		{[]byte("not an image"), "fake.WEBP", "-fake.WEBP.bin"},
	} {
		p, _, err := Save(dir, bytes.NewReader(c.data), c.name, MaxFile, MaxTotal)
		if err != nil {
			t.Fatalf("%q: %v", c.name, err)
		}
		if !strings.HasSuffix(p, c.want) {
			t.Fatalf("%q: path %q, want suffix %q", c.name, p, c.want)
		}
	}
}

func TestSaveRefusesEmpty(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "attachments")
	if _, _, err := Save(dir, strings.NewReader(""), "empty.txt", MaxFile, MaxTotal); !errors.Is(err, ErrEmpty) {
		t.Fatalf("err = %v, want ErrEmpty", err)
	}
	if f := files(t, dir); len(f) != 0 {
		t.Fatalf("files left: %v", f)
	}
}

func TestSaveSizeLimit(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "attachments")
	const max = 4096
	if _, _, err := Save(dir, bytes.NewReader(img("png", max)), "", max, MaxTotal); err != nil {
		t.Fatalf("exactly max: %v", err)
	}
	if _, _, err := Save(dir, bytes.NewReader(img("png", max+1)), "", max, MaxTotal); !errors.Is(err, ErrTooLarge) {
		t.Fatalf("max+1: err = %v, want ErrTooLarge", err)
	}
	if f := files(t, dir); len(f) != 1 {
		t.Fatalf("files = %v, want only the first", f)
	}
}

func TestSaveTotalLimit(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "attachments")
	for i := 0; i < 2; i++ {
		if _, _, err := Save(dir, bytes.NewReader(img("png", 1000)), "", MaxFile, 2500); err != nil {
			t.Fatalf("save %d: %v", i, err)
		}
	}
	if _, _, err := Save(dir, bytes.NewReader(img("png", 1000)), "", MaxFile, 2500); !errors.Is(err, ErrFull) {
		t.Fatalf("third: err = %v, want ErrFull", err)
	}
	if f := files(t, dir); len(f) != 2 {
		t.Fatalf("files = %v, want the first two", f)
	}
}

func TestSaveNeedsParent(t *testing.T) {
	parent := filepath.Join(t.TempDir(), "agent")
	dir := filepath.Join(parent, "attachments")
	if _, _, err := Save(dir, bytes.NewReader(img("png", 100)), "", MaxFile, MaxTotal); err == nil {
		t.Fatal("save without the parent dir succeeded")
	}
	if _, err := os.Stat(parent); !errors.Is(err, os.ErrNotExist) {
		t.Fatalf("parent was created: %v", err)
	}
}

func TestSaveNamesAreUnique(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "attachments")
	seen := map[string]bool{}
	for i := 0; i < 50; i++ {
		p, _, err := Save(dir, bytes.NewReader(img("png", 64)), "", MaxFile, MaxTotal)
		if err != nil {
			t.Fatal(err)
		}
		if seen[p] {
			t.Fatalf("duplicate name %s", p)
		}
		seen[p] = true
	}
}

// A symlinked attachments dir (an agent can create one in its runtime dir)
// is refused, and nothing is written where it points (#72).
func TestSaveRefusesSymlinkedDir(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("symlinks need extra rights on windows")
	}
	parent := t.TempDir()
	outside := t.TempDir()
	if err := os.Symlink(outside, filepath.Join(parent, "attachments")); err != nil {
		t.Fatal(err)
	}
	if _, _, err := Save(filepath.Join(parent, "attachments"), bytes.NewReader(img("png", 100)), "", MaxFile, MaxTotal); !errors.Is(err, ErrUnsafeDir) {
		t.Fatalf("err = %v, want ErrUnsafeDir", err)
	}
	if f := files(t, outside); len(f) != 0 {
		t.Fatalf("wrote through the symlink: %v", f)
	}
}

// A runtime dir that is itself a symlink is refused too (#72).
func TestSaveRefusesSymlinkedParent(t *testing.T) {
	if runtime.GOOS == "windows" {
		t.Skip("symlinks need extra rights on windows")
	}
	base := t.TempDir()
	real := t.TempDir()
	link := filepath.Join(base, "agent")
	if err := os.Symlink(real, link); err != nil {
		t.Fatal(err)
	}
	if _, _, err := Save(filepath.Join(link, "attachments"), bytes.NewReader(img("png", 100)), "", MaxFile, MaxTotal); !errors.Is(err, ErrUnsafeDir) {
		t.Fatalf("err = %v, want ErrUnsafeDir", err)
	}
	if f := files(t, real); len(f) != 0 {
		t.Fatalf("created in the symlink target: %v", f)
	}
}

// Concurrent saves never pass the total cap together (#72).
func TestSaveTotalLimitConcurrent(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "attachments")
	const each, total = 1000, 5500
	var wg sync.WaitGroup
	var ok atomic.Int32
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func() {
			defer wg.Done()
			if _, _, err := Save(dir, bytes.NewReader(img("png", each)), "", MaxFile, total); err == nil {
				ok.Add(1)
			}
		}()
	}
	wg.Wait()
	if got := ok.Load(); got != 5 {
		t.Fatalf("%d saves succeeded, want exactly 5 under a %d byte cap", got, total)
	}
}

// A stalled upload (the client stops sending mid-body) must not block
// another upload to the same dir (#72 review).
func TestSaveStalledUploadDoesNotBlockOthers(t *testing.T) {
	dir := filepath.Join(t.TempDir(), "agent", "attachments")
	if err := os.MkdirAll(filepath.Dir(dir), 0o700); err != nil {
		t.Fatal(err)
	}
	pr, pw := io.Pipe()
	stalled := make(chan error, 1)
	go func() {
		_, _, err := Save(dir, pr, "", MaxFile, MaxTotal)
		stalled <- err
	}()
	if _, err := pw.Write(img("png", 600)); err != nil { // past the 512-byte sniff, then silence
		t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() {
		_, _, err := Save(dir, bytes.NewReader(img("png", 100)), "", MaxFile, MaxTotal)
		done <- err
	}()
	select {
	case err := <-done:
		if err != nil {
			t.Fatalf("second save: %v", err)
		}
	case <-time.After(2 * time.Second):
		t.Fatal("a stalled upload blocked another save")
	}
	pw.CloseWithError(errors.New("client went away"))
	if err := <-stalled; err == nil {
		t.Fatal("the broken upload succeeded")
	}
	if f := files(t, dir); len(f) != 1 {
		t.Fatalf("files = %v, want only the finished one", f)
	}
}
