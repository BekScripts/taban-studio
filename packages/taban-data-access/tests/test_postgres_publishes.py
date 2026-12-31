"""Publishes, their results and settlements, and hosting sites, connected as the app role."""

from __future__ import annotations

from typing import TYPE_CHECKING
from uuid import UUID, uuid4

import pytest

from taban_domain import (
    BuildMode,
    BuildOutput,
    Client,
    CursorError,
    NewBuild,
    NewBuildResult,
    NewHostingRecord,
    NewPublish,
    NewPublishResult,
    NewPublishSettlement,
    Publish,
    PublishAlreadyFinishedError,
    PublishAlreadySettledError,
    PublishOutcome,
    PublishReason,
    PublishRecordNotFoundError,
    PublishResultState,
    Site,
    StoreError,
    site_version_publish_started,
)

if TYPE_CHECKING:
    from collections.abc import Awaitable, Callable

    from taban_data_access import PostgresStore

pytestmark = pytest.mark.integration


async def _version(store: PostgresStore, site: Site, member: UUID) -> UUID:
    async with store.transaction() as tx:
        saved = await tx.versions.add(
            site.id,
            number=1,
            site_file={"schema_version": 2},
            schema_version=2,
            note=None,
            saved_by=member,
        )
    return saved.id


async def _build(
    store: PostgresStore,
    site: Site,
    version: UUID,
    member: UUID,
    *,
    mode: BuildMode = "publish",
    succeeds: bool = True,
) -> UUID:
    async with store.transaction() as tx:
        build = await tx.builds.add(
            NewBuild(
                site_id=site.id,
                version_id=version,
                mode=mode,
                base_url="https://fictional-falls.example",
                year=2026,
                requested_by=member,
            )
        )
        if succeeds:
            await tx.builds.finish(
                NewBuildResult(
                    build_id=build.id,
                    outcome="succeeded",
                    output=BuildOutput(hash="0" * 64, file_count=1, bytes=9),
                )
            )
    return build.id


class Kit:
    """One site with a version and a build, to publish."""

    def __init__(self, store: PostgresStore, site: Site, version: UUID, build: UUID, by: UUID):
        self.store, self.site, self.version, self.build, self.by = store, site, version, build, by

    async def add(self, **changes: object) -> Publish:
        """Record a publish."""
        facts: dict[str, object] = {
            "site_id": self.site.id,
            "version_id": self.version,
            "build_id": self.build,
            "target": "fake",
            "requested_by": self.by,
        }
        async with self.store.transaction() as tx:
            return await tx.publishes.add(NewPublish.model_validate(facts | changes))

    async def finish(
        self, publish: Publish, state: PublishResultState, reason: PublishReason | None = None
    ) -> None:
        """Record how a publish ended."""
        async with self.store.transaction() as tx:
            await tx.publishes.finish(
                NewPublishResult(
                    publish_id=publish.id, state=state, reason=reason, deploy_id="deploy-1"
                )
            )

    async def settle(self, publish: Publish, outcome: PublishOutcome) -> None:
        """Record how an unknown publish was settled."""
        async with self.store.transaction() as tx:
            await tx.publishes.settle(
                NewPublishSettlement(publish_id=publish.id, outcome=outcome, settled_by=self.by)
            )


async def _kit(store: PostgresStore, site: Site, member: UUID) -> Kit:
    version = await _version(store, site, member)
    return Kit(store, site, version, await _build(store, site, version, member), member)


@pytest.fixture
async def kit(store: PostgresStore, site: Site, member: UUID) -> Kit:
    """The site, ready to publish."""
    return await _kit(store, site, member)


@pytest.fixture
async def other(
    store: PostgresStore, member: UUID, make_client: Callable[[str], Awaitable[Client]]
) -> Kit:
    """Another client's site, ready to publish."""
    client = await make_client("Hollow Oak Roofing")
    async with store.transaction() as tx:
        site = await tx.sites.add(client.id, "Main site")
    return await _kit(store, site, member)


async def test_a_publish_reads_back_with_its_result_and_settlement(
    store: PostgresStore, kit: Kit
) -> None:
    added = await kit.add(hosting_name="fictional-falls-1")
    await kit.finish(added, "unknown", "unclear")
    await kit.settle(added, "ready")

    async with store.transaction() as tx:
        found = await tx.publishes.get(kit.site.id, added.id)

    assert found is not None
    assert found.publish == added
    assert found.result is not None
    assert (found.result.reason, found.deploy_id) == ("unclear", "deploy-1")
    assert found.settlement is not None
    assert (found.settlement.outcome, found.settlement.settled_by) == ("ready", kit.by)


