# 0022. The data model: PostgreSQL 17, two roles, append-only history, and saves that name their base

- Status: Accepted. TLS to the database, and `DATABASE_HOST` being loopback only,
  superseded by [ADR 0023](0023-home-server-hosting.md)
- Date: 2026-12-21

## Context

Until task 2.3 Taban Studio stored nothing: the team was a setting
(`TEAM_MEMBERS`, ADR 0018) and a site file lived only on disk. Every later
screen (intake, uploads, preview, editing, undo) reads and writes clients,
sites and every saved version of a site file, so the tables' shape and the
rules around them are expensive to change once data exists.

The constraints, as decided before this task (D32):

- No hosted services. The database runs on the developer's machine for now
  and, in task 2.3b, in self-hosted Supabase on Aziz's home server. Nothing
  may depend on Supabase-only features: the API is the only gate.
- The site file is the product (ADR 0007). Python is its authority: every
  file stored must have passed `parse_site_file`.
- Two people, or two tabs, must never silently overwrite each other's work.
- Client data is private: no client name, email, phone or site content in
  logs.
- The repository interfaces are async (`TeamDirectory.role_of`, ADR 0018).

## Decision

**PostgreSQL 17**, the major version Supabase's self-hosted stack runs today.
It is installed once per machine (Homebrew `postgresql@17`, or the
PostgreSQL apt or yum repository) and never runs in the background:
`scripts/local_postgres.py` starts it as a child process of whatever needs it,
on `127.0.0.1` only, with no Unix socket. The tests get one throwaway server
per run and a fresh copy of a migrated template database per test;
`make studio-local` gets a throwaway server; `make db` and `make studio` run
a persistent one in `.local/postgres/`. A throwaway server orphaned by a
killed run is cleaned up by the next one.

**SQLAlchemy 2.1 Core** (no ORM) on **psycopg 3**, with **Alembic**. The
tables are declared once in `taban_data_access/schema.py`; a test migrates an
empty database and compares it with them (`compare_metadata`), and another
compares every constraint and trigger by name, since autogenerate cannot see
CHECKs or triggers. Migrations run forward only.

**Everything lives in schema `taban`**, never `public`, so Supabase's Data
API (PostgREST, which serves `public`) cannot reach it. There are no
row-level security policies: the API is the only way in.

**Two roles from the first migration.** The owner role owns the database, the
schema and everything in it, and runs migrations. The app role, which the API
and the `make team-*` commands use, has `USAGE` on the schema; `SELECT`,
`INSERT` and `UPDATE` on the mutable tables; `SELECT` and `INSERT` only on
`site_versions` and `activity`; no `DELETE` or `TRUNCATE` anywhere; no
`CREATE`. `PUBLIC` has nothing. The owner's credentials are separate settings
in `.env.owner`, read only by the migration and local-server commands, never
by the API process. initdb's superuser is used only by
`scripts/local_postgres.py`, to create the roles and the database.

**The API checks its own role before it starts.** It refuses to run if the
role is a superuser, has `CREATEROLE`, `CREATEDB` or `BYPASSRLS`, owns
anything in `taban` or is a member of a role that does (a member can
`SET ROLE` even without inheriting, on PostgreSQL 16 and later), can
`DELETE` or `TRUNCATE` any table in `taban`, or can `UPDATE` an append-only
table; and if the schema is not at the newest migration.

**History is append-only, twice over.** `site_versions` and `activity` are
refused to the app role by its grants, and to everyone else, the owner
included, by triggers on `UPDATE`, `DELETE` and `TRUNCATE`.

**The tables**: `team_members`, `clients`, `sites`, `site_versions`,
`assets` (records only; no file bytes) and `activity`, described in full in
[Database](../reference/database.md). Composite foreign keys keep a site's
current version its own, and an asset's or activity entry's site its client's.
They are MATCH SIMPLE, which skips the whole check when any column is NULL,
so `activity` adds `ck_activity_site_has_client` and
`ck_activity_version_has_site`; a test lists every composite key with a
nullable column, so a new one is looked at. Rules that change with the
product (the list of business kinds, of activity kinds, the email, phone and
storage key formats) are checked in `taban-domain`, not in the database.

**Saves name their base.** `POST /v1/sites/{id}/versions` carries
`base_version_id`, required and null only for a site's first save. The save
locks the site's row; if the site's current version is not the base, it is
refused with 409 `site_version.conflict` and nothing is stored. Each site's
versions are numbered 1, 2, 3…, unique within the site as a backstop.

