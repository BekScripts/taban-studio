"""The PostgreSQL repositories, against a real database, connected as the app role."""

from __future__ import annotations

from typing import TYPE_CHECKING
from uuid import UUID, uuid4

import pytest

from taban_domain import (
    Client,
    ClientNotFoundError,
    CursorError,
    NewAsset,
    NewClient,
    Site,
    SiteNotFoundError,
    StorageKeyTakenError,
    StoreError,
    client_archived,
    client_created,
    intake_saved,
    site_created,
)

if TYPE_CHECKING:
    from collections.abc import Awaitable, Callable

    from taban_data_access import PostgresStore, PostgresTeamDirectory

pytestmark = pytest.mark.integration


def _file(schema_version: int = 2) -> dict[str, object]:
    return {"schema_version": schema_version, "marker": str(uuid4())}


# Clients


async def test_a_new_client_reads_back_as_stored(store: PostgresStore) -> None:
    async with store.transaction() as tx:
        added = await tx.clients.add(
            NewClient(name="Fernbrook Gutters", business_kind="trade", phone="+15555550123")
        )

    async with store.transaction() as tx:
        found = await tx.clients.get(added.id)

    assert found == added
    assert (found.status, found.phone, found.created_at.utcoffset()) == (
        "lead",
        "+15555550123",
        added.created_at.utcoffset(),
    )


async def test_an_unknown_client_is_none(store: PostgresStore) -> None:
    async with store.transaction() as tx:
        assert await tx.clients.get(uuid4()) is None


async def test_clients_are_listed_by_status_newest_first(
    store: PostgresStore, make_client: Callable[[str], Awaitable[Client]]
) -> None:
    first = await make_client("Alder Plumbing")
    second = await make_client("Birch Lawn Care")
    async with store.transaction() as tx:
        await tx.clients.set_status(first.id, "archived")

    async with store.transaction() as tx:
        open_clients = await tx.clients.list_by_status(["lead", "active"])
        archived = await tx.clients.list_by_status(["archived"])

    assert [c.id for c in open_clients] == [second.id]
    assert [c.id for c in archived] == [first.id]


async def test_archiving_moves_updated_at(store: PostgresStore, client: Client) -> None:
    async with store.transaction() as tx:
        archived = await tx.clients.set_status(client.id, "archived")

    assert archived.archived is True
    assert archived.updated_at > client.updated_at


async def test_changing_an_unknown_clients_status_fails(store: PostgresStore) -> None:
    with pytest.raises(ClientNotFoundError, match="no client"):
        async with store.transaction() as tx:
            await tx.clients.set_status(uuid4(), "active")


async def test_a_failure_in_a_transaction_leaves_nothing(store: PostgresStore) -> None:
    with pytest.raises(RuntimeError, match="after the insert"):
        async with store.transaction() as tx:
            added = await tx.clients.add(NewClient(name="Cedar Roofing", business_kind="trade"))
            raise RuntimeError("after the insert")

    async with store.transaction() as tx:
        assert await tx.clients.get(added.id) is None


# Sites and versions


async def test_a_new_site_has_no_current_version(store: PostgresStore, client: Client) -> None:
    async with store.transaction() as tx:
        site = await tx.sites.add(client.id, "Main site")

    assert (site.client_id, site.current_version_id) == (client.id, None)


async def test_a_clients_sites_are_listed_oldest_first(
    store: PostgresStore, client: Client
) -> None:
    # Times are the transaction's, so each site gets its own transaction.
    async with store.transaction() as tx:
        first = await tx.sites.add(client.id, "Main site")
    async with store.transaction() as tx:
        second = await tx.sites.add(client.id, "Landing page")

    async with store.transaction() as tx:
        sites = await tx.sites.list_for_client(client.id)

    assert [s.id for s in sites] == [first.id, second.id]


async def test_a_saved_version_reads_back_with_its_file(
    store: PostgresStore, site: Site, member: UUID
) -> None:
    stored_file = _file()
    async with store.transaction() as tx:
        version = await tx.versions.add(
            site.id,
            number=1,
            site_file=stored_file,
            schema_version=2,
            note="first",
            saved_by=member,
        )
        moved = await tx.sites.set_current_version(site.id, version.id)

    async with store.transaction() as tx:
        found = await tx.versions.get(site.id, version.id)

    assert found is not None
    assert (found.site_file, found.note, found.saved_by) == (stored_file, "first", member)
    assert moved.current_version_id == version.id


