"""Publishing through the service, against a host in memory and a real database.

What matters most is what happens when the host's answer is unclear: nothing
is ever asked twice, nothing unproven is called failed or live, and the client
stays held up until a team member settles it.
"""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from typing import TYPE_CHECKING
from uuid import UUID, uuid4

import pytest

from fake_hosting import SECRET, FakeHosting, Step, deny_network
from taban_data_access import LocalBuildOutputs
from taban_domain import (
    BuildMode,
    ClientArchivedError,
    NewBuild,
    NewBuildResult,
    NewClient,
    PublishFailedError,
    PublishNotAuthorisedError,
    PublishNotFoundError,
    PublishRateLimitedError,
    PublishRecord,
    PublishRecordNotFoundError,
    PublishTargetError,
    PublishUnexpectedError,
    SiteNotFoundError,
    SiteVersionNotFoundError,
    StoreUnavailableError,
)
from taban_services import (
    RECORD_PAUSES,
    BuildNeededError,
    CannotRestoreError,
    ClientService,
    HostingSiteUnclearError,
    HostingTarget,
    HostUnavailableError,
    OtherSiteError,
    PublishesBusyError,
    PublishInProgressError,
    PublishNotRecordedError,
    PublishService,
    PublishUnresolvedError,
    SiteService,
    StillWorkingError,
    published_builds,
)

if TYPE_CHECKING:
    from collections.abc import AsyncIterator, Callable
    from pathlib import Path

    from taban_data_access import PostgresStore
    from taban_domain import ActivityEntry, Store, Transaction

pytestmark = pytest.mark.integration


@dataclass
class World:
    """A database, an outputs folder and a host, with helpers to fill them."""

    store: PostgresStore
    outputs: LocalBuildOutputs
    folder: Path
    member: UUID
    host: FakeHosting = field(default_factory=FakeHosting)

    def service(self, **options: object) -> PublishService:
        """A publish service on this world."""
        store = options.pop("store", self.store)
        return PublishService(
            store,  # type: ignore[arg-type]  # a test may give a failing one
            hosting=HostingTarget("fake", self.host),
            outputs=self.outputs,
            **options,  # type: ignore[arg-type]  # each test names real options
        )

    async def client(self, name: str = "Fernbrook Gutters") -> UUID:
        """A fictional client."""
        client = await ClientService(self.store).create(
            NewClient(name=name, business_kind="trade"), by=self.member
        )
        return client.id

    async def ready(self, client_id: UUID | None = None) -> Ready:
        """A site with one version and a finished publish build of it."""
        client_id = client_id or await self.client()
        site = await SiteService(self.store).create(client_id, "Main", by=self.member)
        version = await self.version(site.id)
        return Ready(client_id, site.id, version, await self.build(site.id, version))

    async def version(self, site_id: UUID, number: int = 1) -> UUID:
        """A version of a site."""
        async with self.store.transaction() as tx:
            saved = await tx.versions.add(
                site_id,
                number=number,
                site_file={"schema_version": 2},
                schema_version=2,
                note=None,
                saved_by=self.member,
            )
        return saved.id

    async def build(self, site_id: UUID, version_id: UUID, mode: BuildMode = "publish") -> UUID:
        """A finished build of a version, with its output kept."""
        async with self.store.transaction() as tx:
            build = await tx.builds.add(
                NewBuild(
                    site_id=site_id,
                    version_id=version_id,
                    mode=mode,
                    base_url="https://fernbrook-gutters.example",
                    year=2026,
                    requested_by=self.member,
                )
            )
        made = self.folder / str(build.id)
        made.mkdir()
        (made / "index.html").write_text(f"<h1>{build.id}</h1>\n")
        output = await self.outputs.keep(build.id, made)
        async with self.store.transaction() as tx:
            await tx.builds.finish(
                NewBuildResult(build_id=build.id, outcome="succeeded", output=output)
            )
        return build.id

    async def publish(self, service: PublishService, ready: Ready) -> PublishRecord:
        """Publish a site's version and run it to its end."""
        await service.publish(ready.site, ready.version, by=self.member)
        return await self.run(service, ready.site)

    async def run(self, service: PublishService, site_id: UUID) -> PublishRecord:
        """Run the next queued publish and read it back."""
        queued = await service.next()
        await service.run(queued)
        return await self.read(site_id, queued.publish.id)

    async def read(self, site_id: UUID, publish_id: UUID) -> PublishRecord:
        """Read a publish."""
        async with self.store.transaction() as tx:
            record = await tx.publishes.get(site_id, publish_id)
        assert record is not None
        return record

    async def count(self, site_id: UUID) -> int:
        """How many publishes a site has."""
        async with self.store.transaction() as tx:
            return len((await tx.publishes.list_for_site(site_id, limit=100)).items)

    async def activity(self, client_id: UUID) -> list[ActivityEntry]:
        """The client's entries about publishes, newest first."""
        async with self.store.transaction() as tx:
            entries = (await tx.activity.list_for_client(client_id, limit=100)).items
        return [entry for entry in entries if entry.publish_id is not None]


