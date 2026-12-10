# Radium – installation and usage

## Quick start

Requirements: Go 1.24 or newer, `make`. Node.js is only used by `make check`
for a JavaScript syntax check.

```bash
make build
```

```bash
./bin/radium
```

Then open <http://localhost:8088>. The binary is static (`CGO_ENABLED=0`, set
by the Makefile and required by the sandbox) and contains the whole web client.

| Target | |
|---|---|
| `make build` | `bin/radium` |
| `make run PORT=9000` | build and run on another port |
| `make dev` | serve `web/` from disk: edit JS/CSS and reload the browser, no rebuild |
| `make check` | `go vet`, tests, gofmt check, JS syntax check |
| `make certs` | self-signed certificate in `./tls` |
| `make dist` | static binaries for linux/amd64 and linux/arm64 in `dist/` |
| `make install` | install as a hardened systemd service (below) |
| `make docker` | container image (podman or docker) |

## Configuration

Every setting can be given in four places; later ones win:

1. built-in defaults
2. a configuration file (`-config FILE`, or `RADIUM_CONFIG`): JSON
   (`configs/radium.json`) or `key = value` (`configs/radium.conf`, `#`
   comments, double-quoted strings, `'single quotes'` are kept literally)
3. environment variables `RADIUM_<KEY>`, e.g. `RADIUM_PORT=9000`
4. command line flags, e.g. `-port 9000` or `--port=9000`

Keys use `_` in files and variables and `-` on the command line
(`tls_port` ↔ `-tls-port`); both spellings are accepted everywhere.

```bash
./bin/radium -help
```

```bash
./bin/radium -config configs/radium.conf -check-config
```

```bash
./bin/radium -config configs/radium.conf -print-config
```

### Settings

| Key | Default | |
|---|---|---|
| `listen` | *(all)* | address to listen on; `127.0.0.1` behind a reverse proxy |
| `port` | 8088 | HTTP port; with TLS the redirect/ACME port |
| `tls` | false | serve HTTPS on `tls_port` |
| `tls_port` | 8443 | |
| `tls_cert`, `tls_key` | | PEM files (`fullchain.pem`, `privkey.pem`) |
| `redirect_http` | false | with TLS: answer on `port` with a redirect to HTTPS |
| `acme_webroot` | | directory served at `/.well-known/acme-challenge/` |
| `hsts` | true | Strict-Transport-Security on HTTPS |
| `public_url` | | public base URL, for Origin checks behind a proxy |
| `trust_proxy_headers` | false | trust `X-Forwarded-For/-Proto` (only behind a proxy or the arcade launcher) |
| `read_timeout`, `write_timeout`, `idle_timeout`, `shutdown_timeout` | 15s, 30s, 2m, 10s | |
| `max_body_bytes` | 16384 | |
| `rate_limit`, `rate_burst` | 5, 30 | API requests per second and burst per client address |
| `frame_ancestors` | `'self'` | CSP `frame-ancestors`: who may embed the game |
| `data_dir` | `data` | high score tables (`scores.json`) |
| `static_dir` | | serve the client from disk (development) |
| `title` | Radium | |
| `default_difficulty` | normal | `supereasy easy normal hard superhard insane` |
| `start_level` | 1 | first level a new player may pick (1–12) |
| `unlock_all_levels` | false | every level selectable from the start |
| `extra_lives` | 0 | added to the difficulty's lives (−8 … 20) |
| `score_table_size` | 10 | entries kept per difficulty |
| `max_name_length` | 12 | |
| `score_session_ttl` | 6h | how long a run may take to submit its score |
| `require_session` | true | reject scores without a valid game session token |
| `exit_url` | | *Exit* menu entry outside the arcade launcher (empty = hidden) |
| `attract` | true | self-playing demo behind the title screen |
| `log_level`, `log_format`, `access_log` | info, text, false | `log_format = json` for log shippers |
| `sandbox`, `sandbox_strict` | true, false | built-in confinement; strict exits when a mechanism is missing |
| `user`, `group` | | when started as root: switch to this user after binding the ports |

Aliases: `-addr` = `-listen`, `-data` = `-data-dir`, `-difficulty` =
`-default-difficulty`, `-trust-proxy` = `-trust-proxy-headers`, `-cert`/`-key`
= `-tls-cert`/`-tls-key`.

## HTTPS

### Self-signed (LAN, testing)

```bash
scripts/gen-selfsigned.sh -o tls -n radium.lan -i 192.168.1.20
```

```bash
./bin/radium -tls -tls-cert tls/fullchain.pem -tls-key tls/privkey.pem -redirect-http
```

The script creates a local CA (`tls/ca.pem`, reused on later runs) and a
server certificate for the given names and addresses. Import `ca.pem` on
phones, tablets and TVs to get rid of the warning. `-D` sets the validity,
`-k rsa` makes an RSA key for old clients.

### Let's Encrypt

```bash
sudo scripts/letsencrypt.sh -d radium.example.com -m you@example.com -w /var/www/acme
```

* With `-w DIR`, run Radium with `port = 80`, `tls_port = 443`,
  `redirect_http = true` and `acme_webroot = DIR`: the running server answers
  the http-01 challenge, renewals need no downtime.
