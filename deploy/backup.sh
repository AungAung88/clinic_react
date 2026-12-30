#!/bin/sh
set -eu
umask 077
while true; do
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  if pg_dump -Fc -f "/backups/clinic-${stamp}.tmp"; then
    mv "/backups/clinic-${stamp}.tmp" "/backups/clinic-${stamp}.dump"
    tar -czf "/backups/uploads-${stamp}.tmp" -C /uploads .
    mv "/backups/uploads-${stamp}.tmp" "/backups/uploads-${stamp}.tar.gz"
    find /backups -type f -name 'clinic-*.dump' -mtime +30 -delete
    find /backups -type f -name 'uploads-*.tar.gz' -mtime +30 -delete
  else
    rm -f "/backups/clinic-${stamp}.tmp"
    echo "Database backup failed" >&2
  fi
  sleep 86400
done
