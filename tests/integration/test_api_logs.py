"""Logs carry ids, never a client's name, email, phone or notes, nor the database password."""

from __future__ import annotations

import asyncio
import logging
from typing import TYPE_CHECKING
from uuid import UUID

import pytest
import structlog
from fastapi.testclient import TestClient

from api_kit import app_settings, database_app, example, seed_team
from auth_kit import MEMBER_ID, Issuer, bearer
from taban_data_access import PostgresStore, create_database_engine
from taban_studio.logging import configure_logging

if TYPE_CHECKING:
    from collections.abc import Iterator

    from postgres_fixtures import Database

pytestmark = pytest.mark.integration

ISSUER = Issuer()
AUTH = bearer(ISSUER.token())
PRIVATE = {
    "name": "Fernbrook Gutters",
    "contact_name": "Rowan Fictional",
    "email": "hello@fernbrook.example",
    "phone": "+15555550123",
    "notes": "Gate code fictional-4321",
}
INTAKE_PRIVATE = {
    "trade": "moss whisperer",
    "lead_email": "leads-fictional@fernbrook.example",
    "phone": "+15555550188",
    "service": "Fictional moss lifting",
    "price": "from $177",
    "area": "Fictionalville",
    "website": "http://fernbrook-old.example",
    "notes": "Owner prefers fictional texts",
}


def _intake() -> dict[str, object]:
    """An intake carrying every private value above."""

    def known(value: object) -> dict[str, object]:
        return {"state": "known", "value": value}

    return {
        "business": {
            "name": known(PRIVATE["name"]),
            "trade": known(INTAKE_PRIVATE["trade"]),
            "serves": known("on_site"),
            "service_areas": [INTAKE_PRIVATE["area"]],
        },
        "contact": {
            "phone": known(INTAKE_PRIVATE["phone"]),
            "lead_email": known(INTAKE_PRIVATE["lead_email"]),
        },
        "services": [{"name": INTAKE_PRIVATE["service"], "price": known(INTAKE_PRIVATE["price"])}],
        "presence": {"website": known(INTAKE_PRIVATE["website"])},
        "notes": INTAKE_PRIVATE["notes"],
    }


def _store_unreadable_version(database: Database, site_id: str) -> str:
    """Store a version whose file can't be read, naming the client inside it."""

    async def run() -> str:
        engine = create_database_engine(database.app)
        try:
            async with PostgresStore(engine).transaction() as tx:
                stored = await tx.versions.add(
                    UUID(site_id),
                    number=99,
                    site_file={"schema_version": 2, "business": {"name": PRIVATE["name"]}},
                    schema_version=2,
                    note=None,
                    saved_by=MEMBER_ID,
                )
            return str(stored.id)
        finally:
            await engine.dispose()

    return asyncio.run(run())


@pytest.fixture
def sql_logged() -> Iterator[None]:
    """Make SQLAlchemy log every statement, as someone debugging might."""
    engine_log = logging.getLogger("sqlalchemy.engine")
    before = engine_log.level
    engine_log.setLevel(logging.INFO)
    try:
        yield
    finally:
        engine_log.setLevel(before)


@pytest.mark.usefixtures("restore_root_logging")
def test_nothing_private_reaches_the_logs(
    database: Database, capsys: pytest.CaptureFixture[str], sql_logged: None
) -> None:
    seed_team(database.app)
    configure_logging(app_settings(database.app, log_level="DEBUG", log_json=True))
    # Keep the processors, not the logger cache, which would pin module
    # loggers to this test's captured output for the rest of the run.
    structlog.configure(cache_logger_on_first_use=False)
    statuses = []

    with TestClient(database_app(database.app, ISSUER), raise_server_exceptions=False) as api:
        client = api.post("/v1/clients", headers=AUTH, json={**PRIVATE, "business_kind": "trade"})
        client_id = client.json()["id"]
        site = api.post(f"/v1/clients/{client_id}/sites", headers=AUTH, json={"name": "Main"})
        site_id = site.json()["id"]
        statuses.append(client.status_code)
        statuses.append(site.status_code)
        site_file = example("full")
        saved = api.post(
            f"/v1/sites/{site_id}/versions",
            headers=AUTH,
            json={"base_version_id": None, "site_file": site_file},
        )
        statuses.append(saved.status_code)
        invalid = example("booking-without-url", "invalid")
        invalid["business"]["name"] = PRIVATE["name"]  # type: ignore[index]  # raw JSON
        statuses.append(
            api.post(
                f"/v1/sites/{site_id}/versions",
                headers=AUTH,
                json={"base_version_id": saved.json()["id"], "site_file": invalid},
            ).status_code
        )
        statuses.append(api.get(f"/v1/clients/{client_id}", headers=AUTH).status_code)
        statuses.append(api.get(f"/v1/sites/{site_id}", headers=AUTH).status_code)
        intake = api.post(
            f"/v1/clients/{client_id}/intake/versions",
            headers=AUTH,
            json={"base_version_id": None, "intake": _intake()},
        )
        statuses.append(intake.status_code)
        statuses.append(
            api.post(
                f"/v1/clients/{client_id}/intake/versions",
                headers=AUTH,
                json={"base_version_id": None, "intake": _intake()},
            ).status_code
        )
        malformed = _intake()
        malformed["contact"] = {"lead_email": {"state": "known", "value": INTAKE_PRIVATE["trade"]}}
        statuses.append(
            api.post(
                f"/v1/clients/{client_id}/intake/versions",
                headers=AUTH,
                json={"base_version_id": intake.json()["current"]["id"], "intake": malformed},
            ).status_code
        )
        statuses.append(api.get(f"/v1/clients/{client_id}/intake", headers=AUTH).status_code)
        unreadable = _store_unreadable_version(database, site_id)
        statuses.append(
            api.get(f"/v1/sites/{site_id}/versions/{unreadable}", headers=AUTH).status_code
        )

    captured = capsys.readouterr()
    logged = captured.out + captured.err
    assert statuses == [201, 201, 201, 422, 200, 200, 201, 409, 422, 200, 500]
    assert client_id in logged
    for value in [*PRIVATE.values(), *INTAKE_PRIVATE.values()]:
        assert value not in logged
    assert site_file["business"]["name"] not in logged  # type: ignore[index]  # raw JSON
    assert database.app.password not in logged
    assert "INSERT INTO taban.clients" in logged
    assert "INSERT INTO taban.intake_versions" in logged
    assert "SQL parameters hidden due to hide_parameters=True" in logged