async def test_a_version_is_not_found_through_another_site(
    store: PostgresStore, site: Site, client: Client, member: UUID
) -> None:
    async with store.transaction() as tx:
        version = await tx.versions.add(
            site.id, number=1, site_file=_file(), schema_version=2, note=None, saved_by=member
        )
        other = await tx.sites.add(client.id, "Other site")

    async with store.transaction() as tx:
        assert await tx.versions.get(other.id, version.id) is None


async def test_a_site_cannot_point_at_another_sites_version(
    store: PostgresStore, site: Site, client: Client, member: UUID
) -> None:
    async with store.transaction() as tx:
        version = await tx.versions.add(
            site.id, number=1, site_file=_file(), schema_version=2, note=None, saved_by=member
        )
        other = await tx.sites.add(client.id, "Other site")

    with pytest.raises(StoreError, match="fk_sites_id_current_version_id"):
        async with store.transaction() as tx:
            await tx.sites.set_current_version(other.id, version.id)


async def test_pointing_an_unknown_site_at_a_version_fails(store: PostgresStore) -> None:
    with pytest.raises(SiteNotFoundError, match="no site"):
        async with store.transaction() as tx:
            await tx.sites.set_current_version(uuid4(), uuid4())


async def test_versions_are_numbered_and_paged_newest_first(
    store: PostgresStore, site: Site, member: UUID
) -> None:
    async with store.transaction() as tx:
        assert await tx.versions.latest_number(site.id) == 0
        for number in (1, 2, 3):
            await tx.versions.add(
                site.id,
                number=number,
                site_file=_file(),
                schema_version=2,
                note=None,
                saved_by=member,
            )

    async with store.transaction() as tx:
        latest = await tx.versions.latest_number(site.id)
        first = await tx.versions.list_for_site(site.id, limit=2)
        rest = await tx.versions.list_for_site(site.id, limit=2, before=first.items[-1].number)

    assert latest == 3
    assert ([v.number for v in first.items], first.has_more) == ([3, 2], True)
    assert ([v.number for v in rest.items], rest.has_more) == ([1], False)


async def test_two_versions_cannot_share_a_number(
    store: PostgresStore, site: Site, member: UUID
) -> None:
    async with store.transaction() as tx:
        await tx.versions.add(
            site.id, number=1, site_file=_file(), schema_version=2, note=None, saved_by=member
        )

    with pytest.raises(StoreError, match="uq_site_versions_site_id_number"):
        async with store.transaction() as tx:
            await tx.versions.add(
                site.id, number=1, site_file=_file(), schema_version=2, note=None, saved_by=member
            )


async def test_a_stored_file_must_match_its_schema_version(
    store: PostgresStore, site: Site, member: UUID
) -> None:
    with pytest.raises(StoreError, match="ck_site_versions_site_file_matches_schema_version"):
        async with store.transaction() as tx:
            await tx.versions.add(
                site.id, number=1, site_file=_file(1), schema_version=2, note=None, saved_by=member
            )


# Intake versions


def _intake() -> dict[str, object]:
    return {"format_version": 1, "notes": str(uuid4())}


async def test_a_new_client_has_no_intake(store: PostgresStore, client: Client) -> None:
    assert client.current_intake_version_id is None
    async with store.transaction() as tx:
        assert await tx.intakes.latest_number(client.id) == 0


async def test_a_saved_intake_reads_back_and_becomes_current(
    store: PostgresStore, client: Client, member: UUID
) -> None:
    stored = _intake()
    async with store.transaction() as tx:
        version = await tx.intakes.add(
            client.id, number=1, intake=stored, format_version=1, saved_by=member
        )
        moved = await tx.clients.set_current_intake(client.id, version.id)

    async with store.transaction() as tx:
        found = await tx.intakes.get(client.id, version.id)
        latest = await tx.intakes.latest_number(client.id)

    assert found is not None
    assert (found.intake, found.number, found.saved_by) == (stored, 1, member)
    assert (moved.current_intake_version_id, latest) == (version.id, 1)
    assert moved.updated_at > client.updated_at


