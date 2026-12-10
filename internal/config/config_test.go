package config

import (
	"bytes"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestDefaultsValid(t *testing.T) {
	c := Defaults()
	if err := c.Validate(); err != nil {
		t.Fatal(err)
	}
}

func TestPrecedence(t *testing.T) {
	dir := t.TempDir()
	f := filepath.Join(dir, "radium.conf")
	os.WriteFile(f, []byte("# comment\n[server]\nport = 9001\ntitle = \"From file\"\nlog-level=debug\nread_timeout = 20s\n"), 0o600)
	cfg, opt, err := Load([]string{"-config", f, "--port=9003"}, []string{"RADIUM_PORT=9002", "RADIUM_DEFAULT_DIFFICULTY=hard"}, &bytes.Buffer{})
	if err != nil {
		t.Fatal(err)
	}
	if opt.ConfigFile != f {
		t.Fatal("config file not recorded")
	}
	if cfg.Port != 9003 {
		t.Fatalf("flag should win, got %d", cfg.Port)
	}
	if cfg.Title != "From file" || cfg.LogLevel != "debug" || cfg.ReadTimeout.D() != 20*time.Second {
		t.Fatalf("file values not applied: %+v", cfg)
	}
	if cfg.DefaultDifficulty != "hard" {
		t.Fatal("env not applied")
	}
}

func TestKVQuoting(t *testing.T) {
	c := Defaults()
	in := "listen = \"\"   # all interfaces\ntitle = \"Ra # dium\" ; note\nframe_ancestors = 'self' https://arcade.example  # comment\nexit_url = /menu\n"
	if err := c.loadKV(strings.NewReader(in)); err != nil {
		t.Fatal(err)
	}
	if c.Listen != "" || c.Title != "Ra # dium" || c.FrameAncestors != "'self' https://arcade.example" || c.ExitURL != "/menu" {
		t.Fatalf("%q %q %q %q", c.Listen, c.Title, c.FrameAncestors, c.ExitURL)
	}
	for _, bad := range []string{"title = \"open\n", "title = \"a\" b\n"} {
		d := Defaults()
		if err := d.loadKV(strings.NewReader(bad)); err == nil {
			t.Errorf("%q: expected error", bad)
		}
	}
}

func TestJSONFile(t *testing.T) {
	f := filepath.Join(t.TempDir(), "c.json")
	os.WriteFile(f, []byte(`{"_comment":"x","port":7000,"tls":false,"rate_limit":2.5,"shutdown_timeout":3,"unlock-all-levels":true}`), 0o600)
	cfg, _, err := Load([]string{"-config=" + f}, nil, &bytes.Buffer{})
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Port != 7000 || cfg.RateLimit != 2.5 || cfg.ShutdownTimeout.D() != 3*time.Second || !cfg.UnlockAllLevels {
		t.Fatalf("%+v", cfg)
	}
}

func TestUnknownKey(t *testing.T) {
	f := filepath.Join(t.TempDir(), "c.json")
	os.WriteFile(f, []byte(`{"prot":7000}`), 0o600)
	if _, _, err := Load([]string{"-config", f}, nil, &bytes.Buffer{}); err == nil || !strings.Contains(err.Error(), "prot") {
		t.Fatalf("expected unknown key error, got %v", err)
	}
}

// The arcade launcher starts games with these arguments.
func TestArcadeArgs(t *testing.T) {
	cfg, _, err := Load([]string{"-listen", "127.0.0.1", "-port", "19110", "-data-dir", "/tmp/x", "-trust-proxy-headers=true"}, nil, &bytes.Buffer{})
	if err != nil {
		t.Fatal(err)
	}
	if cfg.Listen != "127.0.0.1" || cfg.Port != 19110 || cfg.DataDir != "/tmp/x" || !cfg.TrustProxyHeaders {
		t.Fatalf("%+v", cfg)
	}
	cfg, _, err = Load([]string{"-addr", "::1", "-data", "d", "-tls"}, nil, &bytes.Buffer{})
	if err != nil || cfg.Listen != "::1" || cfg.DataDir != "d" || !cfg.TLS {
		t.Fatalf("aliases: %v %+v", err, cfg)
	}
}

func TestValidate(t *testing.T) {
	bad := []func(*Config){
		func(c *Config) { c.Port = 0 },
		func(c *Config) { c.DefaultDifficulty = "nightmare" },
		func(c *Config) { c.TLS = true },
		func(c *Config) { c.StartLevel = 13 },
		func(c *Config) { c.LogLevel = "loud" },
		func(c *Config) { c.ExitURL = "javascript:alert(1)" },
		func(c *Config) { c.FrameAncestors = "'self'; script-src *" },
	}
	for i, f := range bad {
		c := Defaults()
		f(&c)
		if c.Validate() == nil {
			t.Errorf("case %d: expected an error", i)
		}
	}
}
