"""Migrations, and the checks the API runs before it serves anything.

Migrations run as the owner role, which owns the `taban` schema and every
table in it. The API connects as the app role, which may only read and add
rows (and update the mutable tables). `app_role_problems` checks that the
API's role really is that limited before the API starts.

Migrations run forward only: every `downgrade()` raises.
"""

from __future__ import annotations

import re
from pathlib import Path
from typing import TYPE_CHECKING, Final

from alembic import command, context
from alembic.config import Config
from alembic.runtime.migration import MigrationContext
from alembic.script import ScriptDirectory
from sqlalchemy import text

from taban_data_access.postgres import translated
from taban_data_access.schema import APPEND_ONLY, SCHEMA

if TYPE_CHECKING:
    from sqlalchemy import Connection
    from sqlalchemy.ext.asyncio import AsyncEngine

MIGRATIONS: Final = Path(__file__).parent / "migrations"
"""The folder holding `env.py` and `versions/`."""


def include_name(name: str | None, type_: str, parent_names: object) -> bool:
    """Say whether Alembic should look at a schema or table: only ours, never its own table."""
    # Only the taban schema is ours, and Alembic's own table is not a model.
    if type_ == "schema":
        return name == SCHEMA
    return not (type_ == "table" and name == "alembic_version")


COMPARE_OPTIONS: Final[dict[str, object]] = {
    "version_table_schema": SCHEMA,
    "include_schemas": True,
    "include_name": include_name,
    "compare_type": True,
    "compare_server_default": True,
}
"""How Alembic compares the database with the declared tables, everywhere it does."""


def alembic_config(connection: Connection | None = None, *, app_role: str = "") -> Config:
    """Build Alembic's configuration in code: there is no alembic.ini.

    Args:
        connection: The connection to migrate, opened as the owner role.
        app_role: The name of the API's role, which migrations grant to.

    Returns:
        The configuration.
    """
    config = Config()
    config.set_main_option("script_location", str(MIGRATIONS))
    config.set_main_option("file_template", "%%(rev)s_%%(slug)s")
    config.attributes["connection"] = connection
    config.attributes["app_role"] = app_role
    return config


def app_role() -> str:
    """Return the API's role name, quoted, for a migration's GRANT statements.

    Call it only inside a migration's `upgrade()`.

    Returns:
        The role name as a quoted SQL identifier.
    """
    name = context.config.attributes.get("app_role") or ""
    if not name:
        raise RuntimeError("migrations need the app role's name: run them through migrate")
    return '"' + str(name).replace('"', '""') + '"'


def head_revision() -> str:
    """Return the newest migration's revision id.

    Returns:
        The revision id of the single head.
    """
    heads = ScriptDirectory.from_config(alembic_config()).get_heads()
    if len(heads) != 1:
        raise RuntimeError(f"the migrations have {len(heads)} heads; they must have one")
    return heads[0]


async def upgrade_to_head(engine: AsyncEngine, *, app_role: str) -> None:
    """Run every migration not yet applied.

    Args:
        engine: An engine that connects as the owner role.
        app_role: The name of the API's role, which the migrations grant to.

    Raises:
        StoreUnavailableError: The database can't be reached.
    """
    with translated():
        async with engine.connect() as connection:
            await connection.run_sync(_upgrade, app_role)
            await connection.commit()


def _upgrade(connection: Connection, app_role: str) -> None:
    command.upgrade(alembic_config(connection, app_role=app_role), "head")


async def write_revision(engine: AsyncEngine, *, message: str) -> Path:
    """Draft the next migration from the difference between the tables and the database.

    The database must be migrated to head first. The new revision is numbered
    after the current head: 0002, 0003, and so on.

    Args:
        engine: An engine that connects as the owner role to a database at head.
        message: What the migration does, in a few words.

    Returns:
        The path of the new file.
    """
    number = int(head_revision()) + 1
    async with engine.connect() as connection:
        script = await connection.run_sync(_revision, message, f"{number:04d}")
    return Path(script)


def _revision(connection: Connection, message: str, rev_id: str) -> str:
    result = command.revision(
        alembic_config(connection), message=message, autogenerate=True, rev_id=rev_id
    )
    scripts = result if isinstance(result, list) else [result]
    if not scripts or scripts[0] is None:
        raise RuntimeError("Alembic wrote no revision")
    return str(scripts[0].path)