@dataclass(frozen=True)
class Ready:
    """A site that can be published."""

    client: UUID
    site: UUID
    version: UUID
    build: UUID


@pytest.fixture(autouse=True)
def _no_network(monkeypatch: pytest.MonkeyPatch) -> None:
    deny_network(monkeypatch)


@pytest.fixture
def world(store: PostgresStore, member: UUID, tmp_path: Path) -> World:
    made = tmp_path / "made"
    made.mkdir()
    return World(store, LocalBuildOutputs(tmp_path / "builds"), made, member)


def _ended(record: PublishRecord) -> tuple[str, str | None]:
    return record.state, None if record.result is None else record.result.reason


# --- publishing


async def test_a_first_publish_makes_the_clients_hosting_site_and_goes_live(world: World) -> None:
    ready = await world.ready()
    service = world.service(suffix=lambda: "k3x9")

    started = await service.publish(ready.site, ready.version, by=world.member)
    done = await world.run(service, ready.site)

    assert (started.state, started.publish.hosting_name) == ("pending", "fernbrook-gutters-k3x9")
    assert _ended(done) == ("ready", None)
    assert (done.publish.build_id, done.deploy_id) == (ready.build, "deploy-2")
    assert world.host.calls == [
        ("create_site", "fernbrook-gutters-k3x9"),
        ("deploy", "host-site-1", "False"),
    ]
    async with world.store.transaction() as tx:
        hosting = await tx.publishes.hosting(ready.client, "fake")
    assert hosting is not None
    assert (hosting.host_site_id, hosting.site_id) == ("host-site-1", ready.site)


async def test_a_second_publish_uses_the_same_hosting_site(world: World) -> None:
    ready = await world.ready()
    service = world.service()
    await world.publish(service, ready)

    done = await world.publish(service, ready)

    assert (_ended(done), done.publish.hosting_name) == (("ready", None), None)
    assert (world.host.count("create_site"), world.host.count("deploy")) == (1, 2)


async def test_a_publish_deploys_the_newest_publish_build_never_a_preview(world: World) -> None:
    ready = await world.ready()
    newest = await world.build(ready.site, ready.version)
    await world.build(ready.site, ready.version, mode="preview")

    started = await world.service().publish(ready.site, ready.version, by=world.member)

    assert started.publish.build_id == newest


async def test_starting_a_publish_records_one_activity_entry(world: World) -> None:
    ready = await world.ready()

    done = await world.publish(world.service(), ready)

    entries = await world.activity(ready.client)
    assert [(entry.kind, entry.publish_id, entry.actor_id) for entry in entries] == [
        ("site_version.publish_started", done.publish.id, world.member)
    ]


async def test_an_unknown_site_or_another_sites_version_is_refused(world: World) -> None:
    ready, other = await world.ready(), await world.ready()
    service = world.service()

    with pytest.raises(SiteNotFoundError):
        await service.publish(uuid4(), ready.version, by=world.member)
    with pytest.raises(SiteVersionNotFoundError):
        await service.publish(ready.site, other.version, by=world.member)

    assert await world.count(ready.site) == 0


async def test_an_archived_client_is_not_published(world: World) -> None:
    ready = await world.ready()
    await ClientService(world.store).archive(ready.client, by=world.member)

    with pytest.raises(ClientArchivedError):
        await world.service().publish(ready.site, ready.version, by=world.member)


async def test_a_version_with_only_a_preview_build_is_not_published(world: World) -> None:
    ready = await world.ready()
    version = await world.version(ready.site, number=2)
    await world.build(ready.site, version, mode="preview")

    with pytest.raises(BuildNeededError):
        await world.service().publish(ready.site, version, by=world.member)


async def test_a_version_whose_output_is_gone_is_not_published(world: World) -> None:
    ready = await world.ready()
    await world.outputs.remove(ready.build)

    with pytest.raises(BuildNeededError):
        await world.service().publish(ready.site, ready.version, by=world.member)


