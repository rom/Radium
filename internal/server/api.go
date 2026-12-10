package server

import (
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/rom/radium/internal/config"
	"github.com/rom/radium/internal/scores"
)

// ScoreMultiplier mirrors the client's difficulty table; it scales the
// plausibility limit for submitted scores.
var ScoreMultiplier = map[string]float64{
	"supereasy": 0.25, "easy": 0.5, "normal": 1, "hard": 1.5, "superhard": 2, "insane": 3,
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	if w.Header().Get("Cache-Control") == "" {
		w.Header().Set("Cache-Control", "no-store")
	}
	w.WriteHeader(status)
	enc := json.NewEncoder(w)
	enc.SetEscapeHTML(true)
	_ = enc.Encode(v)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]any{"error": msg})
}

// apiGuard rate-limits the API and enforces same-origin JSON for writes.
func (s *Server) apiGuard(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !strings.HasPrefix(r.URL.Path, "/api/") || r.URL.Path == "/api/health" {
			next.ServeHTTP(w, r)
			return
		}
		if !s.limiter.allow(s.clientIP(r)) {
			w.Header().Set("Retry-After", "2")
			writeError(w, http.StatusTooManyRequests, "slow down")
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			if site := r.Header.Get("Sec-Fetch-Site"); site != "" && site != "same-origin" && site != "none" {
				writeError(w, http.StatusForbidden, "cross-site request refused")
				return
			}
			if o := r.Header.Get("Origin"); o != "" && !s.sameOrigin(o, r) {
				writeError(w, http.StatusForbidden, "cross-origin request refused")
				return
			}
			mt, _, _ := mime.ParseMediaType(r.Header.Get("Content-Type"))
			if mt != "application/json" {
				writeError(w, http.StatusUnsupportedMediaType, "JSON expected")
				return
			}
			r.Body = http.MaxBytesReader(w, r.Body, int64(s.cfg.MaxBodyBytes))
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) sameOrigin(origin string, r *http.Request) bool {
	u, err := url.Parse(origin)
	if err != nil || u.Host == "" {
		return false
	}
	if s.cfg.PublicURL != "" {
		if p, err := url.Parse(s.cfg.PublicURL); err == nil && strings.EqualFold(p.Host, u.Host) {
			return true
		}
	}
	return strings.EqualFold(u.Host, r.Host)
}

func decode(r *http.Request, v any) error {
	dec := json.NewDecoder(r.Body)
	dec.DisallowUnknownFields()
	if err := dec.Decode(v); err != nil {
		return err
	}
	if dec.More() {
		return errors.New("trailing data")
	}
	_, _ = io.Copy(io.Discard, r.Body)
	return nil
}

// apiConfig gives the client the operator's game settings.
func (s *Server) apiConfig(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-cache")
	writeJSON(w, http.StatusOK, map[string]any{
		"title":             s.cfg.Title,
		"version":           Version,
		"defaultDifficulty": s.cfg.DefaultDifficulty,
		"difficulties":      config.Difficulties,
		"startLevel":        s.cfg.StartLevel,
		"unlockAllLevels":   s.cfg.UnlockAllLevels,
		"extraLives":        s.cfg.ExtraLives,
		"maxNameLength":     s.cfg.MaxNameLength,
		"exitURL":           s.cfg.ExitURL,
		"attract":           s.cfg.Attract,
		"requireSession":    s.cfg.RequireSession,
		"topSize":           10,
	})
}

type scoreView struct {
	Rank       int       `json:"rank"`
	Name       string    `json:"name"`
	Score      int64     `json:"score"`
	Level      int       `json:"level"`
	Difficulty string    `json:"difficulty"`
	Date       time.Time `json:"date"`
}

func view(l []scores.Entry, n int) []scoreView {
	if n > 0 && len(l) > n {
		l = l[:n]
	}
	out := make([]scoreView, len(l))
	for i, e := range l {
		out[i] = scoreView{Rank: i + 1, Name: e.Name, Score: e.Score, Level: e.Level, Difficulty: e.Difficulty, Date: e.Date}
	}
	return out
}

// apiScores: GET /api/scores[?difficulty=normal|all][&limit=10]
//
// The response always has "entries" (the requested table, best first) and
// "tables" (the top ten of every difficulty).
func (s *Server) apiScores(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	d := q.Get("difficulty")
	if d != "" && d != "all" && !config.ValidDifficulty(d) {
		writeError(w, http.StatusBadRequest, "unknown difficulty")
		return
	}
	limit := 10
	if l := q.Get("limit"); l != "" {
		n, err := strconv.Atoi(l)
		if err != nil || n < 1 {
			writeError(w, http.StatusBadRequest, "bad limit")
			return
		}
		limit = min(n, s.cfg.ScoreTableSize*len(config.Difficulties))
	}
	tables := map[string][]scoreView{}
	for k, v := range s.store.Tables() {
		tables[k] = view(v, 10)
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"difficulty": map[bool]string{true: "all", false: d}[d == ""],
		"entries":    view(s.store.Table(d), limit),
		"tables":     tables,
	})
}

