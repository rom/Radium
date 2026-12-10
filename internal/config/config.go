// Package config loads Radium's configuration.
//
// Sources, lowest priority first:
//
//  1. built-in defaults (Defaults)
//  2. a configuration file (-config FILE): JSON when the name ends in .json,
//     otherwise a simple "key = value" format (TOML-like, # comments,
//     [sections] are ignored)
//  3. environment variables RADIUM_<KEY> (e.g. RADIUM_PORT=9000)
//  4. command line flags (-port 9000, --port=9000)
//
// Every setting has one canonical key (the json tag, e.g. "data_dir"). The
// flag is the key with "_" replaced by "-" ("-data-dir"); the environment
// variable is the upper-cased key with a RADIUM_ prefix ("RADIUM_DATA_DIR").
// The flag set is generated from the struct, so the three can never drift
// apart.
package config

import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"reflect"
	"sort"
	"strconv"
	"strings"
	"time"
)

// Duration is a time.Duration that reads and writes "1m30s" style strings
// (and plain numbers of seconds) in JSON and key=value files.
type Duration time.Duration

// D returns the value as a time.Duration.
func (d Duration) D() time.Duration { return time.Duration(d) }

func (d Duration) String() string { return time.Duration(d).String() }

// Set implements flag.Value.
func (d *Duration) Set(s string) error {
	s = strings.TrimSpace(s)
	if n, err := strconv.ParseFloat(s, 64); err == nil {
		*d = Duration(n * float64(time.Second))
		return nil
	}
	v, err := time.ParseDuration(s)
	if err != nil {
		return err
	}
	*d = Duration(v)
	return nil
}

// MarshalJSON writes the duration as a string.
func (d Duration) MarshalJSON() ([]byte, error) { return json.Marshal(d.String()) }

// UnmarshalJSON accepts "90s" or a number of seconds.
func (d *Duration) UnmarshalJSON(b []byte) error {
	var s string
	if err := json.Unmarshal(b, &s); err == nil {
		return d.Set(s)
	}
	var n float64
	if err := json.Unmarshal(b, &n); err != nil {
		return fmt.Errorf("duration must be a string like \"30s\" or a number of seconds")
	}
	*d = Duration(n * float64(time.Second))
	return nil
}

// Difficulties are the difficulty ids, easiest first.
var Difficulties = []string{"supereasy", "easy", "normal", "hard", "superhard", "insane"}

// ValidDifficulty reports whether id is a known difficulty.
func ValidDifficulty(id string) bool {
	for _, d := range Difficulties {
		if d == id {
			return true
		}
	}
	return false
}

