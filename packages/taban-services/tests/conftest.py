"""Shared fixtures for the service tests: a team member and site files."""

from __future__ import annotations

import json
from pathlib import Path
from typing import TYPE_CHECKING
from uuid import UUID

import pytest

if TYPE_CHECKING:
    from taban_data_access import PostgresStore

ROOT = Path(__file__).resolve().parents[3]
MEMBER_ID = UUID("6f1c2a4e-0b7d-4c1a-9e3f-2d5b8a7c9e10")


@pytest.fixture
async def member(store: PostgresStore) -> UUID:
    """A team member, to act as."""
    async with store.transaction() as tx:
        await tx.team.add(MEMBER_ID, "member@taban.example", "member")
    return MEMBER_ID


@pytest.fixture
def current_file() -> dict[str, object]:
    """A valid site file at the current schema version (fictional business)."""
    data: dict[str, object] = json.loads(
        (ROOT / "contracts/examples/valid/minimal.json").read_text(encoding="utf-8")
    )
    return data


@pytest.fixture
def version_1_file() -> dict[str, object]:
    """A valid site file at schema version 1 (fictional business)."""
    data: dict[str, object] = json.loads(
        (ROOT / "packages/taban-domain/tests/data/v1/sample-minimal.json").read_text(
            encoding="utf-8"
        )
    )
    return data
