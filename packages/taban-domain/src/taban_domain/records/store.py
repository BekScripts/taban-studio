"""How records are stored: the protocols `taban-data-access` implements, and their errors.

Work happens in a transaction. `Store.transaction()` opens one and gives a
`Transaction`, whose repositories all act inside it: everything done through
them commits together when the block ends, or not at all if it raises. A
change and its activity entry are always written in the same transaction.

Every repository method is async. None of them caches anything.
"""

from collections.abc import Collection, Mapping
from contextlib import AbstractAsyncContextManager
from dataclasses import dataclass
from datetime import datetime
from typing import Literal, Protocol
from uuid import UUID

from pydantic import JsonValue

from taban_domain.records.activity import ActivityEntry, NewActivity
from taban_domain.records.assets import AssetRecord, NewAsset
from taban_domain.records.builds import Build, BuildRecord, BuildResult, NewBuild, NewBuildResult
from taban_domain.records.clients import Client, ClientStatus, NewClient
from taban_domain.records.intake import StoredIntakeVersion
from taban_domain.records.previews import (
    NewPreview,
    NewPreviewRemoval,
    NewPreviewRemovalResult,
    NewPreviewResult,
    NewPreviewSettlement,
    Preview,
    PreviewRecord,
    PreviewRemoval,
    PreviewRemovalResult,
    PreviewResult,
    PreviewSettlement,
)
from taban_domain.records.publishes import (
    HostingRecord,
    NewHostingRecord,
    NewPublish,
    NewPublishResult,
    NewPublishSettlement,
    Publish,
    PublishRecord,
    PublishResult,
    PublishSettlement,
)
from taban_domain.records.sites import Site, SiteVersionSummary, StoredSiteVersion
from taban_domain.team import TeamRoster

Lock = Literal["update", "share"]
"""How to lock a row read inside a transaction: `update` to change it, `share`
to stop others changing it until the transaction ends."""

HostingClaim = Literal["pending", "unclear"]
"""A publish or preview that may be creating a client's hosting site, or may have:
`pending` while it has no result, `unclear` once it ended without saying."""


@dataclass(frozen=True)
class ResultPage[T]:
    """One page of a longer list, newest first.

    Attributes:
        items: The entries on this page.
        has_more: Whether older entries follow the last one.
    """

    items: list[T]
    has_more: bool


class StoreError(Exception):
    """Storing or reading records failed.

    The message never carries a stored value: only ids, the kind of failure,
    and database error codes.
    """


class StoreUnavailableError(StoreError):
    """The database can't be reached, or is not configured. Retrying may help."""


class ClientNotFoundError(StoreError):
    """There is no client with that id."""


class ClientArchivedError(StoreError):
    """The client is archived, so nothing may be added to it."""


class SiteNotFoundError(StoreError):
    """There is no site with that id."""


class SiteVersionNotFoundError(StoreError):
    """The site has no version with that id."""


class VersionConflictError(StoreError):
    """The site, or the client's intake, has moved on since the version a save was based on."""


class IntakeVersionNotFoundError(StoreError):
    """The client has no intake version with that id."""


class UnreadableIntakeVersionError(StoreError):
    """A stored intake could not be read: a bug, never the caller's fault."""


class CursorError(StoreError):
    """A paging cursor names nothing in this list."""


class StorageKeyTakenError(StoreError):
    """Another asset already uses that storage key."""


class UnreadableSiteVersionError(StoreError):
    """A stored site file could not be read: a migration bug, never the caller's fault."""


class BuildNotFoundError(StoreError):
    """There is no build with that id."""


class BuildAlreadyFinishedError(StoreError):
    """The build already has a result: a build ends once."""


class PublishRecordNotFoundError(StoreError):
    """The site has no publish with that id."""


class PublishAlreadyFinishedError(StoreError):
    """The publish already has a result: a publish ends once."""


class PublishAlreadySettledError(StoreError):
    """The publish is already settled: that happens once."""


