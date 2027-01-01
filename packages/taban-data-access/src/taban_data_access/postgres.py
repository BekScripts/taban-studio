"""The PostgreSQL implementations of the store and the team directory.

`create_database_engine` builds the one engine a process uses. `PostgresStore`
opens transactions; the repositories in a `PostgresTransaction` all act inside
one. `PostgresTeamDirectory` answers `role_of` with a fresh query every time.

Driver errors never leave this module as they are. Their messages can quote
row values (PostgreSQL's "Failing row contains (…)"), so each is replaced, with
its context dropped, by a domain error that carries only ids, SQLSTATE codes
and constraint names.
"""

from __future__ import annotations

from contextlib import asynccontextmanager, contextmanager
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Final

from sqlalchemy import URL, Select, Table, and_, case, false, func, or_, select, true, tuple_
from sqlalchemy import exc as sa_exc
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine, create_async_engine

from taban_data_access.schema import (
    activity,
    assets,
    build_results,
    builds,
    clients,
    hosting_sites,
    intake_versions,
    preview_removal_results,
    preview_removals,
    preview_results,
    preview_settlements,
    previews,
    publish_results,
    publish_settlements,
    publishes,
    site_versions,
    sites,
    team_members,
)
from taban_domain import (
    ActivityEntry,
    AssetRecord,
    Build,
    BuildAlreadyFinishedError,
    BuildNotFoundError,
    BuildRecord,
    BuildResult,
    Client,
    ClientNotFoundError,
    ClientStatus,
    CursorError,
    HostingClaim,
    HostingRecord,
    Lock,
    NewActivity,
    NewAsset,
    NewBuild,
    NewBuildResult,
    NewClient,
    NewHostingRecord,
    NewPreview,
    NewPreviewRemoval,
    NewPreviewRemovalResult,
    NewPreviewResult,
    NewPreviewSettlement,
    NewPublish,
    NewPublishResult,
    NewPublishSettlement,
    Preview,
    PreviewAlreadyFinishedError,
    PreviewAlreadySettledError,
    PreviewNotFoundError,
    PreviewRecord,
    PreviewRemoval,
    PreviewRemovalAlreadyFinishedError,
    PreviewRemovalRecord,
    PreviewRemovalResult,
    PreviewResult,
    PreviewSettlement,
    Publish,
    PublishAlreadyFinishedError,
    PublishAlreadySettledError,
    PublishRecord,
    PublishRecordNotFoundError,
    PublishResult,
    PublishSettlement,
    ResultPage,
    Site,
    SiteNotFoundError,
    SiteVersionSummary,
    StorageKeyTakenError,
    StoredIntakeVersion,
    StoredSiteVersion,
    StoreError,
    StoreUnavailableError,
    TeamMembership,
    TeamRole,
)

if TYPE_CHECKING:
    from collections.abc import AsyncIterator, Callable, Collection, Iterator, Mapping
    from datetime import datetime
    from uuid import UUID

    from pydantic import BaseModel, JsonValue
    from sqlalchemy.engine import RowMapping


@dataclass(frozen=True)
class DatabaseConfig:
    """Where the database is and which role to connect as.

    Attributes:
        host: The server's address.
        port: The server's port.
        name: The database's name.
        user: The role to connect as.
        password: The role's password. Never printed: it is left out of repr.
    """

    host: str
    port: int
    name: str
    user: str
    password: str = field(repr=False)


CONNECT_TIMEOUT_SECONDS: Final = 5
STATEMENT_TIMEOUT: Final = "10s"
LOCK_TIMEOUT: Final = "5s"


def create_database_engine(config: DatabaseConfig) -> AsyncEngine:
    """Build the engine a process uses for every connection.

    The URL is built as an object, whose repr masks the password, and is never
    turned into a string. `hide_parameters` keeps bound values out of every
    error and log line SQLAlchemy writes.

    Args:
        config: Where to connect, and as whom.

    Returns:
        An engine. It connects lazily, on first use.
    """
    url = URL.create(
        "postgresql+psycopg",
        username=config.user,
        password=config.password,
        host=config.host,
        port=config.port,
        database=config.name,
    )
    return create_async_engine(
        url,
        hide_parameters=True,
        pool_pre_ping=True,
        pool_size=5,
        max_overflow=5,
        connect_args={
            "connect_timeout": CONNECT_TIMEOUT_SECONDS,
            "options": (
                f"-c TimeZone=UTC -c statement_timeout={STATEMENT_TIMEOUT} "
                f"-c lock_timeout={LOCK_TIMEOUT}"
            ),
        },
    )


_KNOWN_CONSTRAINTS: Final[dict[str, Callable[[], StoreError]]] = {
    "uq_assets_storage_key": lambda: StorageKeyTakenError("that storage key is taken"),
    "fk_build_results_build_id": lambda: BuildNotFoundError("there is no such build"),
    "pk_build_results": lambda: BuildAlreadyFinishedError("the build already has a result"),
    "fk_publish_results_publish_id": lambda: PublishRecordNotFoundError("there is no such publish"),
    "pk_publish_results": lambda: PublishAlreadyFinishedError("the publish already has a result"),
    "pk_publish_settlements": lambda: PublishAlreadySettledError("the publish is already settled"),
    "fk_preview_results_preview_id": lambda: PreviewNotFoundError("there is no such preview"),
    "pk_preview_results": lambda: PreviewAlreadyFinishedError("the preview already has a result"),
    "pk_preview_settlements": lambda: PreviewAlreadySettledError("the preview is already settled"),
    "pk_preview_removal_results": lambda: PreviewRemovalAlreadyFinishedError(
        "the removal already has a result"
    ),
}


