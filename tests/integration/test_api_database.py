"""The API with its database: the team is read from it, and startup checks it first."""

from __future__ import annotations

import asyncio
from typing import TYPE_CHECKING

import pytest
from fastapi.testclient import TestClient
from local_postgres import drop_database, ensure_database
from structlog.testing import capture_logs

from auth_kit import ADMIN_ID, MEMBER_ID, FakeKeySource, Issuer, auth_settings, bearer
from taban_data_access import DatabaseConfig, PostgresStore, create_database_engine
from taban_domain import StoreUnavailableError
from taban_services import TeamService
from taban_studio.app import DatabaseRoleError, SchemaNotCurrentError, create_app

if TYPE_CHECKING:
    from postgres_fixtures import Database, RunPostgres

pytestmark = pytest.mark.integration

ISSUER = Issuer()


def _database_settings(config: DatabaseConfig) -> dict[str, object]:
    return {
        "database_host": config.host,
        "database_port": config.port,
        "database_name": config.name,
        "database_user": config.user,
        "database_password": config.password,
    }


def _team(config: DatabaseConfig, action: str) -> None:
    async def run() -> None:
        engine = create_database_engine(config)
        try:
            team = TeamService(PostgresStore(engine))
            if action == "add":
                await team.add_member(MEMBER_ID, "member@taban.example", "member", by=None)
            else:
                await team.remove_member(MEMBER_ID, by=None)
        finally:
            await engine.dispose()

    asyncio.run(run())


def _app(config: DatabaseConfig | None) -> TestClient:
    """The API with no team or store given: it builds both from its database settings."""
    settings = auth_settings(**(_database_settings(config) if config is not None else {}))
    return TestClient(create_app(settings, jwks=FakeKeySource(ISSUER.key_set())))


def test_a_member_in_the_database_is_let_in(database: Database) -> None:
    _team(database.app, "add")

    with _app(database.app) as client:
        response = client.get("/v1/me", headers=bearer(ISSUER.token()))

    assert (response.status_code, response.json()["role"]) == (200, "member")


def test_someone_not_in_the_database_is_refused(database: Database) -> None:
    _team(database.app, "add")

    with _app(database.app) as client:
        response = client.get("/v1/me", headers=bearer(ISSUER.token(sub=ADMIN_ID)))

    assert (response.status_code, response.json()["code"]) == (403, "auth.not_team_member")


def test_removing_a_member_refuses_their_next_request(database: Database) -> None:
    _team(database.app, "add")

    with _app(database.app) as client:
        before = client.get("/v1/me", headers=bearer(ISSUER.token()))
        _team(database.app, "remove")
        after = client.get("/v1/me", headers=bearer(ISSUER.token()))

    assert (before.status_code, after.status_code) == (200, 403)
    assert after.json()["code"] == "auth.not_team_member"


def test_with_no_database_every_protected_route_answers_503() -> None:
    with _app(None) as client:
        response = client.get("/v1/me", headers=bearer(ISSUER.token()))

    assert response.status_code == 503
    assert response.headers["content-type"] == "application/problem+json"
    assert response.headers["retry-after"] == "5"
    assert response.json()["code"] == "database.unavailable"


def test_the_api_will_not_start_as_the_owner(database: Database) -> None:
    with pytest.raises(DatabaseRoleError, match="owns") as caught, _app(database.owner):
        pass

    assert database.owner.password not in str(caught.value)


def test_the_api_will_not_start_on_a_database_missing_migrations(postgres: RunPostgres) -> None:
    name = "not_migrated_for_the_api"
    ensure_database(postgres.server, name, owner=postgres.owner.name, app=postgres.app.name)
    try:
        config = postgres.server.config(name, postgres.app)
        with pytest.raises(SchemaNotCurrentError, match="run make db-migrate"), _app(config):
            pass
    finally:
        drop_database(postgres.server, name)


def test_a_wrong_password_stops_startup_without_showing_it(database: Database) -> None:
    wrong = DatabaseConfig(
        host=database.app.host,
        port=database.app.port,
        name=database.name,
        user=database.app.user,
        password="not-the-password-" + database.name,
    )

    with capture_logs() as logs, pytest.raises(StoreUnavailableError) as caught, _app(wrong):
        pass

    assert wrong.password not in str(caught.value)
    assert wrong.password not in repr(logs)