// Config is the complete server configuration. The struct tags drive the
// flags, the environment variables and both file formats:
//
//	json:  canonical key
//	help:  flag usage text
//	group: heading in -help output and docs
type Config struct {
	// --- network ---
	Listen            string   `json:"listen" group:"network" help:"address to listen on (empty = all interfaces)"`
	Port              int      `json:"port" group:"network" help:"HTTP port (or the redirect/ACME port when TLS is enabled)"`
	TLS               bool     `json:"tls" group:"network" help:"serve HTTPS"`
	TLSPort           int      `json:"tls_port" group:"network" help:"HTTPS port when -tls is set"`
	TLSCert           string   `json:"tls_cert" group:"network" help:"PEM certificate chain (fullchain.pem)"`
	TLSKey            string   `json:"tls_key" group:"network" help:"PEM private key (privkey.pem)"`
	RedirectHTTP      bool     `json:"redirect_http" group:"network" help:"with -tls: answer on -port with a redirect to HTTPS (and ACME challenges)"`
	ACMEWebroot       string   `json:"acme_webroot" group:"network" help:"directory served at /.well-known/acme-challenge/ (certbot --webroot)"`
	HSTS              bool     `json:"hsts" group:"network" help:"send Strict-Transport-Security when serving HTTPS"`
	PublicURL         string   `json:"public_url" group:"network" help:"public base URL, used for Origin checks behind a proxy (optional)"`
	TrustProxyHeaders bool     `json:"trust_proxy_headers" group:"network" help:"trust X-Forwarded-For / X-Forwarded-Proto (only behind a reverse proxy or the arcade launcher)"`
	ReadTimeout       Duration `json:"read_timeout" group:"network" help:"HTTP read timeout"`
	WriteTimeout      Duration `json:"write_timeout" group:"network" help:"HTTP write timeout"`
	IdleTimeout       Duration `json:"idle_timeout" group:"network" help:"HTTP keep-alive idle timeout"`
	ShutdownTimeout   Duration `json:"shutdown_timeout" group:"network" help:"graceful shutdown timeout"`
	MaxBodyBytes      int      `json:"max_body_bytes" group:"network" help:"largest accepted request body"`
	RateLimit         float64  `json:"rate_limit" group:"network" help:"API requests per second per client address"`
	RateBurst         int      `json:"rate_burst" group:"network" help:"API burst size per client address"`
	FrameAncestors    string   `json:"frame_ancestors" group:"network" help:"CSP frame-ancestors (e.g. the arcade launcher origin); 'none' forbids framing"`

	// --- files ---
	DataDir   string `json:"data_dir" group:"files" help:"directory for the high score table (created if missing)"`
	StaticDir string `json:"static_dir" group:"files" help:"serve the web client from this directory instead of the embedded copy (development)"`

	// --- game ---
	Title             string   `json:"title" group:"game" help:"title shown in the browser"`
	DefaultDifficulty string   `json:"default_difficulty" group:"game" help:"preselected difficulty: supereasy, easy, normal, hard, superhard, insane"`
	StartLevel        int      `json:"start_level" group:"game" help:"first level a new player may start from (1-12)"`
	UnlockAllLevels   bool     `json:"unlock_all_levels" group:"game" help:"every level can be chosen from the start"`
	ExtraLives        int      `json:"extra_lives" group:"game" help:"lives added to the difficulty's default (may be negative)"`
	ScoreTableSize    int      `json:"score_table_size" group:"game" help:"entries kept per difficulty (the top list shows 10)"`
	MaxNameLength     int      `json:"max_name_length" group:"game" help:"longest player name"`
	ScoreSessionTTL   Duration `json:"score_session_ttl" group:"game" help:"how long a game session token is valid for submitting a score"`
	RequireSession    bool     `json:"require_session" group:"game" help:"reject scores without a valid game session token (plausibility checks)"`
	ExitURL           string   `json:"exit_url" group:"game" help:"URL the 'Exit' menu entry navigates to when not inside the arcade launcher (empty = hidden)"`
	Attract           bool     `json:"attract" group:"game" help:"show the self-playing attract mode on the title screen"`

	// --- logging ---
	LogLevel  string `json:"log_level" group:"logging" help:"debug, info, warn or error"`
	LogFormat string `json:"log_format" group:"logging" help:"text or json"`
	AccessLog bool   `json:"access_log" group:"logging" help:"log every HTTP request"`

	// --- hardening ---
	Sandbox       bool   `json:"sandbox" group:"hardening" help:"confine the process after start-up (Landlock, seccomp, no_new_privs, capabilities)"`
	SandboxStrict bool   `json:"sandbox_strict" group:"hardening" help:"exit if a sandbox mechanism is unavailable instead of warning"`
	User          string `json:"user" group:"hardening" help:"when started as root: switch to this user after opening the ports"`
	Group         string `json:"group" group:"hardening" help:"group for -user (default: the user's primary group)"`
}

// Defaults returns the built-in configuration.
func Defaults() Config {
	return Config{
		Port:              8088,
		TLSPort:           8443,
		HSTS:              true,
		ReadTimeout:       Duration(15 * time.Second),
		WriteTimeout:      Duration(30 * time.Second),
		IdleTimeout:       Duration(120 * time.Second),
		ShutdownTimeout:   Duration(10 * time.Second),
		MaxBodyBytes:      16 << 10,
		RateLimit:         5,
		RateBurst:         30,
		FrameAncestors:    "'self'",
		DataDir:           "data",
		Title:             "Radium",
		DefaultDifficulty: "normal",
		StartLevel:        1,
		ScoreTableSize:    10,
		MaxNameLength:     12,
		ScoreSessionTTL:   Duration(6 * time.Hour),
		Attract:           true,
		RequireSession:    true,
		LogLevel:          "info",
		LogFormat:         "text",
		Sandbox:           true,
	}
}

