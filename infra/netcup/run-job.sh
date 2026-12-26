#!/bin/sh
set -eu
cd "$(dirname "$0")"
job="${1:?Choose monitor, tls, or backup}"
case "$job" in
  monitor) command='node ./monitor.mjs';;
  tls) command='sh ./sync-tls.sh';;
  backup) command='sh ./offsite-backup.sh';;
  *) exit 2;;
esac
if $command; then exit 0; fi
logger -p daemon.err -t zavrill "$job failed; inspect journalctl -u zavrill-$job.service"
# Optional operator-configured HTTPS incident endpoint. No mailbox data is sent.
if test -f /etc/zavrill/alert-url; then
  url="$(cat /etc/zavrill/alert-url)"
  case "$url" in https://*) curl --fail --silent --show-error --max-time 15 --proto '=https' -H 'Content-Type: application/json' --data "{\"service\":\"zavrill\",\"job\":\"$job\",\"status\":\"failed\"}" "$url" >/dev/null || true;; esac
fi
exit 1
