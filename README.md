# Radium

**Skim the hull. Flip. Land. Detonate.**

Radium is a fast side-scrolling space shooter for web browsers, in the
tradition of the classic dreadnought raiders. Scream low over twelve colossal
dreadnoughts, flip-turn on the spot, roll on your side through gaps one plate
wide, take out fighter waves, mines, turrets and the glowing radium cores, then
land on the runway and blow the whole ship apart.

* 12 dreadnoughts (Polonium … Radium), each with its own hull, palette, music
  and wall patterns; the tour then repeats, harder
* 6 difficulties (Super easy, Easy, Normal, Hard, Super hard, Insane), each
  with its own top 10
* keyboard (fully rebindable), gamepad and touch controls; colour presets and
  custom colours; quality settings
* English and Swedish: follows the browser, or pick a flag in the top right
  corner
* responsive from phones to 4K TVs; all graphics and sound generated in the
  browser, no external assets
* one static Go binary with the client embedded; configurable by flags,
  config file or environment
* HTTPS with self-signed or Let's Encrypt certificates and hot reload
* hardened: Landlock, seccomp, capabilities, no_new_privs, a locked-down
  systemd unit, SELinux module and AppArmor profile
* ready for the [arcade launcher](https://github.com/rom/arcadelauncher):
  start, gamepad, high scores and *Exit to arcade*

```bash
make build
```

```bash
./bin/radium -port 8088
```

Open <http://localhost:8088>.

## Documentation

* [docs/USAGE.md](docs/USAGE.md): installation, configuration, HTTPS,
  service install, arcade launcher, controls
* [docs/DESIGN.md](docs/DESIGN.md): architecture, API, game engine
* [docs/SECURITY.md](docs/SECURITY.md): the hardening layers

## Layout

```
cmd/radium         entry point
internal/config    flags, config file, environment
internal/server    HTTP, TLS, API, security headers, rate limiting
internal/scores    high score tables, session tokens
internal/sandbox   Landlock / seccomp / capabilities (shared with the arcade launcher)
web/               the browser game (ES modules, Canvas 2D, WebAudio), embedded
scripts/           certificates, installation
deploy/            systemd, SELinux, AppArmor, Containerfile
configs/           example configurations, arcade launcher catalog entry
```

## License

GPL-3.0, see [LICENSE](LICENSE). The sandbox package is adapted from the
arcade launcher by the same author.
