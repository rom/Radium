package web

import (
	"io/fs"
	"path"
	"regexp"
	"strings"
	"testing"
)

// Every relative ES module import and every file referenced by index.html
// must exist in the embedded bundle.
func TestBundleComplete(t *testing.T) {
	f := FS()
	imp := regexp.MustCompile(`(?m)(?:import|export)[^'"]*from\s+['"](\.[^'"]+)['"]`)
	n := 0
	err := fs.WalkDir(f, "js", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || !strings.HasSuffix(p, ".js") {
			return err
		}
		b, _ := fs.ReadFile(f, p)
		for _, m := range imp.FindAllStringSubmatch(string(b), -1) {
			target := path.Join(path.Dir(p), m[1])
			if _, err := fs.Stat(f, target); err != nil {
				t.Errorf("%s imports missing %s", p, target)
			}
			n++
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if n < 10 {
		t.Fatalf("only %d imports found", n)
	}
	idx, _ := fs.ReadFile(f, "index.html")
	ref := regexp.MustCompile(`(?:href|src)="/([^"]+)"`)
	for _, m := range ref.FindAllStringSubmatch(string(idx), -1) {
		if _, err := fs.Stat(f, m[1]); err != nil {
			t.Errorf("index.html references missing %s", m[1])
		}
	}
	if strings.Contains(string(idx), "<script>") || strings.Contains(string(idx), "style=") {
		t.Error("inline script or style would violate the CSP")
	}
}