type sessionRequest struct {
	Difficulty string `json:"difficulty"`
	Level      int    `json:"level"`
}

// apiSession: POST /api/session {difficulty, level} -> {token}
func (s *Server) apiSession(w http.ResponseWriter, r *http.Request) {
	var req sessionRequest
	if err := decode(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "bad request")
		return
	}
	if !config.ValidDifficulty(req.Difficulty) || req.Level < 1 || req.Level > 12 {
		writeError(w, http.StatusBadRequest, "bad difficulty or level")
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"token": s.sessions.Issue(req.Difficulty, req.Level)})
}

type submitRequest struct {
	Name       string `json:"name"`
	Score      int64  `json:"score"`
	Level      int    `json:"level"`
	Difficulty string `json:"difficulty"`
	Token      string `json:"token"`
	// Informational only (shown nowhere, but tolerated so clients can send
	// richer round summaries).
	Cycle int `json:"cycle,omitempty"`
}

// apiSubmit: POST /api/scores. Every finished round is posted here (the
// arcade launcher uses this to detect the end of a round). The entry is
// stored only when it has a name and makes the table.
func (s *Server) apiSubmit(w http.ResponseWriter, r *http.Request) {
	var req submitRequest
	if err := decode(r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "bad request")
		return
	}
	if !config.ValidDifficulty(req.Difficulty) || req.Score < 0 || req.Score > 1e12 || req.Level < 1 || req.Level > 999 {
		writeError(w, http.StatusBadRequest, "bad score")
		return
	}
	if req.Token != "" || s.cfg.RequireSession {
		res, err := s.sessions.Check(req.Token, req.Score, req.Level, ScoreMultiplier[req.Difficulty])
		if err != nil {
			s.log.Info("score rejected", "reason", err, "score", req.Score, "level", req.Level, "client", s.clientIP(r))
			writeError(w, http.StatusUnprocessableEntity, err.Error())
			return
		}
		if res.Difficulty != req.Difficulty {
			writeError(w, http.StatusUnprocessableEntity, "difficulty does not match the session")
			return
		}
	}
	name := scores.CleanName(req.Name, s.cfg.MaxNameLength)
	rank := s.store.Qualifies(req.Difficulty, req.Score)
	stored := false
	if rank > 0 && name != "" {
		var err error
		rank, err = s.store.Add(scores.Entry{Name: name, Score: req.Score, Level: req.Level, Difficulty: req.Difficulty})
		if err != nil {
			s.log.Error("saving score", "err", err)
			writeError(w, http.StatusInternalServerError, "could not save the score")
			return
		}
		stored = rank > 0
		if stored {
			s.log.Info("new high score", "name", name, "score", req.Score, "difficulty", req.Difficulty, "rank", rank)
		}
	}
	writeJSON(w, http.StatusOK, map[string]any{
		"accepted": true,
		"stored":   stored,
		"rank":     map[bool]int{true: rank, false: 0}[stored],
		"top10":    rank > 0 && rank <= 10,
		"entries":  view(s.store.Table(req.Difficulty), 10),
	})
}
