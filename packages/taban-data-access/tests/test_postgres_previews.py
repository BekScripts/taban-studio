"""Previews, their results, settlements and removals, connected as the app role."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any
from uuid import UUID, uuid4

import pytest

from taban_domain import (
    BuildMode,
    Client,
    CursorError,
    NewBuild,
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
    PreviewRemovalAlreadyFinishedError,
    Site,
    StoreError,
    site_version_preview_started,
)

if TYPE_CHECKING:
    from collections.abc import Awaitable, Callable

    from taban_data_access import PostgresStore

pytestmark = pytest.mark.integration

ADDRESS = "https://deploy-1.example"
READY: dict[str, Any] = {"state": "ready", "deploy_id": "deploy-1", "address": ADDRESS}
UNKNOWN: dict[str, Any] = {"state": "unknown", "reason": "unclear", "deploy_id": "deploy-1"}
FAILED: dict[str, Any] = {"state": "failed", "reason": "build_failed"}


class Kit:
    """One site with a version, to preview."""

    def __init__(self, store: PostgresStore, site: Site, version: UUID, by: UUID) -> None:
        self.store, self.site, self.version, self.by = store, site, version, by

    async def build(self, mode: BuildMode = "preview") -> UUID:
        """Record a build: each preview has its own."""
        async with self.store.transaction() as tx:
            build = await tx.builds.add(
                NewBuild(
                    site_id=self.site.id,
                    version_id=self.version,
                    mode=mode,
                    base_url=None if mode == "preview" else "https://fictional-falls.example",
                    year=2026,
                    requested_by=self.by,
                    preview_link=mode == "preview",
                )
            )
        return build.id

    async def add(self, **changes: object) -> Preview:
        """Record a preview."""
        facts: dict[str, object] = {
            "site_id": self.site.id,
            "version_id": self.version,
            "build_id": changes.pop("build_id", None) or await self.build(),
            "target": "fake",
            "requested_by": self.by,
        }
        async with self.store.transaction() as tx:
            return await tx.previews.add(NewPreview.model_validate(facts | changes))

    async def ended(self, result: dict[str, Any], **changes: object) -> Preview:
        """Record a preview and how it ended."""
        preview = await self.add(**changes)
        await self.finish(preview, result)
        return preview

    async def finish(self, preview: Preview, result: dict[str, Any]) -> None:
        """Record how a preview ended."""
        async with self.store.transaction() as tx:
            await tx.previews.finish(NewPreviewResult(preview_id=preview.id, **result))

    async def settle(self, preview: Preview, outcome: Any) -> None:
        """Record what the host proved about an unknown preview."""
        async with self.store.transaction() as tx:
            await tx.previews.settle(
                NewPreviewSettlement(
                    preview_id=preview.id,
                    outcome=outcome,
                    address=ADDRESS if outcome == "ready" else None,
                    settled_by=self.by,
                )
            )

    async def remove(self, preview: Preview, state: Any = None, reason: Any = None) -> UUID:
        """Record a removal, and how it ended if a state is given."""
        async with self.store.transaction() as tx:
            removal = await tx.previews.add_removal(
                NewPreviewRemoval(preview_id=preview.id, requested_by=self.by)
            )
        if state is not None:
            await self.finish_removal(removal.id, state, reason)
        return removal.id

    async def finish_removal(self, removal_id: UUID, state: Any, reason: Any = None) -> None:
        """Record how a removal ended."""
        async with self.store.transaction() as tx:
            await tx.previews.finish_removal(
                NewPreviewRemovalResult(removal_id=removal_id, state=state, reason=reason)
            )

    async def publish(self, *, name: str | None, result: str | None, settled: Any = None) -> None:
        """Record a publish, and how it ended and was settled."""
        build = await self.build("publish")
        async with self.store.transaction() as tx:
            publish = await tx.publishes.add(
                NewPublish(
                    site_id=self.site.id,
                    version_id=self.version,
                    build_id=build,
                    target="fake",
                    hosting_name=name,
                    requested_by=self.by,
                )
            )
            if result is not None:
                reason: Any = {"unknown": "unclear", "failed": "nothing_changed"}.get(result)
                state: Any = result
                await tx.publishes.finish(
                    NewPublishResult(
                        publish_id=publish.id, state=state, reason=reason, deploy_id="deploy-9"
                    )
                )
            if settled is not None:
                await tx.publishes.settle(
                    NewPublishSettlement(publish_id=publish.id, outcome=settled, settled_by=self.by)
                )

    async def claim(self, client: UUID | None = None, target: str = "fake") -> str | None:
        """What may be making the client's hosting site."""
        async with self.store.transaction() as tx:
            return await tx.publishes.hosting_claim(client or self.site.client_id, target)


