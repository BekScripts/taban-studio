#!/bin/sh
# Starts Supabase Auth (GoTrue) with its secrets read from files, so none of
# them shows in `docker inspect`. The settings that aren't secret are in
# deploy/compose.yaml.
set -eu

password=$(cat /run/secrets/supabase_auth_admin_password)
export GOTRUE_DB_DATABASE_URL="postgres://supabase_auth_admin:${password}@db.taban.internal:5432/postgres?sslmode=disable"
unset password

# Two keys. The ES256 key signs every user's token, and its public half is what
# /.well-known/jwks.json publishes. The `oct` key only checks the short-lived
# tokens the account commands sign: GoTrue builds its list of accepted
# algorithms from these keys, so without it those tokens are refused.
GOTRUE_JWT_KEYS=$(cat /run/secrets/jwt_keys)
export GOTRUE_JWT_KEYS

# GoTrue insists on this one, and accepts an HS256 token with no key id if it
# is signed with it. Nothing should ever be, so it is new at every start and
# known to nobody.
GOTRUE_JWT_SECRET=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
export GOTRUE_JWT_SECRET

exec auth
