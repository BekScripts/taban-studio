"""The migrations: they run from empty, forward only, and agree with the declared tables."""

from __future__ import annotations

import asyncio
from typing import TYPE_CHECKING

import pytest
from alembic.autogenerate import compare_metadata
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory
from local_postgres import drop_database, ensure_database, migrate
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
    }
    guarded = {
        "fk_activity_site_id_client_id",
        "fk_activity_site_id_version_id",
        "fk_activity_client_id_intake_version_id",
        "fk_activity_version_id_build_id",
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