async def _kit(store: PostgresStore, site: Site, member: UUID) -> Kit:
    async with store.transaction() as tx:
        saved = await tx.versions.add(
            site.id,
            number=1,
            site_file={"schema_version": 2},
            schema_version=2,
            note=None,
            saved_by=member,
        )
    return Kit(store, site, saved.id, member)


@pytest.fixture
async def kit(store: PostgresStore, site: Site, member: UUID) -> Kit:
    """The site, ready to preview."""
    return await _kit(store, site, member)


@pytest.fixture
async def other(
    store: PostgresStore, make_client: Callable[[str], Awaitable[Client]], member: UUID
) -> Kit:
    """Another client's site."""
    client = await make_client("Tinkerford Joinery")
    async with store.transaction() as tx:
        site = await tx.sites.add(client.id, "Main site")
    return await _kit(store, site, member)


async def test_a_preview_is_stored_and_read_back_with_every_part(kit: Kit) -> None:
    preview = await kit.ended(UNKNOWN, hosting_name="fernbrook-1")
    await kit.settle(preview, "ready")
    await kit.remove(preview, "unknown", "still_there")

    async with kit.store.transaction() as tx:
        record = await tx.previews.get(kit.site.id, preview.id)

    assert record is not None
    assert record.preview == preview
    assert preview.hosting_name == "fernbrook-1"
    assert (record.state, record.address, record.deploy_id) == ("ready", ADDRESS, "deploy-1")
    assert record.removal is not None
    assert (record.removal.state, record.removed) == ("unknown", False)


async def test_a_preview_is_not_read_through_another_site(kit: Kit, other: Kit) -> None:
    preview = await kit.add()

    async with kit.store.transaction() as tx:
        assert await tx.previews.get(other.site.id, preview.id) is None
        assert await tx.previews.get(kit.site.id, uuid4()) is None


async def test_each_ending_is_written_once(kit: Kit) -> None:
    preview = await kit.ended(UNKNOWN)
    await kit.settle(preview, "failed")
    removal = await kit.remove(preview, "removed")

    with pytest.raises(PreviewAlreadyFinishedError):
        await kit.finish(preview, READY)
    with pytest.raises(PreviewAlreadySettledError):
        await kit.settle(preview, "ready")
    with pytest.raises(PreviewRemovalAlreadyFinishedError):
        await kit.finish_removal(removal, "removed")


async def test_a_result_needs_its_preview(kit: Kit) -> None:
    with pytest.raises(PreviewNotFoundError):
        async with kit.store.transaction() as tx:
            await tx.previews.finish(NewPreviewResult(preview_id=uuid4(), **FAILED))


@pytest.mark.parametrize("result", [READY, FAILED, None])
async def test_only_an_unknown_preview_can_be_settled(
    kit: Kit, result: dict[str, Any] | None
) -> None:
    preview = await kit.add() if result is None else await kit.ended(result)

    with pytest.raises(StoreError, match="fk_preview_settlements"):
        await kit.settle(preview, "ready")


async def test_a_build_makes_one_preview_of_its_own_version(kit: Kit, other: Kit) -> None:
    preview = await kit.add()

    with pytest.raises(StoreError, match="uq_previews_build_id"):
        await kit.add(build_id=preview.build_id)
    with pytest.raises(StoreError, match="fk_previews_version_id_build_id"):
        await kit.add(build_id=await other.build())


async def test_an_entry_can_not_name_another_sites_preview(kit: Kit, other: Kit) -> None:
    theirs = await other.add()

    with pytest.raises(StoreError, match="fk_activity_site_id_preview_id"):
        async with kit.store.transaction() as tx:
            await tx.activity.record(
                site_version_preview_started(
                    actor_id=kit.by,
                    client_id=kit.site.client_id,
                    site_id=kit.site.id,
                    version_id=kit.version,
                    build_id=await kit.build(),
                    preview_id=theirs.id,
                )
            )


async def test_the_removal_shown_is_the_one_that_worked_or_else_the_newest(kit: Kit) -> None:
    preview = await kit.ended(READY)
    await kit.remove(preview, "unknown", "unclear")
    newest = await kit.remove(preview, "failed", "nothing_changed")

    async with kit.store.transaction() as tx:
        before = await tx.previews.get(kit.site.id, preview.id)
    worked = await kit.remove(preview, "removed")
    await kit.remove(preview, "unknown", "not_seen")
    async with kit.store.transaction() as tx:
        after = await tx.previews.get(kit.site.id, preview.id)

    assert before is not None
    assert before.removal is not None
    assert before.removal.removal.id == newest
    assert after is not None
    assert after.removal is not None
    assert (after.removal.removal.id, after.removed, after.address) == (worked, True, None)