def translate(error: sa_exc.SQLAlchemyError) -> StoreError:
    """Turn a driver error into a domain error that quotes no stored value.

    Args:
        error: What SQLAlchemy raised.

    Returns:
        `StoreUnavailableError` when the database can't be reached or timed
        out; the matching domain error for a known constraint; otherwise a
        `StoreError` naming only the SQLSTATE and the constraint.
    """
    if isinstance(error, sa_exc.OperationalError | sa_exc.InterfaceError | sa_exc.TimeoutError):
        return StoreUnavailableError("the database can't be reached or timed out")
    original = getattr(error, "orig", None)
    sqlstate = getattr(original, "sqlstate", None)
    diag = getattr(original, "diag", None)
    constraint = getattr(diag, "constraint_name", None)
    if constraint in _KNOWN_CONSTRAINTS:
        return _KNOWN_CONSTRAINTS[constraint]()
    return StoreError(f"the database refused the statement (SQLSTATE {sqlstate}, {constraint=})")


@contextmanager
def translated() -> Iterator[None]:
    """Translate any driver error raised inside the block; see `translate`."""
    try:
        yield
    except sa_exc.SQLAlchemyError as error:
        raise translate(error) from None


def _client(row: RowMapping) -> Client:
    return Client.model_validate(dict(row))


def _site(row: RowMapping) -> Site:
    return Site.model_validate(dict(row))


def _locked(query: Select[tuple[object, ...]], lock: Lock | None) -> Select[tuple[object, ...]]:
    if lock is None:
        return query
    return query.with_for_update(read=lock == "share")


class PostgresClients:
    """Clients, inside one transaction."""

    def __init__(self, connection: AsyncConnection) -> None:
        self._connection = connection

    async def add(self, client: NewClient) -> Client:
        """Store a new client and return it."""
        result = await self._connection.execute(
            clients.insert().values(**client.model_dump()).returning(*clients.c)
        )
        return _client(result.mappings().one())

    async def get(self, client_id: UUID, *, lock: Lock | None = None) -> Client | None:
        """Return the client, or None."""
        query = _locked(select(*clients.c).where(clients.c.id == client_id), lock)
        row = (await self._connection.execute(query)).mappings().first()
        return None if row is None else _client(row)

    async def list_by_status(self, statuses: Collection[ClientStatus]) -> list[Client]:
        """Return every client with one of these statuses, newest first."""
        query = (
            select(*clients.c)
            .where(clients.c.status.in_(list(statuses)))
            .order_by(clients.c.created_at.desc(), clients.c.id.desc())
        )
        return [_client(row) for row in (await self._connection.execute(query)).mappings()]

    async def set_status(self, client_id: UUID, status: ClientStatus) -> Client:
        """Change the client's status and return it."""
        result = await self._connection.execute(
            clients.update()
            .where(clients.c.id == client_id)
            .values(status=status, updated_at=func.now())
            .returning(*clients.c)
        )
        row = result.mappings().first()
        if row is None:
            raise ClientNotFoundError(f"no client {client_id}")
        return _client(row)

    async def set_current_intake(self, client_id: UUID, version_id: UUID) -> Client:
        """Point the client at one of its intake versions and return it."""
        result = await self._connection.execute(
            clients.update()
            .where(clients.c.id == client_id)
            .values(current_intake_version_id=version_id, updated_at=func.now())
            .returning(*clients.c)
        )
        row = result.mappings().first()
        if row is None:
            raise ClientNotFoundError(f"no client {client_id}")
        return _client(row)


class PostgresSites:
    """Sites, inside one transaction."""

    def __init__(self, connection: AsyncConnection) -> None:
        self._connection = connection

    async def add(self, client_id: UUID, name: str) -> Site:
        """Store a new site with no version yet, and return it."""
        result = await self._connection.execute(
            sites.insert().values(client_id=client_id, name=name).returning(*sites.c)
        )
        return _site(result.mappings().one())

    async def get(self, site_id: UUID, *, lock: Lock | None = None) -> Site | None:
        """Return the site, or None."""
        query = _locked(select(*sites.c).where(sites.c.id == site_id), lock)
        row = (await self._connection.execute(query)).mappings().first()
        return None if row is None else _site(row)

    async def list_for_client(self, client_id: UUID) -> list[Site]:
        """Return the client's sites, oldest first."""
        query = (
            select(*sites.c)
            .where(sites.c.client_id == client_id)
            .order_by(sites.c.created_at, sites.c.id)
        )
        return [_site(row) for row in (await self._connection.execute(query)).mappings()]

    async def set_current_version(self, site_id: UUID, version_id: UUID) -> Site:
        """Point the site at one of its versions and return it."""
        result = await self._connection.execute(
            sites.update()
            .where(sites.c.id == site_id)
            .values(current_version_id=version_id, updated_at=func.now())
            .returning(*sites.c)
        )
        row = result.mappings().first()
        if row is None:
            raise SiteNotFoundError(f"no site {site_id}")
        return _site(row)


_SUMMARY_COLUMNS: Final = [c for c in site_versions.c if c.name != "site_file"]