async def schema_is_current(engine: AsyncEngine) -> bool:
    """Say whether the database has every migration applied.

    Args:
        engine: An engine for the database, as any role that can read
            `taban.alembic_version`.

    Returns:
        Whether the database is at the newest migration.
    """
    with translated():
        async with engine.connect() as connection:
            current = await connection.run_sync(_current_heads)
    return current == (head_revision(),)


def _current_heads(connection: Connection) -> tuple[str, ...]:
    migration = MigrationContext.configure(connection, opts={"version_table_schema": SCHEMA})
    return tuple(migration.get_current_heads())


_ROLE_ATTRIBUTES: Final = {
    "rolsuper": "is a superuser",
    "rolcreaterole": "can create roles (CREATEROLE)",
    "rolcreatedb": "can create databases (CREATEDB)",
    "rolbypassrls": "bypasses row-level security (BYPASSRLS)",
}


async def app_role_problems(engine: AsyncEngine) -> list[str]:
    """List every way the engine's role is more powerful than the API's role may be.

    The API refuses to start if this finds anything. The role must not be a
    superuser or have CREATEROLE, CREATEDB or BYPASSRLS; must own nothing in
    the `taban` schema, the schema included, nor be a member of a role that
    does (even without inheriting its privileges, a member can SET ROLE to
    it); must not be able to DELETE or TRUNCATE any table in the schema; and
    must not be able to UPDATE the append-only tables.

    Args:
        engine: The engine the API will use.

    Returns:
        One plain sentence per problem; empty if the role is fit for the API.

    Raises:
        StoreUnavailableError: The database can't be reached.
    """
    with translated():
        return await _role_problems(engine)


async def _role_problems(engine: AsyncEngine) -> list[str]:
    async with engine.connect() as connection:
        role: str = (await connection.execute(text("SELECT current_user"))).scalar_one()
        attributes = (
            await connection.execute(
                text(
                    "SELECT rolsuper, rolcreaterole, rolcreatedb, rolbypassrls "
                    "FROM pg_roles WHERE rolname = current_user"
                )
            )
        ).one()
        owned: int = (
            await connection.execute(
                text(
                    "SELECT count(*) FROM ("
                    " SELECT nspowner AS owner FROM pg_namespace WHERE nspname = :schema"
                    " UNION ALL"
                    " SELECT c.relowner FROM pg_class c"
                    "  JOIN pg_namespace n ON n.oid = c.relnamespace WHERE n.nspname = :schema"
                    " UNION ALL"
                    " SELECT p.proowner FROM pg_proc p"
                    "  JOIN pg_namespace n ON n.oid = p.pronamespace WHERE n.nspname = :schema"
                    ") AS objects WHERE pg_has_role(current_user, owner, 'MEMBER')"
                ),
                {"schema": SCHEMA},
            )
        ).scalar_one()
        problems = [
            f"{role} {meaning}"
            for column, meaning in _ROLE_ATTRIBUTES.items()
            if attributes._mapping[column]
        ]
        if owned:
            problems.append(
                f"{role} owns, or is a member of the role that owns, {owned} object(s) "
                f"in the {SCHEMA} schema"
            )
        # DELETE and TRUNCATE on any table; UPDATE on the append-only ones.
        granted = await connection.execute(
            text(
                "SELECT c.relname, p.privilege FROM pg_class c"
                " JOIN pg_namespace n ON n.oid = c.relnamespace"
                " CROSS JOIN unnest(ARRAY['UPDATE', 'DELETE', 'TRUNCATE']) AS p(privilege)"
                " WHERE n.nspname = :schema AND c.relkind IN ('r', 'p')"
                " AND (p.privilege <> 'UPDATE' OR c.relname = ANY(:append_only))"
                " AND has_table_privilege(c.oid, p.privilege)"
                " ORDER BY c.relname, p.privilege"
            ),
            {"schema": SCHEMA, "append_only": list(APPEND_ONLY)},
        )
        problems += [f"{role} has {privilege} on {SCHEMA}.{table}" for table, privilege in granted]
    return problems


_NAME = re.compile(r"^[a-z_][a-z0-9_]{0,62}$")


def valid_role_name(name: str) -> bool:
    """Say whether a role name is a plain lowercase SQL identifier.

    Args:
        name: The name to check.

    Returns:
        Whether it is 1 to 63 lowercase letters, digits and underscores, not
        starting with a digit.
    """
    return bool(_NAME.fullmatch(name))