class PreviewNotFoundError(StoreError):
    """The site has no preview with that id."""


class PreviewAlreadyFinishedError(StoreError):
    """The preview already has a result: a preview ends once."""


class PreviewAlreadySettledError(StoreError):
    """The preview is already settled: that happens once."""


class PreviewRemovalAlreadyFinishedError(StoreError):
    """The removal already has a result: a removal ends once."""


class ClientRepository(Protocol):
    """Clients."""

    async def add(self, client: NewClient) -> Client:
        """Store a new client and return it."""
        ...

    async def get(self, client_id: UUID, *, lock: Lock | None = None) -> Client | None:
        """Return the client, or None. `lock` locks its row until the transaction ends."""
        ...

    async def list_by_status(self, statuses: Collection[ClientStatus]) -> list[Client]:
        """Return every client with one of these statuses, newest first."""
        ...

    async def set_status(self, client_id: UUID, status: ClientStatus) -> Client:
        """Change the client's status and return it. Raises `ClientNotFoundError`."""
        ...

    async def set_current_intake(self, client_id: UUID, version_id: UUID) -> Client:
        """Point the client at one of its intake versions and return it."""
        ...


class SiteRepository(Protocol):
    """Sites."""

    async def add(self, client_id: UUID, name: str) -> Site:
        """Store a new site, with no version yet, and return it."""
        ...

    async def get(self, site_id: UUID, *, lock: Lock | None = None) -> Site | None:
        """Return the site, or None. `lock` locks its row until the transaction ends."""
        ...

    async def list_for_client(self, client_id: UUID) -> list[Site]:
        """Return the client's sites, oldest first."""
        ...

    async def set_current_version(self, site_id: UUID, version_id: UUID) -> Site:
        """Point the site at one of its versions and return it."""
        ...


class SiteVersionRepository(Protocol):
    """Saved versions of site files. They are added, never changed."""

    async def add(
        self,
        site_id: UUID,
        *,
        number: int,
        site_file: Mapping[str, JsonValue],
        schema_version: int,
        note: str | None,
        saved_by: UUID,
    ) -> StoredSiteVersion:
        """Store a version and return it."""
        ...

    async def get(self, site_id: UUID, version_id: UUID) -> StoredSiteVersion | None:
        """Return the site's version, or None, also when it belongs to another site."""
        ...

    async def latest_number(self, site_id: UUID) -> int:
        """Return the highest version number the site has, or 0."""
        ...

    async def list_for_site(
        self, site_id: UUID, *, limit: int, before: int | None = None
    ) -> ResultPage[SiteVersionSummary]:
        """Return the site's versions, newest first, numbered below `before` if given."""
        ...


class IntakeVersionRepository(Protocol):
    """Saved versions of clients' intakes. They are added, never changed."""

    async def add(
        self,
        client_id: UUID,
        *,
        number: int,
        intake: Mapping[str, JsonValue],
        format_version: int,
        saved_by: UUID,
    ) -> StoredIntakeVersion:
        """Store a version and return it."""
        ...

    async def get(self, client_id: UUID, version_id: UUID) -> StoredIntakeVersion | None:
        """Return the client's version, or None, also when it belongs to another client."""
        ...

    async def latest_number(self, client_id: UUID) -> int:
        """Return the highest intake version number the client has, or 0."""
        ...


class AssetRepository(Protocol):
    """Asset records."""

    async def add(self, asset: NewAsset, *, created_by: UUID) -> AssetRecord:
        """Store an asset record and return it. Raises `StorageKeyTakenError`."""
        ...

    async def list_for_client(self, client_id: UUID) -> list[AssetRecord]:
        """Return the client's asset records, oldest first."""
        ...


