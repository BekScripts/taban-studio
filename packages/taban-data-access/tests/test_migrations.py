"""The migrations: they run from empty, forward only, and agree with the declared tables."""

from __future__ import annotations

import asyncio
from typing import TYPE_CHECKING

import pytest
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory
from local_postgres import drop_database, ensure_database, migrate
from psycopg import sql
from sqlalchemy import Connection, ForeignKeyConstraint, text

from taban_data_access import (
    APP_PRIVILEGES,
    SCHEMA,
    app_role_problems,
    create_database_engine,
    head_revision,
    metadata,
    schema_is_current,
)
from taban_data_access.migrate import COMPARE_OPTIONS, alembic_config

if TYPE_CHECKING:
    from sqlalchemy.ext.asyncio import AsyncEngine

    from postgres_fixtures import Database, RunPostgres

pytestmark = pytest.mark.integration

PRIVILEGES = ("SELECT", "INSERT", "UPDATE", "DELETE", "TRUNCATE", "REFERENCES", "TRIGGER")


def test_migrations_run_from_an_empty_database(postgres: RunPostgres) -> None:
    name = "migrate_from_empty"
    ensure_database(postgres.server, name, owner=postgres.owner.name, app=postgres.app.name)

    async def current() -> bool:
        engine = create_database_engine(postgres.server.config(name, postgres.app))
        try:
            return await schema_is_current(engine)
        finally:
            await engine.dispose()

    try:
        migrate(postgres.server, name, owner=postgres.owner, app=postgres.app.name)

        assert asyncio.run(current()) is True
    finally:
        drop_database(postgres.server, name)


# Fictional rows as an API at 0003 leaves them: a member, a client, its site,
# a version, a publish build that succeeded, and the entry that names it.
ROWS_AT_0003 = """
INSERT INTO taban.team_members (user_id, email, role)
    VALUES ('00000000-0000-4000-8000-000000000001', 'member@taban.example', 'member');
INSERT INTO taban.clients (id, name, business_kind)
    VALUES ('00000000-0000-4000-8000-000000000002', 'Fernbrook Gutters', 'trade');
INSERT INTO taban.sites (id, client_id, name)
    VALUES ('00000000-0000-4000-8000-000000000003',
            '00000000-0000-4000-8000-000000000002', 'Main');
INSERT INTO taban.site_versions (id, site_id, number, schema_version, site_file, saved_by)
    VALUES ('00000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-000000000003',
            1, 2, '{"schema_version": 2}', '00000000-0000-4000-8000-000000000001');
INSERT INTO taban.builds (id, site_id, version_id, mode, base_url, year, requested_by)
    VALUES ('00000000-0000-4000-8000-000000000005', '00000000-0000-4000-8000-000000000003',
            '00000000-0000-4000-8000-000000000004', 'publish', 'https://fernbrook.example', 2026,
            '00000000-0000-4000-8000-000000000001');
INSERT INTO taban.build_results
    (build_id, outcome, reasons, log, output_hash, file_count, output_bytes)
    VALUES ('00000000-0000-4000-8000-000000000005', 'succeeded', '[]', '', repeat('0', 64), 1, 9);
INSERT INTO taban.activity (actor_id, kind, client_id, site_id, version_id, build_id)
    VALUES ('00000000-0000-4000-8000-000000000001', 'site_version.build_started',
            '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003',
            '00000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-000000000005');
"""
OLD_TABLES = (
    "team_members",
    "clients",
    "sites",
    "site_versions",
    "builds",
    "build_results",
    "activity",
)


ADDED_SINCE = frozenset({"publish_id", "preview_id", "preview_link"})
"""The columns that migrations after 0003 add to those tables."""


