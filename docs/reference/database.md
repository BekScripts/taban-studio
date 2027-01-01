---
type: reference
title: Database
---

# Database

What Taban Studio stores, and the rules the database enforces. The tables are
declared in `packages/taban-data-access/src/taban_data_access/schema.py` and
created by the migrations beside it; a test fails if the two disagree. The
decisions behind them are in [ADR 0022](../adr/0022-data-model-and-database.md);
how to change them is in the `database-change` skill.

## PostgreSQL 17

PostgreSQL 17, the major version Supabase's self-hosted stack runs
(`supabase/postgres:17.6.1.136`, December 2026). Nothing runs it in the
background: every server is a child process of the command that needs it,
listening on `127.0.0.1` only, with no Unix socket.

| Machine | Install | Found at |
| --- | --- | --- |
| Mac | `brew install postgresql@17`. Do not start it as a service | `/opt/homebrew/opt/postgresql@17/bin`, `/usr/local/opt/postgresql@17/bin` |
| Debian, Ubuntu | set `create_main_cluster = false` in `/etc/postgresql-common/createcluster.conf`, then `postgresql-17` from the PostgreSQL apt repository | `/usr/lib/postgresql/17/bin` |
| Fedora, RHEL | `postgresql17-server` from the PostgreSQL yum repository | `/usr/pgsql-17/bin` |

`scripts/local_postgres.py` looks in those folders, then on `PATH`, for a
`postgres` whose `--version` is 17. Without one, the tests that need a
database fail with the install line; they are never skipped.