async def test_what_is_pending_is_found_until_it_ends(kit: Kit, other: Kit) -> None:
    first, second = await kit.add(), await other.add()
    shown = await kit.ended(READY)
    removal = await kit.remove(shown)

    async with kit.store.transaction() as tx:
        assert [preview.id for preview in await tx.previews.pending()] == [first.id, second.id]
        assert [found.id for found in await tx.previews.pending_removals()] == [removal]
        mine = await tx.previews.pending_for_client(kit.site.client_id)
    assert mine is not None
    assert mine.preview.id == first.id

    await kit.finish(first, READY)
    await kit.finish_removal(removal, "removed")
    async with kit.store.transaction() as tx:
        assert await tx.previews.pending_for_client(kit.site.client_id) is None
        assert await tx.previews.pending_removals() == []


async def test_only_unsettled_unremoved_unknown_previews_are_counted(kit: Kit, other: Kit) -> None:
    async def count() -> int:
        async with kit.store.transaction() as tx:
            return await tx.previews.count_unknown(kit.site.client_id)

    await kit.add()
    await kit.ended(READY)
    await kit.ended(FAILED)
    await other.ended(UNKNOWN)
    assert await count() == 0
    settled, removed, kept = [await kit.ended(UNKNOWN) for _ in range(3)]
    assert await count() == 3

    await kit.settle(settled, "ready")
    await kit.remove(removed, "unknown", "still_there")
    await kit.remove(kept)
    assert await count() == 2
    await kit.remove(removed, "removed")
    await kit.remove(removed, "unknown", "not_seen")
    assert await count() == 1


async def test_previews_are_paged_newest_first_and_only_through_their_own_site(
    kit: Kit, other: Kit
) -> None:
    made = [(await kit.add()).id for _ in range(3)]
    theirs = await other.add()

    async with kit.store.transaction() as tx:
        page = await tx.previews.list_for_site(kit.site.id, limit=2)
        rest = await tx.previews.list_for_site(
            kit.site.id, limit=2, before=page.items[-1].preview.id
        )
        with pytest.raises(CursorError):
            await tx.previews.list_for_site(kit.site.id, limit=2, before=theirs.id)

    assert ([record.preview.id for record in page.items], page.has_more) == (made[:0:-1], True)
    assert ([record.preview.id for record in rest.items], rest.has_more) == (made[:1], False)


@pytest.mark.parametrize(
    ("result", "settled", "claim"),
    [
        (None, None, "pending"),
        (UNKNOWN, None, "unclear"),
        (UNKNOWN, "ready", "unclear"),
        (READY, None, "unclear"),
        (UNKNOWN, "failed", None),
        (FAILED, None, None),
    ],
)
async def test_a_preview_that_named_a_hosting_site_claims_it_unless_it_failed(
    kit: Kit, other: Kit, result: dict[str, Any] | None, settled: str | None, claim: str | None
) -> None:
    assert await kit.claim() is None
    preview = await kit.add(hosting_name="fernbrook-1")
    if result is not None:
        await kit.finish(preview, result)
    if settled is not None:
        await kit.settle(preview, settled)

    assert await kit.claim() == claim
    assert await kit.claim(other.site.client_id) is None
    assert await kit.claim(target="elsewhere") is None


@pytest.mark.parametrize(
    ("result", "settled", "claim"),
    [
        (None, None, "pending"),
        ("unknown", None, "unclear"),
        ("unknown", "accepted", "unclear"),
        ("unknown", "failed", None),
        ("failed", None, None),
    ],
)
async def test_a_publish_that_named_a_hosting_site_claims_it_the_same_way(
    kit: Kit, result: str | None, settled: str | None, claim: str | None
) -> None:
    await kit.publish(name="fernbrook-1", result=result, settled=settled)

    assert await kit.claim() == claim


async def test_what_named_no_hosting_site_claims_none(kit: Kit) -> None:
    await kit.add()
    await kit.publish(name=None, result=None)

    assert await kit.claim() is None


async def test_something_pending_outweighs_something_unclear(kit: Kit) -> None:
    await kit.ended(UNKNOWN, hosting_name="fernbrook-1")
    await kit.publish(name="fernbrook-2", result=None)

    assert await kit.claim() == "pending"


async def test_a_published_deploy_is_known_by_its_target_and_id(kit: Kit) -> None:
    async with kit.store.transaction() as tx:
        await tx.publishes.add_hosting(
            NewHostingRecord(
                client_id=kit.site.client_id,
                site_id=kit.site.id,
                target="fake",
                host_site_id="host-1",
                address="https://host-1.example",
            )
        )
    await kit.publish(name=None, result="ready")

    async with kit.store.transaction() as tx:
        assert await tx.previews.was_published("fake", "deploy-9")
        assert not await tx.previews.was_published("fake", "deploy-1")
        assert not await tx.previews.was_published("elsewhere", "deploy-9")