async def test_an_intake_is_not_found_through_another_client(
    store: PostgresStore,
    client: Client,
    member: UUID,
    make_client: Callable[[str], Awaitable[Client]],
) -> None:
    stranger = await make_client("Dogwood Detailing")
    async with store.transaction() as tx:
        version = await tx.intakes.add(
            client.id, number=1, intake=_intake(), format_version=1, saved_by=member
        )

    async with store.transaction() as tx:
        assert await tx.intakes.get(stranger.id, version.id) is None


async def test_a_client_cannot_point_at_another_clients_intake(
    store: PostgresStore,
    client: Client,
    member: UUID,
    make_client: Callable[[str], Awaitable[Client]],
) -> None:
    stranger = await make_client("Dogwood Detailing")
    async with store.transaction() as tx:
        version = await tx.intakes.add(
            client.id, number=1, intake=_intake(), format_version=1, saved_by=member
        )

    with pytest.raises(StoreError, match="fk_clients_id_current_intake_version_id"):
        async with store.transaction() as tx:
            await tx.clients.set_current_intake(stranger.id, version.id)


async def test_pointing_an_unknown_client_at_an_intake_fails(store: PostgresStore) -> None:
    with pytest.raises(ClientNotFoundError, match="no client"):
        async with store.transaction() as tx:
            await tx.clients.set_current_intake(uuid4(), uuid4())


async def test_two_intake_versions_cannot_share_a_number(
    store: PostgresStore, client: Client, member: UUID
) -> None:
    async with store.transaction() as tx:
        await tx.intakes.add(
            client.id, number=1, intake=_intake(), format_version=1, saved_by=member
        )

    with pytest.raises(StoreError, match="uq_intake_versions_client_id_number"):
        async with store.transaction() as tx:
            await tx.intakes.add(
                client.id, number=1, intake=_intake(), format_version=1, saved_by=member
            )


async def test_an_intake_entry_must_belong_to_its_client(
    store: PostgresStore,
    client: Client,
    member: UUID,
    make_client: Callable[[str], Awaitable[Client]],
) -> None:
    stranger = await make_client("Dogwood Detailing")
    async with store.transaction() as tx:
        version = await tx.intakes.add(
            client.id, number=1, intake=_intake(), format_version=1, saved_by=member
        )

    with pytest.raises(StoreError, match="fk_activity_client_id_intake_version_id"):
        async with store.transaction() as tx:
            await tx.activity.record(
                intake_saved(actor_id=member, client_id=stranger.id, intake_version_id=version.id)
            )


# Assets


def _asset(client: Client, **overrides: object) -> NewAsset:
    data: dict[str, object] = {
        "client_id": client.id,
        "storage_key": f"clients/{uuid4().hex}/van.jpg",
        "kind": "image",
        "content_type": "image/jpeg",
        "size_bytes": 2048,
        "width": 800,
        "height": 600,
    }
    data.update(overrides)
    return NewAsset.model_validate(data)


async def test_an_asset_record_reads_back(
    store: PostgresStore, client: Client, site: Site, member: UUID
) -> None:
    async with store.transaction() as tx:
        added = await tx.assets.add(_asset(client, site_id=site.id), created_by=member)

    async with store.transaction() as tx:
        listed = await tx.assets.list_for_client(client.id)

    assert listed == [added]


async def test_two_assets_cannot_share_a_storage_key(
    store: PostgresStore, client: Client, member: UUID
) -> None:
    asset = _asset(client)
    async with store.transaction() as tx:
        await tx.assets.add(asset, created_by=member)

    with pytest.raises(StorageKeyTakenError, match="taken"):
        async with store.transaction() as tx:
            await tx.assets.add(asset, created_by=member)


async def test_an_asset_cannot_belong_to_another_clients_site(
    store: PostgresStore,
    site: Site,
    member: UUID,
    make_client: Callable[[str], Awaitable[Client]],
) -> None:
    stranger = await make_client("Dogwood Detailing")

    with pytest.raises(StoreError, match="fk_assets_site_id_client_id"):
        async with store.transaction() as tx:
            await tx.assets.add(_asset(stranger, site_id=site.id), created_by=member)


# Activity


