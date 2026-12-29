#!/bin/bash
# Runs once, when the database volume is new, after the image's own set-up:
# gives Supabase Auth's role its password, and creates this tool's two roles
# and its database. It mirrors `ensure_roles` and `ensure_database` in
# scripts/local_postgres.py; `make stack-check` checks the roles' limits.
#
# psql reads each password from its file, so none is in a command line. The
# server is started with log_statement=none, so none is in its log either.
set -euo pipefail

psql -v ON_ERROR_STOP=1 --quiet --no-psqlrc --no-password \
  --username supabase_admin --dbname postgres <<'SQL'
\set auth_password `cat /run/secrets/supabase_auth_admin_password`
\set owner_password `cat /run/secrets/taban_owner_password`
\set app_password `cat /run/secrets/taban_app_password`

ALTER ROLE supabase_auth_admin PASSWORD :'auth_password';
CREATE ROLE taban_owner LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS
  PASSWORD :'owner_password';
CREATE ROLE taban_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS
  PASSWORD :'app_password';

CREATE DATABASE taban_studio OWNER taban_owner TEMPLATE template0;
REVOKE ALL ON DATABASE taban_studio FROM PUBLIC;
GRANT CONNECT ON DATABASE taban_studio TO taban_app;

\connect taban_studio
REVOKE ALL ON SCHEMA public FROM PUBLIC;
SQL
