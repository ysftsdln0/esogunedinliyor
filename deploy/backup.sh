#!/bin/sh
set -eu
umask 077

dump() (
  set -eu
  started_at=$(date +%s)
  stamp=$(date -u -d "@$started_at" +%Y%m%dT%H%M%SZ)
  temp=$(mktemp "/backups/.wrapped-${stamp}-XXXXXXXX")
  trap 'rm -f "$temp"' EXIT
  trap 'exit 1' HUP INT TERM
  suffix=${temp##*-}
  archive="/backups/wrapped-${stamp}-${suffix}.dump"
  timeout 45m pg_dump --format=custom --file="$temp"
  pg_restore --list "$temp" >/dev/null
  touch -d "@$started_at" "$temp"
  mv "$temp" "$archive"
  printf 'Yedek tamamlandı: %s\n' "$archive"
)

prune() {
  # Leave an hour for the next scheduled pass within the seven-day maximum.
  find /backups -maxdepth 1 -type f \( -name 'wrapped-*.dump' -o -name '.wrapped-*' \) -mmin +10018 -delete
}

if [ "${1:-}" = schedule ]; then
  next_dump=0
  while :; do
    prune
    delay=3600
    if [ "$(date +%s)" -ge "$next_dump" ]; then
      # A failed dump must not prevent archive expiration.
      if sh "$0"; then
        next_dump=$(($(date +%s) + 86400))
      else
        printf 'Yedek alınamadı. 5 dakika sonra yeniden denenecek.\n' >&2
        delay=300
      fi
      prune
    fi
    remaining=$((next_dump - $(date +%s)))
    if [ "$remaining" -gt 0 ] && [ "$remaining" -lt "$delay" ]; then
      delay=$remaining
    fi
    sleep "$delay" &
    sleeper=$!
    trap 'kill "$sleeper" 2>/dev/null || :; exit 0' TERM INT
    wait "$sleeper"
  done
else
  dump
fi