async def test_activity_is_listed_per_client_newest_first_and_paged(
    store: PostgresStore,
    client: Client,
    member: UUID,
    make_client: Callable[[str], Awaitable[Client]],
) -> None:
    stranger = await make_client("Dogwood Detailing")
    entries = []
    for entry in (
        client_created(actor_id=member, client_id=client.id),
        client_created(actor_id=member, client_id=stranger.id),
        client_archived(actor_id=member, client_id=client.id),
    ):
        async with store.transaction() as tx:
            entries.append(await tx.activity.record(entry))

    async with store.transaction() as tx:
        first = await tx.activity.list_for_client(client.id, limit=1)
        rest = await tx.activity.list_for_client(client.id, limit=1, before=first.items[0].id)

    assert ([e.kind for e in first.items], first.has_more) == (["client.archived"], True)
    assert ([e.kind for e in rest.items], rest.has_more) == (["client.created"], False)


async def test_an_activity_cursor_from_another_client_is_refused(
    store: PostgresStore,
    client: Client,
    member: UUID,
    make_client: Callable[[str], Awaitable[Client]],
) -> None:
    stranger = await make_client("Dogwood Detailing")
    async with store.transaction() as tx:
        await tx.activity.record(client_created(actor_id=member, client_id=client.id))
        theirs = await tx.activity.record(client_created(actor_id=member, client_id=stranger.id))

    with pytest.raises(CursorError, match="no activity entry of this client"):
        async with store.transaction() as tx:
            await tx.activity.list_for_client(client.id, limit=10, before=theirs.id)


async def test_an_unknown_activity_cursor_is_refused(store: PostgresStore, client: Client) -> None:
    with pytest.raises(CursorError, match="no activity entry of this client"):
        async with store.transaction() as tx:
            await tx.activity.list_for_client(client.id, limit=10, before=uuid4())


async def test_a_site_entry_must_belong_to_its_client(
    store: PostgresStore,
    site: Site,
    member: UUID,
    make_client: Callable[[str], Awaitable[Client]],
) -> None:
    stranger = await make_client("Dogwood Detailing")

    with pytest.raises(StoreError, match="fk_activity_site_id_client_id"):
        async with store.transaction() as tx:
            await tx.activity.record(
                site_created(actor_id=member, client_id=stranger.id, site_id=site.id)
            )


# The team


async def test_a_member_added_has_their_role(
    store: PostgresStore, team_directory: PostgresTeamDirectory
) -> None:
    user = uuid4()
    async with store.transaction() as tx:
        added = await tx.team.add(user, "ops@taban.example", "admin")

    assert (added.active, await team_directory.role_of(user)) == (True, "admin")


async def test_removing_a_member_takes_effect_on_the_next_question(
    store: PostgresStore, team_directory: PostgresTeamDirectory
) -> None:
    user = uuid4()
    async with store.transaction() as tx:
        await tx.team.add(user, "ops@taban.example", "member")
    assert await team_directory.role_of(user) == "member"

    async with store.transaction() as tx:
        removed = await tx.team.remove(user)

    assert removed is not None
    assert removed.active is False
    assert await team_directory.role_of(user) is None


async def test_removing_someone_not_on_the_team_changes_nothing(store: PostgresStore) -> None:
    async with store.transaction() as tx:
        assert await tx.team.remove(uuid4()) is None


async def test_adding_a_removed_member_brings_them_back_from_now(store: PostgresStore) -> None:
    user = uuid4()
    async with store.transaction() as tx:
        first = await tx.team.add(user, "ops@taban.example", "member")
    async with store.transaction() as tx:
        await tx.team.remove(user)

    async with store.transaction() as tx:
        back = await tx.team.add(user, "ops@taban.example", "admin")
        members = await tx.team.members()

    assert (back.active, back.role) == (True, "admin")
    assert back.added_at > first.added_at
    assert [m.user_id for m in members] == [user]


async def test_adding_a_current_member_again_keeps_when_they_joined(store: PostgresStore) -> None:
    user = uuid4()
    async with store.transaction() as tx:
        first = await tx.team.add(user, "ops@taban.example", "member")
    async with store.transaction() as tx:
        again = await tx.team.add(user, "ops@taban.example", "admin")

    assert (again.added_at, again.role) == (first.added_at, "admin")
