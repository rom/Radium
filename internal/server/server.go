// Package server is Radium's HTTP layer: the embedded web client, the score
// API, security headers, rate limiting and TLS.
package server

import (
	"bytes"
	"context"
	"crypto/sha256"
	"crypto/tls"
	"encoding/hex"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"mime"
	"net"
	"net/http"
	"path"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/rom/radium/internal/config"
	"github.com/rom/radium/internal/scores"
)

// Version is set at build time (-ldflags "-X .../server.Version=...").
var Version = "dev"

// Server bundles the handlers and their state.
type Server struct {
	cfg      config.Config
	log      *slog.Logger
	store    *scores.Store
	sessions *scores.Sessions
	static   fs.FS
	etags    map[string]string
	limiter  *limiter
	certs    *certStore
	ready    atomic.Bool
	csp      string
}

// New creates a server. static is the web client (embedded or on disk).
func New(cfg config.Config, log *slog.Logger, store *scores.Store, static fs.FS) (*Server, error) {
	s := &Server{
		cfg:      cfg,
		log:      log,
		store:    store,
		sessions: scores.NewSessions(cfg.ScoreSessionTTL.D()),
		static:   static,
		limiter:  newLimiter(cfg.RateLimit, cfg.RateBurst),
	}
	if _, err := fs.Stat(static, "index.html"); err != nil {
		return nil, fmt.Errorf("web client: %w", err)
	}
	if err := s.computeETags(); err != nil {
		return nil, err
	}
	if cfg.TLS {
		c, err := loadCerts(cfg.TLSCert, cfg.TLSKey)
		if err != nil {
			return nil, err
		}
		s.certs = c
	}
	s.csp = strings.Join([]string{
		"default-src 'self'",
		"script-src 'self'",
		"style-src 'self'",
		"img-src 'self' data: blob:",
		"font-src 'self'",
		"connect-src 'self'",
		"media-src 'self' blob: data:",
		"worker-src 'self'",
		"manifest-src 'self'",
		"object-src 'none'",
		"base-uri 'none'",
		"form-action 'none'",
		"frame-ancestors " + cfg.FrameAncestors,
	}, "; ")
	s.ready.Store(true)
	return s, nil
}

// computeETags hashes every static file once. Embedded files have no
// modification time, so strong ETags give browsers cheap revalidation.
func (s *Server) computeETags() error {
	s.etags = map[string]string{}
	return fs.WalkDir(s.static, ".", func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() {
			return err
		}
		b, err := fs.ReadFile(s.static, p)
		if err != nil {
			return err
		}
		h := sha256.Sum256(b)
		s.etags[p] = `"` + hex.EncodeToString(h[:12]) + `"`
		return nil
	})
}

// ReloadCertificates re-reads the TLS key pair (SIGHUP).
func (s *Server) ReloadCertificates() error {
	if s.certs == nil {
		return nil
	}
	return s.certs.reload()
}

// Handler returns the main HTTP handler.
func (s *Server) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", s.health)
	mux.HandleFunc("GET /api/health", s.health)
	mux.HandleFunc("GET /api/config", s.apiConfig)
	mux.HandleFunc("GET /api/scores", s.apiScores)
	mux.HandleFunc("POST /api/scores", s.apiSubmit)
	mux.HandleFunc("POST /api/session", s.apiSession)
	mux.HandleFunc("/api/", func(w http.ResponseWriter, r *http.Request) {
		writeError(w, http.StatusNotFound, "no such API endpoint")
	})
	if s.cfg.ACMEWebroot != "" {
		mux.Handle("GET /.well-known/acme-challenge/", s.acmeHandler())
	}
	mux.HandleFunc("/", s.staticFile)

	var h http.Handler = mux
	h = s.apiGuard(h)
	h = s.securityHeaders(h)
	if s.cfg.AccessLog {
		h = s.accessLog(h)
	}
	h = recoverer(s.log, h)
	return h
}

