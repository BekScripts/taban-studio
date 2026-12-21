"""Sites and their versions: add a site, save a site file, read them back.

Every site file goes through `parse_site_file` before it is stored, every
time: Python is the authority on what a valid site file is. A file at an
older `schema_version` is migrated first, so what is stored is always at the
current version. Stored rows are never rewritten; reading one migrates it in
memory.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING

from taban_domain import (
    CURRENT_SCHEMA_VERSION,
    ClientArchivedError,
    ClientNotFoundError,
    SiteFileError,
    SiteNotFoundError,
    SiteVersion,
    SiteVersionNotFoundError,
    UnreadableSiteVersionError,
    VersionConflictError,
    parse_site_file,
    site_created,
    site_version_saved,
)

if TYPE_CHECKING:
    from collections.abc import Mapping
    from uuid import UUID

    from taban_domain import (
        ResultPage,
        Site,
        SiteVersionSummary,
        Store,
        StoredSiteVersion,
        Transaction,
    )


@dataclass(frozen=True)
class SiteWithVersion:
    """A site and the version it shows now.

    Attributes:
        site: The site.
        current: Its current version, read; None before the first save.
    """

    site: Site
    current: SiteVersion | None


def read_version(stored: StoredSiteVersion) -> SiteVersion:
    """Read a stored version, migrating its site file to the current schema version.

    Args:
        stored: The version as stored.

    Returns:
        The version with its site file read. `schema_version` still says what
        is stored.

    Raises:
        UnreadableSiteVersionError: The stored file can't be read: a migration
            bug. The message names ids only, never the file's content.
    """
    try:
        site_file = parse_site_file(stored.site_file)
    except SiteFileError:
        raise UnreadableSiteVersionError(
            f"version {stored.id} of site {stored.site_id} could not be read"
        ) from None
    summary = stored.model_dump(exclude={"site_file"})
    return SiteVersion.model_validate({**summary, "site_file": site_file})


class SiteService:
    """What the team does with sites. Every change writes one activity entry with it.

    Args:
        store: Where sites are kept.
    """

    def __init__(self, store: Store) -> None:
        self._store = store

    async def create(self, client_id: UUID, name: str, *, by: UUID) -> Site:
        """Add a site, with no version yet, to a client.

        Raises:
            ClientNotFoundError: There is no such client.
            ClientArchivedError: The client is archived.
        """
        async with self._store.transaction() as tx:
            await _open_client(tx, client_id)
            site = await tx.sites.add(client_id, name)
            await tx.activity.record(
                site_created(actor_id=by, client_id=client_id, site_id=site.id)
            )
        return site

    async def get(self, site_id: UUID) -> SiteWithVersion:
        """Read a site with its current version.

        Raises:
            SiteNotFoundError: There is no such site.
            UnreadableSiteVersionError: The current version can't be read.
        """
        async with self._store.transaction() as tx:
            site = await _site(tx, site_id)
            stored = (
                None
                if site.current_version_id is None
                else await tx.versions.get(site_id, site.current_version_id)
            )
        return SiteWithVersion(site=site, current=None if stored is None else read_version(stored))

    async def save_version(
        self,
        site_id: UUID,
        *,
        base_version_id: UUID | None,
        site_file: Mapping[str, object],
        note: str | None,
        by: UUID,
    ) -> SiteVersion:
        """Save a site file as the site's new current version.

        The save names the version it was based on. If the site has moved on
        since, it is refused, so two people never silently overwrite each
        other. Saves to one site wait for each other: the site's row is locked
        until the save commits.

        Args:
            site_id: The site.
            base_version_id: The version the file was based on; None for the
                site's first save.
            site_file: The site file, as JSON. Read with `parse_site_file`,
                which migrates an older `schema_version` first.
            note: An optional note about this version.
            by: The team member saving it.

        Returns:
            The saved version, its site file read.

        Raises:
            SiteFileError: The file is not a valid site file. Nothing is stored.
            SiteNotFoundError: There is no such site.
            ClientArchivedError: The site's client is archived.
            VersionConflictError: The site's current version is not the base.
        """
        parsed = parse_site_file(site_file)
        async with self._store.transaction() as tx:
            site = await _site(tx, site_id, lock=True)
            await _open_client(tx, site.client_id)
            if site.current_version_id != base_version_id:
                raise VersionConflictError(f"site {site_id} has moved on since the base version")
            number = await tx.versions.latest_number(site_id) + 1
            stored = await tx.versions.add(
                site_id,
                number=number,
                site_file=parsed.model_dump(mode="json"),
                schema_version=CURRENT_SCHEMA_VERSION,
                note=note,
                saved_by=by,
            )
            await tx.sites.set_current_version(site_id, stored.id)
            await tx.activity.record(
                site_version_saved(
                    actor_id=by, client_id=site.client_id, site_id=site_id, version_id=stored.id
                )
            )
        summary = stored.model_dump(exclude={"site_file"})
        return SiteVersion.model_validate({**summary, "site_file": parsed})

    async def list_versions(
        self, site_id: UUID, *, limit: int, before: int | None = None
    ) -> ResultPage[SiteVersionSummary]:
        """List a site's versions, newest first.

        Raises:
            SiteNotFoundError: There is no such site.
        """
        async with self._store.transaction() as tx:
            await _site(tx, site_id)
            return await tx.versions.list_for_site(site_id, limit=limit, before=before)

    async def get_version(self, site_id: UUID, version_id: UUID) -> SiteVersion:
        """Read one of a site's versions.

        Raises:
            SiteNotFoundError: There is no such site.
            SiteVersionNotFoundError: The site has no such version.
            UnreadableSiteVersionError: The stored file can't be read.
        """
        async with self._store.transaction() as tx:
            await _site(tx, site_id)
            stored = await tx.versions.get(site_id, version_id)
        if stored is None:
            raise SiteVersionNotFoundError(f"site {site_id} has no version {version_id}")
        return read_version(stored)


async def _site(tx: Transaction, site_id: UUID, *, lock: bool = False) -> Site:
    site = await tx.sites.get(site_id, lock="update" if lock else None)
    if site is None:
        raise SiteNotFoundError(f"no site {site_id}")
    return site


async def _open_client(tx: Transaction, client_id: UUID) -> None:
    """Check the client exists and is not archived, and keep it so until the end."""
    client = await tx.clients.get(client_id, lock="share")
    if client is None:
        raise ClientNotFoundError(f"no client {client_id}")
    if client.archived:
        raise ClientArchivedError(f"client {client_id} is archived")