async def test_a_publish_is_never_found_under_another_site(
    store: PostgresStore, kit: Kit, other: Kit
) -> None:
    added = await kit.add()

    async with store.transaction() as tx:
        assert await tx.publishes.get(other.site.id, added.id) is None
        assert await tx.publishes.newest(other.site.id) is None


@pytest.mark.parametrize("field", ["version_id", "build_id", "restores_id"])
async def test_a_publish_can_name_nothing_of_another_site(kit: Kit, other: Kit, field: str) -> None:
    theirs = await other.add()
    foreign = {
        "version_id": other.version,
        "build_id": other.build,
        "restores_id": theirs.id,
    }[field]

    with pytest.raises(StoreError, match="fk_publishes"):
        await kit.add(**{field: foreign})


async def test_a_publish_ends_once(kit: Kit) -> None:
    added = await kit.add()
    await kit.finish(added, "ready")

    with pytest.raises(PublishAlreadyFinishedError):
        await kit.finish(added, "failed", "host_failed")


async def test_a_result_needs_a_publish(store: PostgresStore) -> None:
    with pytest.raises(PublishRecordNotFoundError):
        async with store.transaction() as tx:
            await tx.publishes.finish(
                NewPublishResult(publish_id=uuid4(), state="unknown", reason="unclear")
            )


async def test_a_publish_is_settled_once(kit: Kit) -> None:
    added = await kit.add()
    await kit.finish(added, "unknown", "unclear")
    await kit.settle(added, "accepted")

    with pytest.raises(PublishAlreadySettledError):
        await kit.settle(added, "ready")


@pytest.mark.parametrize("state", [None, "ready", "failed"])
async def test_only_an_unknown_publish_can_be_settled(
    kit: Kit, state: PublishResultState | None
) -> None:
    added = await kit.add()
    if state is not None:
        await kit.finish(added, state, "host_failed" if state == "failed" else None)

    with pytest.raises(StoreError, match="fk_publish_settlements_publish_id_result_state"):
        await kit.settle(added, "ready")


@pytest.mark.parametrize(
    ("state", "reason", "outcome", "in_the_way"),
    [
        (None, None, None, True),
        ("unknown", "unclear", None, True),
        ("unknown", "unclear", "accepted", False),
        ("unknown", "unclear", "failed", False),
        ("ready", None, None, False),
        ("failed", "host_failed", None, False),
    ],
)
async def test_an_unsettled_publish_is_found_for_its_client_only(
    store: PostgresStore,
    kit: Kit,
    other: Kit,
    state: PublishResultState | None,
    reason: PublishReason | None,
    outcome: PublishOutcome | None,
    in_the_way: bool,
) -> None:
    added = await kit.add()
    if state is not None:
        await kit.finish(added, state, reason)
    if outcome is not None:
        await kit.settle(added, outcome)

    async with store.transaction() as tx:
        found = await tx.publishes.unsettled_for_client(kit.site.client_id)
        theirs = await tx.publishes.unsettled_for_client(other.site.client_id)

    assert (None if found is None else found.publish.id) == (added.id if in_the_way else None)
    assert theirs is None


async def test_an_unsettled_publish_of_another_site_of_the_client_is_found(
    store: PostgresStore, kit: Kit
) -> None:
    async with store.transaction() as tx:
        second = await tx.sites.add(kit.site.client_id, "Second site")
    added = await (await _kit(store, second, kit.by)).add()

    async with store.transaction() as tx:
        found = await tx.publishes.unsettled_for_client(kit.site.client_id)

    assert found is not None
    assert found.publish.id == added.id


async def test_only_publishes_without_a_result_are_pending(store: PostgresStore, kit: Kit) -> None:
    ended, first, second = await kit.add(), await kit.add(), await kit.add()
    await kit.finish(ended, "unknown", "unclear")

    async with store.transaction() as tx:
        assert await tx.publishes.pending() == [first, second]


async def test_a_sites_publishes_are_listed_newest_first_in_pages(
    store: PostgresStore, kit: Kit, other: Kit
) -> None:
    ids = [(await kit.add()).id for _ in range(3)]
    await other.add()

    async with store.transaction() as tx:
        page = await tx.publishes.list_for_site(kit.site.id, limit=2)
        rest = await tx.publishes.list_for_site(
            kit.site.id, limit=2, before=page.items[-1].publish.id
        )
        newest = await tx.publishes.newest(kit.site.id)

    assert [record.publish.id for record in page.items] == [ids[2], ids[1]]
    assert page.has_more
    assert ([record.publish.id for record in rest.items], rest.has_more) == ([ids[0]], False)
    assert newest is not None
    assert newest.publish.id == ids[2]