class PostgresSiteVersions:
    """Saved site file versions, inside one transaction. Added, never changed."""

    def __init__(self, connection: AsyncConnection) -> None:
        self._connection = connection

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
        result = await self._connection.execute(
            site_versions.insert()
            .values(
                site_id=site_id,
                number=number,
                site_file=dict(site_file),
                schema_version=schema_version,
                note=note,
                saved_by=saved_by,
            )
            .returning(*site_versions.c)
        )
        return StoredSiteVersion.model_validate(dict(result.mappings().one()))

    async def get(self, site_id: UUID, version_id: UUID) -> StoredSiteVersion | None:
        """Return the site's version, or None, also when it belongs to another site."""
        query = select(*site_versions.c).where(
            site_versions.c.site_id == site_id, site_versions.c.id == version_id
        )
        row = (await self._connection.execute(query)).mappings().first()
        return None if row is None else StoredSiteVersion.model_validate(dict(row))

    async def latest_number(self, site_id: UUID) -> int:
        """Return the highest version number the site has, or 0."""
        query = select(func.coalesce(func.max(site_versions.c.number), 0)).where(
            site_versions.c.site_id == site_id
        )
        return int((await self._connection.execute(query)).scalar_one())

    async def list_for_site(
        self, site_id: UUID, *, limit: int, before: int | None = None
    ) -> ResultPage[SiteVersionSummary]:
        """Return the site's versions, newest first, numbered below `before` if given."""
        query = select(*_SUMMARY_COLUMNS).where(site_versions.c.site_id == site_id)
        if before is not None:
            query = query.where(site_versions.c.number < before)
        query = query.order_by(site_versions.c.number.desc()).limit(limit + 1)
        rows = list((await self._connection.execute(query)).mappings())
        items = [SiteVersionSummary.model_validate(dict(row)) for row in rows[:limit]]
        return ResultPage(items=items, has_more=len(rows) > limit)


class PostgresIntakeVersions:
    """Saved intake versions, inside one transaction. Added, never changed."""

    def __init__(self, connection: AsyncConnection) -> None:
        self._connection = connection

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
        result = await self._connection.execute(
            intake_versions.insert()
            .values(
                client_id=client_id,
                number=number,
                intake=dict(intake),
                format_version=format_version,
                saved_by=saved_by,
            )
            .returning(*intake_versions.c)
        )
        return StoredIntakeVersion.model_validate(dict(result.mappings().one()))

    async def get(self, client_id: UUID, version_id: UUID) -> StoredIntakeVersion | None:
        """Return the client's version, or None, also when it belongs to another client."""
        query = select(*intake_versions.c).where(
            intake_versions.c.client_id == client_id, intake_versions.c.id == version_id
        )
        row = (await self._connection.execute(query)).mappings().first()
        return None if row is None else StoredIntakeVersion.model_validate(dict(row))

    async def latest_number(self, client_id: UUID) -> int:
        """Return the highest intake version number the client has, or 0."""
        query = select(func.coalesce(func.max(intake_versions.c.number), 0)).where(
            intake_versions.c.client_id == client_id
        )
        return int((await self._connection.execute(query)).scalar_one())


class PostgresAssets:
    """Asset records, inside one transaction."""

    def __init__(self, connection: AsyncConnection) -> None:
        self._connection = connection

    async def add(self, asset: NewAsset, *, created_by: UUID) -> AssetRecord:
        """Store an asset record and return it."""
        result = await self._connection.execute(
            assets.insert().values(**asset.model_dump(), created_by=created_by).returning(*assets.c)
        )
        return AssetRecord.model_validate(dict(result.mappings().one()))

    async def list_for_client(self, client_id: UUID) -> list[AssetRecord]:
        """Return the client's asset records, oldest first."""
        query = (
            select(*assets.c)
            .where(assets.c.client_id == client_id)
            .order_by(assets.c.created_at, assets.c.id)
        )
        rows = (await self._connection.execute(query)).mappings()
        return [AssetRecord.model_validate(dict(row)) for row in rows]


class PostgresActivity:
    """The activity log, inside one transaction. Added to, never changed."""

    def __init__(self, connection: AsyncConnection) -> None:
        self._connection = connection

    async def record(self, entry: NewActivity) -> ActivityEntry:
        """Store an entry and return it."""
        result = await self._connection.execute(
            activity.insert().values(**entry.model_dump()).returning(*activity.c)
        )
        return ActivityEntry.model_validate(dict(result.mappings().one()))

    async def list_for_client(
        self, client_id: UUID, *, limit: int, before: UUID | None = None
    ) -> ResultPage[ActivityEntry]:
        """Return the client's entries, newest first, older than `before` if given.

        Raises:
            CursorError: `before` names no entry of this client's, so another
                client's entries can never be reached through it.
        """
        query = select(*activity.c).where(activity.c.client_id == client_id)
        if before is not None:
            anchor = (
                await self._connection.execute(
                    select(activity.c.occurred_at, activity.c.id).where(
                        activity.c.id == before, activity.c.client_id == client_id
                    )
                )
            ).first()
            if anchor is None:
                raise CursorError("before names no activity entry of this client")
            query = query.where(
                tuple_(activity.c.occurred_at, activity.c.id) < tuple_(anchor[0], anchor[1])
            )
        query = query.order_by(activity.c.occurred_at.desc(), activity.c.id.desc()).limit(limit + 1)
        rows = list((await self._connection.execute(query)).mappings())
        items = [ActivityEntry.model_validate(dict(row)) for row in rows[:limit]]
        return ResultPage(items=items, has_more=len(rows) > limit)


