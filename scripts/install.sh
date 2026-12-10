#!/usr/bin/env bash
# Installs Radium as a hardened systemd service.
#
# Usage: sudo scripts/install.sh [-b BINARY]
#        sudo scripts/install.sh --uninstall
#   -b BINARY   radium binary (default: ./bin/radium, see 'make build')
#
# What it does:
#   * creates the system user and group "radium"
#   * installs the binary to /usr/local/bin/radium (root owned; the web client
#     is embedded, there is nothing else to install)
#   * creates /etc/radium/radium.conf (if absent) with data_dir=/var/lib/radium,
#     and /etc/radium/tls for certificates (root:radium 0750)
#   * installs deploy/systemd/* (service + certificate reload path unit)
#   * loads the SELinux module (SELinux enabled and policy devel files present)
#     or the AppArmor profile (AppArmor enabled)
#   * enables and starts radium.service
set -euo pipefail
root=$(cd "$(dirname "$0")/.." && pwd)
[ "$(id -u)" -eq 0 ] || { echo "run as root (sudo)" >&2; exit 1; }
units=(radium.service radium-certs-reload.path radium-certs-reload.service)

if [ "${1:-}" = "--uninstall" ]; then
  systemctl disable --now radium.service radium-certs-reload.path 2>/dev/null || true
  for u in "${units[@]}"; do rm -f "/etc/systemd/system/$u"; done
  systemctl daemon-reload
  rm -f /usr/local/bin/radium
  rm -rf /usr/local/share/doc/radium
  command -v semodule >/dev/null && semodule -r radium 2>/dev/null || true
  if [ -f /etc/apparmor.d/usr.local.bin.radium ]; then
    apparmor_parser -R /etc/apparmor.d/usr.local.bin.radium 2>/dev/null || true
    rm -f /etc/apparmor.d/usr.local.bin.radium
  fi
  echo "Uninstalled. Configuration (/etc/radium) and high scores (/var/lib/radium) were kept."
  exit 0
fi

bin=$root/bin/radium
while getopts "b:h" o; do
  case "$o" in
    b) bin=$OPTARG ;;
    *) sed -n '2,17p' "$0"; exit 1 ;;
  esac
done
[ -x "$bin" ] || { echo "binary $bin not found; run 'make build' first" >&2; exit 1; }

if ! id radium >/dev/null 2>&1; then
  useradd --system --user-group --no-create-home --home-dir /var/lib/radium \
    --shell "$(command -v nologin || echo /bin/false)" --comment "Radium game server" radium
  echo "created system user radium"
fi

# atomic swap, so a running service never executes a half written binary
install -o root -g root -m 0755 "$bin" /usr/local/bin/radium.new
mv -f /usr/local/bin/radium.new /usr/local/bin/radium

install -d -o root -g root -m 0755 /usr/local/share/doc/radium
install -m 0644 "$root"/docs/*.md /usr/local/share/doc/radium/

install -d -o root -g radium -m 0750 /etc/radium
install -d -o root -g radium -m 0750 /etc/radium/tls
install -d -o radium -g radium -m 0700 /var/lib/radium
for f in /etc/radium/tls/*.pem; do [ -e "$f" ] && chown root:radium "$f" && chmod 0640 "$f"; done
if [ ! -f /etc/radium/radium.conf ]; then
  sed -e 's#^data_dir = .*#data_dir = /var/lib/radium#' \
      -e 's#^log_format = .*#log_format = text           # journald adds timestamps#' \
      "$root/configs/radium.conf" > /etc/radium/radium.conf
  chown root:radium /etc/radium/radium.conf
  chmod 0640 /etc/radium/radium.conf
  echo "created /etc/radium/radium.conf"
fi
setpriv=()
command -v setpriv >/dev/null && setpriv=(setpriv --reuid=radium --regid=radium --init-groups --)
"${setpriv[@]}" /usr/local/bin/radium -config /etc/radium/radium.conf -check-config

for u in "${units[@]}"; do install -m 0644 "$root/deploy/systemd/$u" "/etc/systemd/system/$u"; done

if command -v selinuxenabled >/dev/null && selinuxenabled; then
  if [ -f /usr/share/selinux/devel/Makefile ]; then
    "$root/deploy/selinux/build.sh"
  else
    echo "SELinux is enabled but selinux-policy-devel is missing; radium runs without its own SELinux domain." >&2
  fi
elif [ -d /sys/kernel/security/apparmor ] && command -v apparmor_parser >/dev/null; then
  install -m 0644 "$root/deploy/apparmor/usr.local.bin.radium" /etc/apparmor.d/usr.local.bin.radium
  apparmor_parser -r /etc/apparmor.d/usr.local.bin.radium
  echo "AppArmor profile loaded (radium)"
fi

systemctl daemon-reload
systemctl enable radium.service
systemctl restart radium.service
if [ -f /etc/radium/tls/fullchain.pem ]; then systemctl enable --now radium-certs-reload.path; fi
systemctl --no-pager status radium.service | head -5 || true
cat <<MSG

Installed. Next steps:
  * edit /etc/radium/radium.conf (port, TLS, difficulty ...) and: systemctl restart radium
  * certificates: scripts/gen-selfsigned.sh -o /etc/radium/tls  or  scripts/letsencrypt.sh
  * security exposure report: systemd-analyze security radium.service
  * logs: journalctl -u radium -f
MSG