// field describes one setting.
type field struct {
	key, group, help string
	index            int
}

func fields() []field {
	t := reflect.TypeOf(Config{})
	out := make([]field, 0, t.NumField())
	for i := 0; i < t.NumField(); i++ {
		f := t.Field(i)
		out = append(out, field{key: f.Tag.Get("json"), group: f.Tag.Get("group"), help: f.Tag.Get("help"), index: i})
	}
	return out
}

// Keys returns every configuration key, in declaration order.
func Keys() []string {
	var k []string
	for _, f := range fields() {
		k = append(k, f.key)
	}
	return k
}

// aliases are alternative spellings accepted for compatibility with other
// launchers ("addr", "data-dir") and the usual spelling variants.
var aliases = map[string]string{
	"address":       "listen",
	"host":          "listen",
	"cert":          "tls_cert",
	"key":           "tls_key",
	"cert_file":     "tls_cert",
	"key_file":      "tls_key",
	"data":          "data_dir",
	"difficulty":    "default_difficulty",
	"trust_proxy":   "trust_proxy_headers",
	"static":        "static_dir",
	"log":           "log_level",
	"https":         "tls",
	"https_port":    "tls_port",
	"redirect":      "redirect_http",
	"webroot":       "acme_webroot",
	"exit":          "exit_url",
	"title_text":    "title",
	"unlock_levels": "unlock_all_levels",
}

func normKey(k string) string {
	k = strings.ToLower(strings.TrimSpace(k))
	k = strings.NewReplacer("-", "_", ".", "_").Replace(k)
	if a, ok := aliases[k]; ok {
		return a
	}
	return k
}

// Set assigns a setting from its string form. key may use "-" or "_".
func (c *Config) Set(key, value string) error {
	k := normKey(key)
	for _, f := range fields() {
		if f.key != k {
			continue
		}
		v := reflect.ValueOf(c).Elem().Field(f.index)
		return setValue(v, value)
	}
	return fmt.Errorf("unknown setting %q", key)
}

func setValue(v reflect.Value, s string) error {
	s = strings.TrimSpace(s)
	if d, ok := v.Addr().Interface().(*Duration); ok {
		return d.Set(s)
	}
	switch v.Kind() {
	case reflect.String:
		v.SetString(s)
	case reflect.Bool:
		if s == "" {
			v.SetBool(true)
			return nil
		}
		b, err := strconv.ParseBool(normBool(s))
		if err != nil {
			return fmt.Errorf("%q is not a boolean", s)
		}
		v.SetBool(b)
	case reflect.Int:
		n, err := strconv.Atoi(s)
		if err != nil {
			return fmt.Errorf("%q is not an integer", s)
		}
		v.SetInt(int64(n))
	case reflect.Float64:
		n, err := strconv.ParseFloat(s, 64)
		if err != nil {
			return fmt.Errorf("%q is not a number", s)
		}
		v.SetFloat(n)
	default:
		return fmt.Errorf("unsupported kind %s", v.Kind())
	}
	return nil
}

func normBool(s string) string {
	switch strings.ToLower(s) {
	case "yes", "on", "y", "enable", "enabled":
		return "true"
	case "no", "off", "n", "disable", "disabled":
		return "false"
	}
	return strings.ToLower(s)
}

// LoadFile merges a configuration file into c.
func (c *Config) LoadFile(path string) error {
	data, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	if strings.EqualFold(filepath.Ext(path), ".json") || bytes.HasPrefix(bytes.TrimSpace(data), []byte("{")) {
		return c.loadJSON(data)
	}
	return c.loadKV(bytes.NewReader(data))
}

func (c *Config) loadJSON(data []byte) error {
	// Decode into a generic map first so keys may use any spelling and
	// unknown keys are reported by name.
	var m map[string]json.RawMessage
	dec := json.NewDecoder(bytes.NewReader(data))
	dec.UseNumber()
	if err := dec.Decode(&m); err != nil {
		return fmt.Errorf("parsing JSON: %w", err)
	}
	keys := make([]string, 0, len(m))
	for k := range m {
		keys = append(keys, k)
	}
	sort.Strings(keys)
	for _, k := range keys {
		if strings.HasPrefix(k, "_") || strings.HasPrefix(k, "$") { // comments
			continue
		}
		raw := m[k]
		var s string
		if err := json.Unmarshal(raw, &s); err != nil {
			s = string(bytes.TrimSpace(raw))
		}
		if err := c.Set(k, s); err != nil {
			return fmt.Errorf("%s: %w", k, err)
		}
	}
	return nil
}