// RedirectHandler answers plain HTTP when TLS is on: ACME challenges and a
// permanent redirect to HTTPS for everything else.
func (s *Server) RedirectHandler() http.Handler {
	mux := http.NewServeMux()
	if s.cfg.ACMEWebroot != "" {
		mux.Handle("GET /.well-known/acme-challenge/", s.acmeHandler())
	}
	mux.HandleFunc("GET /healthz", s.health)
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		host := r.Host
		if h, _, err := net.SplitHostPort(host); err == nil {
			host = h
		}
		if host == "" || !validHostHeader(host) {
			http.Error(w, "bad host", http.StatusBadRequest)
			return
		}
		if strings.Contains(host, ":") {
			host = "[" + host + "]"
		}
		target := "https://" + host
		if s.cfg.TLSPort != 443 {
			target += ":" + strconv.Itoa(s.cfg.TLSPort)
		}
		target += r.URL.RequestURI()
		w.Header().Set("Connection", "close")
		http.Redirect(w, r, target, http.StatusMovedPermanently)
	})
	return recoverer(s.log, mux)
}

func validHostHeader(h string) bool {
	if len(h) > 253 {
		return false
	}
	for _, c := range h {
		if !(c == '.' || c == '-' || c == ':' || c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '[' || c == ']') {
			return false
		}
	}
	return true
}

func (s *Server) acmeHandler() http.Handler {
	fsrv := http.StripPrefix("/.well-known/acme-challenge/", http.FileServer(http.Dir(s.cfg.ACMEWebroot+"/.well-known/acme-challenge")))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(r.URL.Path, "/.well-known/acme-challenge/")
		// tokens are base64url; anything else is not a challenge
		if name == "" || strings.ContainsFunc(name, func(c rune) bool {
			return !(c == '-' || c == '_' || c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9')
		}) {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Type", "text/plain")
		fsrv.ServeHTTP(w, r)
	})
}

// TLSConfig returns the TLS configuration (modern ciphers, hot reload).
func (s *Server) TLSConfig() *tls.Config {
	return &tls.Config{
		MinVersion:     tls.VersionTLS12,
		GetCertificate: s.certs.get,
		CurvePreferences: []tls.CurveID{
			tls.X25519MLKEM768, tls.X25519, tls.CurveP256,
		},
		CipherSuites: []uint16{
			tls.TLS_ECDHE_ECDSA_WITH_AES_128_GCM_SHA256, tls.TLS_ECDHE_RSA_WITH_AES_128_GCM_SHA256,
			tls.TLS_ECDHE_ECDSA_WITH_AES_256_GCM_SHA384, tls.TLS_ECDHE_RSA_WITH_AES_256_GCM_SHA384,
			tls.TLS_ECDHE_ECDSA_WITH_CHACHA20_POLY1305, tls.TLS_ECDHE_RSA_WITH_CHACHA20_POLY1305,
		},
		NextProtos: []string{"h2", "http/1.1"},
	}
}

// HTTPServer wraps h with the configured timeouts.
func (s *Server) HTTPServer(h http.Handler) *http.Server {
	return &http.Server{
		Handler:           h,
		ReadTimeout:       s.cfg.ReadTimeout.D(),
		ReadHeaderTimeout: 10 * time.Second,
		WriteTimeout:      s.cfg.WriteTimeout.D(),
		IdleTimeout:       s.cfg.IdleTimeout.D(),
		MaxHeaderBytes:    32 << 10,
		ErrorLog:          slog.NewLogLogger(s.log.Handler(), slog.LevelDebug),
	}
}

// Shutdown marks the server as not ready (health checks fail) before the
// listeners are closed.
func (s *Server) Shutdown(ctx context.Context, srvs ...*http.Server) error {
	s.ready.Store(false)
	var errs []error
	for _, srv := range srvs {
		if srv != nil {
			if err := srv.Shutdown(ctx); err != nil && !errors.Is(err, http.ErrServerClosed) {
				errs = append(errs, err)
			}
		}
	}
	return errors.Join(errs...)
}

func (s *Server) health(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Cache-Control", "no-store")
	if !s.ready.Load() {
		writeJSON(w, http.StatusServiceUnavailable, map[string]any{"status": "stopping"})
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"status": "ok", "version": Version})
}

