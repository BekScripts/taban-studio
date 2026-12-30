-- Gives every role that logs in the password in this server's secret files.
-- Run as the superuser over the container's own socket: at the end of a new
-- database's set-up, and after a restore, whose roles still have the passwords
-- of the server that made the backup. psql reads each file itself, so no
-- password is in a command line.
\set ON_ERROR_STOP on
\set postgres_password `cat /run/secrets/postgres_password`
\set auth_password `cat /run/secrets/supabase_auth_admin_password`
\set owner_password `cat /run/secrets/taban_owner_password`
\set app_password `cat /run/secrets/taban_app_password`

ALTER ROLE supabase_admin PASSWORD :'postgres_password';
ALTER ROLE postgres PASSWORD :'postgres_password';
ALTER ROLE supabase_auth_admin PASSWORD :'auth_password';
ALTER ROLE taban_owner PASSWORD :'owner_password';
ALTER ROLE taban_app PASSWORD :'app_password';
