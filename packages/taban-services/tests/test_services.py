"""The services against a real database: one activity entry per change, in its transaction."""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from typing import TYPE_CHECKING
from uuid import UUID, uuid4

import pytest
from pydantic import ValidationError
from sqlalchemy import text

from taban_data_access import FileBuildLock, LocalBuildOutputs, LocalMediaFiles
from taban_domain import (
    CURRENT_SCHEMA_VERSION,
    ActivityEntry,
    ClientArchivedError,
    ClientNotFoundError,
    CursorError,
    Intake,
    IntakeVersionNotFoundError,
    NewActivity,
    NewClient,
    SiteFileError,
    SiteNotFoundError,
    SiteVersionNotFoundError,
    UnreadableSiteVersionError,
    VersionConflictError,
)
from taban_services import BuildService, ClientService, IntakeService, SiteService, TeamService

if TYPE_CHECKING:
    from collections.abc import AsyncIterator
    from pathlib import Path

    from sqlalchemy.ext.asyncio import AsyncEngine

    from taban_data_access import PostgresStore
    from taban_domain import (
        ActivityLog,
        BuilderResult,
        BuilderRun,
        Client,
        Site,
        Transaction,
    )

pytestmark = pytest.mark.integration

NEW = NewClient(name="Fernbrook Gutters", business_kind="trade")


async def _count(engine: AsyncEngine, table: str) -> int:
    async with engine.connect() as connection:
        result = await connection.execute(text(f"SELECT count(*) FROM taban.{table}"))  # noqa: S608 — fixed names
        return int(result.scalar_one())


@pytest.fixture
async def client(store: PostgresStore, member: UUID) -> Client:
    return await ClientService(store).create(NEW, by=member)


@pytest.fixture
async def site(store: PostgresStore, client: Client, member: UUID) -> Site:
    return await SiteService(store).create(client.id, "Main site", by=member)


# One activity entry per change


async def test_adding_a_client_writes_one_activity_entry(
    store: PostgresStore, app_engine: AsyncEngine, member: UUID
) -> None:
    client = await ClientService(store).create(NEW, by=member)

    page = await ClientService(store).activity(client.id, limit=10)
    assert [(e.kind, e.actor_id) for e in page.items] == [("client.created", member)]
    assert await _count(app_engine, "activity") == 1


async def test_every_change_writes_exactly_one_entry(
    store: PostgresStore, app_engine: AsyncEngine, member: UUID, current_file: dict[str, object]
) -> None:
    clients, sites = ClientService(store), SiteService(store)

    client = await clients.create(NEW, by=member)
    site = await sites.create(client.id, "Main site", by=member)
    await sites.save_version(
        site.id, base_version_id=None, site_file=current_file, note=None, by=member
    )
    await clients.archive(client.id, by=member)

    page = await clients.activity(client.id, limit=10)
    assert [e.kind for e in page.items] == [
        "client.archived",
        "site_version.saved",
        "site.created",
        "client.created",
    ]
    assert await _count(app_engine, "activity") == 4


class _FailingActivity:
    async def record(self, entry: NewActivity) -> ActivityEntry:
        raise RuntimeError("the activity log failed")

    async def list_for_client(self, *args: object, **kwargs: object) -> object:
        raise NotImplementedError


class _BrokenLog:
    """The real store, except that writing an activity entry fails."""

    def __init__(self, store: PostgresStore) -> None:
        self._store = store

    @asynccontextmanager
    async def transaction(self) -> AsyncIterator[Transaction]:
        async with self._store.transaction() as tx:
            yield _WithBrokenLog(tx)


class _WithBrokenLog:
    def __init__(self, tx: Transaction) -> None:
        self._tx = tx
        self.clients, self.sites, self.versions = tx.clients, tx.sites, tx.versions
        self.intakes, self.assets, self.team = tx.intakes, tx.assets, tx.team
        self.builds = tx.builds

    @property
    def activity(self) -> ActivityLog:
        return _FailingActivity()  # type: ignore[return-value]  # a fake that only fails


async def test_a_failed_activity_entry_leaves_no_client(
    store: PostgresStore, app_engine: AsyncEngine, member: UUID
) -> None:
    with pytest.raises(RuntimeError, match="the activity log failed"):
        await ClientService(_BrokenLog(store)).create(NEW, by=member)  # type: ignore[arg-type]  # the fake store

    assert await _count(app_engine, "clients") == 0