async def _altered(world: World, build_id: UUID) -> None:
    folder = await world.outputs.path(build_id)
    assert folder is not None
    (folder / "index.html").write_text("changed")


async def _emptied(world: World, build_id: UUID) -> None:
    folder = await world.outputs.path(build_id)
    assert folder is not None
    (folder / "index.html").unlink()


async def _removed(world: World, build_id: UUID) -> None:
    await world.outputs.remove(build_id)


@pytest.mark.parametrize(
    ("spoil", "reason"),
    [(_altered, "output_changed"), (_emptied, "output_changed"), (_removed, "output_missing")],
)
async def test_an_output_that_is_not_what_was_built_fails_without_asking_the_host(
    world: World, spoil: Callable[[World, UUID], object], reason: str
) -> None:
    ready = await world.ready()
    service = world.service()
    await service.publish(ready.site, ready.version, by=world.member)
    result = spoil(world, ready.build)
    assert asyncio.iscoroutine(result)
    await result

    done = await world.run(service, ready.site)

    assert _ended(done) == ("failed", reason)
    assert world.host.calls == []


async def test_a_full_queue_refuses_and_records_nothing(world: World) -> None:
    first, second = await world.ready(), await world.ready()
    service = world.service(queue_limit=1)
    await service.publish(first.site, first.version, by=world.member)

    with pytest.raises(PublishesBusyError):
        await service.publish(second.site, second.version, by=world.member)

    assert await world.count(second.site) == 0


async def test_a_refused_start_gives_its_place_in_the_queue_back(world: World) -> None:
    ready = await world.ready()
    service = world.service(queue_limit=1)
    with pytest.raises(SiteNotFoundError):
        await service.publish(uuid4(), ready.version, by=world.member)

    assert (await service.publish(ready.site, ready.version, by=world.member)).state == "pending"


# --- one at a time


async def test_only_one_of_many_starts_at_once_wins(world: World) -> None:
    ready = await world.ready()
    service = world.service()

    outcomes = await asyncio.gather(
        *(service.publish(ready.site, ready.version, by=world.member) for _ in range(8)),
        return_exceptions=True,
    )

    assert sum(isinstance(outcome, PublishRecord) for outcome in outcomes) == 1
    assert sum(isinstance(outcome, PublishInProgressError) for outcome in outcomes) == 7
    assert await world.count(ready.site) == 1


async def test_two_sites_of_one_client_never_start_together(world: World) -> None:
    first = await world.ready()
    second = await world.ready(first.client)
    service = world.service()

    outcomes = await asyncio.gather(
        *(
            service.publish(ready.site, ready.version, by=world.member)
            for ready in (first, second) * 4
        ),
        return_exceptions=True,
    )

    assert sum(isinstance(outcome, PublishRecord) for outcome in outcomes) == 1
    assert await world.count(first.site) + await world.count(second.site) == 1


async def test_starting_a_publish_never_deadlocks_with_saving_a_version(
    world: World, current_file: dict[str, object]
) -> None:
    ready = await world.ready()
    service, sites = world.service(), SiteService(world.store)

    async def save() -> None:
        current = (await sites.get(ready.site)).site.current_version_id
        await sites.save_version(
            ready.site,
            base_version_id=current,
            site_file=current_file,
            note=None,
            by=world.member,
        )

    for _ in range(5):
        # A deadlock is one side's StoreUnavailableError, which gather raises.
        await asyncio.gather(service.publish(ready.site, ready.version, by=world.member), save())
        await world.run(service, ready.site)


async def test_one_client_does_not_hold_up_another(world: World) -> None:
    held, free = await world.ready(), await world.ready()
    service = world.service()
    world.host.then(Step(error=PublishUnexpectedError("unclear")))
    await world.publish(service, held)

    assert _ended(await world.publish(service, free)) == ("ready", None)


async def test_a_second_site_of_a_client_can_not_take_over_its_hosting_site(world: World) -> None:
    first = await world.ready()
    second = await world.ready(first.client)
    service = world.service()
    await world.publish(service, first)

    with pytest.raises(OtherSiteError):
        await service.publish(second.site, second.version, by=world.member)

    assert world.host.count("deploy") == 1


# --- when the host's answer is unclear


UNCLEAR = [
    PublishTargetError(f"refused at {SECRET}"),
    PublishNotAuthorisedError(f"refused at {SECRET}"),
    PublishNotFoundError(f"gone at {SECRET}"),
    PublishRateLimitedError(f"slow down {SECRET}", retry_after=1.0),
    PublishFailedError(f"processing failed at {SECRET}"),
    PublishUnexpectedError(f"timed out at {SECRET}"),
]