// staticFile serves the web client.
func (s *Server) staticFile(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead {
		w.Header().Set("Allow", "GET, HEAD")
		http.Error(w, "method not allowed", http.StatusMethodNotAllowed)
		return
	}
	p := strings.TrimPrefix(path.Clean("/"+r.URL.Path), "/")
	if p == "" {
		p = "index.html"
	}
	etag, ok := s.etags[p]
	if !ok {
		// Directories and unknown paths. Single page app: unknown paths
		// without an extension get the index page.
		if path.Ext(p) == "" {
			p = "index.html"
			etag = s.etags[p]
		} else {
			http.NotFound(w, r)
			return
		}
	}
	data, err := fs.ReadFile(s.static, p)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	ct := mime.TypeByExtension(path.Ext(p))
	switch path.Ext(p) {
	case ".js", ".mjs":
		ct = "text/javascript; charset=utf-8"
	case ".webmanifest":
		ct = "application/manifest+json"
	case ".svg":
		ct = "image/svg+xml"
	}
	if ct == "" {
		ct = "application/octet-stream"
	}
	h := w.Header()
	h.Set("Content-Type", ct)
	h.Set("ETag", etag)
	// Always revalidate: a new build must be picked up at once, and the
	// strong ETag makes revalidation a cheap 304.
	h.Set("Cache-Control", "no-cache")
	if match := r.Header.Get("If-None-Match"); match != "" && strings.Contains(match, etag) {
		w.WriteHeader(http.StatusNotModified)
		return
	}
	http.ServeContent(w, r, p, time.Time{}, bytes.NewReader(data))
}

func (s *Server) securityHeaders(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		h := w.Header()
		h.Set("Content-Security-Policy", s.csp)
		h.Set("X-Content-Type-Options", "nosniff")
		h.Set("Referrer-Policy", "no-referrer")
		h.Set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), fullscreen=(self), gamepad=*, autoplay=*")
		h.Set("Cross-Origin-Resource-Policy", "same-origin")
		h.Set("X-Permitted-Cross-Domain-Policies", "none")
		switch strings.TrimSpace(s.cfg.FrameAncestors) {
		case "'none'":
			h.Set("X-Frame-Options", "DENY")
			h.Set("Cross-Origin-Opener-Policy", "same-origin")
		case "'self'":
			h.Set("X-Frame-Options", "SAMEORIGIN")
			h.Set("Cross-Origin-Opener-Policy", "same-origin")
		}
		if s.cfg.TLS && s.cfg.HSTS && (r.TLS != nil || s.forwardedProto(r) == "https") {
			h.Set("Strict-Transport-Security", "max-age=63072000; includeSubDomains")
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) forwardedProto(r *http.Request) string {
	if s.cfg.TrustProxyHeaders {
		return strings.ToLower(strings.TrimSpace(r.Header.Get("X-Forwarded-Proto")))
	}
	return ""
}

// clientIP returns the address used for rate limiting.
func (s *Server) clientIP(r *http.Request) string {
	if s.cfg.TrustProxyHeaders {
		if xff := r.Header.Get("X-Forwarded-For"); xff != "" {
			parts := strings.Split(xff, ",")
			// the right-most entry was added by the proxy next to us
			if ip := net.ParseIP(strings.TrimSpace(parts[len(parts)-1])); ip != nil {
				return ip.String()
			}
		}
	}
	host, _, err := net.SplitHostPort(r.RemoteAddr)
	if err != nil {
		return r.RemoteAddr
	}
	return host
}

type statusWriter struct {
	http.ResponseWriter
	status int
	n      int
}

func (w *statusWriter) WriteHeader(c int) { w.status = c; w.ResponseWriter.WriteHeader(c) }
func (w *statusWriter) Write(b []byte) (int, error) {
	if w.status == 0 {
		w.status = 200
	}
	n, err := w.ResponseWriter.Write(b)
	w.n += n
	return n, err
}
func (w *statusWriter) Unwrap() http.ResponseWriter { return w.ResponseWriter }

func (s *Server) accessLog(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		sw := &statusWriter{ResponseWriter: w}
		next.ServeHTTP(sw, r)
		s.log.Info("http", "method", r.Method, "path", r.URL.Path, "status", sw.status, "bytes", sw.n,
			"ms", time.Since(start).Milliseconds(), "client", s.clientIP(r))
	})
}

func recoverer(log *slog.Logger, next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		defer func() {
			if v := recover(); v != nil {
				if v == http.ErrAbortHandler {
					panic(v)
				}
				log.Error("panic in handler", "path", r.URL.Path, "panic", fmt.Sprint(v))
				http.Error(w, "internal error", http.StatusInternalServerError)
			}
		}()
		next.ServeHTTP(w, r)
	})
}
