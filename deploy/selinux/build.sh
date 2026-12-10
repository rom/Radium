#!/usr/bin/env bash
# Builds and installs the Radium SELinux policy module, labels the ports and
# the installed files. Requires selinux-policy-devel (Fedora/RHEL) or
# selinux-policy-dev (Debian).
#
# Usage: sudo deploy/selinux/build.sh [PORT]...
#   PORT  ports radium binds (default: 8088 8443). 80 and 443 are already
#         http_port_t, which the module allows as well.
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v make >/dev/null || [ ! -f /usr/share/selinux/devel/Makefile ]; then
  echo "error: SELinux policy development files not found (install selinux-policy-devel)" >&2
  exit 1
fi
ports=("$@")
[ ${#ports[@]} -eq 0 ] && ports=(8088 8443)

make -f /usr/share/selinux/devel/Makefile radium.pp
semodule -i radium.pp

for p in "${ports[@]}"; do
  [[ "$p" =~ ^[0-9]+$ ]] || { echo "invalid port: $p" >&2; exit 1; }
  if [ "$p" = 80 ] || [ "$p" = 443 ]; then continue; fi
  semanage port -a -t radium_port_t -p tcp "$p" 2>/dev/null || semanage port -m -t radium_port_t -p tcp "$p"
done

for path in /usr/local/bin/radium /etc/radium /var/lib/radium /var/lib/private/radium; do
  if [ -e "$path" ]; then restorecon -RF "$path"; fi
done
echo "SELinux module installed. Check with:"
echo "  semodule -l | grep radium"
echo "  ps -eZ | grep radium_t"
echo "  ausearch -m AVC -c radium     (denials)"