def test_publishes_are_added_to_a_database_with_rows_and_change_none(
    postgres: RunPostgres,
) -> None:
    name = "upgrade_0003_to_0004"
    ensure_database(postgres.server, name, owner=postgres.owner.name, app=postgres.app.name)

    def rows() -> dict[str, list[dict[str, object]]]:
        with postgres.server.admin(name) as connection:
            return {
                table: [
                    {key: value for key, value in row[0].items() if key not in ADDED_SINCE}
                    for row in connection.execute(
                        sql.SQL("SELECT to_jsonb(t) FROM taban.{} t").format(sql.Identifier(table))
                    )
                ]
                for table in OLD_TABLES
            }

    async def to_0003() -> None:
        engine = create_database_engine(postgres.server.config(name, postgres.owner))

        def run(connection: Connection) -> None:
            command.upgrade(alembic_config(connection, app_role=postgres.app.name), "0003")

        try:
            async with engine.connect() as connection:
                await connection.run_sync(run)
                await connection.commit()
            async with engine.begin() as connection:
                for statement in ROWS_AT_0003.split(";\n")[:-1]:
                    await connection.exec_driver_sql(statement)
            # The API that knows 0004 refuses to start here, as an older one does after it.
            assert await schema_is_current(engine) is False
        finally:
            await engine.dispose()

    async def publish() -> int | None:
        engine = create_database_engine(postgres.server.config(name, postgres.app))
        try:
            async with engine.begin() as connection:
                await connection.exec_driver_sql(
                    "INSERT INTO taban.publishes "
                    "(site_id, version_id, build_id, target, requested_by) "
                    "SELECT site_id, version_id, id, 'fake', requested_by FROM taban.builds"
                )
                count: int | None = await connection.scalar(
                    text("SELECT count(*) FROM taban.publishes")
                )
            assert await schema_is_current(engine) is True
            assert await app_role_problems(engine) == []
            return count
        finally:
            await engine.dispose()

    try:
        asyncio.run(to_0003())
        before = rows()
        migrate(postgres.server, name, owner=postgres.owner, app=postgres.app.name)

        assert all(len(found) == 1 for found in before.values())
        assert rows() == before
        # A build from before the upgrade can be published by the app role.
        assert asyncio.run(publish()) == 1
    finally:
        drop_database(postgres.server, name)


ROWS_ADDED_AT_0004 = """
INSERT INTO taban.hosting_sites (client_id, site_id, target, host_site_id, address)
    VALUES ('00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003',
            'fake', 'host-1', 'https://host-1.example');
INSERT INTO taban.publishes (id, site_id, version_id, build_id, target, requested_by)
    VALUES ('00000000-0000-4000-8000-000000000006', '00000000-0000-4000-8000-000000000003',
            '00000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-000000000005',
            'fake', '00000000-0000-4000-8000-000000000001');
INSERT INTO taban.publish_results (publish_id, state, reason)
    VALUES ('00000000-0000-4000-8000-000000000006', 'unknown', 'unclear');
INSERT INTO taban.publish_settlements (publish_id, outcome, settled_by)
    VALUES ('00000000-0000-4000-8000-000000000006', 'accepted',
            '00000000-0000-4000-8000-000000000001');
INSERT INTO taban.activity (actor_id, kind, client_id, site_id, version_id, publish_id)
    VALUES ('00000000-0000-4000-8000-000000000001', 'site_version.publish_started',
            '00000000-0000-4000-8000-000000000002', '00000000-0000-4000-8000-000000000003',
            '00000000-0000-4000-8000-000000000004', '00000000-0000-4000-8000-000000000006');
"""
TABLES_AT_0004 = (
    *OLD_TABLES,
    "hosting_sites",
    "publishes",
    "publish_results",
    "publish_settlements",
)


