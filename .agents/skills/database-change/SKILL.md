---
name: database-change
description: Add or change a table, column, index or constraint in the PostgreSQL database, write and test its migration, add a repository method and its protocol, and keep the declared tables and the migrations in step. Covers schema.py and its naming convention, make db-revision, what autogenerate can't see (CHECKs, triggers, grants), the owner and app roles and APP_PRIVILEGES, append-only tables, the activity-row rule, translating driver errors, privacy in logs, and the tests that guard all of it. Use whenever the task mentions the database, a table, a migration, Alembic, SQLAlchemy, a repository, the store, taban_data_access, or a role or grant.
---

# Database changes

The database is PostgreSQL 17, schema `taban`, in `taban-data-access`. ADR
0022 records why; [Database](../../../docs/reference/database.md) lists every
table, role and rule. Task 2.3's tables are the worked example throughout:
read `schema.py` and `migrations/versions/0001_initial.py` first.

## Where things go

| It is | It goes in |
| --- | --- |
| A record's fields and the rules that need no I/O | `packages/taban-domain/src/taban_domain/records/<thing>.py` |
| The repository's interface | a `Protocol` in `taban_domain/records/store.py`, exposed on `Transaction` |
| The table | `packages/taban-data-access/src/taban_data_access/schema.py` |
| The migration | `.../taban_data_access/migrations/versions/NNNN_<slug>.py` |
| The repository | a class in `.../taban_data_access/postgres.py`, exposed on `PostgresTransaction` |
| A change and its activity entry | a method of a service in `packages/taban-services` |
| What the app role may do | `APP_PRIVILEGES` in `schema.py`, and a `GRANT` in the migration |

