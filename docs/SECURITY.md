# Radium – security and hardening

Radium is a small public web service that writes one file. The hardening is
layered: each layer would contain a compromise on its own, and they are
independent of one another.

```
 systemd unit         ── users, namespaces, read-only OS, syscall filter, port allow-list, no exec
  └ SELinux / AppArmor ── mandatory access control: files, ports, no exec, no outbound connections
     └ built-in sandbox ── Landlock (files + ports), seccomp, no_new_privs, capabilities dropped
        └ HTTP layer      ── strict CSP, Fetch Metadata / Origin checks, rate limits, size limits
           └ Go            ── memory safe, static binary, no cgo, one dependency (golang.org/x/sys)
```

## 1. Built-in sandbox (`internal/sandbox`)

Applied by Radium itself after it has read its configuration, opened the score
file and bound all listening sockets, before it accepts the first request.
It works the same under systemd, in a container or started by hand. The code
is shared with the arcade launcher.

| Mechanism | Effect |
|---|---|
| user switch | started as root with `-user`: groups, GID and UID are changed (after binding ports < 1024) |
| `PR_SET_NO_NEW_PRIVS` | no set-uid/file-capability elevation, ever |
| `PR_SET_DUMPABLE=0` | no core dumps, no ptrace attach by the same user |
| capabilities | the bounding, ambient, effective, permitted and inheritable sets are cleared |
| Landlock (ABI ≥ 1; v4+ for ports) | file system: read-only access to the configured certificate directories, the ACME webroot and `static_dir`; read-write only to `data_dir`; everything else invisible. Network (ABI ≥ 4): `bind` only to the configured ports, `connect` to none |
| seccomp (TSYNC, every thread) | denies `execve`/`execveat`, `ptrace` and process memory access, mount and namespace calls, module loading, kexec, reboot, BPF, perf, userfaultfd, keyrings, io_uring, clock setting, set*id, `capset`, `personality`, and new Landlock rulesets (the policy cannot be widened later). `clone3` returns ENOSYS so libraries fall back to `clone`; `unshare` and `setns` are denied, and without capabilities no new namespaces can be used to regain privileges |

With `sandbox_strict = true` Radium refuses to start when a mechanism is not
available (e.g. a kernel older than 5.13 without Landlock); otherwise it logs
a warning and continues with the rest. The applied set is logged at start:

```
msg="sandbox applied" no_new_privs=true landlock_abi=7 caps_dropped=true seccomp=true
```

Requirements: Linux, a pure Go build (`CGO_ENABLED=0`; with cgo the sandbox
refuses because thread-wide syscalls cannot be guaranteed).

## 2. systemd (`deploy/systemd/radium.service`)

`systemd-analyze security radium.service` rates the unit as well confined.
Highlights:

* dedicated `radium` user, `PrivateUsers`, `UMask=0077`, state only in
  `/var/lib/radium` (`StateDirectory`, mode 0700)
* `ProtectSystem=strict`, `ProtectHome`, `PrivateTmp`, `PrivateDevices`,
  `ProtectProc=invisible`, `ProcSubset=pid`, inaccessible `/root /boot …`
* `NoExecPaths=/` with `ExecPaths=/usr/local/bin/radium`: nothing else can
  be executed even if seccomp were bypassed
* no capabilities (`CapabilityBoundingSet=`), `NoNewPrivileges`,
  `SecureBits=noroot-locked`, `RestrictSUIDSGID`
* `ProtectKernel*`, `ProtectClock`, `ProtectHostname`, `LockPersonality`,
  `MemoryDenyWriteExecute`, `RestrictRealtime`, `RestrictNamespaces`,
  `PrivateIPC`, `KeyringMode=private`
* `RestrictAddressFamilies=AF_INET AF_INET6 AF_UNIX`,
  `SocketBindDeny=any` + `SocketBindAllow` for 8088, 8443, 80, 443
* `SystemCallFilter=@system-service` minus privileged groups, plus the few
  calls the built-in sandbox needs to install itself
* resource limits: memory, tasks, CPU, file descriptors, no core files

## 3. Mandatory access control

**SELinux** (`deploy/selinux`, Fedora/RHEL/CentOS Stream): the `radium_t`
domain may bind `radium_port_t` (8088, 8443 by default, labelled by
`build.sh`) and `http_port_t`, read `radium_etc_t` and `radium_cert_t`, and
manage `radium_var_lib_t`. It has no execute permission on anything and no
`name_connect`, so a compromised process can neither run programs nor open
outbound connections.

```bash
sudo deploy/selinux/build.sh 8088 8443
```

**AppArmor** (`deploy/apparmor/usr.local.bin.radium`, Debian/Ubuntu/SUSE): an
enforcing profile with the same intent: read its configuration and
certificates, write `/var/lib/radium`, inet stream sockets, `deny /** x`.

`scripts/install.sh` installs whichever is active.

## 4. HTTP layer (`internal/server`)

* **Content-Security-Policy**: `default-src 'self'`, `script-src 'self'`
  (no inline script, no eval), `style-src 'self'` (no inline style),
  `img-src 'self' data: blob:`, `connect-src 'self'`, `object-src 'none'`,
  `base-uri 'none'`, `form-action 'none'`, `frame-ancestors` from the
  configuration. A unit test
  checks that `index.html` contains no inline script or style.
* `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`,
  `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy: same-origin`,
  a restrictive `Permissions-Policy`, HSTS on HTTPS.
* **State-changing requests** (`POST /api/…`): `Sec-Fetch-Site` must not be
  `cross-site`, a present `Origin` must match the host (or `public_url`), the
  body must be `application/json` and at most `max_body_bytes`.
* **Rate limiting**: token bucket per client address for the API (bounded
  table, idle buckets swept). Behind a proxy, only with
  `trust_proxy_headers` is `X-Forwarded-For` used (the right-most entry).
* **Timeouts** on read, header, write and idle; graceful shutdown.
* **TLS**: 1.2 minimum, modern AEAD suites only, X25519MLKEM768 hybrid key
  exchange preferred; certificates reload on SIGHUP, expired ones are refused.
* Static files are served from the embedded, read-only file system; only GET
  and HEAD; no directory listings.

## 5. Data

* The only file written is `data_dir/scores.json`: written to a temporary
  file with mode 0600, fsynced, then renamed. A corrupt file is moved aside
  (`scores.json.corrupt-<time>`), never silently overwritten.
* Player names are cleaned of control and bidirectional characters and
  length-limited; the client renders them as text, never as HTML.
* Scores are tied to signed, single-use, expiring session tokens and checked
  for plausibility (see DESIGN.md). Nothing personal is stored.

## Reporting

Please report security issues privately to the repository owner rather than
in a public issue.