**One activity entry per change, in the same transaction.** The services in
`taban-services` make every change and its entry through one
`Store.transaction()`: both commit, or neither.

**Site files are stored as read.** A file goes through `parse_site_file`
first, so an older `schema_version` is migrated and the migrated file is what
is stored: every new version is at the current schema version. Stored rows
are never rewritten; reading one migrates it in memory, and the response is
always at the current version, with `schema_version` saying what is stored.

**The team moves into the database**, behind the same `TeamDirectory`
question, asked on every request with no cache: removing someone refuses
their next request. This supersedes the `TEAM_MEMBERS` part of ADR 0018.
`TEAM_MEMBERS` still set stops the API at startup, pointing to
`make team-add`. Members are added from the command line only
(`taban-studio-admin`), never through an API route.

**Nothing private in logs or errors.** The database password is a
`SecretStr`, the engine's URL is an object whose repr masks it, and Alembic
gets a live connection, never a URL. SQLAlchemy runs with `hide_parameters`.
Driver errors are replaced, with their context dropped, by domain errors that
carry only ids, SQLSTATE codes and constraint names: PostgreSQL's "Failing
row contains (…)" would otherwise put client data into a traceback. The
servers' own logs are terse and never quote a statement.

**Every request body is limited**: 2 MiB, counted as it is read, and 64
levels of JSON nesting, checked before any parser sees it.

## Alternatives considered

- **Docker, or the `supabase/postgres` image.** The exact image Supabase
  runs, but Docker Desktop on a Mac is a heavy install and a slow start, and
  the brief asked for the fewest installs. A plain PostgreSQL 17 differs from
  Supabase's only in extensions this schema doesn't use.
- **A PostgreSQL bundled in a Python wheel** (`pixeltable-pgserver`). Nothing
  to install, but a 20 MB binary built for another company's internal use,
  whose PostgreSQL version follows their choices, not Supabase's.
- **`pytest-postgresql`.** It daemonises the server through `pg_ctl`, so the
  server leaves the process tree: the launcher's loopback guard can't see its
  socket and Ctrl-C can't stop it. One small module serves the tests,
  `studio-local` and `studio` alike.
- **asyncpg.** Faster, with no dependencies, but async only, so Alembic and
  the command line would need a shim, and it speaks its own protocol rather
  than libpq's, which 2.3b's TLS connection will want.
- **An ORM.** A unit of work and lazy loading the repositories don't need;
  Core gives typed, parameterised queries and the declared tables the
  agreement test compares.
- **One role for everything.** Simpler settings, but then a bug or an
  injection in the API could rewrite history or drop a table. Leaving it to
  2.3b would mean migrating a live database's ownership later.
- **Row-level security.** Supabase's usual gate, but it lets a browser talk
  to the database, which this design never does (ADR 0020); a schema the Data
  API doesn't serve is simpler and keeps the API the only door.
- **Last write wins, or merging edits.** Last write wins loses work silently;
  merging site files is a project of its own. A refused save is honest, and
  the team app can offer to reload.
- **Rewriting stored files to the current schema version.** It would change
  history and break the promise that a version never changes.

## Consequences

- Every developer machine needs PostgreSQL 17 installed for `make check`.
  The manual CI workflow installs it in the `test` and `web` jobs.
- `.env` gains `DATABASE_*`, and a second file, `.env.owner`, holds the
  owner's credentials. Two passwords to manage locally; `make setup` fills
  them in for a new checkout.
- A schema change is a migration plus a matching change to `schema.py`, and
  often a grant: the `database-change` skill is the procedure. A new table
  must be given its privileges by hand; a test fails until the app role's
  privileges match `APP_PRIVILEGES` exactly.
- A business kind or activity kind added in the domain needs no migration.
- Concurrent saves to one site wait for each other briefly (`lock_timeout`
  5 seconds). A stale save costs the team app a reload.
- The `make studio` database keeps data in `.local/postgres/`; deleting the
  folder starts it afresh. Passwords changed in `.env` or `.env.owner` are
  applied on the next `make db`.
- Left for task 2.3b: TLS to the database (until then `DATABASE_HOST` must be
  a loopback address), backups, and creating the two roles on the home
  server's Supabase, whose superuser the migration commands never use.
