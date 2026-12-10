#!/usr/bin/env bash
# Creates a small private CA and a TLS certificate for Radium.
#
# Usage: scripts/gen-selfsigned.sh [-o DIR] [-n NAME]... [-i IP]... [-D DAYS] [-k ec|rsa]
#   -o DIR     output directory                   (default: ./tls)
#   -n NAME    DNS name, repeatable               (default: localhost and $(hostname -f))
#   -i IP      IP address, repeatable             (default: 127.0.0.1 and ::1)
#   -D DAYS    validity of the server certificate (default: 397, the longest
#              browsers accept; the CA lives 10 years)
#   -k TYPE    ec (P-256) or rsa (3072 bit)       (default: ec)
#
# An existing CA in DIR (ca.pem + ca.key) is reused, so devices that already
# trust it keep trusting renewed certificates. Output:
#   DIR/ca.pem         import into the browser / OS / phone trust store
#   DIR/ca.key         CA key (0600; keep it offline if you can)
#   DIR/fullchain.pem  server certificate + CA
#   DIR/privkey.pem    server key (0640, group radium when that group exists)
set -euo pipefail

dir=./tls days=397 keytype=ec
names=() ips=()
while getopts "o:n:i:D:k:h" o; do
  case "$o" in
    o) dir=$OPTARG ;;
    n) names+=("$OPTARG") ;;
    i) ips+=("$OPTARG") ;;
    D) days=$OPTARG ;;
    k) keytype=$OPTARG ;;
    *) sed -n '2,17p' "$0"; exit 1 ;;
  esac
done
command -v openssl >/dev/null || { echo "openssl is required" >&2; exit 1; }
case "$keytype" in ec|rsa) ;; *) echo "-k must be ec or rsa" >&2; exit 1 ;; esac
[[ "$days" =~ ^[0-9]+$ ]] || { echo "-D must be a number" >&2; exit 1; }
valid_name='^(\*\.)?([A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)*[A-Za-z0-9]([A-Za-z0-9-]{0,61}[A-Za-z0-9])?$'
if [ ${#names[@]} -eq 0 ]; then
  names=(localhost)
  h=$(hostname -f 2>/dev/null || hostname 2>/dev/null || true)
  [ -n "$h" ] && [ "$h" != localhost ] && names+=("$h")
fi
[ ${#ips[@]} -eq 0 ] && ips=(127.0.0.1 ::1)
for n in "${names[@]}"; do [[ "$n" =~ $valid_name ]] || { echo "invalid DNS name: $n" >&2; exit 1; }; done
for i in "${ips[@]}"; do [[ "$i" =~ ^[0-9A-Fa-f:.]+$ ]] || { echo "invalid IP: $i" >&2; exit 1; }; done

umask 077
mkdir -p "$dir"
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT

genkey() {
  if [ "$keytype" = rsa ]; then openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out "$1" 2>/dev/null
  else openssl genpkey -algorithm EC -pkeyopt ec_paramgen_curve:P-256 -out "$1"; fi
}

# 1. local CA (reused when present)
if [ -s "$dir/ca.pem" ] && [ -s "$dir/ca.key" ]; then
  echo "reusing CA $dir/ca.pem"
else
  genkey "$dir/ca.key"
  openssl req -x509 -new -key "$dir/ca.key" -sha256 -days 3650 -subj "/CN=Radium local CA" \
    -addext "basicConstraints=critical,CA:TRUE,pathlen:0" -addext "keyUsage=critical,keyCertSign,cRLSign" \
    -out "$dir/ca.pem"
  chmod 600 "$dir/ca.key"
fi

# 2. server certificate
san=""
for n in "${names[@]}"; do san+="DNS:$n,"; done
for i in "${ips[@]}"; do san+="IP:$i,"; done
san=${san%,}
genkey "$tmp/privkey.pem"
openssl req -new -key "$tmp/privkey.pem" -subj "/CN=${names[0]}" -out "$tmp/server.csr"
ku=digitalSignature
[ "$keytype" = rsa ] && ku+=",keyEncipherment"
cat > "$tmp/ext.cnf" <<EXT
basicConstraints=critical,CA:FALSE
keyUsage=critical,$ku
extendedKeyUsage=serverAuth
subjectAltName=$san
subjectKeyIdentifier=hash
authorityKeyIdentifier=keyid
EXT
openssl x509 -req -in "$tmp/server.csr" -CA "$dir/ca.pem" -CAkey "$dir/ca.key" \
  -set_serial "0x$(openssl rand -hex 16)" -days "$days" -sha256 -extfile "$tmp/ext.cnf" \
  -out "$tmp/cert.pem" 2>/dev/null
cat "$tmp/cert.pem" "$dir/ca.pem" > "$tmp/fullchain.pem"

# atomic replacement: a running radium never reads half a file
install -m 0644 "$tmp/fullchain.pem" "$dir/fullchain.pem.new"
install -m 0640 "$tmp/privkey.pem" "$dir/privkey.pem.new"
if [ "$(id -u)" -eq 0 ] && getent group radium >/dev/null 2>&1; then chgrp radium "$dir/privkey.pem.new"; fi
mv -f "$dir/privkey.pem.new" "$dir/privkey.pem"
mv -f "$dir/fullchain.pem.new" "$dir/fullchain.pem"
chmod 644 "$dir/ca.pem"

cat <<MSG
Created in $dir:
  fullchain.pem  certificate chain
  privkey.pem    private key
  ca.pem         trust this CA on your devices to avoid browser warnings
SANs: $san

Run:   radium -tls -tls-cert $dir/fullchain.pem -tls-key $dir/privkey.pem
or in radium.conf:
  tls = true
  tls_cert = $dir/fullchain.pem
  tls_key = $dir/privkey.pem
A running radium picks up a new certificate on SIGHUP (systemctl reload radium).
MSG
