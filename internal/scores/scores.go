// Package scores keeps Radium's high score tables, one per difficulty, in a
// JSON file that is replaced atomically on every change.
package scores

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"time"
	"unicode"
)

// Entry is one row of a high score table.
type Entry struct {
	Name       string    `json:"name"`
	Score      int64     `json:"score"`
	Level      int       `json:"level"`      // highest level reached (1..)
	Difficulty string    `json:"difficulty"` // difficulty id
	Date       time.Time `json:"date"`
}

// Store is a set of tables guarded by a mutex and backed by a file.
type Store struct {
	mu           sync.RWMutex
	path         string
	size         int
	difficulties []string
	tables       map[string][]Entry
}

type fileFormat struct {
	Version int                `json:"version"`
	Tables  map[string][]Entry `json:"tables"`
}

// ErrInvalid is returned for entries that fail validation.
var ErrInvalid = errors.New("invalid score entry")

// Open loads (or creates) the store at dir/scores.json.
func Open(dir string, size int, difficulties []string) (*Store, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	s := &Store{path: filepath.Join(dir, "scores.json"), size: size, difficulties: difficulties, tables: map[string][]Entry{}}
	for _, d := range difficulties {
		s.tables[d] = []Entry{}
	}
	data, err := os.ReadFile(s.path)
	switch {
	case errors.Is(err, os.ErrNotExist):
		return s, nil
	case err != nil:
		return nil, err
	}
	var f fileFormat
	if err := json.Unmarshal(data, &f); err != nil {
		// Keep the broken file for inspection and start afresh.
		_ = os.Rename(s.path, s.path+".corrupt-"+time.Now().UTC().Format("20060102T150405"))
		return s, nil
	}
	for d, list := range f.Tables {
		if _, ok := s.tables[d]; !ok {
			continue
		}
		s.tables[d] = trim(sortEntries(list), size)
	}
	return s, nil
}

// Path returns the backing file.
func (s *Store) Path() string { return s.path }

func sortEntries(l []Entry) []Entry {
	sort.SliceStable(l, func(i, j int) bool {
		if l[i].Score != l[j].Score {
			return l[i].Score > l[j].Score
		}
		return l[i].Date.Before(l[j].Date) // earlier holder keeps the rank
	})
	return l
}

func trim(l []Entry, n int) []Entry {
	if len(l) > n {
		return l[:n]
	}
	return l
}

// CleanName normalises a player name: letters, digits, space, - _ . ! only,
// collapsed spaces, at most max runes. Returns "" when nothing is left.
func CleanName(name string, max int) string {
	var b strings.Builder
	space := false
	n := 0
	for _, r := range strings.TrimSpace(name) {
		if n >= max {
			break
		}
		switch {
		case unicode.IsLetter(r) || unicode.IsDigit(r) || strings.ContainsRune("-_.!", r):
			if space && b.Len() > 0 {
				b.WriteRune(' ')
				n++
				if n >= max {
					break
				}
			}
			space = false
			b.WriteRune(r)
			n++
		case unicode.IsSpace(r):
			space = true
		}
	}
	return strings.TrimSpace(b.String())
}

// Qualifies reports the rank (1-based) score would get in difficulty's
// table, or 0 when it would not make it.
func (s *Store) Qualifies(difficulty string, score int64) int {
	s.mu.RLock()
	defer s.mu.RUnlock()
	l, ok := s.tables[difficulty]
	if !ok || score <= 0 {
		return 0
	}
	for i, e := range l {
		if score > e.Score {
			return i + 1
		}
	}
	if len(l) < s.size {
		return len(l) + 1
	}
	return 0
}

// Add inserts e and returns its rank (1-based) or 0 when it did not make
// the table. The file is rewritten only when the table changed.
func (s *Store) Add(e Entry) (int, error) {
	if e.Name == "" || e.Score <= 0 || e.Level < 1 {
		return 0, ErrInvalid
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	l, ok := s.tables[e.Difficulty]
	if !ok {
		return 0, fmt.Errorf("%w: unknown difficulty %q", ErrInvalid, e.Difficulty)
	}
	if e.Date.IsZero() {
		e.Date = time.Now().UTC()
	}
	l = append(append([]Entry{}, l...), e)
	l = trim(sortEntries(l), s.size)
	rank := 0
	for i := range l {
		if l[i] == e {
			rank = i + 1
			break
		}
	}
	if rank == 0 {
		return 0, nil
	}
	old := s.tables[e.Difficulty]
	s.tables[e.Difficulty] = l
	if err := s.saveLocked(); err != nil {
		s.tables[e.Difficulty] = old
		return 0, err
	}
	return rank, nil
}

// Table returns a copy of one table ("" or "all": every entry of every
// table, best first).
func (s *Store) Table(difficulty string) []Entry {
	s.mu.RLock()
	defer s.mu.RUnlock()
	if difficulty == "" || difficulty == "all" {
		var all []Entry
		for _, d := range s.difficulties {
			all = append(all, s.tables[d]...)
		}
		return sortEntries(all)
	}
	return append([]Entry{}, s.tables[difficulty]...)
}

// Tables returns copies of all tables.
func (s *Store) Tables() map[string][]Entry {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make(map[string][]Entry, len(s.tables))
	for d, l := range s.tables {
		out[d] = append([]Entry{}, l...)
	}
	return out
}

func (s *Store) saveLocked() error {
	data, err := json.MarshalIndent(fileFormat{Version: 1, Tables: s.tables}, "", " ")
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(s.path), ".scores-*.tmp")
	if err != nil {
		return err
	}
	name := tmp.Name()
	defer os.Remove(name) // no-op after a successful rename
	if _, err := tmp.Write(data); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Chmod(0o600); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Sync(); err != nil {
		tmp.Close()
		return err
	}
	if err := tmp.Close(); err != nil {
		return err
	}
	return os.Rename(name, s.path)
}
