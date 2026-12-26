#!/bin/sh
set -eu
umask 077
cd "$(dirname "$0")"
# flock prevents a renewal job racing a cold backup.
exec 9>.maintenance.lock
flock -n 9
host="$(docker compose config --format json | python3 -c 'import json,sys; print(json.load(sys.stdin)["services"]["proxy"]["environment"]["MAIL_HOSTNAME"])')"
case "$host" in ''|*[!a-z0-9.-]*) echo 'Invalid mail hostname' >&2; exit 1;; esac
source="caddy-data/caddy/certificates/acme-v02.api.letsencrypt.org-directory/$host/$host"
test -s "$source.crt"
test -s "$source.key"
# Validate expiration and key pairing before replacing the deployed pair.
openssl x509 -in "$source.crt" -checkend 604800 -noout
openssl x509 -in "$source.crt" -checkhost "$host" -noout
cert_key="$(openssl x509 -in "$source.crt" -pubkey -noout | openssl pkey -pubin -outform DER | sha256sum)"
private_key="$(openssl pkey -in "$source.key" -pubout -outform DER | sha256sum)"
test "$cert_key" = "$private_key"
if cmp -s "$source.crt" tls/mail.crt && cmp -s "$source.key" tls/mail.key; then exit 0; fi
# Stage both files before stopping mail. Preserve the old pair for rollback.
stage="$(mktemp -d tls/.renew.XXXXXX)"
running="$(docker compose ps --services --status running mail)"
committed=false
old=false
if test -s tls/mail.crt && test -s tls/mail.key; then
  cp -p tls/mail.crt "$stage/old.crt"
  cp -p tls/mail.key "$stage/old.key"
  old=true
fi
cleanup() {
  code=$?
  trap - EXIT INT TERM HUP
  if test "$committed" != true && test "$old" = true; then
    cp -p "$stage/old.crt" tls/mail.crt || code=1
    cp -p "$stage/old.key" tls/mail.key || code=1
  fi
  if test -n "$running"; then docker compose start mail || code=1; fi
  rm -f "$stage/new.crt" "$stage/new.key" "$stage/old.crt" "$stage/old.key"
  rmdir "$stage"
  exit "$code"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM HUP
install -m 0644 "$source.crt" "$stage/new.crt"
install -m 0600 "$source.key" "$stage/new.key"
if test -n "$running"; then docker compose stop mail; fi
mv "$stage/new.crt" tls/mail.crt
mv "$stage/new.key" tls/mail.key
if test -n "$running"; then docker compose start mail; fi
committed=true
echo 'Mail TLS pair refreshed and Stalwart restarted.'
