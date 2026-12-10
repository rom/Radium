package scores

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"strings"
	"sync"
	"time"
)

// Sessions issues and checks game session tokens. A token is handed out when
// a game starts and must accompany the score submitted at its end. It binds
// the score to a difficulty and a start time, so the server can reject
// impossible scores (too high for the time played), and it can be used only
// once. The key is random per process: a restart only invalidates games in
// progress.
type Sessions struct {
	key  []byte
	ttl  time.Duration
	now  func() time.Time
	mu   sync.Mutex
	used map[string]time.Time // nonce -> expiry
}

type claims struct {
	Difficulty string `json:"d"`
	Start      int64  `json:"t"` // unix milliseconds
	Level      int    `json:"l"` // starting level
	Nonce      string `json:"n"`
}

// Errors returned by Check.
var (
	ErrBadToken    = errors.New("invalid session token")
	ErrExpired     = errors.New("session expired")
	ErrReused      = errors.New("session already used")
	ErrImplausible = errors.New("score is not plausible for the time played")
)

// NewSessions creates a token issuer with a random key.
func NewSessions(ttl time.Duration) *Sessions {
	k := make([]byte, 32)
	if _, err := rand.Read(k); err != nil {
		panic(err)
	}
	return &Sessions{key: k, ttl: ttl, now: time.Now, used: map[string]time.Time{}}
}

func (s *Sessions) mac(payload string) string {
	m := hmac.New(sha256.New, s.key)
	m.Write([]byte(payload))
	return base64.RawURLEncoding.EncodeToString(m.Sum(nil))
}

// Issue returns a token for a game started now.
func (s *Sessions) Issue(difficulty string, startLevel int) string {
	n := make([]byte, 12)
	_, _ = rand.Read(n)
	c := claims{Difficulty: difficulty, Start: s.now().UnixMilli(), Level: startLevel, Nonce: hex.EncodeToString(n)}
	b, _ := json.Marshal(c)
	p := base64.RawURLEncoding.EncodeToString(b)
	return "r1." + p + "." + s.mac(p)
}

// Result describes a verified session.
type Result struct {
	Difficulty string
	StartLevel int
	Elapsed    time.Duration
}

// Check verifies token for a score of the given size and the level reached,
// and marks it used. scoreMult is the difficulty's score multiplier.
func (s *Sessions) Check(token string, score int64, level int, scoreMult float64) (Result, error) {
	parts := strings.Split(token, ".")
	if len(parts) != 3 || parts[0] != "r1" {
		return Result{}, ErrBadToken
	}
	if !hmac.Equal([]byte(s.mac(parts[1])), []byte(parts[2])) {
		return Result{}, ErrBadToken
	}
	raw, err := base64.RawURLEncoding.DecodeString(parts[1])
	if err != nil {
		return Result{}, ErrBadToken
	}
	var c claims
	if err := json.Unmarshal(raw, &c); err != nil {
		return Result{}, ErrBadToken
	}
	now := s.now()
	start := time.UnixMilli(c.Start)
	elapsed := now.Sub(start)
	if elapsed < 0 || elapsed > s.ttl {
		return Result{}, ErrExpired
	}
	if !Plausible(score, level, c.Level, elapsed, scoreMult) {
		return Result{}, ErrImplausible
	}

	s.mu.Lock()
	defer s.mu.Unlock()
	for n, exp := range s.used {
		if now.After(exp) {
			delete(s.used, n)
		}
	}
	if _, ok := s.used[c.Nonce]; ok {
		return Result{}, ErrReused
	}
	s.used[c.Nonce] = start.Add(s.ttl)
	return Result{Difficulty: c.Difficulty, StartLevel: c.Level, Elapsed: elapsed}, nil
}

// Plausible is a generous upper bound on what a player can score: a steady
// rate per second of play plus the end-of-level bonuses for every level
// cleared, and at least 15 s per cleared level.
func Plausible(score int64, level, startLevel int, elapsed time.Duration, scoreMult float64) bool {
	if score < 0 || level < 1 || level > 999 || startLevel < 1 || level < startLevel {
		return false
	}
	cleared := level - startLevel
	secs := elapsed.Seconds()
	if float64(cleared)*15 > secs+5 {
		return false
	}
	if scoreMult <= 0 {
		scoreMult = 1
	}
	perSecond := 3000.0
	perLevel := 60000.0 + 4000*float64(level)
	limit := (secs*perSecond + float64(cleared+1)*perLevel + 20000) * scoreMult
	return float64(score) <= limit
}