def _build_result(row: RowMapping) -> BuildResult:
    data = dict(row)
    output_hash = data.pop("output_hash")
    file_count = data.pop("file_count")
    output_bytes = data.pop("output_bytes")
    data["output"] = (
        None
        if output_hash is None
        else {"hash": output_hash, "file_count": file_count, "bytes": output_bytes}
    )
    return BuildResult.model_validate(data)


class PostgresBuilds:
    """Builds and their results, inside one transaction. Added to, never changed."""

    def __init__(self, connection: AsyncConnection) -> None:
        self._connection = connection

    async def add(self, build: NewBuild) -> Build:
        """Store a build request and return it."""
        result = await self._connection.execute(
            builds.insert().values(**build.model_dump()).returning(*builds.c)
        )
        return Build.model_validate(dict(result.mappings().one()))

    async def finish(self, result: NewBuildResult) -> BuildResult:
        """Store how a build ended and return it.

        Raises:
            BuildNotFoundError: There is no such build (once the transaction
                is translated).
            BuildAlreadyFinishedError: The build already has a result.
        """
        output = result.output
        row = await self._connection.execute(
            build_results.insert()
            .values(
                build_id=result.build_id,
                outcome=result.outcome,
                failure=result.failure,
                reasons=[reason.model_dump(exclude_none=True) for reason in result.reasons],
                log=result.log,
                exit_code=result.exit_code,
                started_at=result.started_at,
                output_hash=None if output is None else output.hash,
                file_count=None if output is None else output.file_count,
                output_bytes=None if output is None else output.bytes,
            )
            .returning(*build_results.c)
        )
        return _build_result(row.mappings().one())

    async def get(self, build_id: UUID) -> BuildRecord | None:
        """Return the build with its result, if it has one yet, or None."""
        build = (
            (await self._connection.execute(select(*builds.c).where(builds.c.id == build_id)))
            .mappings()
            .first()
        )
        if build is None:
            return None
        result = (
            (
                await self._connection.execute(
                    select(*build_results.c).where(build_results.c.build_id == build_id)
                )
            )
            .mappings()
            .first()
        )
        return BuildRecord(
            build=Build.model_validate(dict(build)),
            result=None if result is None else _build_result(result),
        )

    async def unfinished(self) -> list[Build]:
        """Return every build with no result yet, oldest first."""
        finished = select(build_results.c.build_id).where(build_results.c.build_id == builds.c.id)
        query = (
            select(*builds.c).where(~finished.exists()).order_by(builds.c.requested_at, builds.c.id)
        )
        rows = (await self._connection.execute(query)).mappings()
        return [Build.model_validate(dict(row)) for row in rows]

    async def latest_succeeded(self, *, per_site_and_mode: int) -> frozenset[UUID]:
        """Return the ids of each site's newest succeeded builds, up to this many per mode."""
        rank = (
            func.row_number()
            .over(
                partition_by=(builds.c.site_id, builds.c.mode),
                order_by=(build_results.c.finished_at.desc(), builds.c.id.desc()),
            )
            .label("rank")
        )
        ranked = (
            select(builds.c.id, rank)
            .join(build_results, build_results.c.build_id == builds.c.id)
            .where(build_results.c.outcome == "succeeded")
            .subquery()
        )
        query = select(ranked.c.id).where(ranked.c.rank <= per_site_and_mode)
        return frozenset((await self._connection.execute(query)).scalars())

    async def succeeded_since(self, since: datetime) -> frozenset[UUID]:
        """Return the ids of the builds that succeeded at or after `since`."""
        query = select(build_results.c.build_id).where(
            build_results.c.outcome == "succeeded", build_results.c.finished_at >= since
        )
        return frozenset((await self._connection.execute(query)).scalars())

    async def newest_to_publish(self, site_id: UUID, version_id: UUID) -> BuildRecord | None:
        """Return the version's newest succeeded build in publish mode, or None."""
        query = (
            select(builds.c.id)
            .join(build_results, build_results.c.build_id == builds.c.id)
            .where(
                builds.c.site_id == site_id,
                builds.c.version_id == version_id,
                builds.c.mode == "publish",
                build_results.c.outcome == "succeeded",
            )
            .order_by(build_results.c.finished_at.desc(), builds.c.id.desc())
            .limit(1)
        )
        found = (await self._connection.execute(query)).scalar_one_or_none()
        return None if found is None else await self.get(found)


_PUBLISH_PARTS: Final = (("result", publish_results), ("settlement", publish_settlements))
_PUBLISH_RECORDS: Final = (
    select(
        *(column.label(f"publish_{column.name}") for column in publishes.c),
        *(
            column.label(f"{part}_{column.name}")
            for part, table in _PUBLISH_PARTS
            for column in table.c
        ),
    )
    .select_from(publishes)
    .outerjoin(publish_results, publish_results.c.publish_id == publishes.c.id)
    .outerjoin(publish_settlements, publish_settlements.c.publish_id == publishes.c.id)
)
_NEWEST_FIRST: Final = (publishes.c.requested_at.desc(), publishes.c.id.desc())


