#!/bin/sh
set -eu
umask 077
cd "$(dirname "$0")"
test "$(id -u)" = 0
# Root-owned restic.env contains RESTIC_REPOSITORY and RESTIC_PASSWORD_FILE.
set -a
. /etc/zavrill/restic.env
set +a
: "${RESTIC_REPOSITORY:?Configure an off-host restic repository}"
: "${RESTIC_PASSWORD_FILE:?Configure a protected restic password file}"
case "$RESTIC_REPOSITORY" in /*|./*|../*) echo 'Use an off-host restic repository.' >&2; exit 1;; esac
command -v restic >/dev/null
sh ./backup.sh
latest="$(find backups -mindepth 1 -maxdepth 1 -type d | LC_ALL=C sort | tail -n 1)"
test -n "$latest"
(cd "$latest" && sha256sum -c SHA256SUMS)
restic backup --tag zavrill -- "$latest"
restic check
date -u +%s > backups/.last-offsite-success
# Retention is explicit. No local snapshots are deleted automatically.
echo 'Encrypted offsite backup and repository check completed.'
