#!/bin/sh
# Runs restic with the backup's settings read from their file, so the
# repository's password and the storage keys never show in `docker inspect`.
# Each line is NAME=value, taken as it is: no quotes, no expansion.
set -eu

while IFS= read -r line || [ -n "$line" ]; do
  case "$line" in
    RESTIC_*=* | AWS_*=*) export "${line%%=*}=${line#*=}" ;;
  esac
done < /run/secrets/backup_env

exec restic --no-cache --retry-lock 2m "$@"