@pytest.mark.parametrize("lands", [True, False], ids=["landed", "did not land"])
@pytest.mark.parametrize("error", UNCLEAR, ids=lambda error: type(error).__name__)
async def test_an_error_that_proves_nothing_ends_unknown_and_is_asked_once(
    world: World, error: PublishTargetError, lands: bool
) -> None:
    # Raised with the defaults, as the real client raises its errors today.
    ready = await world.ready()
    service = world.service()
    world.host.then(Step(lands=lands, error=error))

    done = await world.publish(service, ready)

    assert _ended(done) == ("unknown", "unclear")
    assert world.host.count("deploy") == 1
    with pytest.raises(PublishUnresolvedError):
        await service.publish(ready.site, ready.version, by=world.member)


async def test_an_error_that_names_the_deploy_keeps_its_id(world: World) -> None:
    ready = await world.ready()
    world.host.then(Step(error=PublishUnexpectedError("unclear", deploy_id="deploy-2")))

    done = await world.publish(world.service(), ready)

    assert (_ended(done), done.deploy_id) == (("unknown", "unclear"), "deploy-2")


async def test_a_refusal_that_changed_nothing_fails_and_frees_the_client(world: World) -> None:
    ready = await world.ready()
    service = world.service()
    world.host.then(Step(lands=False, error=PublishFailedError("no", nothing_changed=True)))

    done = await world.publish(service, ready)

    assert _ended(done) == ("failed", "nothing_changed")
    assert _ended(await world.publish(service, ready)) == ("ready", None)


@pytest.mark.parametrize(
    ("answer", "ended"),
    [
        ({"state": "pending"}, ("unknown", "still_working")),
        ({"state": "failed", "live": False}, ("failed", "host_failed")),
        ({"live": None}, ("ready", None)),
        ({"live": False}, ("unknown", "not_confirmed")),
        ({"draft": True}, ("unknown", "wrong_answer")),
        ({"site_id": "host-site-99"}, ("unknown", "wrong_answer")),
    ],
)
async def test_an_answer_is_recorded_as_what_it_proves(
    world: World, answer: dict[str, object], ended: tuple[str, str | None]
) -> None:
    ready = await world.ready()
    world.host.then(Step(answer=answer))

    done = await world.publish(world.service(), ready)

    assert _ended(done) == ended
    # Another hosting site's deploy is not this publish's to remember.
    assert done.deploy_id == (None if "site_id" in answer else "deploy-2")


async def test_a_host_that_never_answers_ends_unknown(world: World) -> None:
    ready = await world.ready()
    world.host.then(Step(hangs=True))

    done = await world.publish(world.service(host_seconds=0.05), ready)

    assert _ended(done) == ("unknown", "timed_out")


async def test_a_bug_in_the_target_ends_unknown(world: World) -> None:
    ready = await world.ready()
    world.host.then(Step(error=ZeroDivisionError("a bug")))

    assert _ended(await world.publish(world.service(), ready)) == ("unknown", "internal")


# --- when the hosting site's creation is unclear


def _creation_fails(host: FakeHosting) -> None:
    host.create_error = PublishUnexpectedError(f"unclear {SECRET}")


def _creation_hangs(host: FakeHosting) -> None:
    host.create_hangs = True


@pytest.mark.parametrize("spoil", [_creation_fails, _creation_hangs])
async def test_an_unclear_hosting_site_is_unknown_and_nothing_is_deployed(
    world: World, spoil: Callable[[FakeHosting], None]
) -> None:
    ready = await world.ready()
    spoil(world.host)

    done = await world.publish(world.service(host_seconds=0.05), ready)

    assert _ended(done) == ("unknown", "hosting_site_unclear")
    assert (world.host.count("create_site"), world.host.count("deploy")) == (1, 0)
    # The name was recorded before the host was asked, so it can be looked for.
    assert ("create_site", done.publish.hosting_name) in world.host.calls


async def test_an_unclear_hosting_site_can_not_be_accepted(world: World) -> None:
    ready = await world.ready()
    service = world.service()
    _creation_fails(world.host)
    done = await world.publish(service, ready)

    with pytest.raises(HostingSiteUnclearError):
        await service.reconcile(ready.site, done.publish.id, accept_unknown=True, by=world.member)

    assert (await world.read(ready.site, done.publish.id)).unsettled
    with pytest.raises(PublishUnresolvedError):
        await service.publish(ready.site, ready.version, by=world.member)
    assert world.host.count("create_site") == 1