| Server | Started by | Data | Passwords |
| --- | --- | --- | --- |
| Development | `make db`, `make studio` | `.local/postgres/`, kept | `.env`, `.env.owner`; the superuser's in `.local/postgres/superuser-password` (mode 600) |
| Home server | `make server-up` | the Docker volume `taban-studio_db-data`, kept and [backed up](commands.md#on-the-home-server) | `/etc/taban-studio/secrets/` |
| Throwaway | the tests (once per run), `make studio-local`, `make db-revision` | a new folder `taban-pg-*` in the system's temporary folder, deleted when it stops | random, held in memory only |

Every server on a development machine: `scram-sha-256` passwords, `pg_hba.conf` allowing only
`host all all 127.0.0.1/32`, `log_error_verbosity=terse` and
`log_min_error_statement=panic` (the server's own log never quotes a row or a
statement). Throwaway servers also run with `fsync=off`.

A test run killed with SIGKILL leaves its throwaway server running. The next
throwaway server to start stops it and deletes its folder: only a folder named
`taban-pg-*` whose owning process (pid and start time, in `owner.json`) is
gone, and only the process its `postmaster.pid` names when that process runs
from that very folder.

## Roles

| Role | Default name | Owns | May | Used by |
| --- | --- | --- | --- | --- |
| superuser | `postgres`; on the home server `supabase_admin` | the server | everything | `scripts/local_postgres.py`, or on the home server the image's set-up, backups and restores, from inside the container only |
| owner | `taban_owner` | the database, schema `taban`, every table, index and function in it | run migrations | `make db-migrate`, `make db-revision`, `make db` |
| app | `taban_app` | nothing | `USAGE` on `taban`; `SELECT, INSERT, UPDATE` on `team_members`, `clients`, `sites`, `assets`; `SELECT, INSERT` on `site_versions`, `intake_versions`, `activity`, `builds`, `build_results`, `hosting_sites`, `publishes`, `publish_results`, `publish_settlements`, `previews`, `preview_results`, `preview_settlements`, `preview_removals`, `preview_removal_results`; `SELECT` on `alembic_version`; `CONNECT` on the database | the API, `make team-*` |

`PUBLIC` has no privileges on the database, on `taban` or on `public`. The
app role has no `DELETE` or `TRUNCATE` anywhere and cannot create anything.

At startup the API refuses to run if its role is a superuser, has
`CREATEROLE`, `CREATEDB` or `BYPASSRLS`, owns or is a member of a role that
owns anything in `taban` (a member can `SET ROLE` even without inheriting),
can `DELETE` or `TRUNCATE` any table in `taban`, or can `UPDATE` an
append-only table; or if the schema is not at the newest migration.

## Tables

Every table is in schema `taban`. Ids are `uuid` with default
`gen_random_uuid()`. Times are `timestamptz` with default `now()`: the
transaction's time, so a change and its activity entry carry the same time.
No foreign key cascades.

### `team_members`

| Column | Type | Rules |
| --- | --- | --- |
| `user_id` | uuid | primary key; the Supabase user id |
| `email` | text | not null; lower case, 3–254 characters |
| `role` | text | not null; `admin` or `member` |
| `added_at` | timestamptz | not null |
| `removed_at` | timestamptz | null while on the team; not before `added_at` |

### `clients`

| Column | Type | Rules |
| --- | --- | --- |
| `id` | uuid | primary key |
| `name` | text | not null; 1–200 characters |
| `business_kind` | text | not null; one of the site file's `BusinessKind` (checked by the domain) |
| `contact_name` | text | 1–200 characters |
| `email` | text | 3–254 characters; the site file's email format (checked by the domain) |
| `phone` | text | 8–16 characters; international format (checked by the domain) |
| `notes` | text | up to 10,000 characters |
| `status` | text | not null, default `lead`; `lead`, `active` or `archived` |
| `current_intake_version_id` | uuid | null until the intake's first save; with `id`, an intake version of this client (`fk_clients_id_current_intake_version_id`) |
| `created_at`, `updated_at` | timestamptz | not null; `updated_at` moves on every intake save |

Index `ix_clients_status_created_at` on (`status`, `created_at` descending).

### `sites`

| Column | Type | Rules |
| --- | --- | --- |
| `id` | uuid | primary key; unique with `client_id` |
| `client_id` | uuid | not null; a client |
| `name` | text | not null; 1–200 characters |
| `current_version_id` | uuid | null until the first save; with `id`, a version of this site (`fk_sites_id_current_version_id`) |
| `created_at`, `updated_at` | timestamptz | not null; `updated_at` moves on every save |

### `site_versions` (append-only)

| Column | Type | Rules |
| --- | --- | --- |
| `id` | uuid | primary key; unique with `site_id` |
| `site_id` | uuid | not null; a site |
| `number` | integer | not null, above 0; unique within the site |
| `schema_version` | integer | not null, above 0; equals the stored file's `schema_version` |
| `site_file` | jsonb | not null; a JSON object with a `schema_version` |
| `note` | text | up to 500 characters |
| `saved_by` | uuid | not null; a team member |
| `saved_at` | timestamptz | not null |

### `intake_versions` (append-only)

| Column | Type | Rules |
| --- | --- | --- |
| `id` | uuid | primary key; unique with `client_id` |
| `client_id` | uuid | not null; a client |
| `number` | integer | not null, above 0; unique within the client |
| `format_version` | integer | not null, above 0; equals the stored intake's `format_version` |
| `intake` | jsonb | not null; a JSON object with a `format_version`, every fact's state written out (checked by the domain) |
| `saved_by` | uuid | not null; a team member |
| `saved_at` | timestamptz | not null |

### `assets`

| Column | Type | Rules |
| --- | --- | --- |
| `id` | uuid | primary key |
| `client_id` | uuid | not null; a client |
| `site_id` | uuid | with `client_id`, a site of that client |
| `storage_key` | text | not null, unique; 1–300 characters; the site file's storage key format (checked by the domain) |
| `kind` | text | not null; `image` or `video` |
| `content_type` | text | not null; starts with `kind/` |
| `size_bytes` | bigint | not null, above 0 |
| `width`, `height` | integer | both null or both above 0 |
| `created_by` | uuid | not null; a team member |
| `created_at` | timestamptz | not null |

Records only: the files themselves are in file storage (task 2.5).

### `builds` (append-only)

One row per build a team member asks for.

| Column | Type | Rules |
| --- | --- | --- |
| `id` | uuid | primary key; unique with `version_id` |
| `site_id`, `version_id` | uuid | not null; together, a version of that site (`fk_builds_site_id_version_id`) |
| `mode` | text | not null; `publish` or `preview` |
| `base_url` | text | 1–2000 characters; in a publish build, not null and starting `https://` (the full rule, [exactly an `https://` origin](builds.md#the-publish-address), is the domain's, and is checked only when a build is started) |
| `year` | integer | not null; 2000–9999; the footer's copyright year |
| `requested_by` | uuid | not null; a team member |
| `requested_at` | timestamptz | not null |
| `preview_link` | boolean | not null, false by default; true only in `preview` mode, for a [preview link](previews.md) |

Index `ix_builds_site_id_requested_at` on (`site_id`, `requested_at` descending).

### `build_results` (append-only)

How a build ended: one row, written once.

| Column | Type | Rules |
| --- | --- | --- |
| `build_id` | uuid | primary key, so a build ends once; a build |
| `outcome` | text | not null; `succeeded`, `refused` or `failed` |
| `failure` | text | set exactly when `outcome` is `failed`: one of the domain's `BuildFailure` values |
| `reasons` | jsonb | not null, `[]` by default; an array of `{code, message, location?, media?}` |
| `log` | text | not null; at most 65,536 characters |
| `exit_code` | integer | the builder's; null if it never ran or was killed |
| `started_at` | timestamptz | when the builder started; null if it never did |
| `finished_at` | timestamptz | not null |
| `output_hash` | text | set exactly when `outcome` is `succeeded`; 64 lowercase hex characters |
| `file_count`, `output_bytes` | integer, bigint | set exactly with `output_hash`; above 0 and at least 0 |

The reasons and the log may quote the site file: they are shown to the team,
never logged.

### `hosting_sites` (append-only)

A client's site on a host. What the columns of these four tables mean is in
[Publishing](publishing.md).

| Column | Type | Rules |
| --- | --- | --- |
| `id` | uuid | primary key |
| `client_id` | uuid | not null; unique with `target`, so a client has one per host |
| `site_id` | uuid | not null; with `client_id`, a site of that client: the one it serves |
| `target` | text | not null; the host's short name: a lower-case letter, then up to 31 lower-case letters, digits or hyphens |
| `host_site_id` | text | not null; 1–200 characters; unique with `target`, so two clients never share one |
| `address` | text | not null; starts `https://`; up to 2,000 characters |
| `created_at` | timestamptz | not null |

### `publishes` (append-only)

One row per publish or rollback a team member asks for.

| Column | Type | Rules |
| --- | --- | --- |
| `id` | uuid | primary key; unique with `site_id` |
| `site_id`, `version_id` | uuid | not null; together, a version of that site (`fk_publishes_site_id_version_id`) |
| `build_id` | uuid | not null; with `version_id`, a build of that version |
| `target` | text | not null; as in `hosting_sites` |
| `restores_id` | uuid | set only for a rollback; with `site_id`, another publish of that site |
| `hosting_name` | text | 1–63 characters; set only when the publish is to create the hosting site, so never in a rollback |
| `requested_by` | uuid | not null; a team member |
| `requested_at` | timestamptz | not null |

Index `ix_publishes_site_id_requested_at` on (`site_id`, `requested_at`
descending, `id` descending).

### `publish_results` (append-only)

How a publish ended: one row, written once.

| Column | Type | Rules |
| --- | --- | --- |
| `publish_id` | uuid | primary key, so a publish ends once; a publish; unique with `state` |
| `state` | text | not null; `ready`, `failed` or `unknown` |
| `reason` | text | null exactly when `state` is `ready`; one of the domain's `PublishReason` values |
| `deploy_id` | text | 1–200 characters; not null when `state` is `ready` |
| `recorded_at` | timestamptz | not null |

### `publish_settlements` (append-only)

How an `unknown` publish was settled: one row, written once.

| Column | Type | Rules |
| --- | --- | --- |
| `publish_id` | uuid | primary key, so it is settled once |
| `result_state` | text | always `unknown`; with `publish_id`, a result, so only a publish that ended `unknown` can be settled |
| `outcome` | text | not null; `ready`, `failed` or `accepted` |
| `settled_by` | uuid | not null; a team member |
| `settled_at` | timestamptz | not null |

### `previews` (append-only)

One row per [preview link](previews.md) a team member asks for. What the columns
of these five tables mean is described there.

| Column | Type | Rules |
| --- | --- | --- |
| `id` | uuid | primary key; unique with `site_id` |
| `site_id`, `version_id` | uuid | not null; together, a version of that site (`fk_previews_site_id_version_id`) |
| `build_id` | uuid | not null; unique; with `version_id`, a build of that version |
| `target` | text | not null; as in `hosting_sites` |
| `hosting_name` | text | 1–63 characters; set only when the preview is to create the hosting site |
| `requested_by` | uuid | not null; a team member |
| `requested_at` | timestamptz | not null |

Index `ix_previews_site_id_requested_at` on (`site_id`, `requested_at`
descending, `id` descending).

### `preview_results` (append-only)

How a preview ended: one row, written once.

| Column | Type | Rules |
| --- | --- | --- |
| `preview_id` | uuid | primary key, so a preview ends once; a preview; unique with `state` |
| `state` | text | not null; `ready`, `failed` or `unknown` |
| `reason` | text | null exactly when `state` is `ready`; one of the domain's `PreviewReason` values |
| `deploy_id` | text | 1–200 characters; not null when `state` is `ready`; never returned or logged |
| `address` | text | not null exactly when `state` is `ready`; starts `https://`; up to 2,000 characters; never logged |
| `recorded_at` | timestamptz | not null |

### `preview_settlements` (append-only)

What the host proved about an `unknown` preview: one row, written once.

| Column | Type | Rules |
| --- | --- | --- |
| `preview_id` | uuid | primary key, so it is settled once |
| `result_state` | text | always `unknown`; with `preview_id`, a result, so only a preview that ended `unknown` can be settled |
| `outcome` | text | not null; `ready` or `failed` |
| `address` | text | not null exactly when `outcome` is `ready`; otherwise as in `preview_results` |
| `settled_by` | uuid | not null; a team member |
| `settled_at` | timestamptz | not null |

### `preview_removals` (append-only)

One row each time a team member asks for a link to be taken down.

| Column | Type | Rules |
| --- | --- | --- |
| `id` | uuid | primary key |
| `preview_id` | uuid | not null; a preview |
| `requested_by` | uuid | not null; a team member |
| `requested_at` | timestamptz | not null |

Index `ix_preview_removals_preview_id_requested_at` on (`preview_id`,
`requested_at` descending).

### `preview_removal_results` (append-only)

How a removal ended: one row, written once.

| Column | Type | Rules |
| --- | --- | --- |
| `removal_id` | uuid | primary key, so a removal ends once; a removal |
| `state` | text | not null; `removed`, `failed` or `unknown` |
| `reason` | text | null exactly when `state` is `removed`; one of the domain's `RemovalReason` values |
| `recorded_at` | timestamptz | not null |

### `activity` (append-only)

| Column | Type | Rules |
| --- | --- | --- |
| `id` | uuid | primary key |
| `occurred_at` | timestamptz | not null |
| `actor_id` | uuid | a team member; null only for a `team.` kind (a change from the command line) |
| `kind` | text | not null; one of the kinds below (checked by the domain) |
| `client_id` | uuid | a client; not null whenever `site_id` is set |
| `site_id` | uuid | with `client_id`, a site of that client; not null whenever `version_id` is set |
| `version_id` | uuid | with `site_id`, a version of that site |
| `intake_version_id` | uuid | with `client_id`, an intake version of that client |
| `member_id` | uuid | a team member |
| `build_id` | uuid | with `version_id`, a build of that version |
| `publish_id` | uuid | with `site_id`, a publish of that site |
| `preview_id` | uuid | with `site_id`, a preview of that site |

At least one of `client_id`, `site_id`, `version_id`, `intake_version_id`,
`member_id`, `build_id`, `publish_id`, `preview_id` is set.
Index `ix_activity_client_id_occurred_at` on (`client_id`, `occurred_at`
descending, `id` descending).

| `kind` | Ids |
| --- | --- |
| `client.created`, `client.archived` | `client_id` |
| `site.created` | `client_id`, `site_id` |
| `site_version.saved` | `client_id`, `site_id`, `version_id` |
| `site_version.build_started` | `client_id`, `site_id`, `version_id`, `build_id` |
| `site_version.publish_started`, `site_version.rollback_started`, `site_version.publish_accepted` | `client_id`, `site_id`, `version_id`, `publish_id` |
| `site_version.preview_started` | `client_id`, `site_id`, `version_id`, `build_id`, `preview_id` |
| `site_version.preview_removal_started` | `client_id`, `site_id`, `version_id`, `preview_id` |
| `intake.saved` | `client_id`, `intake_version_id` |
| `team.member_added`, `team.member_removed` | `member_id` |

## Rules

| Rule | Enforced by |
| --- | --- |
| A site's current version is one of its own versions | `fk_sites_id_current_version_id` |
| A client's current intake is one of its own intake versions | `fk_clients_id_current_intake_version_id` |
| An asset's site, and an activity entry's site, belong to its client; an entry's version belongs to its site, its intake version to its client, its build to its version, and its publish and its preview to its site | composite foreign keys, with `ck_activity_site_has_client`, `ck_activity_version_has_site`, `ck_activity_intake_has_client`, `ck_activity_build_has_version`, `ck_activity_publish_has_site` and `ck_activity_preview_has_site` so a NULL never skips them (MATCH SIMPLE) |
| A build is of a version of its own site | `fk_builds_site_id_version_id` |
| A build ends once | `pk_build_results` |
| A publish is of a version and a build of its own site, and a rollback goes to a publish of the same site | `fk_publishes_site_id_version_id`, `fk_publishes_version_id_build_id`, `fk_publishes_site_id_restores_id` |
| A publish ends once, and only an `unknown` one is settled, once | `pk_publish_results`, `pk_publish_settlements`, `fk_publish_settlements_publish_id_result_state` |
| A client has at most one unsettled publish | the services: the site's row, then the client's, is locked for the start |
| A preview is of a version and a build of its own site, and has a build to itself | `fk_previews_site_id_version_id`, `fk_previews_version_id_build_id`, `uq_previews_build_id` |
| A preview and a removal each end once, and only an `unknown` preview is settled, once | `pk_preview_results`, `pk_preview_removal_results`, `pk_preview_settlements`, `fk_preview_settlements_preview_id_result_state` |
| A client has at most one pending preview and 3 unknown ones not removed, and one request at a time may create their hosting site | the services, under the same lock |
| `site_versions`, `intake_versions`, `activity`, `builds`, `build_results`, `hosting_sites`, `publishes`, `publish_results`, `publish_settlements`, `previews`, `preview_results`, `preview_settlements`, `preview_removals` and `preview_removal_results` never change | no `UPDATE`, `DELETE` or `TRUNCATE` for the app role; triggers `*_append_only` and `*_no_truncate` refuse everyone else |
| A save is based on the current version | the site's, or for an intake the client's, row is locked for the save; `uq_site_versions_site_id_number` and `uq_intake_versions_client_id_number` as backstops |
| Every change writes one activity entry, in its transaction | the services in `taban-services` |
| A site file is valid | `parse_site_file`, before anything is stored |
| An intake is well formed | the domain's `Intake` model, before anything is stored; an incomplete one is saved like any other |
| An archived client takes no new site, version or intake | the services |
| Clients are never deleted | no route deletes; no `DELETE` for the app role |

## Migrations

Alembic, with no `alembic.ini`: `taban_data_access.migrate` configures it in
code and hands it a live connection as the owner role. The version table is
`taban.alembic_version`. Revisions are numbered `0001`, `0002`, … and run
forward only: every `downgrade()` raises.

| Revision | Adds |
| --- | --- |
| `0001` | the first tables, their triggers, and the app role's privileges |
| `0002` | `intake_versions` and its triggers and privileges; `clients.current_intake_version_id`; `activity.intake_version_id` |
| `0003` | `builds` and `build_results`, their triggers and privileges; `activity.build_id` |
| `0004` | `hosting_sites`, `publishes`, `publish_results` and `publish_settlements`, their triggers and privileges; `activity.publish_id` |
| `0005` | `previews`, `preview_results`, `preview_settlements`, `preview_removals` and `preview_removal_results`, their triggers and privileges; `activity.preview_id`; `builds.preview_link` |

## Related

- [Configuration](configuration.md): `DATABASE_*`, `DATABASE_OWNER_*`
- [Commands](commands.md): `make db`, `make db-migrate`, `make db-revision`, `make team-*`
- [API](api.md)
