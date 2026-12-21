"""Shared fixtures for the data access tests: rows to build on."""

from __future__ import annotations

from typing import TYPE_CHECKING
from uuid import UUID

import pytest

from taban_domain import Client, NewClient, Site

if TYPE_CHECKING:
    from collections.abc import Awaitable, Callable

    from taban_data_access import PostgresStore

MEMBER_ID = UUID("6f1c2a4e-0b7d-4c1a-9e3f-2d5b8a7c9e10")


@pytest.fixture
async def member(store: PostgresStore) -> UUID:
    """A team member, to save versions and record activity as."""
    async with store.transaction() as tx:
        await tx.team.add(MEMBER_ID, "member@taban.example", "member")
    return MEMBER_ID


@pytest.fixture
def make_client(store: PostgresStore) -> Callable[[str], Awaitable[Client]]:
    """Store a fictional client with the given name."""

    async def make(name: str = "Fernbrook Gutters") -> Client:
        async with store.transaction() as tx:
            return await tx.clients.add(NewClient(name=name, business_kind="trade"))

    return make


@pytest.fixture
async def client(make_client: Callable[[str], Awaitable[Client]]) -> Client:
    """A fictional client."""
    return await make_client("Fernbrook Gutters")


@pytest.fixture
async def site(store: PostgresStore, client: Client) -> Site:
    """A site of the fictional client, with no version yet."""
    async with store.transaction() as tx:
        return await tx.sites.add(client.id, "Main site")