async def test_a_first_publish_cut_short_before_its_hosting_site_can_not_be_accepted(
    world: World,
) -> None:
    ready = await world.ready()
    started = await world.service().publish(ready.site, ready.version, by=world.member)
    service = world.service()
    await service.recover()

    with pytest.raises(HostingSiteUnclearError):
        await service.reconcile(
            ready.site, started.publish.id, accept_unknown=True, by=world.member
        )


async def test_a_hosting_site_certainly_not_made_fails_and_the_next_publish_makes_one(
    world: World,
) -> None:
    ready = await world.ready()
    service = world.service()
    world.host.create_lands = False
    world.host.create_error = PublishNotAuthorisedError("no", nothing_changed=True)

    assert _ended(await world.publish(service, ready)) == ("failed", "nothing_changed")

    world.host.create_error = None
    assert _ended(await world.publish(service, ready)) == ("ready", None)


async def test_a_hosting_site_is_remembered_when_its_first_deploy_is_unclear(world: World) -> None:
    ready = await world.ready()
    service = world.service()
    world.host.then(Step(lands=False, error=PublishUnexpectedError("unclear")))
    done = await world.publish(service, ready)
    await service.reconcile(ready.site, done.publish.id, accept_unknown=True, by=world.member)

    assert _ended(await world.publish(service, ready)) == ("ready", None)
    assert world.host.count("create_site") == 1


# --- rolling back


async def _two_publishes(world: World, service: PublishService) -> tuple[Ready, PublishRecord]:
    """Two versions published, the first of them returned."""
    ready = await world.ready()
    first = await world.publish(service, ready)
    version = await world.version(ready.site, number=2)
    build = await world.build(ready.site, version)
    await world.publish(service, Ready(ready.client, ready.site, version, build))
    return ready, first


async def test_a_rollback_makes_the_earlier_deploy_live_again(world: World) -> None:
    service = world.service()
    ready, first = await _two_publishes(world, service)
    # The build's folder may be long gone: the host still has the deploy.
    await world.outputs.remove(ready.build)

    started = await service.roll_back(ready.site, first.publish.id, by=world.member)
    done = await world.run(service, ready.site)

    assert started.publish.restores_id == first.publish.id
    assert (_ended(done), done.deploy_id) == (("ready", None), first.deploy_id)
    assert (done.publish.version_id, done.publish.build_id) == (ready.version, ready.build)
    assert first.deploy_id is not None
    assert world.host.calls[-1] == ("restore_deploy", "host-site-1", first.deploy_id)
    assert world.host.live == {"host-site-1": first.deploy_id}
    entries = await world.activity(ready.client)
    assert (entries[0].kind, entries[0].publish_id, entries[0].version_id) == (
        "site_version.rollback_started",
        done.publish.id,
        ready.version,
    )


@pytest.mark.parametrize(
    ("answer", "reason"),
    [
        ({"live": None}, "not_confirmed"),
        ({"live": False}, "not_confirmed"),
        ({"deploy_id": "deploy-99"}, "wrong_answer"),
        ({"site_id": "host-site-99"}, "wrong_answer"),
        ({"draft": True}, "wrong_answer"),
    ],
)
async def test_a_rollback_the_host_does_not_confirm_is_unknown(
    world: World, answer: dict[str, object], reason: str
) -> None:
    service = world.service()
    ready, first = await _two_publishes(world, service)
    world.host.then(Step(answer=answer))
    await service.roll_back(ready.site, first.publish.id, by=world.member)

    done = await world.run(service, ready.site)

    assert _ended(done) == ("unknown", reason)
    # Which deploy was wanted is known, so it can still be asked about.
    assert done.deploy_id == first.deploy_id


async def test_an_unclear_rollback_is_asked_once(world: World) -> None:
    service = world.service()
    ready, first = await _two_publishes(world, service)
    world.host.then(Step(error=PublishRateLimitedError("slow down")))
    await service.roll_back(ready.site, first.publish.id, by=world.member)

    done = await world.run(service, ready.site)

    assert _ended(done) == ("unknown", "unclear")
    assert world.host.count("restore_deploy") == 1


async def test_the_newest_publish_can_not_be_gone_back_to(world: World) -> None:
    ready = await world.ready()
    service = world.service()
    only = await world.publish(service, ready)

    with pytest.raises(CannotRestoreError):
        await service.roll_back(ready.site, only.publish.id, by=world.member)


