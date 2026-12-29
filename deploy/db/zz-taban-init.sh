#!/bin/bash
# Runs once, when the database volume is new, after the image's own set-up:
# creates this tool's two roles and its database, then gives every role its
# password. It mirrors `ensure_roles` and `ensure_database` in
# scripts/local_postgres.py; `make stack-check` checks the roles' limits.
#
# The server is started with log_statement=none, so no password is in its log.
set -euo pipefail

psql -v ON_ERROR_STOP=1 --quiet --no-psqlrc --no-password \
  --username supabase_admin --dbname postgres <<'SQL'
CREATE ROLE taban_owner LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
CREATE ROLE taban_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
\ir /etc/taban/passwords.sql

CREATE DATABASE taban_studio OWNER taban_owner TEMPLATE template0;
REVOKE ALL ON DATABASE taban_studio FROM PUBLIC;
GRANT CONNECT ON DATABASE taban_studio TO taban_app;

\connect taban_studio
REVOKE ALL ON SCHEMA public FROM PUBLIC;
SQL
