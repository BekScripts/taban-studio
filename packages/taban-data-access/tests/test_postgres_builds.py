"""Builds and their results in PostgreSQL, connected as the app role."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import TYPE_CHECKING
from uuid import UUID, uuid4

import pytest
from sqlalchemy import text

from taban_domain import (
    BuildAlreadyFinishedError,
    BuildMode,
    BuildNotFoundError,
    BuildOutcome,
    BuildOutput,
    BuildReason,
    NewBuild,
    NewBuildResult,
    Site,
    StoreError,
    site_version_build_started,
)

if TYPE_CHECKING:
    from sqlalchemy.ext.asyncio import AsyncEngine

    from taban_data_access import PostgresStore

pytestmark = pytest.mark.integration


async def _version(store: PostgresStore, site: Site, member: UUID, number: int = 1) -> UUID:
    async with store.transaction() as tx:
        saved = await tx.versions.add(
            site.id,
            number=number,
            site_file={"schema_version": 2},
            schema_version=2,
            note=None,
            saved_by=member,
        )
    return saved.id


def _new_build(site: Site, version: UUID, member: UUID) -> NewBuild:
    return NewBuild(
        site_id=site.id,
        version_id=version,
        mode="publish",
        base_url="https://fictional-falls.example",
        year=2026,
        requested_by=member,
    )


@pytest.fixture
async def version(store: PostgresStore, site: Site, member: UUID) -> UUID:
    """A saved version of the site."""
    return await _version(store, site, member)


async def test_a_new_build_reads_back_with_no_result(
    store: PostgresStore, site: Site, version: UUID, member: UUID
) -> None:
    async with store.transaction() as tx:
        added = await tx.builds.add(_new_build(site, version, member))

    async with store.transaction() as tx:
        found = await tx.builds.get(added.id)

    assert found is not None
    assert (found.build, found.result) == (added, None)
    assert added.base_url == "https://fictional-falls.example"


async def test_a_publish_build_stored_under_the_older_address_rule_still_reads_back(
    store: PostgresStore, app_engine: AsyncEngine, site: Site, version: UUID, member: UUID
) -> None:
    address = "https://fictional-falls.example/shop"
    # Inserted directly: a new build may no longer have a path in its address.
    async with app_engine.begin() as connection:
        build_id = await connection.scalar(
            text(
                "INSERT INTO taban.builds (site_id, version_id, mode, base_url, year, requested_by)"
                " VALUES (:site, :version, 'publish', :address, 2026, :member) RETURNING id"
            ),
            {"site": site.id, "version": version, "address": address, "member": member},
        )

    async with store.transaction() as tx:
        found = await tx.builds.get(build_id)
        unfinished = await tx.builds.unfinished()

    assert found is not None
    assert found.build.base_url == address
    assert unfinished == [found.build]


async def test_an_unknown_build_is_none(store: PostgresStore) -> None:
    async with store.transaction() as tx:
        assert await tx.builds.get(uuid4()) is None


async def test_a_finished_build_reads_back_with_its_reasons_and_output(
    store: PostgresStore, site: Site, version: UUID, member: UUID
) -> None:
    started = datetime(2026, 12, 30, 9, 0, tzinfo=UTC)
    async with store.transaction() as tx:
        build = await tx.builds.add(_new_build(site, version, member))
        finished = await tx.builds.finish(
            NewBuildResult(
                build_id=build.id,
                outcome="succeeded",
                reasons=(
                    BuildReason(
                        code="media.stand_in", message="A stand-in was drawn.", media="van-photo"
                    ),
                ),
                log="out build-site: wrote 12 files to <work>/out",
                exit_code=0,
                started_at=started,
                output=BuildOutput(hash="ab" * 32, file_count=12, bytes=340_000),
            )
        )

    async with store.transaction() as tx:
        found = await tx.builds.get(build.id)

    assert found is not None
    assert found.result == finished
    assert finished.reasons[0].location is None
    assert finished.started_at == started


async def test_a_build_ends_once(
    store: PostgresStore, site: Site, version: UUID, member: UUID
) -> None:
    async with store.transaction() as tx:
        build = await tx.builds.add(_new_build(site, version, member))
        await tx.builds.finish(NewBuildResult(build_id=build.id, outcome="refused"))

    with pytest.raises(BuildAlreadyFinishedError, match="already has a result"):
        async with store.transaction() as tx:
            await tx.builds.finish(
                NewBuildResult(build_id=build.id, outcome="failed", failure="interrupted")
            )


async def test_finishing_an_unknown_build_is_refused(store: PostgresStore) -> None:
    with pytest.raises(BuildNotFoundError, match="no such build"):
        async with store.transaction() as tx:
            await tx.builds.finish(NewBuildResult(build_id=uuid4(), outcome="refused"))


async def test_unfinished_lists_only_builds_with_no_result_oldest_first(
    store: PostgresStore, site: Site, version: UUID, member: UUID
) -> None:
    async with store.transaction() as tx:
        first = await tx.builds.add(_new_build(site, version, member))
    async with store.transaction() as tx:
        done = await tx.builds.add(_new_build(site, version, member))
        await tx.builds.finish(NewBuildResult(build_id=done.id, outcome="refused"))
    async with store.transaction() as tx:
        last = await tx.builds.add(_new_build(site, version, member))

    async with store.transaction() as tx:
        unfinished = await tx.builds.unfinished()

    assert [build.id for build in unfinished] == [first.id, last.id]


async def test_a_build_started_entry_names_its_build(
    store: PostgresStore, site: Site, version: UUID, member: UUID
) -> None:
    async with store.transaction() as tx:
        build = await tx.builds.add(_new_build(site, version, member))
        entry = await tx.activity.record(
            site_version_build_started(
                actor_id=member,
                client_id=site.client_id,
                site_id=site.id,
                version_id=version,
                build_id=build.id,
            )
        )

    async with store.transaction() as tx:
        page = await tx.activity.list_for_client(site.client_id, limit=10)

    assert entry in page.items
    assert entry.build_id == build.id


async def test_a_build_started_entry_must_name_a_build_of_its_version(
    store: PostgresStore, site: Site, version: UUID, member: UUID
) -> None:
    other = await _version(store, site, member, number=2)
    async with store.transaction() as tx:
        build = await tx.builds.add(_new_build(site, other, member))

    with pytest.raises(StoreError, match="fk_activity_version_id_build_id"):
        async with store.transaction() as tx:
            await tx.activity.record(
                site_version_build_started(
                    actor_id=member,
                    client_id=site.client_id,
                    site_id=site.id,
                    version_id=version,
                    build_id=build.id,
                )
            )


async def test_a_build_of_another_sites_version_is_refused(
    store: PostgresStore, site: Site, version: UUID, member: UUID
) -> None:
    async with store.transaction() as tx:
        other_site = await tx.sites.add(site.client_id, "Second site")

    with pytest.raises(StoreError, match="fk_builds_site_id_version_id"):
        async with store.transaction() as tx:
            await tx.builds.add(
                NewBuild(
                    site_id=other_site.id,
                    version_id=version,
                    mode="preview",
                    year=2026,
                    requested_by=member,
                )
            )


async def _finished(
    store: PostgresStore,
    site: Site,
    version: UUID,
    member: UUID,
    *,
    mode: BuildMode,
    outcome: BuildOutcome,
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
        output = (
            BuildOutput(hash="cd" * 32, file_count=1, bytes=1) if outcome == "succeeded" else None
        )
        await tx.builds.finish(
            NewBuildResult(
                build_id=build.id,
                outcome=outcome,
                failure="timed_out" if outcome == "failed" else None,
                output=output,
            )
        )
    return build.id


async def test_latest_succeeded_keeps_the_newest_of_each_site_and_mode(
    store: PostgresStore, site: Site, version: UUID, member: UUID
) -> None:
    publish = [
        await _finished(store, site, version, member, mode="publish", outcome="succeeded")
        for _ in range(3)
    ]
    preview = await _finished(store, site, version, member, mode="preview", outcome="succeeded")
    refused = await _finished(store, site, version, member, mode="publish", outcome="refused")

    async with store.transaction() as tx:
        latest = await tx.builds.latest_succeeded(per_site_and_mode=2)

    assert latest == {publish[1], publish[2], preview}
    assert refused not in latest


async def test_succeeded_since_names_only_builds_that_succeeded_from_then(
    store: PostgresStore, site: Site, version: UUID, member: UUID
) -> None:
    succeeded = await _finished(store, site, version, member, mode="preview", outcome="succeeded")
    await _finished(store, site, version, member, mode="preview", outcome="failed")

    async with store.transaction() as tx:
        since_long_ago = await tx.builds.succeeded_since(datetime(2000, 1, 1, tzinfo=UTC))
        since_far_ahead = await tx.builds.succeeded_since(datetime(9999, 1, 1, tzinfo=UTC))

    assert (since_long_ago, since_far_ahead) == ({succeeded}, frozenset())