async def test_a_failed_activity_entry_leaves_no_version(
    store: PostgresStore,
    app_engine: AsyncEngine,
    site: Site,
    member: UUID,
    current_file: dict[str, object],
) -> None:
    with pytest.raises(RuntimeError, match="the activity log failed"):
        await SiteService(_BrokenLog(store)).save_version(  # type: ignore[arg-type]  # the fake store
            site.id, base_version_id=None, site_file=current_file, note=None, by=member
        )

    assert await _count(app_engine, "site_versions") == 0
    assert (await SiteService(store).get(site.id)).current is None


async def test_a_failed_activity_entry_leaves_no_build(
    store: PostgresStore,
    app_engine: AsyncEngine,
    site: Site,
    member: UUID,
    current_file: dict[str, object],
    tmp_path: Path,
) -> None:
    version = await SiteService(store).save_version(
        site.id, base_version_id=None, site_file=current_file, note=None, by=member
    )
    builds = BuildService(
        _BrokenLog(store),  # type: ignore[arg-type]  # the fake store
        builder=_NoBuilder(),
        media=LocalMediaFiles(None),
        outputs=LocalBuildOutputs(tmp_path / "builds"),
        lock=FileBuildLock(tmp_path / "build.lock"),
        intakes=IntakeService(store),
    )

    with pytest.raises(RuntimeError, match="the activity log failed"):
        await builds.start(site.id, version.id, mode="preview", base_url=None, by=member)

    assert await _count(app_engine, "builds") == 0


class _NoBuilder:
    async def build(self, run: BuilderRun) -> BuilderResult:
        raise NotImplementedError


async def test_a_refused_change_writes_no_entry(
    store: PostgresStore, app_engine: AsyncEngine, client: Client, member: UUID
) -> None:
    await ClientService(store).archive(client.id, by=member)
    before = await _count(app_engine, "activity")

    with pytest.raises(ClientArchivedError, match="archived"):
        await SiteService(store).create(client.id, "Another site", by=member)

    assert await _count(app_engine, "activity") == before
    assert await _count(app_engine, "sites") == 0


# Clients


async def test_a_client_reads_back_with_its_sites(
    store: PostgresStore, client: Client, site: Site
) -> None:
    found = await ClientService(store).get(client.id)

    assert (found.client, found.sites) == (client, [site])


async def test_an_unknown_client_is_not_found(store: PostgresStore) -> None:
    with pytest.raises(ClientNotFoundError, match="no client"):
        await ClientService(store).get(uuid4())


async def test_archiving_twice_records_once(
    store: PostgresStore, app_engine: AsyncEngine, client: Client, member: UUID
) -> None:
    first = await ClientService(store).archive(client.id, by=member)
    second = await ClientService(store).archive(client.id, by=member)

    assert first == second
    assert first.archived is True
    assert await _count(app_engine, "activity") == 2


async def test_archived_clients_are_listed_only_when_asked_for(
    store: PostgresStore, client: Client, member: UUID
) -> None:
    clients = ClientService(store)
    await clients.archive(client.id, by=member)

    assert await clients.list_by_status(["lead", "active"]) == []
    assert [c.id for c in await clients.list_by_status(["archived"])] == [client.id]


async def test_activity_of_an_unknown_client_is_not_found(store: PostgresStore) -> None:
    with pytest.raises(ClientNotFoundError, match="no client"):
        await ClientService(store).activity(uuid4(), limit=10)


async def test_activity_cannot_be_paged_through_another_clients_entry(
    store: PostgresStore, client: Client, member: UUID
) -> None:
    other = await ClientService(store).create(
        NewClient(name="Dogwood Detailing", business_kind="auto"), by=member
    )
    theirs = (await ClientService(store).activity(other.id, limit=1)).items[0]

    with pytest.raises(CursorError, match="no activity entry of this client"):
        await ClientService(store).activity(client.id, limit=10, before=theirs.id)


# Sites and versions


async def test_a_site_cannot_be_added_to_an_unknown_client(
    store: PostgresStore, member: UUID
) -> None:
    with pytest.raises(ClientNotFoundError, match="no client"):
        await SiteService(store).create(uuid4(), "Main site", by=member)


async def test_the_first_save_names_no_base_and_becomes_current(
    store: PostgresStore, site: Site, member: UUID, current_file: dict[str, object]
) -> None:
    sites = SiteService(store)

    saved = await sites.save_version(
        site.id, base_version_id=None, site_file=current_file, note="first draft", by=member
    )

    found = await sites.get(site.id)
    assert found.site.current_version_id == saved.id
    assert found.current == saved
    assert (saved.number, saved.note, saved.saved_by) == (1, "first draft", member)