def test_previews_are_added_to_a_database_with_rows_and_change_none(postgres: RunPostgres) -> None:
    name = "upgrade_0004_to_0005"
    ensure_database(postgres.server, name, owner=postgres.owner.name, app=postgres.app.name)

    def rows() -> dict[str, list[dict[str, object]]]:
        with postgres.server.admin(name) as connection:
            return {
                table: [
                    row[0]
                    for row in connection.execute(
                        sql.SQL("SELECT to_jsonb(t) FROM taban.{} t ORDER BY t::text").format(
                            sql.Identifier(table)
                        )
                    )
                ]
                for table in TABLES_AT_0004
            }

    async def to_0004() -> None:
        engine = create_database_engine(postgres.server.config(name, postgres.owner))

        def run(connection: Connection) -> None:
            command.upgrade(alembic_config(connection, app_role=postgres.app.name), "0004")

        try:
            async with engine.connect() as connection:
                await connection.run_sync(run)
                await connection.commit()
            async with engine.begin() as connection:
                for statement in (ROWS_AT_0003 + ROWS_ADDED_AT_0004).split(";\n")[:-1]:
                    await connection.exec_driver_sql(statement)
            assert await schema_is_current(engine) is False
        finally:
            await engine.dispose()

    async def preview() -> int | None:
        engine = create_database_engine(postgres.server.config(name, postgres.app))
        try:
            async with engine.begin() as connection:
                await connection.exec_driver_sql(
                    "INSERT INTO taban.previews "
                    "(site_id, version_id, build_id, target, requested_by) "
                    "SELECT site_id, version_id, id, 'fake', requested_by FROM taban.builds"
                )
                count: int | None = await connection.scalar(
                    text("SELECT count(*) FROM taban.previews")
                )
            assert await schema_is_current(engine) is True
            assert await app_role_problems(engine) == []
            return count
        finally:
            await engine.dispose()

    try:
        asyncio.run(to_0004())
        before = rows()
        migrate(postgres.server, name, owner=postgres.owner, app=postgres.app.name)
        after = rows()

        assert {table: len(found) for table, found in before.items()} == {
            table: 2 if table == "activity" else 1 for table in TABLES_AT_0004
        }
        # Only the two new columns differ, and each has the value that changes nothing.
        assert [row.pop("preview_link") for row in after["builds"]] == [False]
        assert [row.pop("preview_id") for row in after["activity"]] == [None, None]
        assert {table: sorted(found, key=str) for table, found in after.items()} == {
            table: sorted(found, key=str) for table, found in before.items()
        }
        assert asyncio.run(preview()) == 1
    finally:
        drop_database(postgres.server, name)


async def test_an_empty_database_is_not_current(postgres: RunPostgres) -> None:
    name = "not_migrated"
    ensure_database(postgres.server, name, owner=postgres.owner.name, app=postgres.app.name)
    try:
        engine = create_database_engine(postgres.server.config(name, postgres.owner))
        try:
            assert await schema_is_current(engine) is False
        finally:
            await engine.dispose()
    finally:
        drop_database(postgres.server, name)


def test_the_migrations_have_one_head() -> None:
    heads = ScriptDirectory.from_config(alembic_config()).get_heads()

    assert heads == [head_revision()]


@pytest.mark.parametrize(
    "revision",
    [script.revision for script in ScriptDirectory.from_config(alembic_config()).walk_revisions()],
)
def test_every_migration_runs_forward_only(revision: str) -> None:
    script = ScriptDirectory.from_config(alembic_config()).get_revision(revision)
    assert script is not None

    with pytest.raises(NotImplementedError, match="forward only"):
        script.module.downgrade()


def _differences(connection: Connection) -> list[object]:
    context = MigrationContext.configure(connection, opts=dict(COMPARE_OPTIONS))
    return list(compare_metadata(context, metadata))


async def test_the_declared_tables_and_the_migrations_agree(owner_engine: AsyncEngine) -> None:
    async with owner_engine.connect() as connection:
        differences = await connection.run_sync(_differences)

    assert differences == []


def _declared_constraints() -> set[str]:
    names: set[str] = set()
    for table in metadata.tables.values():
        for constraint in table.constraints:
            names.add(str(constraint.name))
    return names


async def test_every_declared_constraint_exists_by_name(owner_engine: AsyncEngine) -> None:
    async with owner_engine.connect() as connection:
        rows = await connection.execute(
            text(
                "SELECT c.conname FROM pg_constraint c "
                "JOIN pg_namespace n ON n.oid = c.connamespace WHERE n.nspname = :schema"
            ),
            {"schema": SCHEMA},
        )
        found = {row[0] for row in rows} - {"pk_alembic_version", "alembic_version_pkc"}

    assert found == _declared_constraints()


def test_composite_keys_with_a_nullable_column_are_guarded() -> None:
    # MATCH SIMPLE skips a composite key when any of its columns is NULL. Every
    # such key must be either intended to be skipped (the column that is NULL
    # is the optional reference itself) or backed by a CHECK.
    intended = {
        "fk_sites_id_current_version_id",
        "fk_clients_id_current_intake_version_id",
        "fk_assets_site_id_client_id",
        "fk_publishes_site_id_restores_id",
    }
    guarded = {
        "fk_activity_site_id_client_id",
        "fk_activity_site_id_version_id",
        "fk_activity_client_id_intake_version_id",
        "fk_activity_version_id_build_id",
        "fk_activity_site_id_publish_id",
        "fk_activity_site_id_preview_id",
    }
    composite = {
        str(constraint.name)
        for table in metadata.tables.values()
        for constraint in table.constraints
        if isinstance(constraint, ForeignKeyConstraint)
        and len(constraint.columns) > 1
        and any(column.nullable for column in constraint.columns)
    }

    assert composite == intended | guarded