func (c *Config) loadKV(r io.Reader) error {
	sc := bufio.NewScanner(r)
	n := 0
	for sc.Scan() {
		n++
		line := strings.TrimSpace(sc.Text())
		if line == "" || line[0] == '#' || line[0] == ';' || line[0] == '[' {
			continue
		}
		k, v, ok := strings.Cut(line, "=")
		if !ok {
			k, v, ok = strings.Cut(line, ":")
		}
		if !ok {
			return fmt.Errorf("line %d: expected key = value", n)
		}
		v = strings.TrimSpace(v)
		// A double-quoted value ends at its closing quote (Go escapes allowed);
		// anything after it must be a comment. Single quotes are kept, since
		// CSP sources such as 'self' need them.
		if strings.HasPrefix(v, `"`) {
			q, err := strconv.QuotedPrefix(v)
			if err != nil {
				return fmt.Errorf("line %d: unterminated string", n)
			}
			rest := strings.TrimSpace(v[len(q):])
			if rest != "" && rest[0] != '#' && rest[0] != ';' {
				return fmt.Errorf("line %d: unexpected text after string", n)
			}
			v, _ = strconv.Unquote(q)
		} else if i := strings.Index(v, " #"); i >= 0 {
			v = strings.TrimSpace(v[:i])
		} else if i := strings.Index(v, "\t#"); i >= 0 {
			v = strings.TrimSpace(v[:i])
		}
		if err := c.Set(k, v); err != nil {
			return fmt.Errorf("line %d: %w", n, err)
		}
	}
	return sc.Err()
}

// LoadEnv merges RADIUM_* variables from environ (os.Environ() format).
func (c *Config) LoadEnv(environ []string) error {
	for _, kv := range environ {
		k, v, ok := strings.Cut(kv, "=")
		if !ok || !strings.HasPrefix(k, "RADIUM_") || k == "RADIUM_CONFIG" {
			continue
		}
		if err := c.Set(strings.TrimPrefix(k, "RADIUM_"), v); err != nil {
			return fmt.Errorf("environment %s: %w", k, err)
		}
	}
	return nil
}

// Options are the command line switches that are not settings.
type Options struct {
	ConfigFile  string
	CheckConfig bool
	PrintConfig bool
	Version     bool
}

// Load builds the configuration from defaults, file, environment and args
// (without the program name).
func Load(args []string, environ []string, stderr io.Writer) (Config, Options, error) {
	cfg := Defaults()
	var opt Options

	// Pass 1: find the config file before anything else, so flags can
	// override what it says.
	opt.ConfigFile = findConfigArg(args)
	if opt.ConfigFile == "" {
		for _, kv := range environ {
			if v, ok := strings.CutPrefix(kv, "RADIUM_CONFIG="); ok {
				opt.ConfigFile = v
			}
		}
	}
	if opt.ConfigFile != "" {
		if err := cfg.LoadFile(opt.ConfigFile); err != nil {
			return cfg, opt, fmt.Errorf("config file %s: %w", opt.ConfigFile, err)
		}
	}
	if err := cfg.LoadEnv(environ); err != nil {
		return cfg, opt, err
	}

	// Pass 2: flags, with the merged values as defaults.
	fs := FlagSet(&cfg, &opt)
	fs.SetOutput(stderr)
	if err := fs.Parse(args); err != nil {
		return cfg, opt, err
	}
	if fs.NArg() > 0 {
		return cfg, opt, fmt.Errorf("unexpected argument %q", fs.Arg(0))
	}
	return cfg, opt, nil
}

func findConfigArg(args []string) string {
	for i := 0; i < len(args); i++ {
		a := args[i]
		if a == "--" {
			break
		}
		name := strings.TrimLeft(a, "-")
		if name == a {
			continue
		}
		if v, ok := strings.CutPrefix(name, "config="); ok {
			return v
		}
		if name == "config" && i+1 < len(args) {
			return args[i+1]
		}
	}
	return ""
}

