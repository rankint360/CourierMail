#!/bin/sh
set -eu
test "$(id -u)" = 0
cd "$(dirname "$0")"
root="$(pwd -P)"
case "$root" in *' '*|*'%'*|*'"'*|*'\'*) echo 'Install checkout at a simple absolute path, e.g. /opt/zavrill.' >&2; exit 1;; esac
command -v node >/dev/null
command -v restic >/dev/null
test -s /etc/zavrill/restic.env
test -s /etc/zavrill/alert-url
for job in monitor tls backup; do
  case "$job" in monitor) schedule='*-*-* *:0/5:00';; tls) schedule='*-*-* *:17:00';; backup) schedule='*-*-* 02:30:00';; esac
  cat > "/etc/systemd/system/zavrill-$job.service" <<EOF
[Unit]
Description=Zavrill $job
After=docker.service network-online.target
Wants=network-online.target
[Service]
Type=oneshot
WorkingDirectory=$root
ExecStart=/bin/sh $root/run-job.sh $job
TimeoutStartSec=2h
UMask=0077
EOF
  cat > "/etc/systemd/system/zavrill-$job.timer" <<EOF
[Unit]
Description=Schedule Zavrill $job
[Timer]
OnCalendar=$schedule
Persistent=true
RandomizedDelaySec=30
[Install]
WantedBy=timers.target
EOF
done
systemctl daemon-reload
systemctl enable --now zavrill-monitor.timer zavrill-tls.timer zavrill-backup.timer
echo 'Timers installed. Run each service once and verify alert delivery.'