def _settlement(row: dict[str, object]) -> PublishSettlement:
    # Only for the database's own key: it is always 'unknown'.
    row.pop("result_state")
    return PublishSettlement.model_validate(row)


def _publish_record(row: RowMapping) -> PublishRecord:
    def part(name: str, table: Table) -> dict[str, object]:
        return {column.name: row[f"{name}_{column.name}"] for column in table.c}

    result = part("result", publish_results)
    settlement = part("settlement", publish_settlements)
    return PublishRecord(
        publish=Publish.model_validate(part("publish", publishes)),
        result=None if result["publish_id"] is None else PublishResult.model_validate(result),
        settlement=None if settlement["publish_id"] is None else _settlement(settlement),
    )


class PostgresPublishes:
    """Publishes and hosting sites, inside one transaction. Added to, never changed."""

    def __init__(self, connection: AsyncConnection) -> None:
        self._connection = connection

    async def _first(self, query: Select[tuple[object, ...]]) -> PublishRecord | None:
        row = (await self._connection.execute(query.limit(1))).mappings().first()
        return None if row is None else _publish_record(row)

    async def add(self, publish: NewPublish) -> Publish:
        """Store a publish or a rollback and return it."""
        result = await self._connection.execute(
            publishes.insert().values(**publish.model_dump()).returning(*publishes.c)
        )
        return Publish.model_validate(dict(result.mappings().one()))

    async def finish(self, result: NewPublishResult) -> PublishResult:
        """Store how a publish ended and return it.

        Raises:
            PublishRecordNotFoundError: There is no such publish (once the
                transaction is translated).
            PublishAlreadyFinishedError: The publish already has a result.
        """
        row = await self._connection.execute(
            publish_results.insert().values(**result.model_dump()).returning(*publish_results.c)
        )
        return PublishResult.model_validate(dict(row.mappings().one()))

    async def settle(self, settlement: NewPublishSettlement) -> PublishSettlement:
        """Store how an `unknown` publish was settled and return it.

        Raises:
            PublishAlreadySettledError: The publish is already settled (once
                the transaction is translated).
        """
        row = await self._connection.execute(
            publish_settlements.insert()
            .values(**settlement.model_dump())
            .returning(*publish_settlements.c)
        )
        return _settlement(dict(row.mappings().one()))

    async def get(self, site_id: UUID, publish_id: UUID) -> PublishRecord | None:
        """Return the site's publish, or None, also when it belongs to another site."""
        return await self._first(
            _PUBLISH_RECORDS.where(publishes.c.site_id == site_id, publishes.c.id == publish_id)
        )

    async def newest(self, site_id: UUID) -> PublishRecord | None:
        """Return the site's newest publish, however it ended, or None."""
        return await self._first(
            _PUBLISH_RECORDS.where(publishes.c.site_id == site_id).order_by(*_NEWEST_FIRST)
        )

    async def unsettled_for_client(self, client_id: UUID) -> PublishRecord | None:
        """Return a publish of any of the client's sites that is not settled, or None."""
        return await self._first(
            _PUBLISH_RECORDS.join(sites, sites.c.id == publishes.c.site_id)
            .where(
                sites.c.client_id == client_id,
                or_(
                    publish_results.c.publish_id.is_(None),
                    and_(
                        publish_results.c.state == "unknown",
                        publish_settlements.c.publish_id.is_(None),
                    ),
                ),
            )
            .order_by(*_NEWEST_FIRST)
        )

    async def pending(self) -> list[Publish]:
        """Return every publish with no result yet, oldest first."""
        ended = select(publish_results.c.publish_id).where(
            publish_results.c.publish_id == publishes.c.id
        )
        query = (
            select(*publishes.c)
            .where(~ended.exists())
            .order_by(publishes.c.requested_at, publishes.c.id)
        )
        rows = (await self._connection.execute(query)).mappings()
        return [Publish.model_validate(dict(row)) for row in rows]

    async def list_for_site(
        self, site_id: UUID, *, limit: int, before: UUID | None = None
    ) -> ResultPage[PublishRecord]:
        """Return the site's publishes, newest first, older than `before` if given.

        Raises:
            CursorError: `before` names no publish of this site's, so another
                site's publishes can never be reached through it.
        """
        query = _PUBLISH_RECORDS.where(publishes.c.site_id == site_id)
        if before is not None:
            anchor = (
                await self._connection.execute(
                    select(publishes.c.requested_at, publishes.c.id).where(
                        publishes.c.id == before, publishes.c.site_id == site_id
                    )
                )
            ).first()
            if anchor is None:
                raise CursorError("before names no publish of this site")
            query = query.where(
                tuple_(publishes.c.requested_at, publishes.c.id) < tuple_(anchor[0], anchor[1])
            )
        query = query.order_by(*_NEWEST_FIRST).limit(limit + 1)
        rows = list((await self._connection.execute(query)).mappings())
        return ResultPage(
            items=[_publish_record(row) for row in rows[:limit]], has_more=len(rows) > limit
        )

    async def published_builds(self) -> frozenset[UUID]:
        """Return every build with a publish that has not been proven to have failed."""
        failed = or_(publish_results.c.state == "failed", publish_settlements.c.outcome == "failed")
        query = (
            select(publishes.c.build_id)
            .outerjoin(publish_results, publish_results.c.publish_id == publishes.c.id)
            .outerjoin(publish_settlements, publish_settlements.c.publish_id == publishes.c.id)
            .where(~func.coalesce(failed, false()))
        )
        return frozenset((await self._connection.execute(query)).scalars())

    async def hosting(self, client_id: UUID, target: str) -> HostingRecord | None:
        """Return the client's hosting site on a target, or None."""
        query = select(*hosting_sites.c).where(
            hosting_sites.c.client_id == client_id, hosting_sites.c.target == target
        )
        row = (await self._connection.execute(query)).mappings().first()
        return None if row is None else HostingRecord.model_validate(dict(row))

    async def add_hosting(self, hosting: NewHostingRecord) -> HostingRecord:
        """Store a client's hosting site and return it."""
        result = await self._connection.execute(
            hosting_sites.insert().values(**hosting.model_dump()).returning(*hosting_sites.c)
        )
        return HostingRecord.model_validate(dict(result.mappings().one()))

    async def hosting_claim(self, client_id: UUID, target: str) -> HostingClaim | None:
        """Say whether a publish or a preview may be creating the client's hosting site."""
        states: list[str | None] = []
        for asked, results, settlements, key in (
            (publishes, publish_results, publish_settlements, "publish_id"),
            (previews, preview_results, preview_settlements, "preview_id"),
        ):
            failed = or_(results.c.state == "failed", settlements.c.outcome == "failed")
            query = (
                select(results.c.state)
                .select_from(asked)
                .join(sites, sites.c.id == asked.c.site_id)
                .outerjoin(results, results.c[key] == asked.c.id)
                .outerjoin(settlements, settlements.c[key] == asked.c.id)
                .where(
                    sites.c.client_id == client_id,
                    asked.c.target == target,
                    asked.c.hosting_name.is_not(None),
                    ~func.coalesce(failed, false()),
                )
            )
            states.extend((await self._connection.execute(query)).scalars())
        if not states:
            return None
        return "pending" if None in states else "unclear"