async def test_a_publish_that_never_went_live_can_not_be_gone_back_to(world: World) -> None:
    ready = await world.ready()
    service = world.service()
    world.host.then(Step(lands=False, answer={"state": "failed", "live": None}))
    failed = await world.publish(service, ready)
    await world.publish(service, ready)

    with pytest.raises(CannotRestoreError):
        await service.roll_back(ready.site, failed.publish.id, by=world.member)


async def test_another_sites_publish_can_not_be_gone_back_to(world: World) -> None:
    service = world.service()
    ready, _ = await _two_publishes(world, service)
    _, theirs = await _two_publishes(world, service)

    with pytest.raises(PublishRecordNotFoundError):
        await service.roll_back(ready.site, theirs.publish.id, by=world.member)

    assert world.host.count("restore_deploy") == 0


async def test_an_archived_client_is_not_rolled_back(world: World) -> None:
    service = world.service()
    ready, first = await _two_publishes(world, service)
    await ClientService(world.store).archive(ready.client, by=world.member)

    with pytest.raises(ClientArchivedError):
        await service.roll_back(ready.site, first.publish.id, by=world.member)


async def test_a_rollback_waits_for_the_publish_in_the_way(world: World) -> None:
    service = world.service()
    ready, first = await _two_publishes(world, service)
    await service.publish(ready.site, ready.version, by=world.member)

    with pytest.raises(PublishInProgressError):
        await service.roll_back(ready.site, first.publish.id, by=world.member)


# --- reconciling


async def _unknown(
    world: World, service: PublishService, *, deploy_id: str | None = "deploy-2"
) -> tuple[Ready, UUID]:
    """A publish that landed, but whose ending is unknown."""
    ready = await world.ready()
    world.host.then(Step(error=PublishUnexpectedError("unclear", deploy_id=deploy_id)))
    done = await world.publish(service, ready)
    return ready, done.publish.id


@pytest.mark.parametrize(
    ("says", "state", "outcome"),
    [
        ({}, "ready", "ready"),
        ({"live": None}, "ready", "ready"),
        ({"state": "failed", "live": None}, "failed", "failed"),
        ({"state": "pending"}, "unknown", None),
        ({"live": False}, "unknown", None),
        ({"draft": True}, "unknown", None),
        ({"site_id": "host-site-99"}, "unknown", None),
    ],
)
async def test_reconciling_settles_only_what_the_host_proves(
    world: World, says: dict[str, object], state: str, outcome: str | None
) -> None:
    service = world.service()
    ready, publish_id = await _unknown(world, service)
    world.host.set("deploy-2", **says)

    record = await service.reconcile(ready.site, publish_id, accept_unknown=False, by=world.member)

    assert record.state == state
    assert (None if record.settlement is None else record.settlement.outcome) == outcome
    assert record.unsettled is (outcome is None)
    assert (world.host.count("get_deploy"), world.host.count("deploy")) == (1, 1)


@pytest.mark.parametrize(
    ("live", "outcome"), [(True, "ready"), (None, None), (False, None)], ids=str
)
async def test_reconciling_a_rollback_needs_the_host_to_say_it_is_live(
    world: World, live: bool | None, outcome: str | None
) -> None:
    service = world.service()
    ready, first = await _two_publishes(world, service)
    world.host.then(Step(error=PublishUnexpectedError("unclear")))
    await service.roll_back(ready.site, first.publish.id, by=world.member)
    done = await world.run(service, ready.site)
    assert first.deploy_id is not None
    world.host.set(first.deploy_id, live=live)

    record = await service.reconcile(
        ready.site, done.publish.id, accept_unknown=False, by=world.member
    )

    assert (None if record.settlement is None else record.settlement.outcome) == outcome


async def test_what_the_host_settles_frees_the_client_without_an_activity_entry(
    world: World,
) -> None:
    service = world.service()
    ready, publish_id = await _unknown(world, service)
    before = await world.activity(ready.client)

    await service.reconcile(ready.site, publish_id, accept_unknown=False, by=world.member)

    assert await world.activity(ready.client) == before
    assert _ended(await world.publish(service, ready)) == ("ready", None)


async def test_a_publish_with_no_deploy_id_stays_unknown_until_it_is_accepted(
    world: World,
) -> None:
    service = world.service()
    ready, publish_id = await _unknown(world, service, deploy_id=None)

    looked = await service.reconcile(ready.site, publish_id, accept_unknown=False, by=world.member)
    assert (looked.state, looked.unsettled) == ("unknown", True)

    accepted = await service.reconcile(ready.site, publish_id, accept_unknown=True, by=world.member)

    assert accepted.settlement is not None
    assert (accepted.state, accepted.settlement.outcome, accepted.settlement.settled_by) == (
        "unknown",
        "accepted",
        world.member,
    )
    entries = await world.activity(ready.client)
    assert (entries[0].kind, entries[0].publish_id) == (
        "site_version.publish_accepted",
        publish_id,
    )
    # Accepting asks for nothing by itself; the next publish is one new deploy.
    assert world.host.count("deploy") == 1
    assert _ended(await world.publish(service, ready)) == ("ready", None)
    assert world.host.count("deploy") == 2