async def test_a_page_never_starts_from_another_sites_publish(
    store: PostgresStore, kit: Kit, other: Kit
) -> None:
    await kit.add()
    theirs = await other.add()

    with pytest.raises(CursorError):
        async with store.transaction() as tx:
            await tx.publishes.list_for_site(kit.site.id, limit=10, before=theirs.id)


@pytest.mark.parametrize(
    ("state", "reason", "outcome", "kept"),
    [
        (None, None, None, True),
        ("ready", None, None, True),
        ("unknown", "unclear", None, True),
        ("unknown", "unclear", "accepted", True),
        ("unknown", "unclear", "ready", True),
        ("unknown", "unclear", "failed", False),
        ("failed", "host_failed", None, False),
    ],
)
async def test_a_build_counts_as_published_unless_its_publish_failed(
    store: PostgresStore,
    kit: Kit,
    state: PublishResultState | None,
    reason: PublishReason | None,
    outcome: PublishOutcome | None,
    kept: bool,
) -> None:
    added = await kit.add()
    if state is not None:
        await kit.finish(added, state, reason)
    if outcome is not None:
        await kit.settle(added, outcome)

    async with store.transaction() as tx:
        assert await tx.publishes.published_builds() == ({kit.build} if kept else frozenset())


async def test_the_build_to_publish_is_the_newest_that_succeeded_in_publish_mode(
    store: PostgresStore, kit: Kit
) -> None:
    newest = await _build(store, kit.site, kit.version, kit.by)
    await _build(store, kit.site, kit.version, kit.by, mode="preview")
    await _build(store, kit.site, kit.version, kit.by, succeeds=False)

    async with store.transaction() as tx:
        found = await tx.builds.newest_to_publish(kit.site.id, kit.version)

    assert found is not None
    assert found.build.id == newest


async def test_a_version_has_no_build_to_publish_under_another_site(
    store: PostgresStore, kit: Kit, other: Kit
) -> None:
    async with store.transaction() as tx:
        assert await tx.builds.newest_to_publish(other.site.id, kit.version) is None


def _hosting(kit: Kit, host_site_id: str, site: UUID | None = None) -> NewHostingRecord:
    return NewHostingRecord(
        client_id=kit.site.client_id,
        site_id=kit.site.id if site is None else site,
        target="fake",
        host_site_id=host_site_id,
        address="https://fictional-falls-1.example",
    )


async def test_a_hosting_site_is_found_for_its_client_and_target_only(
    store: PostgresStore, kit: Kit, other: Kit
) -> None:
    async with store.transaction() as tx:
        added = await tx.publishes.add_hosting(_hosting(kit, "host-1"))

        assert await tx.publishes.hosting(kit.site.client_id, "fake") == added
        assert await tx.publishes.hosting(kit.site.client_id, "another") is None
        assert await tx.publishes.hosting(other.site.client_id, "fake") is None


async def test_a_client_has_one_hosting_site_on_a_host(store: PostgresStore, kit: Kit) -> None:
    with pytest.raises(StoreError, match="uq_hosting_sites_client_id_target"):
        async with store.transaction() as tx:
            await tx.publishes.add_hosting(_hosting(kit, "host-1"))
            await tx.publishes.add_hosting(_hosting(kit, "host-2"))


async def test_two_clients_never_share_a_hosting_site(
    store: PostgresStore, kit: Kit, other: Kit
) -> None:
    with pytest.raises(StoreError, match="uq_hosting_sites_target_host_site_id"):
        async with store.transaction() as tx:
            await tx.publishes.add_hosting(_hosting(kit, "host-1"))
            await tx.publishes.add_hosting(_hosting(other, "host-1"))


async def test_a_hosting_site_serves_a_site_of_its_own_client(
    store: PostgresStore, kit: Kit, other: Kit
) -> None:
    with pytest.raises(StoreError, match="fk_hosting_sites_site_id_client_id"):
        async with store.transaction() as tx:
            await tx.publishes.add_hosting(_hosting(kit, "host-1", site=other.site.id))


async def test_an_activity_entry_can_name_no_other_sites_publish(
    store: PostgresStore, kit: Kit, other: Kit
) -> None:
    theirs = await other.add()

    with pytest.raises(StoreError, match="fk_activity_site_id_publish_id"):
        async with store.transaction() as tx:
            await tx.activity.record(
                site_version_publish_started(
                    actor_id=kit.by,
                    client_id=kit.site.client_id,
                    site_id=kit.site.id,
                    version_id=kit.version,
                    publish_id=theirs.id,
                )
            )