_NEWEST_PREVIEW_FIRST: Final = (previews.c.requested_at.desc(), previews.c.id.desc())
# The removal that took the link down, if one did; otherwise the newest.
_SHOWN_REMOVAL: Final = (
    select(
        *(column.label(f"removal_{column.name}") for column in preview_removals.c),
        *(column.label(f"removed_{column.name}") for column in preview_removal_results.c),
    )
    .select_from(preview_removals)
    .outerjoin(
        preview_removal_results, preview_removal_results.c.removal_id == preview_removals.c.id
    )
    .where(preview_removals.c.preview_id == previews.c.id)
    .order_by(
        func.coalesce(preview_removal_results.c.state == "removed", false()).desc(),
        preview_removals.c.requested_at.desc(),
        preview_removals.c.id.desc(),
    )
    .limit(1)
    .lateral("shown_removal")
)
_PREVIEW_RECORDS: Final = (
    select(
        *(column.label(f"preview_{column.name}") for column in previews.c),
        *(column.label(f"result_{column.name}") for column in preview_results.c),
        *(column.label(f"settlement_{column.name}") for column in preview_settlements.c),
        *_SHOWN_REMOVAL.c,
    )
    .select_from(previews)
    .outerjoin(preview_results, preview_results.c.preview_id == previews.c.id)
    .outerjoin(preview_settlements, preview_settlements.c.preview_id == previews.c.id)
    .outerjoin(_SHOWN_REMOVAL, true())
)


def _preview_settlement(row: dict[str, object]) -> PreviewSettlement:
    # Only for the database's own key: it is always 'unknown'.
    row.pop("result_state")
    return PreviewSettlement.model_validate(row)


def _preview_record(row: RowMapping) -> PreviewRecord:
    def part(name: str, table: Table) -> dict[str, object]:
        return {column.name: row[f"{name}_{column.name}"] for column in table.c}

    result = part("result", preview_results)
    settlement = part("settlement", preview_settlements)
    removal = part("removal", preview_removals)
    removed = part("removed", preview_removal_results)
    return PreviewRecord(
        preview=Preview.model_validate(part("preview", previews)),
        result=None if result["preview_id"] is None else PreviewResult.model_validate(result),
        settlement=None if settlement["preview_id"] is None else _preview_settlement(settlement),
        removal=None
        if removal["id"] is None
        else PreviewRemovalRecord(
            removal=PreviewRemoval.model_validate(removal),
            result=None
            if removed["removal_id"] is None
            else PreviewRemovalResult.model_validate(removed),
        ),
    )


