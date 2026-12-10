# Radium – design and architecture

Radium is a hull-skimming space shooter in the tradition of the 8-bit
dreadnought raiders. One Go binary serves a browser game written in plain
ES modules and Canvas 2D. There are no external assets: every sprite, hull
plate, sound effect and music track is generated at run time.

```
 browser                                         radium (Go, one static binary)
┌────────────────────────────────────┐          ┌──────────────────────────────────────┐
│ index.html  (no inline script/CSS) │  GET     │ server.staticFile  ← go:embed web/   │
│ js/main.js → App                   │ ───────► │   ETag + 304, SPA fallback           │
│   ├─ engine/ input audio rng color │          │                                      │
│   ├─ game/   game hull sprites ... │  /api/*  │ apiGuard: rate limit, Origin/Fetch-  │
│   ├─ api.js  (fetch + local cache) │ ───────► │   Metadata checks, JSON only, size   │
│   └─ arcade.js (launcher bridge)   │          │ /api/config  /api/session  /api/scores│
└────────────────────────────────────┘          │ scores.Store (atomic JSON file)      │
                                                │ scores.Sessions (HMAC tokens)        │
                                                │ sandbox: Landlock+seccomp+caps+NNP   │
                                                └──────────────────────────────────────┘
```

## Look and feel

Radium is meant to feel nothing like *rivets'n'ruin* (amber, pixel-retro,
hull filling the screen, monospace HUD at the bottom, scanlines, bosses):

| | Radium |
|---|---|
| Palette | cold radioactive green / cyan on deep space, each dreadnought with its own metal tint (12 palettes) |
| Rendering | smooth, anti-aliased vector-style art pre-rendered at 4× and re-rendered at device pixel ratio; additive glow, soft shadows, parallax nebula, planet and star layers |
| Framing | the hull is a band across the middle of the screen with space above and below; the ship casts a shadow on the deck, so height reads at a glance |
| HUD | floating glass panels at the top corners, a radar strip of the whole hull, banners in the centre |
| Climax | no boss: land on the runway, shut down the reactor in a bonus round, watch the dreadnought break apart |

## Server (`cmd/radium`, `internal/…`)

| Package | Responsibility |
|---|---|
| `cmd/radium` | start-up order: load config → validate → open score store → open every listener → apply the sandbox → serve. Signals: SIGINT/SIGTERM graceful shutdown, SIGHUP certificate reload. |
| `internal/config` | one `Config` struct; flags are generated from its struct tags by reflection, so a setting exists once and is available as flag, file key and `RADIUM_*` variable. Precedence: defaults < file < environment < flags. Files are JSON or `key = value`. |
| `internal/server` | HTTP handler, security headers, static files with ETags, the score API, per-IP token bucket rate limiter, TLS config (TLS 1.2+, X25519MLKEM768 first) with hot-reloadable certificates, HTTP→HTTPS redirect with ACME webroot. |
| `internal/scores` | high score tables per difficulty (10 entries each, configurable), persisted with write-temp + fsync + rename; game session tokens and plausibility checks. |
| `internal/sandbox` | self-confinement after start-up (shared with the arcade launcher, see SECURITY.md). |
| `web` | the client, embedded with `go:embed`; `-static-dir` serves it from disk for development. |

### HTTP API

| Method + path | Purpose |
|---|---|
| `GET /healthz`, `GET /api/health` | liveness (used by the arcade launcher) |
| `GET /api/config` | settings the client needs: title, default difficulty, start level, unlock-all, extra lives, exit URL, attract mode, name length |
| `POST /api/session` `{difficulty, level}` | starts a run, returns a signed token |
| `GET /api/scores?difficulty=ID\|all` | top tables: `entries` (merged or one table), `tables` (all) |
| `POST /api/scores` `{name, score, level, difficulty, token}` | ends a run. Every run is posted, also when it does not qualify, so the arcade launcher sees the round end. Stored only when it qualifies and has a name; returns `stored`, `rank`, `top10`. |

### Score integrity

A browser game cannot make cheating impossible, but it can make it tedious:

* `POST /api/session` returns `r1.<payload>.<hmac>`: difficulty, start level,
  issue time and a random nonce, signed with a per-process key.
* A submission must carry a valid, unexpired, unused token (nonces are
  single use) for the same difficulty.
* The score must be plausible for the elapsed time and levels cleared:
  at most `(seconds·3000 + (cleared+1)·(60000 + 4000·level) + 20000) × multiplier`,
  and at least 15 s of play per cleared level.
