"""A client's hosting site, which publishing and preview links share.

A client has one hosting site on a host, made by whichever publish or preview
comes first. Making a second one by mistake could never be undone from here,
so only one request at a time may be making it. Like a publish's lock, that
claim is a record: the publish or preview that chose the hosting site's name
holds it until the site is recorded or the request is proven to have failed.
It survives a crash, and is only ever looked for with the client's row locked.

Internal to this package: `publishes` and `previews` use it.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from typing import TYPE_CHECKING, Final

from taban_domain import (
    HOSTING_SITE_NAME_LIMIT,
    ClientNotFoundError,
    NewHostingRecord,
    PublishTargetError,
    SiteNotFoundError,
    StoreUnavailableError,
    hosting_site_name,
    hosting_slug,
)

if TYPE_CHECKING:
    from collections.abc import Awaitable, Callable
    from uuid import UUID

    from taban_domain import Client, HostingRecord, PublishTarget, Site, Store, Transaction

RECORD_PAUSES: Final = (0.5, 2.0, 5.0)
"""The pauses before each new try at writing what the host did."""


class OtherSiteError(Exception):
    """The client's hosting site serves another of the client's sites."""


class HostingSitePendingError(Exception):
    """A publish or preview that may be making the client's hosting site hasn't ended."""


class HostingClaimUnclearError(Exception):
    """A publish or preview may have made the client's hosting site, and nobody knows.

    Starting another could make a second one, so it stays refused until a
    target can look a hosting site up by its name (#48).
    """


class HostingUnclearError(Exception):
    """Creating or recording the hosting site failed after the host may have created it."""


@dataclass(frozen=True)
class HostingTarget:
    """A host to publish to.

    Attributes:
        name: Its short name, recorded with every publish, such as `netlify`.
        target: What talks to it.
    """

    name: str
    target: PublishTarget


class ClientHosting:
    """Finds and makes clients' hosting sites on one host, never two for a client.

    Args:
        store: Where hosting sites are recorded.
        hosting: The host.
        suffix: Makes the random end of a new hosting site's name.
        host_seconds: The most the host may take to create one.
        pause: Waits before writing again.
    """

    def __init__(
        self,
        store: Store,
        *,
        hosting: HostingTarget,
        suffix: Callable[[], str],
        host_seconds: float,
        pause: Callable[[float], Awaitable[None]],
    ) -> None:
        self._store = store
        self._name = hosting.name
        self._target = hosting.target
        self._suffix = suffix
        self._host_seconds = host_seconds
        self._pause = pause

    async def find(self, tx: Transaction, site: Site) -> HostingRecord | None:
        """Return the client's hosting site, or None when there is none yet.

        Raises:
            OtherSiteError: It serves another of the client's sites.
        """
        hosting = await tx.publishes.hosting(site.client_id, self._name)
        if hosting is not None and hosting.site_id != site.id:
            raise OtherSiteError(f"the client's hosting site serves site {hosting.site_id}")
        return hosting

    async def find_or_name(
        self, tx: Transaction, site: Site, client: Client
    ) -> tuple[HostingRecord | None, str | None]:
        """Return the client's hosting site, or the name to make it with.

        The caller records the name in the same transaction, with the client's
        row locked: that record is the claim the next caller finds.

        Raises:
            OtherSiteError: It serves another of the client's sites.
            HostingSitePendingError: Another request may be making it now.
            HostingClaimUnclearError: Another request may have made it.
        """
        hosting = await self.find(tx, site)
        if hosting is not None:
            return hosting, None
        claim = await tx.publishes.hosting_claim(client.id, self._name)
        if claim == "pending":
            raise HostingSitePendingError(f"client {client.id}'s hosting site is being made")
        if claim == "unclear":
            raise HostingClaimUnclearError(f"client {client.id} may have a hosting site")
        suffix = self._suffix()
        limit = HOSTING_SITE_NAME_LIMIT - len(suffix) - 1
        return None, hosting_site_name(hosting_slug(client.name, limit=limit), suffix)

    async def create(self, *, client_id: UUID, site_id: UUID, name: str | None) -> HostingRecord:
        """Create the client's hosting site and record it, before anything is deployed to it.

        Raises:
            PublishTargetError: The target is certain that nothing was created.
            HostingUnclearError: It may have been created.
        """
        if name is None:
            raise RuntimeError("no name was recorded for a client's new hosting site")
        try:
            async with asyncio.timeout(self._host_seconds):
                created = await self._target.create_site(name)
            hosting = NewHostingRecord(
                client_id=client_id,
                site_id=site_id,
                target=self._name,
                host_site_id=created.site_id,
                address=created.address,
            )
            return await self.written(lambda tx: _add_hosting(tx, hosting))
        except PublishTargetError as error:
            if error.nothing_changed is True:
                raise
            raise HostingUnclearError(type(error).__name__) from None
        # A time-out, an answer that can't be recorded, the database failing: in
        # each, the host may have made a site that nothing here knows the id of.
        except Exception as error:
            raise HostingUnclearError(type(error).__name__) from None

    async def written[T](self, write: Callable[[Transaction], Awaitable[T]]) -> T:
        """Write in a transaction of its own, trying again when the database can't be reached.

        `write` must first look for what an earlier try may have written.
        """
        for pause in RECORD_PAUSES:
            try:
                async with self._store.transaction() as tx:
                    return await write(tx)
            except StoreUnavailableError:
                await self._pause(pause)
        async with self._store.transaction() as tx:
            return await write(tx)


async def locked(tx: Transaction, site_id: UUID) -> tuple[Site, Client]:
    """Lock the site, then its client, until the transaction ends.

    In that order: saving a version locks them so, and the other way round the
    two would wait for each other. The client's lock is what lets only one
    start at a time look for a publish or preview in the way.
    """
    site = await tx.sites.get(site_id, lock="update")
    if site is None:
        raise SiteNotFoundError(f"no site {site_id}")
    client = await tx.clients.get(site.client_id, lock="update")
    if client is None:
        raise ClientNotFoundError(f"no client {site.client_id}")
    return site, client


def host_id(value: str | None) -> str | None:
    """A deploy id fit to record, or None. One the target got wrong is not worth a failed write."""
    return value if value and len(value) <= 200 else None


async def _add_hosting(tx: Transaction, hosting: NewHostingRecord) -> HostingRecord:
    """Record a hosting site, unless an earlier try already did."""
    stored = await tx.publishes.hosting(hosting.client_id, hosting.target)
    if stored is not None and stored.host_site_id == hosting.host_site_id:
        return stored
    return await tx.publishes.add_hosting(hosting)