async def test_a_save_on_the_current_version_moves_the_site_on(
    store: PostgresStore, site: Site, member: UUID, current_file: dict[str, object]
) -> None:
    sites = SiteService(store)
    first = await sites.save_version(
        site.id, base_version_id=None, site_file=current_file, note=None, by=member
    )

    second = await sites.save_version(
        site.id, base_version_id=first.id, site_file=current_file, note=None, by=member
    )

    assert second.number == 2
    assert (await sites.get(site.id)).site.current_version_id == second.id


@pytest.mark.parametrize("stale", ["none", "older", "unknown"])
async def test_a_save_on_a_stale_base_is_refused_and_changes_nothing(
    store: PostgresStore,
    app_engine: AsyncEngine,
    site: Site,
    member: UUID,
    current_file: dict[str, object],
    stale: str,
) -> None:
    sites = SiteService(store)
    first = await sites.save_version(
        site.id, base_version_id=None, site_file=current_file, note=None, by=member
    )
    second = await sites.save_version(
        site.id, base_version_id=first.id, site_file=current_file, note=None, by=member
    )
    base = {"none": None, "older": first.id, "unknown": uuid4()}[stale]
    entries = await _count(app_engine, "activity")

    with pytest.raises(VersionConflictError, match="moved on"):
        await sites.save_version(
            site.id, base_version_id=base, site_file=current_file, note=None, by=member
        )

    assert (await sites.get(site.id)).site.current_version_id == second.id
    assert await _count(app_engine, "site_versions") == 2
    assert await _count(app_engine, "activity") == entries


async def test_two_saves_on_the_same_base_at_once_cannot_both_win(
    store: PostgresStore,
    app_engine: AsyncEngine,
    site: Site,
    member: UUID,
    current_file: dict[str, object],
) -> None:
    sites = SiteService(store)

    results = await asyncio.gather(
        *(
            sites.save_version(
                site.id, base_version_id=None, site_file=current_file, note=None, by=member
            )
            for _ in range(2)
        ),
        return_exceptions=True,
    )

    conflicts = [r for r in results if isinstance(r, VersionConflictError)]
    assert len(conflicts) == 1
    assert await _count(app_engine, "site_versions") == 1


async def test_an_invalid_site_file_is_refused_and_nothing_is_stored(
    store: PostgresStore,
    app_engine: AsyncEngine,
    site: Site,
    member: UUID,
    current_file: dict[str, object],
) -> None:
    broken = {**current_file, "theme": {"id": "no-such-theme"}}
    entries = await _count(app_engine, "activity")

    with pytest.raises(SiteFileError, match="theme") as caught:
        await SiteService(store).save_version(
            site.id, base_version_id=None, site_file=broken, note=None, by=member
        )

    assert any(issue.location.startswith("theme") for issue in caught.value.issues)
    assert await _count(app_engine, "site_versions") == 0
    assert await _count(app_engine, "activity") == entries


async def test_saving_to_an_archived_client_is_refused(
    store: PostgresStore,
    client: Client,
    site: Site,
    member: UUID,
    current_file: dict[str, object],
) -> None:
    await ClientService(store).archive(client.id, by=member)

    with pytest.raises(ClientArchivedError, match="archived"):
        await SiteService(store).save_version(
            site.id, base_version_id=None, site_file=current_file, note=None, by=member
        )


async def test_saving_to_an_unknown_site_is_refused(
    store: PostgresStore, member: UUID, current_file: dict[str, object]
) -> None:
    with pytest.raises(SiteNotFoundError, match="no site"):
        await SiteService(store).save_version(
            uuid4(), base_version_id=None, site_file=current_file, note=None, by=member
        )


async def test_an_older_file_is_stored_at_the_current_schema_version(
    store: PostgresStore, site: Site, member: UUID, version_1_file: dict[str, object]
) -> None:
    saved = await SiteService(store).save_version(
        site.id, base_version_id=None, site_file=version_1_file, note=None, by=member
    )

    async with store.transaction() as tx:
        stored = await tx.versions.get(site.id, saved.id)
    assert stored is not None
    assert stored.schema_version == CURRENT_SCHEMA_VERSION
    assert stored.site_file["schema_version"] == CURRENT_SCHEMA_VERSION