async def test_the_append_only_tables_have_their_triggers(owner_engine: AsyncEngine) -> None:
    async with owner_engine.connect() as connection:
        rows = await connection.execute(
            text(
                "SELECT c.relname, t.tgname FROM pg_trigger t "
                "JOIN pg_class c ON c.oid = t.tgrelid "
                "JOIN pg_namespace n ON n.oid = c.relnamespace "
                "WHERE n.nspname = :schema AND NOT t.tgisinternal"
            ),
            {"schema": SCHEMA},
        )
        found = {(row[0], row[1]) for row in rows}

    assert found == {
        ("site_versions", "site_versions_append_only"),
        ("site_versions", "site_versions_no_truncate"),
        ("intake_versions", "intake_versions_append_only"),
        ("intake_versions", "intake_versions_no_truncate"),
        ("activity", "activity_append_only"),
        ("activity", "activity_no_truncate"),
        ("builds", "builds_append_only"),
        ("builds", "builds_no_truncate"),
        ("build_results", "build_results_append_only"),
        ("build_results", "build_results_no_truncate"),
        ("hosting_sites", "hosting_sites_append_only"),
        ("hosting_sites", "hosting_sites_no_truncate"),
        ("publishes", "publishes_append_only"),
        ("publishes", "publishes_no_truncate"),
        ("publish_results", "publish_results_append_only"),
        ("publish_results", "publish_results_no_truncate"),
        ("publish_settlements", "publish_settlements_append_only"),
        ("publish_settlements", "publish_settlements_no_truncate"),
        ("previews", "previews_append_only"),
        ("previews", "previews_no_truncate"),
        ("preview_results", "preview_results_append_only"),
        ("preview_results", "preview_results_no_truncate"),
        ("preview_settlements", "preview_settlements_append_only"),
        ("preview_settlements", "preview_settlements_no_truncate"),
        ("preview_removals", "preview_removals_append_only"),
        ("preview_removals", "preview_removals_no_truncate"),
        ("preview_removal_results", "preview_removal_results_append_only"),
        ("preview_removal_results", "preview_removal_results_no_truncate"),
    }


async def test_the_app_role_has_exactly_its_privileges(
    app_engine: AsyncEngine, database: Database
) -> None:
    async with app_engine.connect() as connection:
        granted: dict[str, frozenset[str]] = {}
        for table in APP_PRIVILEGES:
            allowed = set()
            for privilege in PRIVILEGES:
                result = await connection.execute(
                    text("SELECT has_table_privilege(:table, :privilege)"),
                    {"table": f"{SCHEMA}.{table}", "privilege": privilege},
                )
                if result.scalar_one():
                    allowed.add(privilege)
            granted[table] = frozenset(allowed)
        schema = (
            await connection.execute(
                text(
                    "SELECT has_schema_privilege(:schema, 'USAGE'), "
                    "has_schema_privilege(:schema, 'CREATE'), "
                    "has_database_privilege(current_database(), 'CREATE'), "
                    "has_database_privilege(current_database(), 'TEMP')"
                ),
                {"schema": SCHEMA},
            )
        ).one()

    assert granted == APP_PRIVILEGES
    assert tuple(schema) == (True, False, False, False)


async def test_every_table_in_the_schema_has_an_entry_in_the_privileges(
    owner_engine: AsyncEngine,
) -> None:
    async with owner_engine.connect() as connection:
        rows = await connection.execute(
            text("SELECT tablename FROM pg_tables WHERE schemaname = :schema"),
            {"schema": SCHEMA},
        )
        tables = {row[0] for row in rows}

    assert tables == set(APP_PRIVILEGES)


async def test_the_app_role_passes_the_startup_check(app_engine: AsyncEngine) -> None:
    assert await app_role_problems(app_engine) == []