* Names are cleaned (control and bidi characters removed, length capped).

When the server restarts, outstanding tokens become invalid; the client then
keeps the score locally (`localStorage`) instead of losing it silently.

## Client (`web/`)

| Module | Responsibility |
|---|---|
| `main.js`, `app.js` | the `App`: screen stack and menus (keyboard, gamepad and touch navigation), resize and view computation, main loop, quality presets with automatic downgrading, attract demo, run lifecycle and score submission |
| `config.js` | constants (tile size 24, 17 hull rows, logical view 600 units high and 900–1600 wide) and the difficulty table |
| `settings.js` | rebindable keys, colour presets and custom colours, audio, gameplay and visual options, stored in `localStorage` |
| `engine/input.js` | keyboard, standard-mapping gamepads and a virtual touch joystick + buttons, merged into one control state; menu events; key capture for rebinding |
| `engine/audio.js` | WebAudio synthesiser: every effect and a step-sequenced soundtrack with a variant per dreadnought |
| `game/levels.js` | the 12 dreadnoughts (Polonium … Radium): palette, length, enemy waves, mines, turrets, cores, time limit, wall density; after level 12 the tour repeats harder |
| `game/hull.js` | procedural hull: silhouette with tapered bow, wall patterns (fences, slaloms, towers, bastions, gates, pylons), runway, decor, lights; collision queries; chunked rendering |
| `game/sprites.js` | ship, enemies and ground objects drawn once at 4× into offscreen canvases |
| `game/game.js` | the simulation: phases *play → landing → bonus → destruct → clear*, *dead*, *over*; player physics, flip-turn, bank; enemies, mines, turrets, shots, scoring, camera, autopilot for the demo |
| `game/hud.js`, `particles.js`, `background.js` | HUD panels and radar, pooled particles, parallax background |
| `arcade.js` | detects the arcade launcher frame and returns to it |

### Game loop

* Fixed simulation step of 1/120 s with an accumulator; rendering once per
  animation frame. Speeds are independent of the display rate (60, 120,
  144 Hz all play the same).
* The logical view is 600 units high; its width follows the aspect ratio
  (900–1600 units, letterboxed beyond). The canvas backing store is the
  CSS size × device pixel ratio (capped by the quality preset), so a 4K
  TV renders at full resolution and a phone stays fast.
* Hull tiles are drawn into cached chunks of 16 columns; only dynamic parts
  (lights, conduits, vents, scorch marks, flames) are drawn every frame.
  Chunks are rebuilt when the scale changes.

### Flight model

* The ship faces left or right. Holding the facing direction thrusts,
  the opposite direction brakes; below a threshold speed the ship performs
  the flip-turn, an animated half loop that reverses the facing.
* Up/down move between the deck and the ceiling of the play band. Walls on
  the hull are tall; *Bank* rolls the ship on its side to slip through gaps
  one plate wide.
* When all cores are destroyed (or time runs out) the runway at the stern
  lights up: fly onto it in the direction of its arrows to land.

### Responsiveness

The menu overlay is HTML/CSS (glass panels, `clamp()`-based font size), so it
scales from phones to 4K; the canvas scales independently. Touch devices get a
virtual stick and FIRE/BANK buttons (left-handed layout optional), a rotate
hint in portrait, and a virtual keyboard for gamepad name entry.

## Arcade launcher integration

Radium is designed to run as a game inside
[rom/arcadelauncher](https://github.com/rom/arcadelauncher):

* **Start**: the launcher runs `radium -listen ADDR -port PORT -data-dir DIR
  -trust-proxy-headers=true` (flags compatible with the launcher's
  conventions) and waits for `/healthz`.
* **Framing**: the launcher's gateway rewrites `frame-ancestors`, so the
  default `'self'` works unchanged. Run standalone and framed elsewhere,
  set `frame_ancestors`.
* **Input**: with `nativeGamepad: true` the game reads gamepads itself; the
  launcher still provides the exit chord (hold Esc, or Select+Start).
* **Exit**: inside the launcher frame the title menu shows *Exit to arcade*,
  which posts `{source: 'arcade-bridge', type: 'exit'}` to the parent.
  Standalone, *Exit* follows `?exit=URL` or the server's `exit_url`.
* **Scores**: the launcher reads `/api/scores?difficulty=all` and detects
  the end of a round from the `POST /api/scores` that every finished run makes.

The ready-made catalog entry is `configs/arcade-entry.json`.
