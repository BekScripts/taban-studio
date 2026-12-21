"""Test helpers for the API with its database: an app on a test database, and site files.

Import with `from api_kit import ...`. The database comes from the `database`
fixture (`tests/postgres_fixtures.py`).
"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import TYPE_CHECKING

from auth_kit import ADMIN_ID, MEMBER_ID, FakeKeySource, Issuer, auth_settings
from taban_data_access import PostgresStore, create_database_engine
from taban_services import TeamService
from taban_studio.app import create_app

if TYPE_CHECKING:
    from fastapi import FastAPI

    from taban_data_access import DatabaseConfig
    from taban_studio.config import Settings

ROOT = Path(__file__).resolve().parents[1]
EXAMPLES = ROOT / "contracts" / "examples"


def database_settings(config: DatabaseConfig) -> dict[str, object]:
    """The settings that point the API at a database, as a role."""
    return {
        "database_host": config.host,
        "database_port": config.port,
        "database_name": config.name,
        "database_user": config.user,
        "database_password": config.password,
    }


def seed_team(config: DatabaseConfig) -> None:
    """Put the fictional member and admin on the team, as `make team-add` would."""

    async def run() -> None:
        engine = create_database_engine(config)
        try:
            team = TeamService(PostgresStore(engine))
            await team.add_member(MEMBER_ID, "member@taban.example", "member", by=None)
            await team.add_member(ADMIN_ID, "admin@taban.example", "admin", by=None)
        finally:
            await engine.dispose()

    asyncio.run(run())


def database_app(config: DatabaseConfig, issuer: Issuer, **overrides: object) -> FastAPI:
    """The API as it runs: its team and store built from its database settings."""
    return create_app(app_settings(config, **overrides), jwks=FakeKeySource(issuer.key_set()))


def app_settings(config: DatabaseConfig, **overrides: object) -> Settings:
    """Settings with auth for the fake project and the given database."""
    return auth_settings(**database_settings(config), **overrides)


def example(name: str, kind: str = "valid") -> dict[str, object]:
    """A site file from `contracts/examples/<kind>/<name>.json` (fictional businesses)."""
    data: dict[str, object] = json.loads(
        (EXAMPLES / kind / f"{name}.json").read_text(encoding="utf-8")
    )
    return data