async def test_a_deploy_the_host_does_not_have_can_be_accepted(world: World) -> None:
    service = world.service()
    ready, publish_id = await _unknown(world, service, deploy_id="deploy-gone")

    record = await service.reconcile(ready.site, publish_id, accept_unknown=True, by=world.member)

    assert record.settlement is not None
    assert record.settlement.outcome == "accepted"


async def test_what_the_host_proves_wins_over_accepting(world: World) -> None:
    service = world.service()
    ready, publish_id = await _unknown(world, service)

    record = await service.reconcile(ready.site, publish_id, accept_unknown=True, by=world.member)

    assert record.state == "ready"


async def test_a_deploy_still_being_worked_on_can_not_be_accepted(world: World) -> None:
    service = world.service()
    ready, publish_id = await _unknown(world, service)
    world.host.set("deploy-2", state="pending")

    with pytest.raises(StillWorkingError):
        await service.reconcile(ready.site, publish_id, accept_unknown=True, by=world.member)

    assert (await world.read(ready.site, publish_id)).unsettled


@pytest.mark.parametrize("accept", [True, False])
@pytest.mark.parametrize("hangs", [True, False])
async def test_a_host_that_can_not_be_asked_changes_nothing(
    world: World, hangs: bool, accept: bool
) -> None:
    service = world.service(read_seconds=0.05)
    ready, publish_id = await _unknown(world, service)
    world.host.read_hangs = hangs
    world.host.read_error = PublishRateLimitedError(f"slow down {SECRET}")

    with pytest.raises(HostUnavailableError) as caught:
        await service.reconcile(ready.site, publish_id, accept_unknown=accept, by=world.member)

    assert SECRET not in str(caught.value)
    assert (await world.read(ready.site, publish_id)).unsettled


async def test_a_settled_publish_is_returned_without_asking_the_host(world: World) -> None:
    ready = await world.ready()
    service = world.service()
    done = await world.publish(service, ready)

    again = await service.reconcile(
        ready.site, done.publish.id, accept_unknown=True, by=world.member
    )

    assert again == done
    assert world.host.count("get_deploy") == 0


async def test_a_publish_that_has_not_ended_can_not_be_reconciled(world: World) -> None:
    ready = await world.ready()
    service = world.service()
    started = await service.publish(ready.site, ready.version, by=world.member)

    with pytest.raises(PublishInProgressError):
        await service.reconcile(
            ready.site, started.publish.id, accept_unknown=True, by=world.member
        )


async def test_another_sites_publish_can_not_be_reconciled(world: World) -> None:
    service = world.service()
    _, publish_id = await _unknown(world, service)
    other = await world.ready()

    with pytest.raises(PublishRecordNotFoundError):
        await service.reconcile(other.site, publish_id, accept_unknown=True, by=world.member)

    assert world.host.count("get_deploy") == 0


async def test_reconciling_twice_at_once_settles_once(world: World) -> None:
    service = world.service()
    ready, publish_id = await _unknown(world, service, deploy_id=None)

    records = await asyncio.gather(
        *(
            service.reconcile(ready.site, publish_id, accept_unknown=True, by=world.member)
            for _ in range(6)
        )
    )

    assert len({record.settlement for record in records}) == 1
    entries = await world.activity(ready.client)
    assert [entry.kind for entry in entries].count("site_version.publish_accepted") == 1


async def test_an_archived_clients_publish_can_still_be_reconciled(world: World) -> None:
    service = world.service()
    ready, publish_id = await _unknown(world, service)
    await ClientService(world.store).archive(ready.client, by=world.member)

    record = await service.reconcile(ready.site, publish_id, accept_unknown=False, by=world.member)

    assert record.state == "ready"


# --- when the database or the process fails


