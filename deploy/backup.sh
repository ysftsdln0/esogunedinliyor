#!/bin/sh
set -eu
umask 077

dump() (
  set -eu
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  temp=$(mktemp "/backups/.wrapped-${stamp}-XXXXXXXX")
  trap 'rm -f "$temp"' EXIT
  trap 'exit 1' HUP INT TERM
  suffix=${temp##*-}
  archive="/backups/wrapped-${stamp}-${suffix}.dump"
  pg_dump --format=custom --file="$temp"
  pg_restore --list "$temp" >/dev/null
  mv "$temp" "$archive"
  find /backups -maxdepth 1 -type f -name 'wrapped-*.dump' -mmin +10079 -delete
  printf 'Yedek tamamlandı: %s\n' "$archive"
)

if [ "${1:-}" = schedule ]; then
  while :; do
    # Run in a separate shell so a failed dump won't interrupt the scheduler.
    if sh "$0"; then
      delay=86400
    else
      printf 'Yedek alınamadı. 5 dakika sonra yeniden denenecek.\n' >&2
      delay=300
    fi
    sleep "$delay" &
    sleeper=$!
    trap 'kill "$sleeper" 2>/dev/null || :; exit 0' TERM INT
    wait "$sleeper"
  done
else
  dump
fi
