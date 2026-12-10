package scores

import (
	"os"
	"path/filepath"
	"testing"
	"time"
)

var diffs = []string{"easy", "normal"}

func TestAddAndPersist(t *testing.T) {
	dir := t.TempDir()
	s, err := Open(dir, 10, diffs)
	if err != nil {
		t.Fatal(err)
	}
	for i := 1; i <= 12; i++ {
		rank, err := s.Add(Entry{Name: "P", Score: int64(i * 100), Level: 1, Difficulty: "normal"})
		if err != nil {
			t.Fatal(err)
		}
		if i <= 12 && rank != 1 {
			t.Fatalf("entry %d rank %d", i, rank)
		}
	}
	if r, _ := s.Add(Entry{Name: "low", Score: 50, Level: 1, Difficulty: "normal"}); r != 0 {
		t.Fatal("too low score made the table")
	}
	if q := s.Qualifies("normal", 1150); q != 2 {
		t.Fatalf("qualifies = %d", q)
	}
	s2, err := Open(dir, 10, diffs)
	if err != nil {
		t.Fatal(err)
	}
	tb := s2.Table("normal")
	if len(tb) != 10 || tb[0].Score != 1200 || tb[9].Score != 300 {
		t.Fatalf("reloaded table wrong: %+v", tb)
	}
	if _, err := s.Add(Entry{Name: "x", Score: 5, Level: 1, Difficulty: "nope"}); err == nil {
		t.Fatal("unknown difficulty accepted")
	}
}

func TestCorruptFile(t *testing.T) {
	dir := t.TempDir()
	os.WriteFile(filepath.Join(dir, "scores.json"), []byte("{not json"), 0o600)
	s, err := Open(dir, 10, diffs)
	if err != nil || len(s.Table("all")) != 0 {
		t.Fatal("corrupt file not handled")
	}
}

func TestCleanName(t *testing.T) {
	cases := map[string]string{
		"  Ace   Pilot ":         "Ace Pilot",
		"<script>":               "script",
		"\u202eevil\u200b":       "evil",
		"abcdefghijklmnopqrstuv": "abcdefghijkl",
		"   ":                    "",
	}
	for in, want := range cases {
		if got := CleanName(in, 12); got != want {
			t.Errorf("CleanName(%q) = %q, want %q", in, got, want)
		}
	}
}

func TestSessions(t *testing.T) {
	s := NewSessions(time.Hour)
	now := time.Now()
	s.now = func() time.Time { return now }
	tok := s.Issue("normal", 1)
	s.now = func() time.Time { return now.Add(2 * time.Minute) }
	if _, err := s.Check(tok, 50000, 2, 1); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Check(tok, 50000, 2, 1); err != ErrReused {
		t.Fatalf("reuse: %v", err)
	}
	tok = s.Issue("normal", 1)
	if _, err := s.Check(tok, 50_000_000, 2, 1); err != ErrImplausible {
		t.Fatalf("implausible: %v", err)
	}
	if _, err := s.Check(tok[:len(tok)-2]+"xx", 10, 1, 1); err != ErrBadToken {
		t.Fatalf("tampered: %v", err)
	}
	s.now = func() time.Time { return now.Add(2 * time.Hour) }
	if _, err := s.Check(s.Issue("normal", 1), 10, 1, 1); err != nil {
		t.Fatal("fresh token rejected")
	}
}

func TestPlausibleLevels(t *testing.T) {
	if Plausible(1000, 5, 1, 30*time.Second, 1) {
		t.Fatal("4 levels in 30 s accepted")
	}
	if !Plausible(1000, 5, 1, 10*time.Minute, 1) {
		t.Fatal("normal run rejected")
	}
}