// boolFlag lets "-tls" work without "=true".
type boolFlag struct{ v reflect.Value }

func (b boolFlag) String() string {
	if !b.v.IsValid() {
		return "false"
	}
	return strconv.FormatBool(b.v.Bool())
}
func (b boolFlag) Set(s string) error { return setValue(b.v, s) }
func (b boolFlag) IsBoolFlag() bool   { return true }

type anyFlag struct{ v reflect.Value }

func (a anyFlag) String() string {
	if !a.v.IsValid() {
		return ""
	}
	return fmt.Sprint(a.v.Interface())
}
func (a anyFlag) Set(s string) error { return setValue(a.v, s) }

// FlagSet returns a flag set bound to cfg and opt.
func FlagSet(cfg *Config, opt *Options) *flag.FlagSet {
	fs := flag.NewFlagSet("radium", flag.ContinueOnError)
	rv := reflect.ValueOf(cfg).Elem()
	for _, f := range fields() {
		name := strings.ReplaceAll(f.key, "_", "-")
		v := rv.Field(f.index)
		usage := f.help + " [" + "RADIUM_" + strings.ToUpper(f.key) + "]"
		if v.Kind() == reflect.Bool {
			fs.Var(boolFlag{v}, name, usage)
		} else {
			fs.Var(anyFlag{v}, name, usage)
		}
	}
	// compatibility aliases used by the arcade launcher and other games
	alias := func(name, target string) {
		fl := fs.Lookup(target)
		fs.Var(fl.Value, name, "alias for -"+target)
	}
	alias("addr", "listen")
	alias("data", "data-dir")
	alias("difficulty", "default-difficulty")
	alias("trust-proxy", "trust-proxy-headers")
	alias("cert", "tls-cert")
	alias("key", "tls-key")

	fs.StringVar(&opt.ConfigFile, "config", opt.ConfigFile, "configuration file (.json or key = value) [RADIUM_CONFIG]")
	fs.BoolVar(&opt.CheckConfig, "check-config", false, "validate the configuration and exit")
	fs.BoolVar(&opt.PrintConfig, "print-config", false, "print the effective configuration as JSON and exit")
	fs.BoolVar(&opt.Version, "version", false, "print the version and exit")
	fs.Usage = func() {
		w := fs.Output()
		fmt.Fprintf(w, "Radium - a hull-skimming space shooter served to web browsers.\n\n")
		fmt.Fprintf(w, "Usage: radium [flags]\n\nEvery flag can also be set in the config file (key = value or JSON, key with _),\n")
		fmt.Fprintf(w, "or as an environment variable RADIUM_<KEY>. Flags win over the environment, which wins over the file.\n")
		groups := []string{"network", "files", "game", "logging", "hardening"}
		for _, g := range groups {
			fmt.Fprintf(w, "\n%s:\n", strings.ToUpper(g[:1])+g[1:])
			for _, f := range fields() {
				if f.group != g {
					continue
				}
				name := strings.ReplaceAll(f.key, "_", "-")
				fl := fs.Lookup(name)
				fmt.Fprintf(w, "  -%-22s %s (default %s)\n", name, f.help, fl.DefValue)
			}
		}
		fmt.Fprintf(w, "\nOther:\n")
		fmt.Fprintf(w, "  -%-22s %s\n", "config FILE", "configuration file")
		fmt.Fprintf(w, "  -%-22s %s\n", "check-config", "validate the configuration and exit")
		fmt.Fprintf(w, "  -%-22s %s\n", "print-config", "print the effective configuration and exit")
		fmt.Fprintf(w, "  -%-22s %s\n", "version", "print the version and exit")
		fmt.Fprintf(w, "\nAliases: -addr (listen), -data (data-dir), -difficulty, -trust-proxy, -cert, -key\n")
	}
	return fs
}