* Without `-w`, certbot's standalone mode needs port 80 free.
* `-p dns-PROVIDER -P credentials.ini` uses the dns-01 challenge.
* `-s` uses the staging environment; `-r` only (re)installs the renewal hook.

The deploy hook copies the certificate into `/etc/radium/tls` atomically and
reloads Radium. Falls back to `acme.sh` when certbot is missing.

### Certificate reload

`SIGHUP` (`systemctl reload radium`) re-reads the certificate and key without
dropping a single connection. `radium-certs-reload.path` does that
automatically when `/etc/radium/tls/fullchain.pem` changes.

### Ports below 1024

The systemd unit runs without any capability. To bind 80/443 directly,
uncomment `CapabilityBoundingSet=CAP_NET_BIND_SERVICE` and
`AmbientCapabilities=CAP_NET_BIND_SERVICE` and set `PrivateUsers=no` in
`radium.service`; Radium drops the capability right after binding. The
alternative is a reverse proxy (below).

## Installing as a service

```bash
make build
```

```bash
sudo scripts/install.sh
```

This creates the `radium` system user, installs `/usr/local/bin/radium`,
`/etc/radium/radium.conf` (kept when present), `/etc/radium/tls`,
`/var/lib/radium`, the systemd units and the SELinux module or AppArmor
profile, then starts the service.

```bash
systemctl status radium
```

```bash
journalctl -u radium -f
```

```bash
systemd-analyze security radium.service
```

```bash
sudo scripts/install.sh --uninstall
```

Uninstalling keeps the configuration and the high scores.

### Behind a reverse proxy

Set `listen = 127.0.0.1`, `trust_proxy_headers = true` and `public_url` to the
public URL. nginx:

```nginx
location / {
    proxy_pass http://127.0.0.1:8088;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

### Container

```bash
make docker
```

```bash
podman run -d --name radium -p 8088:8088 --read-only --cap-drop=ALL --security-opt no-new-privileges -v radium-data:/data radium:latest
```

The image is `FROM scratch` with only the binary, runs as UID 65532 and keeps
scores in the `/data` volume. Configure it with `RADIUM_*` variables.

## Arcade launcher

Radium plugs into [rom/arcadelauncher](https://github.com/rom/arcadelauncher)
without changes:

1. Build and install the binary where the launcher finds its game commands
   (with the launcher's `scripts/build-games.sh` the `source` block of the
   entry does that: `make build`, then `bin/radium`).
2. Add the object in `configs/arcade-entry.json` to the `games` array of the
   launcher's configuration, and a cover image `radium.jpg`.
3. Restart the launcher.

The launcher starts Radium with `-listen {address} -port {port} -data-dir
{data} -trust-proxy-headers=true`, checks `/healthz`, frames it, reads the
high scores from `/api/scores?difficulty=all` and notices the end of each
round from the score `POST`. Inside the launcher the title menu offers
*Exit to arcade*; holding Esc (or Select+Start on a gamepad) works at any
time. Radium reads gamepads natively (`nativeGamepad: true`).

Other launchers / kiosks: open `https://host/?exit=https://menu.example/` and
the *Exit* entry goes back there, or set `exit_url` on the server.

## Playing

**Goal.** Each level is a dreadnought kilometres long. Skim its hull,
destroy the radium cores and everything else on deck. When all cores are down
(or the clock runs out) *LAND NOW* appears: fly onto the runway near the stern,
in the direction of its arrows. Shut down the reactor in the bonus round,
then watch the dreadnought blow apart.

| | Keyboard (default) | Gamepad | Touch |
|---|---|---|---|
| Fly | arrows / WASD | left stick, D-pad | drag on the left half |
| Fire | Space / Z | A, X, RB, RT | FIRE |
| Bank (roll through gaps) | X / Left Shift | B, Y, LB, LT | BANK |
| Pause | Esc / P | Start | ❚❚ |
| Mute | M | | |

* **Flip-turn**: hold the direction opposite to the one you face; the ship
  brakes and flips around.
* **Bank**: rolls the ship on its side, so it slips through walls with a gap
  of one plate. Tall structures are deadly.
* Homing mines rise from the striped ports; destroying a whole fighter wave
  earns a bonus. Extra lives come with score.

### Difficulties

| | Lives | Score × | |
|---|---|---|---|
| Super easy | 7 | 0.25 | slow enemies that do not shoot |
| Easy | 5 | 0.5 | |
| Normal | 3 | 1 | |
| Hard | 3 | 1.5 | faster, more fire and mines |
| Super hard | 2 | 2 | |
| Insane | 1 | 3 | |

Every difficulty has its own top 10. Levels cleared on a difficulty become
selectable as starting level for it.

### Settings

*Settings* in the title menu (stored in the browser):

* **Controls**: rebind every action (two keys each; click a key, press the
  new one, Delete clears it).
* **Visuals**: colour presets (Radium, Cobalt, Solar, Magenta, Ice, High
  contrast) or custom colours for ship, accent, laser, HUD and menus; quality
  (auto/low/medium/high/ultra), particle amount, screen shake, flashes, FPS
  counter.
* **Audio**: master, music and effects volume.
* **Gameplay**: auto-fire, touch controls (auto/on/off), touch button size,
  left-handed touch layout, gamepad stick dead zone.

Difficulty and starting level are chosen in the title menu.
