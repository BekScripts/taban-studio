"""Clients: add, read, list, archive, and their activity."""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING

from taban_domain import (
    ClientNotFoundError,
    client_archived,
    client_created,
)

if TYPE_CHECKING:
    from collections.abc import Collection
    from uuid import UUID

    from taban_domain import (
        ActivityEntry,
        Client,
        ClientStatus,
        NewClient,
        ResultPage,
        Site,
        Store,
    )


@dataclass(frozen=True)
class ClientWithSites:
    """A client and its sites.

    Attributes:
        client: The client.
        sites: Its sites, oldest first.
    """

    client: Client
    sites: list[Site]


class ClientService:
    """What the team does with clients. Every change writes one activity entry with it.

    Args:
        store: Where clients are kept.
    """

    def __init__(self, store: Store) -> None:
        self._store = store

    async def create(self, new: NewClient, *, by: UUID) -> Client:
        """Add a client.

        Args:
            new: The client as the team entered it.
            by: The team member adding it.

        Returns:
            The stored client.
        """
        async with self._store.transaction() as tx:
            client = await tx.clients.add(new)
            await tx.activity.record(client_created(actor_id=by, client_id=client.id))
        return client

    async def get(self, client_id: UUID) -> ClientWithSites:
        """Read a client with its sites.

        Raises:
            ClientNotFoundError: There is no such client.
        """
        async with self._store.transaction() as tx:
            client = await tx.clients.get(client_id)
            if client is None:
                raise ClientNotFoundError(f"no client {client_id}")
            sites = await tx.sites.list_for_client(client_id)
        return ClientWithSites(client=client, sites=sites)

    async def list_by_status(self, statuses: Collection[ClientStatus]) -> list[Client]:
        """List the clients with any of these statuses, newest first."""
        async with self._store.transaction() as tx:
            return await tx.clients.list_by_status(statuses)

    async def archive(self, client_id: UUID, *, by: UUID) -> Client:
        """Archive a client, making it read-only.

        Archiving an archived client changes nothing and records nothing.

        Args:
            client_id: The client.
            by: The team member archiving it.

        Returns:
            The client, archived.

        Raises:
            ClientNotFoundError: There is no such client.
        """
        async with self._store.transaction() as tx:
            client = await tx.clients.get(client_id, lock="update")
            if client is None:
                raise ClientNotFoundError(f"no client {client_id}")
            if client.archived:
                return client
            archived = await tx.clients.set_status(client_id, "archived")
            await tx.activity.record(client_archived(actor_id=by, client_id=client_id))
        return archived

    async def activity(
        self, client_id: UUID, *, limit: int, before: UUID | None = None
    ) -> ResultPage[ActivityEntry]:
        """List what happened to a client and its sites, newest first.

        Args:
            client_id: The client.
            limit: The most entries to return.
            before: Return only entries older than this one of the client's.

        Raises:
            ClientNotFoundError: There is no such client.
            CursorError: `before` is not one of this client's entries.
        """
        async with self._store.transaction() as tx:
            if await tx.clients.get(client_id) is None:
                raise ClientNotFoundError(f"no client {client_id}")
            return await tx.activity.list_for_client(client_id, limit=limit, before=before)
