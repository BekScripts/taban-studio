#!/bin/bash
# Makes a physical copy of the whole database cluster in the staging volume,
# and checks it, for restic to back up (deploy/backups.py). Run inside the db
# container, as its own user, over its own socket.
#
#   stage    empty the staging folder, copy the cluster there, and check it
#   verify   check the copy again: every file against the manifest's SHA-256,
#            and that the write-ahead log it needs to start is all there
#   clear    empty the staging folder
#
# Any failure is a non-zero exit, and then no snapshot is taken.
set -euo pipefail
umask 077

# The image has this folder, owned by its postgres user, so a new volume here
# belongs to that user from the start.
staging=/home/postgres

clear_staging() {
  find "$staging" -mindepth 1 -delete
}

verify() {
  pg_verifybackup --quiet "$staging"
}

case "${1:-}" in
  stage)
    clear_staging
    chmod 700 "$staging"
    # The log is streamed beside the copy, so none of it can be recycled first.
    pg_basebackup --host /run/postgresql --username supabase_admin --no-password \
      --pgdata "$staging" --format plain --wal-method stream --checkpoint fast \
      --manifest-checksums SHA256
    verify
    ;;
  verify) verify ;;
  clear) clear_staging ;;
  *)
    echo "usage: backup.sh stage|verify|clear" >&2
    exit 2
    ;;
esac