class BuildRepository(Protocol):
    """Builds and their results. Both are added, never changed."""

    async def add(self, build: NewBuild) -> Build:
        """Store a build request and return it."""
        ...

    async def finish(self, result: NewBuildResult) -> BuildResult:
        """Store how a build ended and return it.

        Raises:
            BuildNotFoundError: There is no such build.
            BuildAlreadyFinishedError: The build already has a result.
        """
        ...

    async def get(self, build_id: UUID) -> BuildRecord | None:
        """Return the build with its result, if it has one yet, or None."""
        ...

    async def unfinished(self) -> list[Build]:
        """Return every build with no result yet, oldest first."""
        ...

    async def latest_succeeded(self, *, per_site_and_mode: int) -> frozenset[UUID]:
        """Return the ids of each site's newest succeeded builds, up to this many per mode."""
        ...

    async def succeeded_since(self, since: datetime) -> frozenset[UUID]:
        """Return the ids of the builds that succeeded at or after `since`."""
        ...

    async def newest_to_publish(self, site_id: UUID, version_id: UUID) -> BuildRecord | None:
        """Return the version's newest succeeded build in publish mode, or None.

        A preview build is never returned: it may hold placeholders.
        """
        ...


class PublishRepository(Protocol):
    """Publishes, their results and settlements, and hosting sites. Added, never changed."""

    async def add(self, publish: NewPublish) -> Publish:
        """Store a publish or a rollback and return it."""
        ...

    async def finish(self, result: NewPublishResult) -> PublishResult:
        """Store how a publish ended and return it.

        Raises:
            PublishRecordNotFoundError: There is no such publish.
            PublishAlreadyFinishedError: The publish already has a result.
        """
        ...

    async def settle(self, settlement: NewPublishSettlement) -> PublishSettlement:
        """Store how an `unknown` publish was settled and return it.

        Raises:
            PublishAlreadySettledError: The publish is already settled.
            StoreError: The publish did not end `unknown`.
        """
        ...

    async def get(self, site_id: UUID, publish_id: UUID) -> PublishRecord | None:
        """Return the site's publish, or None, also when it belongs to another site."""
        ...

    async def newest(self, site_id: UUID) -> PublishRecord | None:
        """Return the site's newest publish, however it ended, or None."""
        ...

    async def unsettled_for_client(self, client_id: UUID) -> PublishRecord | None:
        """Return a publish of any of the client's sites that is not settled, or None."""
        ...

    async def pending(self) -> list[Publish]:
        """Return every publish with no result yet, oldest first."""
        ...

    async def list_for_site(
        self, site_id: UUID, *, limit: int, before: UUID | None = None
    ) -> ResultPage[PublishRecord]:
        """Return the site's publishes, newest first.

        Args:
            site_id: The site.
            limit: The most publishes to return.
            before: Return only publishes older than this one.

        Raises:
            CursorError: `before` names no publish of this site's.
        """
        ...

    async def published_builds(self) -> frozenset[UUID]:
        """Return every build with a publish that has not been proven to have failed."""
        ...

    async def hosting(self, client_id: UUID, target: str) -> HostingRecord | None:
        """Return the client's hosting site on a target, or None."""
        ...

    async def add_hosting(self, hosting: NewHostingRecord) -> HostingRecord:
        """Store a client's hosting site and return it."""
        ...

    async def hosting_claim(self, client_id: UUID, target: str) -> HostingClaim | None:
        """Say whether something may be creating the client's hosting site on a target.

        Looks at every publish **and preview** of the client's that chose a
        hosting site's name and isn't proven to have failed. Meaningful only
        while the client has no hosting site on the target, and only with the
        client's row locked.

        Returns:
            `pending` if one of them has no result yet; otherwise `unclear` if
            there is any; otherwise None: a hosting site may be created.
        """
        ...