async def test_a_stored_older_file_is_read_at_the_current_version_and_left_as_stored(
    store: PostgresStore, site: Site, member: UUID, version_1_file: dict[str, object]
) -> None:
    async with store.transaction() as tx:
        stored = await tx.versions.add(
            site.id,
            number=1,
            site_file=version_1_file,  # type: ignore[arg-type]  # raw JSON from a file
            schema_version=1,
            note=None,
            saved_by=member,
        )

    read = await SiteService(store).get_version(site.id, stored.id)

    assert read.schema_version == 1
    assert read.site_file.schema_version == CURRENT_SCHEMA_VERSION
    async with store.transaction() as tx:
        again = await tx.versions.get(site.id, stored.id)
    assert again is not None
    assert again.site_file == version_1_file


async def test_an_unreadable_stored_file_names_ids_only(
    store: PostgresStore, site: Site, member: UUID
) -> None:
    async with store.transaction() as tx:
        stored = await tx.versions.add(
            site.id,
            number=1,
            site_file={"schema_version": 2, "business": {"name": "Fernbrook Gutters"}},
            schema_version=2,
            note=None,
            saved_by=member,
        )

    with pytest.raises(UnreadableSiteVersionError, match="could not be read") as caught:
        await SiteService(store).get_version(site.id, stored.id)

    assert str(stored.id) in str(caught.value)
    assert "Fernbrook" not in str(caught.value)
    assert caught.value.__cause__ is None
    assert caught.value.__suppress_context__ is True


async def test_a_version_of_another_site_is_not_found(
    store: PostgresStore,
    client: Client,
    site: Site,
    member: UUID,
    current_file: dict[str, object],
) -> None:
    sites = SiteService(store)
    saved = await sites.save_version(
        site.id, base_version_id=None, site_file=current_file, note=None, by=member
    )
    other = await sites.create(client.id, "Other site", by=member)

    with pytest.raises(SiteVersionNotFoundError, match="has no version"):
        await sites.get_version(other.id, saved.id)


async def test_versions_are_listed_newest_first(
    store: PostgresStore, site: Site, member: UUID, current_file: dict[str, object]
) -> None:
    sites = SiteService(store)
    base = None
    for _ in range(3):
        base = (
            await sites.save_version(
                site.id, base_version_id=base, site_file=current_file, note=None, by=member
            )
        ).id

    page = await sites.list_versions(site.id, limit=2)

    assert ([v.number for v in page.items], page.has_more) == ([3, 2], True)


async def test_versions_of_an_unknown_site_are_not_found(store: PostgresStore) -> None:
    with pytest.raises(SiteNotFoundError, match="no site"):
        await SiteService(store).list_versions(uuid4(), limit=10)


# The team


async def test_adding_a_member_records_it_once(
    store: PostgresStore, app_engine: AsyncEngine
) -> None:
    team = TeamService(store)
    user = uuid4()

    added = await team.add_member(user, "Ops@Taban.Example", "admin", by=None)
    again = await team.add_member(user, "ops@taban.example", "admin", by=None)

    assert added == again
    assert added.email == "ops@taban.example"
    assert await _count(app_engine, "activity") == 1


async def test_changing_a_members_role_is_recorded(
    store: PostgresStore, app_engine: AsyncEngine
) -> None:
    team = TeamService(store)
    user = uuid4()
    await team.add_member(user, "ops@taban.example", "member", by=None)

    changed = await team.add_member(user, "ops@taban.example", "admin", by=None)

    assert changed.role == "admin"
    assert await _count(app_engine, "activity") == 2


async def test_removing_a_member_is_recorded_and_ends_their_access(
    store: PostgresStore, app_engine: AsyncEngine
) -> None:
    team = TeamService(store)
    user = uuid4()
    await team.add_member(user, "ops@taban.example", "member", by=None)

    removed = await team.remove_member(user, by=None)
    nothing = await team.remove_member(user, by=None)

    assert removed is not None
    assert nothing is None
    assert await team.members() == []
    assert await _count(app_engine, "activity") == 2


async def test_a_member_needs_a_valid_email(store: PostgresStore) -> None:
    with pytest.raises(ValidationError, match="should match pattern"):
        await TeamService(store).add_member(uuid4(), "not-an-address", "member", by=None)


# Intakes

DRAFT = Intake.model_validate({"business": {"name": {"state": "known", "value": "Fernbrook"}}})


async def test_a_client_with_no_intake_lacks_everything(
    store: PostgresStore, client: Client
) -> None:
    found = await IntakeService(store).get_current(client.id)

    assert found.current is None
    assert not found.gaps.complete
    assert "business.name" in {gap.field for gap in found.gaps.missing}


