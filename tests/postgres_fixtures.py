"""pytest fixtures for tests that need PostgreSQL: one throwaway server per run.

Loaded for every suite with `-p postgres_fixtures` (see `addopts`). The server
starts only when a test first asks for a database. It has two roles, like a
real deployment: `taban_owner`, which owns the schema and runs migrations, and
`taban_app`, what the API connects as. A template database is migrated once;
each test that asks for `database` gets a fresh copy of it.

If PostgreSQL 17 is not installed the tests that need it fail, with the line
that installs it. They are never skipped.

The packages are imported inside the fixtures, never at the top: a plugin
loads before coverage starts, and anything it imported then would count as
never run.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING
from uuid import uuid4

import pytest

if TYPE_CHECKING:
    from collections.abc import AsyncIterator, Iterator

    from local_postgres import Role, Server
    from sqlalchemy.ext.asyncio import AsyncEngine

    from taban_data_access import DatabaseConfig, PostgresStore, PostgresTeamDirectory

TEMPLATE = "taban_template"


@dataclass(frozen=True)
class RunPostgres:
    """The run's server and its two roles."""

    server: Server
    owner: Role
    app: Role


@dataclass(frozen=True)
class Database:
    """One test's database, a fresh copy of the migrated template."""

    postgres: RunPostgres
    name: str

    @property
    def app(self) -> DatabaseConfig:
        """How the API reaches it: as the app role."""
        return self.postgres.server.config(self.name, self.postgres.app)

    @property
    def owner(self) -> DatabaseConfig:
        """How migrations reach it: as the owner role."""
        return self.postgres.server.config(self.name, self.postgres.owner)


@pytest.fixture(scope="session")
def postgres() -> Iterator[RunPostgres]:
    """Start the run's server, create the roles, and migrate the template database."""
    from local_postgres import (
        ensure_database,
        ensure_roles,
        migrate,
        new_role,
        throwaway_server,
    )

    with throwaway_server() as server:
        owner, app = new_role("taban_owner"), new_role("taban_app")
        ensure_roles(server, owner, app)
        ensure_database(server, TEMPLATE, owner=owner.name, app=app.name)
        migrate(server, TEMPLATE, owner=owner, app=app.name)
        yield RunPostgres(server=server, owner=owner, app=app)


@pytest.fixture
def database(postgres: RunPostgres) -> Iterator[Database]:
    """Give the test its own copy of the migrated template, dropped afterwards."""
    from local_postgres import drop_database, ensure_database

    name = f"t_{uuid4().hex[:20]}"
    owner, app = postgres.owner.name, postgres.app.name
    ensure_database(postgres.server, name, owner=owner, app=app, template=TEMPLATE)
    try:
        yield Database(postgres=postgres, name=name)
    finally:
        drop_database(postgres.server, name)


@pytest.fixture
async def app_engine(database: Database) -> AsyncIterator[AsyncEngine]:
    """An engine on the test's database, as the app role."""
    from taban_data_access import create_database_engine

    engine = create_database_engine(database.app)
    try:
        yield engine
    finally:
        await engine.dispose()


@pytest.fixture
async def owner_engine(database: Database) -> AsyncIterator[AsyncEngine]:
    """An engine on the test's database, as the owner role."""
    from taban_data_access import create_database_engine

    engine = create_database_engine(database.owner)
    try:
        yield engine
    finally:
        await engine.dispose()


@pytest.fixture
def store(app_engine: AsyncEngine) -> PostgresStore:
    """The store, as the API builds it."""
    from taban_data_access import PostgresStore

    return PostgresStore(app_engine)


@pytest.fixture
def team_directory(app_engine: AsyncEngine) -> PostgresTeamDirectory:
    """The team directory, as the API builds it."""
    from taban_data_access import PostgresTeamDirectory

    return PostgresTeamDirectory(app_engine)
