package server

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/rom/radium/internal/config"
	"github.com/rom/radium/internal/scores"
)

func newTest(t *testing.T, mod func(*config.Config)) *httptest.Server {
	t.Helper()
	cfg := config.Defaults()
	cfg.DataDir = t.TempDir()
	if mod != nil {
		mod(&cfg)
	}
	st, err := scores.Open(cfg.DataDir, cfg.ScoreTableSize, config.Difficulties)
	if err != nil {
		t.Fatal(err)
	}
	static := fstest.MapFS{
		"index.html": {Data: []byte("<!doctype html><title>Radium</title>")},
		"js/main.js": {Data: []byte("console.log(1)")},
	}
	s, err := New(cfg, slog.New(slog.NewTextHandler(io.Discard, nil)), st, static)
	if err != nil {
		t.Fatal(err)
	}
	ts := httptest.NewServer(s.Handler())
	t.Cleanup(ts.Close)
	return ts
}

func post(t *testing.T, url, body string, hdr map[string]string) (*http.Response, map[string]any) {
	req, _ := http.NewRequest("POST", url, strings.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	for k, v := range hdr {
		req.Header.Set(k, v)
	}
	r, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer r.Body.Close()
	var m map[string]any
	json.NewDecoder(r.Body).Decode(&m)
	return r, m
}

func TestStaticAndHeaders(t *testing.T) {
	ts := newTest(t, nil)
	r, err := http.Get(ts.URL + "/")
	if err != nil {
		t.Fatal(err)
	}
	if r.StatusCode != 200 || !strings.Contains(r.Header.Get("Content-Security-Policy"), "script-src 'self'") || r.Header.Get("X-Content-Type-Options") != "nosniff" {
		t.Fatalf("bad response %d %v", r.StatusCode, r.Header)
	}
	etag := r.Header.Get("ETag")
	req, _ := http.NewRequest("GET", ts.URL+"/", nil)
	req.Header.Set("If-None-Match", etag)
	r2, _ := http.DefaultClient.Do(req)
	if r2.StatusCode != http.StatusNotModified {
		t.Fatalf("expected 304, got %d", r2.StatusCode)
	}
	r3, _ := http.Get(ts.URL + "/js/main.js")
	if ct := r3.Header.Get("Content-Type"); !strings.HasPrefix(ct, "text/javascript") {
		t.Fatalf("js content type %q", ct)
	}
	r4, _ := http.Get(ts.URL + "/missing.png")
	if r4.StatusCode != 404 {
		t.Fatal("missing file not 404")
	}
	r5, _ := http.Get(ts.URL + "/healthz")
	if r5.StatusCode != 200 {
		t.Fatal("healthz")
	}
}

func TestScoreFlow(t *testing.T) {
	ts := newTest(t, nil)
	// no token: rejected (require_session defaults to true)
	r, _ := post(t, ts.URL+"/api/scores", `{"name":"A","score":100,"level":1,"difficulty":"normal"}`, nil)
	if r.StatusCode != http.StatusUnprocessableEntity {
		t.Fatalf("expected 422, got %d", r.StatusCode)
	}
	_, m := post(t, ts.URL+"/api/session", `{"difficulty":"normal","level":1}`, nil)
	tok, _ := m["token"].(string)
	if tok == "" {
		t.Fatal("no token")
	}
	r, m = post(t, ts.URL+"/api/scores", `{"name":"  Ace  ","score":1234,"level":1,"difficulty":"normal","token":"`+tok+`"}`, nil)
	if r.StatusCode != 200 || m["stored"] != true || m["rank"].(float64) != 1 {
		t.Fatalf("submit: %d %v", r.StatusCode, m)
	}
	g, err := http.Get(ts.URL + "/api/scores?difficulty=all")
	if err != nil {
		t.Fatal(err)
	}
	var list struct {
		Entries []struct {
			Name  string `json:"name"`
			Score int64  `json:"score"`
		} `json:"entries"`
		Tables map[string][]any `json:"tables"`
	}
	json.NewDecoder(g.Body).Decode(&list)
	if len(list.Entries) != 1 || list.Entries[0].Name != "Ace" || len(list.Tables) != 6 {
		t.Fatalf("%+v", list)
	}
}

func TestWriteGuards(t *testing.T) {
	ts := newTest(t, nil)
	r, _ := post(t, ts.URL+"/api/session", `{"difficulty":"normal","level":1}`, map[string]string{"Origin": "https://evil.example"})
	if r.StatusCode != 403 {
		t.Fatalf("cross-origin: %d", r.StatusCode)
	}
	r, _ = post(t, ts.URL+"/api/session", `{"difficulty":"normal","level":1}`, map[string]string{"Sec-Fetch-Site": "cross-site"})
	if r.StatusCode != 403 {
		t.Fatalf("cross-site: %d", r.StatusCode)
	}
	req, _ := http.NewRequest("POST", ts.URL+"/api/session", strings.NewReader("difficulty=normal"))
	req.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	r2, _ := http.DefaultClient.Do(req)
	if r2.StatusCode != http.StatusUnsupportedMediaType {
		t.Fatalf("form post: %d", r2.StatusCode)
	}
	r, _ = post(t, ts.URL+"/api/session", `{"difficulty":"normal","level":1,"extra":1}`, nil)
	if r.StatusCode != 400 {
		t.Fatalf("unknown field: %d", r.StatusCode)
	}
}

func TestRateLimit(t *testing.T) {
	ts := newTest(t, func(c *config.Config) { c.RateLimit = 1; c.RateBurst = 3 })
	codes := []int{}
	for i := 0; i < 5; i++ {
		r, _ := http.Get(ts.URL + "/api/config")
		codes = append(codes, r.StatusCode)
	}
	if codes[0] != 200 || codes[4] != 429 {
		t.Fatalf("codes %v", codes)
	}
}

func TestRedirect(t *testing.T) {
	cfg := config.Defaults()
	cfg.TLSPort = 8443
	s := &Server{cfg: cfg, log: slog.New(slog.NewTextHandler(io.Discard, nil))}
	ts := httptest.NewServer(s.RedirectHandler())
	defer ts.Close()
	c := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	req, _ := http.NewRequest("GET", ts.URL+"/x?y=1", nil)
	req.Host = "game.example.com"
	r, err := c.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	if loc := r.Header.Get("Location"); loc != "https://game.example.com:8443/x?y=1" {
		t.Fatalf("location %q", loc)
	}
}