Nothing in `src/taban_studio` but `app.py` imports `taban_data_access`
(import-linter's third contract). A route reaches the database through a
service in `AppState`.

## Add a table or a column

1. **Declare it in `schema.py`** with SQLAlchemy Core. Name every CHECK
   (`CheckConstraint(..., name="status")` becomes `ck_<table>_status` by the
   naming convention); keys, uniques and indexes are named by the convention.
   Ids are `UUID(as_uuid=True)` with `server_default=text("gen_random_uuid()")`;
   times are `DateTime(timezone=True)` with `server_default=func.now()`. No
   `ondelete` cascades: nothing is hard-deleted.
2. **Draft the migration**: `make db-revision MESSAGE="add invoices"`. It
   starts a throwaway server, migrates it to head, and writes
   `NNNN_add_invoices.py` from the difference.
3. **Finish it by hand.** Autogenerate sees tables, columns, types, server
   defaults, keys, uniques and indexes. It does **not** see:
   - CHECK constraints: copy each from `schema.py`;
   - triggers and functions: `op.execute(...)`;
   - grants: `GRANT ... TO {app_role()}`, with `app_role()` from
     `taban_data_access.migrate`, which quotes the app role's name.

   Wrap every constraint and index name in `op.f("...")`, or Alembic applies
   the naming convention a second time (`ck_clients_ck_clients_status`).
   Leave `downgrade()` raising: migrations run forward only. Never edit a
   migration that has been merged; write the next one.
4. **Grant the app role exactly what it needs**, in the migration and in
   `APP_PRIVILEGES`. `SELECT, INSERT, UPDATE` for a mutable table; `SELECT,
   INSERT` for an append-only one. Never `DELETE` or `TRUNCATE`: the API
   refuses to start if its role has either on any table in `taban`.
5. **An append-only table** also gets the two triggers (see `0001`:
   `<table>_append_only` and `<table>_no_truncate`, calling
   `taban.refuse_change()`) and a place in `APPEND_ONLY`.
6. **A composite foreign key with a nullable column** is skipped entirely when
   any column is NULL (MATCH SIMPLE). Add a CHECK that makes the pair
   all-or-nothing, as `ck_activity_site_has_client` does, or say why skipping
   is intended, and add the key to the list in
   `test_composite_keys_with_a_nullable_column_are_guarded`.
7. **A CHECK passes when it is NULL.** `width > 0 AND height > 0` lets
   `width = 800, height = NULL` through. Wrap nullable parts in `coalesce`,
   as `ck_assets_dimensions` does, and test the NULL case.

Rules the product will keep changing (a list of kinds, a text format) belong
in `taban-domain`, not in a CHECK: a CHECK needs a migration for each change.

## Add a repository method

1. Add it to the protocol in `taban_domain/records/store.py`, async, with a
   docstring saying what it returns and raises.
2. Implement it in `postgres.py` with Core: `select(...)`, `insert(...)`,
   `.returning(*table.c)`, mapping rows to the domain model with
   `Model.model_validate(dict(row))`. Lock with `with_for_update()` when the
   caller reads to change.
3. Driver errors are translated in one place, `translate()`. A constraint the
   caller should handle becomes a domain error: add it to
   `_KNOWN_CONSTRAINTS`, as `uq_assets_storage_key` → `StorageKeyTakenError`.
   Never let a driver error escape: its message can quote the row ("Failing
   row contains (…)"). Domain errors carry ids, never values.
4. A method that changes something is called from a service, inside one
   `async with store.transaction() as tx:`, together with
   `tx.activity.record(...)`: **one change, one activity entry, one
   transaction**. Build the entry with a constructor in `records/activity.py`;
   a new kind of change adds a member to `ActivityKind` and a constructor.

## Tests

Database tests run against a real throwaway PostgreSQL 17, never mocked SQL.
The fixtures are in `tests/postgres_fixtures.py`:

| Fixture | Gives |
| --- | --- |
| `database` | a fresh copy of the migrated template, dropped afterwards |
| `app_engine`, `store`, `team_directory` | as the API has them: the app role |
| `owner_engine` | the owner role, for checking triggers and grants |
| `postgres` | the run's server and both roles, for a database of your own |

Mark them `integration`. Cover:

- each repository method, as the app role (`test_postgres_store.py`);
- each new constraint violated once, checking `orig.diag.constraint_name`
  (the `VIOLATIONS` table in `test_postgres_rules.py`);
- for an append-only table: the app role refused by its grants, and the
  owner refused by the triggers (`CHANGES` in the same file);
- in the service: exactly one activity entry per change, and a failure
  leaving neither (`test_services.py`);
- through the API: the route tests in `tests/integration/test_api_records.py`.

These run by themselves and fail when the tables and migrations drift:

- `test_the_declared_tables_and_the_migrations_agree` (autogenerate's
  comparison is empty);
- `test_every_declared_constraint_exists_by_name`;
- `test_the_app_role_has_exactly_its_privileges` and
  `test_every_table_in_the_schema_has_an_entry_in_the_privileges`;
- `test_the_append_only_tables_have_their_triggers`;
- `test_every_migration_runs_forward_only`, `test_the_migrations_have_one_head`.

## Privacy

Logs carry ids, never a client's name, email, phone, notes or site content,
and never a password. The engine has `hide_parameters=True`;
`test_nothing_private_reaches_the_logs` drives the API with SQL logging on and
fails if a private value appears.

## Checklist

- [ ] Table or column declared in `schema.py`, every CHECK named
- [ ] `make db-revision`, then CHECKs, triggers and grants added by hand, names in `op.f()`
- [ ] `downgrade()` raises; no merged migration edited
- [ ] `APP_PRIVILEGES` matches the grants; no `DELETE` or `TRUNCATE`
- [ ] Composite keys with a nullable column guarded; NULL cases of CHECKs tested
- [ ] Protocol in `taban-domain`, implementation in `postgres.py`, errors translated
- [ ] Changes go through a service with one activity entry in the same transaction
- [ ] Tests as the app role, each constraint violated once
- [ ] [Database](../../../docs/reference/database.md) updated; `make check` passes