class PreviewRepository(Protocol):
    """Previews, their results, settlements and removals. Added, never changed."""

    async def add(self, preview: NewPreview) -> Preview:
        """Store a preview and return it."""
        ...

    async def finish(self, result: NewPreviewResult) -> PreviewResult:
        """Store how a preview ended and return it.

        Raises:
            PreviewNotFoundError: There is no such preview.
            PreviewAlreadyFinishedError: The preview already has a result.
        """
        ...

    async def settle(self, settlement: NewPreviewSettlement) -> PreviewSettlement:
        """Store what the host proved about an `unknown` preview and return it.

        Raises:
            PreviewAlreadySettledError: The preview is already settled.
            StoreError: The preview did not end `unknown`.
        """
        ...

    async def get(self, site_id: UUID, preview_id: UUID) -> PreviewRecord | None:
        """Return the site's preview, or None, also when it belongs to another site."""
        ...

    async def pending(self) -> list[Preview]:
        """Return every preview with no result yet, oldest first."""
        ...

    async def pending_for_client(self, client_id: UUID) -> PreviewRecord | None:
        """Return a preview of any of the client's sites with no result yet, or None."""
        ...

    async def count_unknown(self, client_id: UUID) -> int:
        """Count the client's previews that are `unknown`, not settled and not removed."""
        ...

    async def list_for_site(
        self, site_id: UUID, *, limit: int, before: UUID | None = None
    ) -> ResultPage[PreviewRecord]:
        """Return the site's previews, newest first.

        Args:
            site_id: The site.
            limit: The most previews to return.
            before: Return only previews older than this one.

        Raises:
            CursorError: `before` names no preview of this site's.
        """
        ...

    async def add_removal(self, removal: NewPreviewRemoval) -> PreviewRemoval:
        """Store a request to take a preview down and return it."""
        ...

    async def finish_removal(self, result: NewPreviewRemovalResult) -> PreviewRemovalResult:
        """Store how taking a preview down ended and return it.

        Raises:
            PreviewRemovalAlreadyFinishedError: The removal already has a result.
        """
        ...

    async def pending_removals(self) -> list[PreviewRemoval]:
        """Return every removal with no result yet, oldest first."""
        ...

    async def was_published(self, target: str, deploy_id: str) -> bool:
        """Say whether any publish on a target recorded this deploy as its own."""
        ...


class ActivityLog(Protocol):
    """The activity log. Entries are added, never changed."""

    async def record(self, entry: NewActivity) -> ActivityEntry:
        """Store an entry and return it."""
        ...

    async def list_for_client(
        self, client_id: UUID, *, limit: int, before: UUID | None = None
    ) -> ResultPage[ActivityEntry]:
        """Return the client's entries, newest first.

        Args:
            client_id: The client.
            limit: The most entries to return.
            before: Return only entries older than this one.

        Raises:
            CursorError: `before` names no entry of this client's.
        """
        ...


class Transaction(Protocol):
    """The repositories, all acting inside one database transaction."""

    @property
    def clients(self) -> ClientRepository:
        """Clients."""
        ...

    @property
    def sites(self) -> SiteRepository:
        """Sites."""
        ...

    @property
    def versions(self) -> SiteVersionRepository:
        """Saved site file versions."""
        ...

    @property
    def intakes(self) -> IntakeVersionRepository:
        """Saved intake versions."""
        ...

    @property
    def assets(self) -> AssetRepository:
        """Asset records."""
        ...

    @property
    def builds(self) -> BuildRepository:
        """Builds and their results."""
        ...

    @property
    def publishes(self) -> PublishRepository:
        """Publishes and the clients' hosting sites."""
        ...

    @property
    def previews(self) -> PreviewRepository:
        """Preview links."""
        ...

    @property
    def activity(self) -> ActivityLog:
        """The activity log."""
        ...

    @property
    def team(self) -> TeamRoster:
        """The team list."""
        ...


class Store(Protocol):
    """Where records are kept."""

    def transaction(self) -> AbstractAsyncContextManager[Transaction]:
        """Open a transaction. It commits when the block ends and rolls back if it raises.

        Raises:
            StoreUnavailableError: The database can't be reached.
        """
        ...