class PostgresPreviews:
    """Previews and their removals, inside one transaction. Added to, never changed."""

    def __init__(self, connection: AsyncConnection) -> None:
        self._connection = connection

    async def _first(self, query: Select[tuple[object, ...]]) -> PreviewRecord | None:
        row = (await self._connection.execute(query.limit(1))).mappings().first()
        return None if row is None else _preview_record(row)

    async def _added(self, table: Table, record: BaseModel) -> dict[str, object]:
        row = await self._connection.execute(
            table.insert().values(**record.model_dump()).returning(*table.c)
        )
        return dict(row.mappings().one())

    async def add(self, preview: NewPreview) -> Preview:
        """Store a preview and return it."""
        return Preview.model_validate(await self._added(previews, preview))

    async def finish(self, result: NewPreviewResult) -> PreviewResult:
        """Store how a preview ended and return it.

        Raises:
            PreviewNotFoundError: There is no such preview (once the
                transaction is translated).
            PreviewAlreadyFinishedError: The preview already has a result.
        """
        return PreviewResult.model_validate(await self._added(preview_results, result))

    async def settle(self, settlement: NewPreviewSettlement) -> PreviewSettlement:
        """Store what the host proved about an `unknown` preview and return it.

        Raises:
            PreviewAlreadySettledError: The preview is already settled (once
                the transaction is translated).
        """
        return _preview_settlement(await self._added(preview_settlements, settlement))

    async def get(self, site_id: UUID, preview_id: UUID) -> PreviewRecord | None:
        """Return the site's preview, or None, also when it belongs to another site."""
        return await self._first(
            _PREVIEW_RECORDS.where(previews.c.site_id == site_id, previews.c.id == preview_id)
        )

    async def pending(self) -> list[Preview]:
        """Return every preview with no result yet, oldest first."""
        query = (
            select(*previews.c)
            .outerjoin(preview_results, preview_results.c.preview_id == previews.c.id)
            .where(preview_results.c.preview_id.is_(None))
            .order_by(previews.c.requested_at, previews.c.id)
        )
        rows = (await self._connection.execute(query)).mappings()
        return [Preview.model_validate(dict(row)) for row in rows]

    async def pending_for_client(self, client_id: UUID) -> PreviewRecord | None:
        """Return a preview of any of the client's sites with no result yet, or None."""
        return await self._first(
            _PREVIEW_RECORDS.join(sites, sites.c.id == previews.c.site_id)
            .where(sites.c.client_id == client_id, preview_results.c.preview_id.is_(None))
            .order_by(*_NEWEST_PREVIEW_FIRST)
        )

    async def count_unknown(self, client_id: UUID) -> int:
        """Count the client's previews that are `unknown`, not settled and not removed."""
        taken_down = (
            select(preview_removals.c.id)
            .join(
                preview_removal_results,
                preview_removal_results.c.removal_id == preview_removals.c.id,
            )
            .where(
                preview_removals.c.preview_id == previews.c.id,
                preview_removal_results.c.state == "removed",
            )
        )
        query = (
            select(func.count())
            .select_from(previews)
            .join(sites, sites.c.id == previews.c.site_id)
            .join(preview_results, preview_results.c.preview_id == previews.c.id)
            .outerjoin(preview_settlements, preview_settlements.c.preview_id == previews.c.id)
            .where(
                sites.c.client_id == client_id,
                preview_results.c.state == "unknown",
                preview_settlements.c.preview_id.is_(None),
                ~taken_down.exists(),
            )
        )
        return (await self._connection.execute(query)).scalar_one()

    async def list_for_site(
        self, site_id: UUID, *, limit: int, before: UUID | None = None
    ) -> ResultPage[PreviewRecord]:
        """Return the site's previews, newest first, older than `before` if given.

        Raises:
            CursorError: `before` names no preview of this site's, so another
                site's previews can never be reached through it.
        """
        query = _PREVIEW_RECORDS.where(previews.c.site_id == site_id)
        if before is not None:
            anchor = (
                await self._connection.execute(
                    select(previews.c.requested_at, previews.c.id).where(
                        previews.c.id == before, previews.c.site_id == site_id
                    )
                )
            ).first()
            if anchor is None:
                raise CursorError("before names no preview of this site")
            query = query.where(
                tuple_(previews.c.requested_at, previews.c.id) < tuple_(anchor[0], anchor[1])
            )
        query = query.order_by(*_NEWEST_PREVIEW_FIRST).limit(limit + 1)
        rows = list((await self._connection.execute(query)).mappings())
        return ResultPage(
            items=[_preview_record(row) for row in rows[:limit]], has_more=len(rows) > limit
        )

    async def add_removal(self, removal: NewPreviewRemoval) -> PreviewRemoval:
        """Store a request to take a preview down and return it."""
        return PreviewRemoval.model_validate(await self._added(preview_removals, removal))

    async def finish_removal(self, result: NewPreviewRemovalResult) -> PreviewRemovalResult:
        """Store how taking a preview down ended and return it.

        Raises:
            PreviewRemovalAlreadyFinishedError: The removal already has a
                result (once the transaction is translated).
        """
        return PreviewRemovalResult.model_validate(
            await self._added(preview_removal_results, result)
        )

    async def pending_removals(self) -> list[PreviewRemoval]:
        """Return every removal with no result yet, oldest first."""
        query = (
            select(*preview_removals.c)
            .outerjoin(
                preview_removal_results,
                preview_removal_results.c.removal_id == preview_removals.c.id,
            )
            .where(preview_removal_results.c.removal_id.is_(None))
            .order_by(preview_removals.c.requested_at, preview_removals.c.id)
        )
        rows = (await self._connection.execute(query)).mappings()
        return [PreviewRemoval.model_validate(dict(row)) for row in rows]

    async def was_published(self, target: str, deploy_id: str) -> bool:
        """Say whether any publish on a target recorded this deploy as its own."""
        query = (
            select(publish_results.c.publish_id)
            .join(publishes, publishes.c.id == publish_results.c.publish_id)
            .where(publishes.c.target == target, publish_results.c.deploy_id == deploy_id)
            .limit(1)
        )
        return (await self._connection.execute(query)).first() is not None