@dataclass
class FlakyStore:
    """A store that can't be reached for the next `failures` transactions."""

    store: Store
    failures: int = 0
    commits_first: bool = False
    pauses: list[float] = field(default_factory=list)

    @asynccontextmanager
    async def transaction(self) -> AsyncIterator[Transaction]:
        failing = self.failures > 0
        self.failures -= failing
        if failing and not self.commits_first:
            raise StoreUnavailableError("the database can't be reached")
        async with self.store.transaction() as tx:
            yield tx
        if failing:
            raise StoreUnavailableError("the answer to the commit was lost")

    async def pause(self, seconds: float) -> None:
        self.pauses.append(seconds)


@pytest.mark.parametrize("commits_first", [True, False])
async def test_writing_the_result_is_tried_again_and_the_host_is_not_asked_again(
    world: World, commits_first: bool
) -> None:
    ready = await world.ready()
    await world.publish(world.service(), ready)
    flaky = FlakyStore(world.store, commits_first=commits_first)
    service = world.service(store=flaky, pause=flaky.pause)
    await service.publish(ready.site, ready.version, by=world.member)
    flaky.failures = 3

    done = await world.run(service, ready.site)

    assert _ended(done) == ("ready", None)
    assert flaky.pauses == list(RECORD_PAUSES)[: len(flaky.pauses)]
    assert len(flaky.pauses) == 3
    assert world.host.count("deploy") == 2


async def test_recording_a_new_hosting_site_is_tried_again_and_it_is_made_once(
    world: World,
) -> None:
    ready = await world.ready()
    flaky = FlakyStore(world.store, commits_first=True)
    service = world.service(store=flaky, pause=flaky.pause)
    await service.publish(ready.site, ready.version, by=world.member)
    flaky.failures = 2

    done = await world.run(service, ready.site)

    assert _ended(done) == ("ready", None)
    assert world.host.count("create_site") == 1


async def test_a_result_that_can_not_be_written_leaves_it_pending_and_the_restart_unknown(
    world: World,
) -> None:
    ready = await world.ready()
    await world.publish(world.service(), ready)
    flaky = FlakyStore(world.store)
    service = world.service(store=flaky, pause=flaky.pause)
    started = await service.publish(ready.site, ready.version, by=world.member)
    flaky.failures = 99
    queued = await service.next()

    with pytest.raises(PublishNotRecordedError) as caught:
        await service.run(queued)

    # The id is what somebody would look for on the host, so it reaches the log.
    assert caught.value.deploy_id == "deploy-3"
    assert (await world.read(ready.site, started.publish.id)).state == "pending"
    assert await world.service().recover() == 1
    record = await world.read(ready.site, started.publish.id)
    assert _ended(record) == ("unknown", "interrupted")
    assert world.host.count("deploy") == 2


async def test_a_restart_leaves_finished_publishes_alone(world: World) -> None:
    ready = await world.ready()
    done = await world.publish(world.service(), ready)

    assert await world.service().recover() == 0
    assert await world.read(ready.site, done.publish.id) == done


async def test_a_rollback_cut_short_can_still_be_settled_by_the_host(world: World) -> None:
    service = world.service()
    ready, first = await _two_publishes(world, service)
    started = await service.roll_back(ready.site, first.publish.id, by=world.member)
    # The host carried it out, and the process died before writing that down.
    assert first.deploy_id is not None
    await world.host.restore_deploy("host-site-1", first.deploy_id)
    restarted = world.service()
    await restarted.recover()

    record = await restarted.reconcile(
        ready.site, started.publish.id, accept_unknown=False, by=world.member
    )

    assert _ended(record) == ("ready", "interrupted")


async def test_cancelling_a_running_publish_leaves_it_pending(world: World) -> None:
    ready = await world.ready()
    service = world.service()
    world.host.gate = asyncio.Event()
    started = await service.publish(ready.site, ready.version, by=world.member)
    running = asyncio.create_task(service.run(await service.next()))
    async with asyncio.timeout(10):
        while world.host.count("deploy") == 0:
            await asyncio.sleep(0.01)

    running.cancel()

    with pytest.raises(asyncio.CancelledError):
        await running
    assert (await world.read(ready.site, started.publish.id)).state == "pending"


# --- reading, and keeping what is published


async def test_an_unknown_sites_publishes_are_not_listed(world: World) -> None:
    with pytest.raises(SiteNotFoundError):
        await world.service().list_for_site(uuid4(), limit=10)


async def test_a_published_build_is_protected_from_pruning_until_it_is_proven_failed(
    world: World,
) -> None:
    live, failed = await world.ready(), await world.ready()
    service = world.service()
    await world.publish(service, live)
    world.host.then(Step(lands=False, error=PublishFailedError("no", nothing_changed=True)))
    await world.publish(service, failed)

    assert await published_builds(world.store) == {live.build}