async def test_saving_an_intake_writes_one_entry_and_becomes_current(
    store: PostgresStore, app_engine: AsyncEngine, client: Client, member: UUID
) -> None:
    intakes = IntakeService(store)

    first = await intakes.save(client.id, base_version_id=None, intake=DRAFT, by=member)
    assert first.current is not None
    second = await intakes.save(
        client.id, base_version_id=first.current.id, intake=Intake(), by=member
    )
    found = await intakes.get_current(client.id)

    assert second.current is not None
    assert (found.current, second.current.number) == (second.current, 2)
    assert await intakes.get_version(client.id, first.current.id) == first.current
    page = await ClientService(store).activity(client.id, limit=10)
    assert [(e.kind, e.intake_version_id) for e in page.items[:2]] == [
        ("intake.saved", second.current.id),
        ("intake.saved", first.current.id),
    ]
    assert await _count(app_engine, "intake_versions") == 2


async def test_a_draft_saves_and_says_what_it_lacks(
    store: PostgresStore, client: Client, member: UUID
) -> None:
    saved = await IntakeService(store).save(
        client.id, base_version_id=None, intake=DRAFT, by=member
    )

    missing = {gap.field for gap in saved.gaps.missing}
    assert "business.name" not in missing
    assert "contact.phone" in missing


@pytest.mark.parametrize("stale", ["none", "older", "unknown"])
async def test_an_intake_save_on_a_stale_base_is_refused_and_changes_nothing(
    store: PostgresStore, app_engine: AsyncEngine, client: Client, member: UUID, stale: str
) -> None:
    intakes = IntakeService(store)
    first = await intakes.save(client.id, base_version_id=None, intake=DRAFT, by=member)
    assert first.current is not None
    second = await intakes.save(
        client.id, base_version_id=first.current.id, intake=DRAFT, by=member
    )
    base = {"none": None, "older": first.current.id, "unknown": uuid4()}[stale]
    entries = await _count(app_engine, "activity")

    with pytest.raises(VersionConflictError, match="moved on"):
        await intakes.save(client.id, base_version_id=base, intake=DRAFT, by=member)

    assert (await intakes.get_current(client.id)).current == second.current
    assert await _count(app_engine, "intake_versions") == 2
    assert await _count(app_engine, "activity") == entries


async def test_two_intake_saves_on_the_same_base_at_once_cannot_both_win(
    store: PostgresStore, app_engine: AsyncEngine, client: Client, member: UUID
) -> None:
    intakes = IntakeService(store)

    results = await asyncio.gather(
        *(intakes.save(client.id, base_version_id=None, intake=DRAFT, by=member) for _ in range(2)),
        return_exceptions=True,
    )

    assert len([r for r in results if isinstance(r, VersionConflictError)]) == 1
    assert await _count(app_engine, "intake_versions") == 1


async def test_a_failed_activity_entry_leaves_no_intake(
    store: PostgresStore, app_engine: AsyncEngine, client: Client, member: UUID
) -> None:
    with pytest.raises(RuntimeError, match="the activity log failed"):
        await IntakeService(_BrokenLog(store)).save(  # type: ignore[arg-type]  # the fake store
            client.id, base_version_id=None, intake=DRAFT, by=member
        )

    assert await _count(app_engine, "intake_versions") == 0
    assert (await IntakeService(store).get_current(client.id)).current is None


async def test_an_archived_clients_intake_is_read_only(
    store: PostgresStore, app_engine: AsyncEngine, client: Client, member: UUID
) -> None:
    await ClientService(store).archive(client.id, by=member)
    entries = await _count(app_engine, "activity")

    with pytest.raises(ClientArchivedError, match="archived"):
        await IntakeService(store).save(client.id, base_version_id=None, intake=DRAFT, by=member)

    assert await _count(app_engine, "activity") == entries


async def test_an_unknown_clients_intake_is_not_found(store: PostgresStore, member: UUID) -> None:
    intakes = IntakeService(store)

    with pytest.raises(ClientNotFoundError, match="no client"):
        await intakes.get_current(uuid4())
    with pytest.raises(ClientNotFoundError, match="no client"):
        await intakes.save(uuid4(), base_version_id=None, intake=DRAFT, by=member)


async def test_an_intake_version_of_another_client_is_not_found(
    store: PostgresStore, client: Client, member: UUID
) -> None:
    intakes = IntakeService(store)
    saved = await intakes.save(client.id, base_version_id=None, intake=DRAFT, by=member)
    other = await ClientService(store).create(NEW, by=member)
    assert saved.current is not None

    with pytest.raises(IntakeVersionNotFoundError, match="has no intake"):
        await intakes.get_version(other.id, saved.current.id)