_ROLE: Final = select(team_members.c.role)


async def _role_of(connection: AsyncConnection, user_id: UUID) -> TeamRole | None:
    query = _ROLE.where(team_members.c.user_id == user_id, team_members.c.removed_at.is_(None))
    role = (await connection.execute(query)).scalar_one_or_none()
    if role not in (None, "admin", "member"):
        raise StoreError("a team member's role is not one the API knows")
    return role


class PostgresTeam:
    """The team list, inside one transaction."""

    def __init__(self, connection: AsyncConnection) -> None:
        self._connection = connection

    async def role_of(self, user_id: UUID) -> TeamRole | None:
        """Return the user's role, or None if they are not on the team."""
        return await _role_of(self._connection, user_id)

    async def get(self, user_id: UUID) -> TeamMembership | None:
        """Return the user's row, on the team or removed, or None."""
        query = select(*team_members.c).where(team_members.c.user_id == user_id)
        row = (await self._connection.execute(query)).mappings().first()
        return None if row is None else TeamMembership.model_validate(dict(row))

    async def add(self, user_id: UUID, email: str, role: TeamRole) -> TeamMembership:
        """Put the user on the team with this email and role, and return their row."""
        statement = insert(team_members).values(user_id=user_id, email=email, role=role)
        statement = statement.on_conflict_do_update(
            index_elements=[team_members.c.user_id],
            set_={
                "email": statement.excluded.email,
                "role": statement.excluded.role,
                # Coming back counts from now; staying on keeps the old date.
                "added_at": case(
                    (team_members.c.removed_at.is_(None), team_members.c.added_at),
                    else_=func.now(),
                ),
                "removed_at": None,
            },
        )
        result = await self._connection.execute(statement.returning(*team_members.c))
        return TeamMembership.model_validate(dict(result.mappings().one()))

    async def remove(self, user_id: UUID) -> TeamMembership | None:
        """Take the user off the team; return their row, or None if they were not on it."""
        result = await self._connection.execute(
            team_members.update()
            .where(team_members.c.user_id == user_id, team_members.c.removed_at.is_(None))
            .values(removed_at=func.now())
            .returning(*team_members.c)
        )
        row = result.mappings().first()
        return None if row is None else TeamMembership.model_validate(dict(row))

    async def members(self) -> list[TeamMembership]:
        """Return everyone on the team now, oldest first."""
        query = (
            select(*team_members.c)
            .where(team_members.c.removed_at.is_(None))
            .order_by(team_members.c.added_at, team_members.c.user_id)
        )
        rows = (await self._connection.execute(query)).mappings()
        return [TeamMembership.model_validate(dict(row)) for row in rows]


class PostgresTransaction:
    """The repositories, all acting on one connection inside one transaction."""

    def __init__(self, connection: AsyncConnection) -> None:
        self._clients = PostgresClients(connection)
        self._sites = PostgresSites(connection)
        self._versions = PostgresSiteVersions(connection)
        self._intakes = PostgresIntakeVersions(connection)
        self._assets = PostgresAssets(connection)
        self._builds = PostgresBuilds(connection)
        self._publishes = PostgresPublishes(connection)
        self._previews = PostgresPreviews(connection)
        self._activity = PostgresActivity(connection)
        self._team = PostgresTeam(connection)

    @property
    def clients(self) -> PostgresClients:
        """Clients."""
        return self._clients

    @property
    def sites(self) -> PostgresSites:
        """Sites."""
        return self._sites

    @property
    def versions(self) -> PostgresSiteVersions:
        """Saved site file versions."""
        return self._versions

    @property
    def intakes(self) -> PostgresIntakeVersions:
        """Saved intake versions."""
        return self._intakes

    @property
    def assets(self) -> PostgresAssets:
        """Asset records."""
        return self._assets

    @property
    def builds(self) -> PostgresBuilds:
        """Builds and their results."""
        return self._builds

    @property
    def publishes(self) -> PostgresPublishes:
        """Publishes and the clients' hosting sites."""
        return self._publishes

    @property
    def previews(self) -> PostgresPreviews:
        """Preview links."""
        return self._previews

    @property
    def activity(self) -> PostgresActivity:
        """The activity log."""
        return self._activity

    @property
    def team(self) -> PostgresTeam:
        """The team list."""
        return self._team


class PostgresStore:
    """The store, in PostgreSQL.

    Args:
        engine: The engine to connect with, as the app role.
    """

    def __init__(self, engine: AsyncEngine) -> None:
        self._engine = engine

    @asynccontextmanager
    async def transaction(self) -> AsyncIterator[PostgresTransaction]:
        """Open a transaction at READ COMMITTED.

        It commits when the block ends and rolls back if the block raises.
        Driver errors, from connecting to committing, are translated.
        """
        with translated():
            async with self._engine.begin() as connection:
                yield PostgresTransaction(connection)


class PostgresTeamDirectory:
    """Who is on the team, asked of the database on every call, never cached.

    Args:
        engine: The engine to connect with, as the app role.
    """

    def __init__(self, engine: AsyncEngine) -> None:
        self._engine = engine

    async def role_of(self, user_id: UUID) -> TeamRole | None:
        """Return the user's role, or None if they are not on the team now.

        Raises:
            StoreUnavailableError: The database can't be reached.
        """
        with translated():
            async with self._engine.connect() as connection:
                return await _role_of(connection, user_id)