// Validate checks the configuration for consistency.
func (c *Config) Validate() error {
	var errs []error
	bad := func(format string, a ...any) { errs = append(errs, fmt.Errorf(format, a...)) }

	if c.Listen != "" && net.ParseIP(strings.Trim(c.Listen, "[]")) == nil && !validHost(c.Listen) {
		bad("listen: %q is not an IP address or host name", c.Listen)
	}
	if c.Port < 1 || c.Port > 65535 {
		bad("port: %d is out of range 1-65535", c.Port)
	}
	if c.TLS {
		if c.TLSPort < 1 || c.TLSPort > 65535 {
			bad("tls_port: %d is out of range 1-65535", c.TLSPort)
		}
		if c.RedirectHTTP && c.TLSPort == c.Port {
			bad("tls_port and port must differ when redirect_http is on")
		}
		if c.TLSCert == "" || c.TLSKey == "" {
			bad("tls: tls_cert and tls_key are required")
		} else {
			for _, p := range []string{c.TLSCert, c.TLSKey} {
				if _, err := os.Stat(p); err != nil {
					bad("tls: %v", err)
				}
			}
		}
	}
	if c.ACMEWebroot != "" {
		if st, err := os.Stat(c.ACMEWebroot); err != nil || !st.IsDir() {
			bad("acme_webroot: %q is not a directory", c.ACMEWebroot)
		}
	}
	if c.StaticDir != "" {
		if st, err := os.Stat(filepath.Join(c.StaticDir, "index.html")); err != nil || st.IsDir() {
			bad("static_dir: %q has no index.html", c.StaticDir)
		}
	}
	if c.DataDir == "" {
		bad("data_dir must not be empty")
	}
	if !ValidDifficulty(c.DefaultDifficulty) {
		bad("default_difficulty: %q is not one of %s", c.DefaultDifficulty, strings.Join(Difficulties, ", "))
	}
	if c.StartLevel < 1 || c.StartLevel > 12 {
		bad("start_level: %d is out of range 1-12", c.StartLevel)
	}
	if c.ExtraLives < -8 || c.ExtraLives > 20 {
		bad("extra_lives: %d is out of range -8..20", c.ExtraLives)
	}
	if c.ScoreTableSize < 10 || c.ScoreTableSize > 1000 {
		bad("score_table_size: %d is out of range 10-1000", c.ScoreTableSize)
	}
	if c.MaxNameLength < 3 || c.MaxNameLength > 32 {
		bad("max_name_length: %d is out of range 3-32", c.MaxNameLength)
	}
	if c.RateLimit <= 0 || c.RateBurst < 1 {
		bad("rate_limit must be > 0 and rate_burst >= 1")
	}
	if c.MaxBodyBytes < 1024 || c.MaxBodyBytes > 1<<20 {
		bad("max_body_bytes: %d is out of range 1024-1048576", c.MaxBodyBytes)
	}
	for name, d := range map[string]Duration{"read_timeout": c.ReadTimeout, "write_timeout": c.WriteTimeout, "idle_timeout": c.IdleTimeout, "shutdown_timeout": c.ShutdownTimeout, "score_session_ttl": c.ScoreSessionTTL} {
		if d <= 0 {
			bad("%s must be positive", name)
		}
	}
	switch c.LogLevel {
	case "debug", "info", "warn", "error":
	default:
		bad("log_level: %q is not debug, info, warn or error", c.LogLevel)
	}
	switch c.LogFormat {
	case "text", "json":
	default:
		bad("log_format: %q is not text or json", c.LogFormat)
	}
	if strings.ContainsAny(c.FrameAncestors, ";,\r\n") {
		bad("frame_ancestors: must be a space separated source list")
	}
	if c.ExitURL != "" && !(strings.HasPrefix(c.ExitURL, "https://") || strings.HasPrefix(c.ExitURL, "http://") || strings.HasPrefix(c.ExitURL, "/")) {
		bad("exit_url: must be an http(s) URL or an absolute path")
	}
	if c.PublicURL != "" && !(strings.HasPrefix(c.PublicURL, "https://") || strings.HasPrefix(c.PublicURL, "http://")) {
		bad("public_url: must start with http:// or https://")
	}
	if len([]rune(c.Title)) > 40 {
		bad("title: at most 40 characters")
	}
	return errors.Join(errs...)
}

func validHost(h string) bool {
	if len(h) == 0 || len(h) > 253 {
		return false
	}
	for _, r := range h {
		if !(r == '.' || r == '-' || r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9') {
			return false
		}
	}
	return true
}

// JSON returns the configuration as indented JSON.
func (c Config) JSON() string {
	b, _ := json.MarshalIndent(c, "", "  ")
	return string(b)
}
