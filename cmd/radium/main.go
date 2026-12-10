// Command radium serves the Radium game: the browser client, the high score
// table and its API, over HTTP or HTTPS, inside a self-applied sandbox.
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io/fs"
	"log/slog"
	"mime"
	"net"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"syscall"
	"time"

	"github.com/rom/radium/internal/config"
	"github.com/rom/radium/internal/sandbox"
	"github.com/rom/radium/internal/scores"
	"github.com/rom/radium/internal/server"
	"github.com/rom/radium/web"
)

func main() {
	os.Exit(run(os.Args[1:]))
}

func run(args []string) int {
	cfg, opt, err := config.Load(args, os.Environ(), os.Stderr)
	if err != nil {
		if errors.Is(err, flag.ErrHelp) {
			return 0
		}
		fmt.Fprintln(os.Stderr, "radium:", err)
		return 2
	}
	if opt.Version {
		fmt.Println("radium", server.Version)
		return 0
	}
	if opt.PrintConfig {
		fmt.Println(cfg.JSON())
		return 0
	}
	if err := cfg.Validate(); err != nil {
		fmt.Fprintln(os.Stderr, "radium: invalid configuration:\n"+err.Error())
		return 2
	}
	if opt.CheckConfig {
		fmt.Println("configuration ok")
		return 0
	}

	log := newLogger(cfg)
	slog.SetDefault(log)

	var static fs.FS = web.FS()
	if cfg.StaticDir != "" {
		static = os.DirFS(cfg.StaticDir)
		log.Info("serving the client from disk", "dir", cfg.StaticDir)
	}

	store, err := scores.Open(cfg.DataDir, cfg.ScoreTableSize, config.Difficulties)
	if err != nil {
		log.Error("opening the score table", "dir", cfg.DataDir, "err", err)
		return 1
	}
	srv, err := server.New(cfg, log, store, static)
	if err != nil {
		log.Error("starting", "err", err)
		return 1
	}

	// Open every listener before the sandbox is applied (binding to ports
	// below 1024 may need a capability that is dropped afterwards).
	type listener struct {
		ln  net.Listener
		srv *http.Server
		tls bool
	}
	var lns []listener
	var ports []int
	listen := func(port int) (net.Listener, error) {
		ln, err := net.Listen("tcp", net.JoinHostPort(cfg.Listen, strconv.Itoa(port)))
		if err == nil {
			ports = append(ports, ln.Addr().(*net.TCPAddr).Port)
		}
		return ln, err
	}
	if cfg.TLS {
		ln, err := listen(cfg.TLSPort)
		if err != nil {
			log.Error("listen", "port", cfg.TLSPort, "err", err)
			return 1
		}
		hs := srv.HTTPServer(srv.Handler())
		hs.TLSConfig = srv.TLSConfig()
		lns = append(lns, listener{ln, hs, true})
		if cfg.RedirectHTTP {
			ln, err := listen(cfg.Port)
			if err != nil {
				log.Error("listen", "port", cfg.Port, "err", err)
				return 1
			}
			lns = append(lns, listener{ln, srv.HTTPServer(srv.RedirectHandler()), false})
		}
	} else {
		ln, err := listen(cfg.Port)
		if err != nil {
			log.Error("listen", "port", cfg.Port, "err", err)
			return 1
		}
		lns = append(lns, listener{ln, srv.HTTPServer(srv.Handler()), false})
	}

	// Warm up lazily loaded system files (MIME table, time zone) while they
	// are still reachable.
	_ = mime.TypeByExtension(".html")
	_, _ = time.Now().Local().Zone()

	if cfg.Sandbox {
		rep, err := sandbox.Apply(sandbox.Options{
			User: cfg.User, Group: cfg.Group,
			NoNewPrivs: true, Landlock: true, Seccomp: true, DropCaps: true,
			ReadOnly:  readOnlyPaths(cfg),
			ReadWrite: []string{cfg.DataDir},
			BindPorts: ports,
			Strict:    cfg.SandboxStrict,
			Log:       log,
		})
		if err != nil {
			log.Error("sandbox", "err", err)
			return 1
		}
		log.Info("sandbox applied", "user_switched", rep.UserSwitched, "no_new_privs", rep.NoNewPrivs,
			"landlock_abi", rep.LandlockABI, "caps_dropped", rep.CapsDropped, "seccomp", rep.Seccomp)
	} else {
		log.Warn("sandbox disabled by configuration")
		if cfg.User != "" && os.Geteuid() == 0 {
			if _, err := sandbox.Apply(sandbox.Options{User: cfg.User, Group: cfg.Group, Log: log}); err != nil {
				log.Error("switching user", "err", err)
				return 1
			}
		}
	}
	if os.Geteuid() == 0 {
		log.Warn("running as root; use -user or a systemd unit with User=")
	}

	errc := make(chan error, len(lns))
	for _, l := range lns {
		scheme := "http"
		if l.tls {
			scheme = "https"
		}
		log.Info("listening", "url", scheme+"://"+l.ln.Addr().String(), "version", server.Version)
		go func(l listener) {
			var err error
			if l.tls {
				err = l.srv.ServeTLS(l.ln, "", "")
			} else {
				err = l.srv.Serve(l.ln)
			}
			if !errors.Is(err, http.ErrServerClosed) {
				errc <- err
			}
		}(l)
	}

	sig := make(chan os.Signal, 4)
	signal.Notify(sig, syscall.SIGINT, syscall.SIGTERM, syscall.SIGHUP)
	for {
		select {
		case err := <-errc:
			log.Error("server failed", "err", err)
			return 1
		case s := <-sig:
			if s == syscall.SIGHUP {
				if err := srv.ReloadCertificates(); err != nil {
					log.Error("reloading certificates", "err", err)
				} else if cfg.TLS {
					log.Info("certificates reloaded")
				}
				continue
			}
			log.Info("shutting down", "signal", s.String())
			ctx, cancel := context.WithTimeout(context.Background(), cfg.ShutdownTimeout.D())
			var hs []*http.Server
			for _, l := range lns {
				hs = append(hs, l.srv)
			}
			err := srv.Shutdown(ctx, hs...)
			cancel()
			if err != nil {
				log.Warn("shutdown", "err", err)
			}
			return 0
		}
	}
}

// readOnlyPaths are the files the running server still needs: the client
// directory, the certificates (with their directories, so renewed files
// that replace symlinks are reachable) and the ACME webroot.
func readOnlyPaths(cfg config.Config) []string {
	var ro []string
	if cfg.StaticDir != "" {
		ro = append(ro, cfg.StaticDir)
	}
	if cfg.ACMEWebroot != "" {
		ro = append(ro, cfg.ACMEWebroot)
	}
	if cfg.TLS {
		for _, f := range []string{cfg.TLSCert, cfg.TLSKey} {
			ro = append(ro, filepath.Dir(f))
			if r, err := filepath.EvalSymlinks(f); err == nil {
				ro = append(ro, filepath.Dir(r))
			}
		}
	}
	return ro
}

func newLogger(cfg config.Config) *slog.Logger {
	var lvl slog.Level
	_ = lvl.UnmarshalText([]byte(cfg.LogLevel))
	opts := &slog.HandlerOptions{Level: lvl}
	if cfg.LogFormat == "json" {
		return slog.New(slog.NewJSONHandler(os.Stderr, opts))
	}
	return slog.New(slog.NewTextHandler(os.Stderr, opts))
}
