#!/bin/sh
set -eu
umask 077
# Restore on a fresh, isolated checkout only. Never replace an existing installation.
cd "$(dirname "$0")"
test "$(id -u)" = 0
snapshot="$(realpath "${1:?Pass the directory restored from restic}")"
test -s "$snapshot/SHA256SUMS"
for path in .env secrets tls caddy-data; do
  if test -e "$path"; then echo "Refusing to overwrite $path. Use a fresh checkout." >&2; exit 1; fi
done
(cd "$snapshot" && sha256sum -c SHA256SUMS)
# Backups contain private config. Validate archive member paths before extraction.
for archive in host-config app-data mail-config mail-data; do
  test -s "$snapshot/$archive.tar.gz"
  if tar -tzf "$snapshot/$archive.tar.gz" | grep -E '(^/|(^|/)\.\.(/|$))'; then echo 'Unsafe archive path' >&2; exit 1; fi
done
tar -xzf "$snapshot/host-config.tar.gz"
# Restoring the original immutable configuration is part of disaster recovery.
cp "$snapshot/compose.yaml" ./compose.yaml
cp "$snapshot/Caddyfile" ./Caddyfile
if test -n "$(docker compose ps -aq)"; then echo 'Containers already exist for this project. Refusing to restore.' >&2; exit 1; fi
docker compose create --build app mail
for pair in app:app-data:/var/data/courier mail:mail-config:/etc/stalwart mail:mail-data:/var/lib/stalwart; do
  service="${pair%%:*}"; rest="${pair#*:}"; label="${rest%%:*}"; mount="${rest#*:}"
  cid="$(docker compose ps -aq "$service")"
  volume="$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "'"$mount"'"}}{{.Name}}{{end}}{{end}}' "$cid")"
  test -n "$volume"
  # Any pre-existing data aborts restoration. No delete or empty-volume operation occurs.
  docker run --rm -v "$volume:/target" -v "$snapshot:/backup:ro" alpine:3.22 sh -ec 'test -z "$(ls -A /target)"; tar -xzf "/backup/'"$label"'.tar.gz" -C /target'
done
echo 'Restored into stopped containers. Review hostnames, IP/PTR, firewall, credentials and image lock before starting. Run monitor and acceptance tests after startup.'
