"""Preview links through the service, against a host in memory and a real database.

What matters most: a preview can only ever be a draft, so the live site never
changes; an unclear answer is never asked again and never called failed, ready
or removed; and nothing a team member wrote for the team reaches a client.

The test marked `slow` builds a real site with the real builder, Node and all,
and reads every file the host was given.
"""

from __future__ import annotations

import asyncio
import copy
import json
import shutil
from contextlib import asynccontextmanager
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import TYPE_CHECKING, Any
from uuid import UUID, uuid4

import pytest
from sqlalchemy import text

from fake_hosting import SECRET, FakeHosting, PreviewHosting, Step, deny_network
from taban_api_clients import NodeSiteBuilder
from taban_data_access import FileBuildLock, LocalBuildOutputs, LocalMediaFiles
from taban_domain import (
    UNKNOWN_PREVIEW_LIMIT,
    BuilderResult,
    ClientArchivedError,
    NewBuild,
    NewBuildResult,
    NewClient,
    NewPreviewRemoval,
    PreviewNotFoundError,
    PreviewRecord,
    PublishFailedError,
    PublishNotAuthorisedError,
    PublishNotFoundError,
    PublishRateLimitedError,
    PublishTargetError,
    PublishUnexpectedError,
    SiteNotFoundError,
    SiteVersionNotFoundError,
    StoreUnavailableError,
)
from taban_services import (
    RECORD_PAUSES,
    BuildService,
    CannotRemovePreviewError,
    ClientService,
    HostingClaimUnclearError,
    HostingSitePendingError,
    HostingTarget,
    HostUnavailableError,
    IntakeService,
    OtherSiteError,
    PreviewInProgressError,
    PreviewNotRecordedError,
    PreviewsBusyError,
    PreviewService,
    PublishService,
    RemovalInProgressError,
    SiteService,
    TooManyUnknownPreviewsError,
)

if TYPE_CHECKING:
    from collections.abc import AsyncIterator

    from sqlalchemy.ext.asyncio import AsyncEngine

    from taban_data_access import PostgresStore
    from taban_domain import ActivityEntry, BuilderRun, BuilderStatus, Store, Transaction

pytestmark = pytest.mark.integration

ROOT = Path(__file__).resolve().parents[3]
FIXTURE = ROOT / "fixtures/sites/copperlark-plumbing"
NOW = datetime(2026, 12, 31, 12, 0, tzinfo=UTC)
NOTE = "Ask Rowan whether the old shop is closed"
"""A placeholder's note: written for the team, and never for a client."""
FIXED = "details to be confirmed"


@dataclass
class StandInBuilder:
    """Writes the site file it was given as the page, so a test can read what was built."""

    status: BuilderStatus = "built"
    error: Exception | None = None
    runs: list[BuilderRun] = field(default_factory=list)

    async def build(self, run: BuilderRun) -> BuilderResult:
        """End the way the test asked."""
        self.runs.append(run)
        if self.error is not None:
            raise self.error
        if self.status == "built":
            run.out_dir.mkdir()
            page = (run.work_dir / "site.json").read_text(encoding="utf-8")
            (run.out_dir / "index.html").write_text(page, encoding="utf-8")
        return BuilderResult(
            status=self.status,
            reasons=(),
            stand_ins=(),
            exit_code=0 if self.status == "built" else 1,
            log="",
            started_at=NOW,
        )


@dataclass(frozen=True)
class Ready:
    """A site with a version to show."""

    client: UUID
    site: UUID
    version: UUID


@dataclass
class World:
    """A database, folders, a builder and a host, with helpers to fill them."""

    store: PostgresStore
    engine: AsyncEngine
    folder: Path
    member: UUID
    host: PreviewHosting = field(default_factory=PreviewHosting)
    builder: Any = field(default_factory=StandInBuilder)
    media: Path | None = None

    @property
    def outputs(self) -> LocalBuildOutputs:
        """Where builds' outputs are kept."""
        return LocalBuildOutputs(self.folder / "builds")

    def builds(self) -> BuildService:
        """A build service on this world."""
        return BuildService(
            self.store,
            builder=self.builder,
            media=LocalMediaFiles(self.media),
            outputs=self.outputs,
            lock=FileBuildLock(self.folder / "build.lock", poll_seconds=0.01),
            intakes=IntakeService(self.store),
            clock=lambda: NOW,
        )

    def service(self, **options: Any) -> PreviewService:
        """A preview service on this world."""
        store = options.pop("store", self.store)
        return PreviewService(
            store,
            builds=self.builds(),
            hosting=HostingTarget("fake", self.host),
            outputs=options.pop("outputs", self.outputs),
            **options,
        )

    def publisher(self, host: FakeHosting) -> PublishService:
        """A publish service on this world."""
        return PublishService(self.store, hosting=HostingTarget("fake", host), outputs=self.outputs)

    async def ready(
        self, client: UUID | None = None, site_file: dict[str, Any] | None = None
    ) -> Ready:
        """A site with one saved version."""
        if client is None:
            made = await ClientService(self.store).create(
                NewClient(name="Fernbrook Gutters", business_kind="trade"), by=self.member
            )
            client = made.id
        site = await SiteService(self.store).create(client, "Main", by=self.member)
        version = await SiteService(self.store).save_version(
            site.id,
            base_version_id=None,
            site_file=site_file or _site_file(),
            note=None,
            by=self.member,
        )
        return Ready(client, site.id, version.id)

    async def publish_build(self, ready: Ready) -> None:
        """A finished publish build of the version, so that it can be published."""
        async with self.store.transaction() as tx:
            build = await tx.builds.add(
                NewBuild(
                    site_id=ready.site,
                    version_id=ready.version,
                    mode="publish",
                    base_url="https://fernbrook-gutters.example",
                    year=2026,
                    requested_by=self.member,
                )
            )
        made = self.folder / str(build.id)
        made.mkdir()
        (made / "index.html").write_text("<h1>Live</h1>\n")
        output = await self.outputs.keep(build.id, made)
        async with self.store.transaction() as tx:
            await tx.builds.finish(
                NewBuildResult(build_id=build.id, outcome="succeeded", output=output)
            )

    async def publish(self, host: FakeHosting, ready: Ready) -> None:
        """Publish the version and run it to its end."""
        service = self.publisher(host)
        await service.publish(ready.site, ready.version, by=self.member)
        await service.run(await service.next())

    async def preview(self, service: PreviewService, ready: Ready) -> PreviewRecord:
        """Make a preview link and run it to its end."""
        await service.start(ready.site, ready.version, by=self.member)
        return await self.run(service)

    async def run(self, service: PreviewService) -> PreviewRecord:
        """Run the next queued preview and read it back."""
        queued = await service.next()
        await service.run(queued)
        return await self.read(queued.preview.site_id, queued.preview.id)

    async def read(self, site_id: UUID, preview_id: UUID) -> PreviewRecord:
        """Read a preview."""
        async with self.store.transaction() as tx:
            record = await tx.previews.get(site_id, preview_id)
        assert record is not None
        return record

    async def rows(self, statement: str, **values: object) -> list[tuple[object, ...]]:
        """Read rows straight from the database."""
        async with self.engine.connect() as connection:
            return [tuple(row) for row in await connection.execute(text(statement), values)]

    async def count(self, site_id: UUID) -> tuple[int, int]:
        """How many previews and builds a site has."""
        ((previews, builds),) = await self.rows(
            "SELECT (SELECT count(*) FROM taban.previews WHERE site_id = :site), "
            "(SELECT count(*) FROM taban.builds WHERE site_id = :site)",
            site=site_id,
        )
        assert isinstance(previews, int)
        assert isinstance(builds, int)
        return previews, builds

    async def activity(self, client_id: UUID) -> list[ActivityEntry]:
        """The client's entries about previews and builds, newest first."""
        async with self.store.transaction() as tx:
            entries = (await tx.activity.list_for_client(client_id, limit=100)).items
        return [entry for entry in entries if entry.preview_id or entry.build_id]

    async def publish_records(self) -> list[tuple[object, ...]]:
        """Every row about publishing there is, to show that nothing changed it."""
        return [
            (table, *row)
            for table in ("hosting_sites", "publishes", "publish_results", "publish_settlements")
            for row in await self.rows(f"SELECT * FROM taban.{table}")  # noqa: S608 — fixed names
        ]


def _site_file(name: str = "minimal") -> dict[str, Any]:
    path = ROOT / f"contracts/examples/valid/{name}.json"
    data: dict[str, Any] = json.loads(path.read_text(encoding="utf-8"))
    return data


def _with_note() -> dict[str, Any]:
    data = _site_file()
    data["business"]["tagline"] = {"placeholder": True, "note": NOTE}
    return data


@pytest.fixture(autouse=True)
def _no_network(monkeypatch: pytest.MonkeyPatch) -> None:
    deny_network(monkeypatch)


@pytest.fixture
def world(store: PostgresStore, app_engine: AsyncEngine, member: UUID, tmp_path: Path) -> World:
    return World(store, app_engine, tmp_path, member)


def _ended(record: PreviewRecord) -> tuple[str, str | None]:
    return record.state, None if record.result is None else record.result.reason


def _removal(record: PreviewRecord) -> tuple[str, str | None]:
    assert record.removal is not None
    result = record.removal.result
    return record.removal.state, None if result is None else result.reason


DEPLOY = ("deploy", "host-site-1", "True")
READ = ("get_deploy", "host-site-1", "deploy-2")
DELETE = ("delete_draft_deploy", "host-site-1", "deploy-2")
UNCLEAR = PublishUnexpectedError(f"unclear at {SECRET}", deploy_id="deploy-2")


# --- making a link


async def test_a_first_preview_makes_the_hosting_site_and_one_draft(world: World) -> None:
    ready = await world.ready()
    service = world.service(suffix=lambda: "k3x9")

    started = await service.start(ready.site, ready.version, by=world.member)
    done = await world.run(service)

    assert (started.state, started.preview.hosting_name) == ("pending", "fernbrook-gutters-k3x9")
    assert _ended(done) == ("ready", None)
    assert (done.deploy_id, done.address) == (
        "deploy-2",
        f"https://deploy-2--draft.{SECRET}.example",
    )
    assert world.host.calls == [("create_site", "fernbrook-gutters-k3x9"), DEPLOY]
    assert world.host.live == {}


async def test_a_later_preview_uses_the_same_hosting_site(world: World) -> None:
    ready = await world.ready()
    service = world.service()
    await world.preview(service, ready)

    done = await world.preview(service, ready)

    assert (_ended(done), done.preview.hosting_name) == (("ready", None), None)
    assert world.host.calls[1:] == [DEPLOY, DEPLOY]


async def test_a_preview_is_built_for_a_link_and_is_not_in_the_build_queue(world: World) -> None:
    ready = await world.ready()

    done = await world.preview(world.service(), ready)

    (run,) = world.builder.runs
    assert (run.mode, run.base_url) == ("preview", None)
    assert (run.preview_link, run.stand_ins) == (True, True)
    async with world.store.transaction() as tx:
        build = await tx.builds.get(done.preview.build_id)
    assert build is not None
    assert (build.build.mode, build.build.preview_link) == ("preview", True)
    assert await world.count(ready.site) == (1, 1)


async def test_starting_a_preview_records_one_entry_that_names_its_build(world: World) -> None:
    ready = await world.ready()

    done = await world.preview(world.service(), ready)

    assert [
        (entry.kind, entry.preview_id, entry.build_id, entry.version_id, entry.actor_id)
        for entry in await world.activity(ready.client)
    ] == [
        (
            "site_version.preview_started",
            done.preview.id,
            done.preview.build_id,
            ready.version,
            world.member,
        )
    ]


async def test_no_note_reaches_a_link_and_every_placeholder_says_the_same(world: World) -> None:
    ready = await world.ready(site_file=_with_note())

    done = await world.preview(world.service(), ready)

    page = world.host.received["deploy-2"]["index.html"].decode()
    assert NOTE not in page
    assert json.loads(page)["business"]["tagline"] == {"placeholder": True, "note": FIXED}
    # The team still reads the real note, in the build's own record.
    async with world.store.transaction() as tx:
        build = await tx.builds.get(done.preview.build_id)
    assert build is not None
    assert build.result is not None
    assert any(NOTE in reason.message for reason in build.result.reasons)


async def test_a_team_preview_keeps_the_real_notes(world: World) -> None:
    ready = await world.ready(site_file=_with_note())
    builds = world.builds()

    view = await builds.start(
        ready.site, ready.version, mode="preview", base_url=None, by=world.member
    )
    await builds.run(await builds.next())

    folder = await world.outputs.path(view.record.build.id)
    assert folder is not None
    page = (folder / "index.html").read_text(encoding="utf-8")
    assert json.loads(page)["business"]["tagline"] == {"placeholder": True, "note": NOTE}
    assert FIXED not in page
    assert world.builder.runs[0].preview_link is False


async def test_an_unknown_site_or_another_sites_version_is_refused(world: World) -> None:
    ready, other = await world.ready(), await world.ready()
    service = world.service(queue_limit=1)

    with pytest.raises(SiteNotFoundError):
        await service.start(uuid4(), ready.version, by=world.member)
    with pytest.raises(SiteVersionNotFoundError):
        await service.start(ready.site, other.version, by=world.member)

    assert await world.count(ready.site) == (0, 0)
    # Each refusal gave its place in the queue back.
    await service.start(ready.site, ready.version, by=world.member)


async def test_an_archived_client_gets_no_new_link_but_keeps_control_of_old_ones(
    world: World,
) -> None:
    ready = await world.ready()
    service = world.service()
    done = await world.preview(service, ready)
    await ClientService(world.store).archive(ready.client, by=world.member)

    with pytest.raises(ClientArchivedError):
        await service.start(ready.site, ready.version, by=world.member)

    assert len((await service.list_for_site(ready.site, limit=5)).items) == 1
    assert (await service.reconcile(ready.site, done.preview.id, by=world.member)).state == "ready"
    removed = await service.remove(ready.site, done.preview.id, by=world.member)
    assert removed.removed


async def test_a_clients_second_site_is_refused(world: World) -> None:
    ready = await world.ready()
    service = world.service()
    await world.preview(service, ready)
    second = await world.ready(ready.client)

    with pytest.raises(OtherSiteError):
        await service.start(second.site, second.version, by=world.member)

    assert await world.count(second.site) == (0, 0)


async def test_a_full_queue_refuses_and_records_nothing(world: World) -> None:
    first, second = await world.ready(), await world.ready()
    service = world.service(queue_limit=1)
    await service.start(first.site, first.version, by=world.member)

    with pytest.raises(PreviewsBusyError):
        await service.start(second.site, second.version, by=world.member)

    assert await world.count(second.site) == (0, 0)


async def test_a_client_has_one_preview_under_way_even_when_many_start_at_once(
    world: World,
) -> None:
    ready = await world.ready()
    service = world.service()

    ends = await asyncio.gather(
        *(service.start(ready.site, ready.version, by=world.member) for _ in range(4)),
        return_exceptions=True,
    )

    assert [type(end) for end in ends].count(PreviewInProgressError) == 3
    assert await world.count(ready.site) == (1, 1)
    assert await world.run(service)
    await service.start(ready.site, ready.version, by=world.member)


# --- what never reaches the host


@pytest.mark.parametrize("status", ["refused", "invalid", "crashed", "timed_out"])
async def test_a_build_that_does_not_succeed_fails_without_asking_the_host(
    world: World, status: str
) -> None:
    world.builder.status = status
    ready = await world.ready()

    done = await world.preview(world.service(), ready)

    assert _ended(done) == ("failed", "build_failed")
    assert world.host.calls == []


async def test_a_bug_in_the_builder_fails_the_build_and_the_preview(world: World) -> None:
    world.builder.error = RuntimeError("a bug")
    ready = await world.ready()

    done = await world.preview(world.service(), ready)

    assert _ended(done) == ("failed", "build_failed")
    async with world.store.transaction() as tx:
        build = await tx.builds.get(done.preview.build_id)
    assert build is not None
    assert build.result is not None
    assert build.result.failure == "internal"
    assert world.host.calls == []


class SpoiltOutputs:
    """Build outputs that something spoils right after the build."""

    def __init__(self, outputs: LocalBuildOutputs, spoil: str) -> None:
        self._outputs, self._spoil = outputs, spoil

    async def describe(self, build_id: UUID) -> object:
        """Spoil the output, then describe it."""
        folder = await self._outputs.path(build_id)
        assert folder is not None
        if self._spoil == "changed":
            (folder / "index.html").write_text("changed")
        elif self._spoil == "emptied":
            (folder / "index.html").unlink()
        else:
            await self._outputs.remove(build_id)
        return await self._outputs.describe(build_id)

    async def path(self, build_id: UUID) -> Path | None:
        """The output's folder."""
        return await self._outputs.path(build_id)


@pytest.mark.parametrize(
    ("spoil", "reason"),
    [("changed", "output_changed"), ("emptied", "output_changed"), ("removed", "output_missing")],
)
async def test_an_output_that_is_not_what_was_built_is_never_deployed(
    world: World, spoil: str, reason: str
) -> None:
    ready = await world.ready()

    done = await world.preview(world.service(outputs=SpoiltOutputs(world.outputs, spoil)), ready)

    assert _ended(done) == ("failed", reason)
    assert world.host.calls == []


# --- how a deploy can end


@pytest.mark.parametrize(
    ("step", "state", "reason"),
    [
        (Step(error=UNCLEAR), "unknown", "unclear"),
        (Step(lands=False, error=UNCLEAR), "unknown", "unclear"),
        (
            Step(lands=False, error=PublishFailedError("no", nothing_changed=True)),
            "failed",
            "nothing_changed",
        ),
        (
            Step(lands=False, error=PublishNotAuthorisedError("no", nothing_changed=True)),
            "failed",
            "nothing_changed",
        ),
        (
            Step(lands=False, error=PublishRateLimitedError("slow down", nothing_changed=True)),
            "failed",
            "nothing_changed",
        ),
        (Step(error=PublishFailedError("no", nothing_changed=False)), "unknown", "unclear"),
        (Step(error=PublishNotFoundError("no")), "unknown", "unclear"),
        (Step(error=ValueError("a bug")), "unknown", "internal"),
        (Step(answer={"state": "pending"}), "unknown", "still_working"),
        (Step(answer={"state": "failed"}), "failed", "host_failed"),
        (Step(answer={"draft": False}), "unknown", "wrong_answer"),
        (Step(answer={"live": True}), "unknown", "wrong_answer"),
        (Step(answer={"site_id": "host-site-9"}), "unknown", "wrong_answer"),
        (Step(answer={"address": None}), "unknown", "wrong_answer"),
        (Step(answer={"address": "http://plain.example"}), "unknown", "wrong_answer"),
    ],
)
async def test_only_proof_makes_a_preview_ready_or_failed_and_nothing_is_asked_twice(
    world: World, step: Step, state: str, reason: str
) -> None:
    ready = await world.ready()
    world.host.then(step)

    done = await world.preview(world.service(), ready)

    assert _ended(done) == (state, reason)
    assert done.address is None
    assert world.host.calls[1:] == [DEPLOY]


async def test_a_draft_at_the_live_address_is_not_ready(world: World) -> None:
    ready = await world.ready()
    service = world.service(suffix=lambda: "k3x9")
    world.host.then(Step(answer={"address": f"https://fernbrook-gutters-k3x9.{SECRET}.example/"}))

    done = await world.preview(service, ready)

    assert _ended(done) == ("unknown", "wrong_answer")


async def test_a_deploy_that_takes_too_long_is_unknown(world: World) -> None:
    ready = await world.ready()
    world.host.then(Step(hangs=True))

    done = await world.preview(world.service(host_seconds=0.05), ready)

    assert (_ended(done), world.host.count("deploy")) == (("unknown", "timed_out"), 1)


async def test_a_hosting_site_certainly_not_made_fails_and_can_be_tried_again(
    world: World,
) -> None:
    ready = await world.ready()
    service = world.service()
    world.host.create_lands = False
    world.host.create_error = PublishFailedError("no", nothing_changed=True)
    failed = await world.preview(service, ready)
    world.host.create_lands, world.host.create_error = True, None

    done = await world.preview(service, ready)

    assert _ended(failed) == ("failed", "nothing_changed")
    assert _ended(done) == ("ready", None)
    assert [call[0] for call in world.host.calls] == ["create_site", "create_site", "deploy"]


@pytest.mark.parametrize("how", ["error", "hangs"])
async def test_an_unclear_hosting_site_deploys_nothing_and_holds_up_both_kinds(
    world: World, how: str
) -> None:
    ready = await world.ready()
    await world.publish_build(ready)
    world.host.create_error = PublishUnexpectedError("unclear") if how == "error" else None
    world.host.create_hangs = how == "hangs"
    service = world.service(host_seconds=0.05)

    done = await world.preview(service, ready)

    assert _ended(done) == ("unknown", "hosting_site_unclear")
    assert [call[0] for call in world.host.calls] == ["create_site"]
    with pytest.raises(HostingClaimUnclearError):
        await service.start(ready.site, ready.version, by=world.member)
    with pytest.raises(HostingClaimUnclearError):
        await world.publisher(world.host).publish(ready.site, ready.version, by=world.member)
    # Reconciling can't settle it: there is no deploy to ask about.
    again = await service.reconcile(ready.site, done.preview.id, by=world.member)
    assert again.state == "unknown"
    with pytest.raises(CannotRemovePreviewError):
        await service.remove(ready.site, done.preview.id, by=world.member)
    assert [call[0] for call in world.host.calls] == ["create_site"]


# --- a first publish and a first preview never both make a hosting site


async def test_a_publish_waits_for_the_preview_that_makes_the_hosting_site(world: World) -> None:
    ready = await world.ready()
    await world.publish_build(ready)
    previews, publishes = world.service(), world.publisher(FakeHosting())
    await previews.start(ready.site, ready.version, by=world.member)

    with pytest.raises(HostingSitePendingError):
        await publishes.publish(ready.site, ready.version, by=world.member)

    await world.run(previews)
    await publishes.publish(ready.site, ready.version, by=world.member)
    assert (await publishes.next()).hosting is not None


async def test_a_preview_waits_for_the_publish_that_makes_the_hosting_site(world: World) -> None:
    ready = await world.ready()
    await world.publish_build(ready)
    previews, publishes = world.service(), world.publisher(FakeHosting())
    await publishes.publish(ready.site, ready.version, by=world.member)

    with pytest.raises(HostingSitePendingError):
        await previews.start(ready.site, ready.version, by=world.member)

    await publishes.run(await publishes.next())
    await previews.start(ready.site, ready.version, by=world.member)
    assert (await previews.next()).hosting is not None


async def test_a_publish_that_may_have_made_the_hosting_site_holds_up_a_preview(
    world: World,
) -> None:
    ready = await world.ready()
    await world.publish_build(ready)
    host = FakeHosting()
    host.create_error = PublishUnexpectedError("unclear")
    await world.publish(host, ready)

    with pytest.raises(HostingClaimUnclearError):
        await world.service().start(ready.site, ready.version, by=world.member)


async def test_a_first_publish_and_a_first_preview_at_once_make_one_claim(world: World) -> None:
    ready = await world.ready()
    await world.publish_build(ready)

    ends = await asyncio.gather(
        world.service().start(ready.site, ready.version, by=world.member),
        world.publisher(FakeHosting()).publish(ready.site, ready.version, by=world.member),
        return_exceptions=True,
    )

    assert [type(end) for end in ends].count(HostingSitePendingError) == 1


# --- the live site


async def test_a_live_site_and_its_records_are_the_same_after_every_kind_of_preview(
    world: World,
) -> None:
    ready = await world.ready()
    await world.publish_build(ready)
    published = FakeHosting()
    await world.publish(published, ready)
    live = dict(published.live)
    deploys = copy.deepcopy(published.deploys)
    records = await world.publish_records()
    world.host = PreviewHosting.beside(published)
    service = world.service()

    shown = await world.preview(service, ready)
    world.host.then(Step(error=PublishUnexpectedError("unclear", deploy_id="deploy-4")))
    unclear = await world.preview(service, ready)
    await service.reconcile(ready.site, unclear.preview.id, by=world.member)
    for record in (shown, unclear):
        removed = await service.remove(ready.site, record.preview.id, by=world.member)
        assert removed.removed

    assert live == {"host-site-1": "deploy-2"} == world.host.live
    assert world.host.deploys == deploys
    assert await world.publish_records() == records
    assert {call[0] for call in world.host.calls} == {"deploy", "get_deploy", "delete_draft_deploy"}


async def test_an_unknown_preview_holds_up_neither_a_publish_nor_the_next_preview(
    world: World,
) -> None:
    ready = await world.ready()
    await world.publish_build(ready)
    service = world.service()
    world.host.then(Step(error=UNCLEAR))
    assert (await world.preview(service, ready)).state == "unknown"

    await world.publisher(FakeHosting()).publish(ready.site, ready.version, by=world.member)
    assert (await world.preview(service, ready)).state == "ready"


# --- at most three unknown previews


async def _unknowns(world: World, service: PreviewService, ready: Ready) -> list[PreviewRecord]:
    made = []
    for number in range(UNKNOWN_PREVIEW_LIMIT):
        error = PublishUnexpectedError("unclear", deploy_id=f"deploy-{number + 2}")
        world.host.then(Step(error=error))
        made.append(await world.preview(service, ready))
    assert [record.state for record in made] == ["unknown"] * 3
    return made


@pytest.mark.parametrize("how", ["reconcile", "remove"])
async def test_a_fourth_preview_waits_until_an_unknown_one_is_reconciled_or_removed(
    world: World, how: str
) -> None:
    ready, other = await world.ready(), await world.ready()
    service = world.service()
    first, *_ = await _unknowns(world, service, ready)
    asked = len(world.host.calls)

    with pytest.raises(TooManyUnknownPreviewsError):
        await service.start(ready.site, ready.version, by=world.member)

    assert len(world.host.calls) == asked
    assert await world.count(ready.site) == (3, 3)
    # Another client's are counted apart.
    await service.start(other.site, other.version, by=world.member)
    await world.run(service)

    act = service.reconcile if how == "reconcile" else service.remove
    await act(ready.site, first.preview.id, by=world.member)
    assert (await world.preview(service, ready)).state == "ready"


async def test_a_removal_that_proves_nothing_does_not_make_room(world: World) -> None:
    ready = await world.ready()
    service = world.service()
    first, *_ = await _unknowns(world, service, ready)
    world.host.delete_lands = False
    await service.remove(ready.site, first.preview.id, by=world.member)

    with pytest.raises(TooManyUnknownPreviewsError):
        await service.start(ready.site, ready.version, by=world.member)


# --- reconciling


async def _unclear(world: World, service: PreviewService, ready: Ready) -> PreviewRecord:
    world.host.then(Step(error=UNCLEAR))
    return await world.preview(service, ready)


@pytest.mark.parametrize(
    ("changes", "state"),
    [
        ({}, "ready"),
        ({"state": "failed"}, "failed"),
        ({"state": "pending"}, "unknown"),
        ({"draft": False}, "unknown"),
        ({"live": True}, "unknown"),
        ({"address": None}, "unknown"),
        ({"site_id": "host-site-9"}, "unknown"),
    ],
)
async def test_reconciling_reads_once_and_settles_only_what_is_proven(
    world: World, changes: dict[str, object], state: str
) -> None:
    ready = await world.ready()
    service = world.service()
    unclear = await _unclear(world, service, ready)
    world.host.set("deploy-2", **changes)

    record = await service.reconcile(ready.site, unclear.preview.id, by=world.member)

    assert record.state == state
    assert (record.address is not None) == (state == "ready")
    assert (record.settlement is None) == (state == "unknown")
    if record.settlement is not None:
        assert record.settlement.settled_by == world.member
    assert world.host.calls[1:] == [DEPLOY, READ]


async def test_a_deploy_the_host_does_not_have_stays_unknown(world: World) -> None:
    ready = await world.ready()
    service = world.service()
    unclear = await _unclear(world, service, ready)
    world.host.deploys.clear()

    record = await service.reconcile(ready.site, unclear.preview.id, by=world.member)

    assert (record.state, record.settlement) == ("unknown", None)


@pytest.mark.parametrize("how", ["error", "bug", "hangs"])
async def test_a_host_that_can_not_be_read_changes_nothing(world: World, how: str) -> None:
    ready = await world.ready()
    service = world.service(read_seconds=0.05)
    unclear = await _unclear(world, service, ready)
    world.host.read_hangs = how == "hangs"
    if how != "hangs":
        world.host.read_error = UNCLEAR if how == "error" else ValueError(SECRET)

    with pytest.raises(HostUnavailableError) as caught:
        await service.reconcile(ready.site, unclear.preview.id, by=world.member)

    assert SECRET not in str(caught.value)
    assert (await world.read(ready.site, unclear.preview.id)).state == "unknown"


async def test_what_is_settled_ready_or_removed_is_not_asked_about(world: World) -> None:
    ready = await world.ready()
    service = world.service()
    done = await world.preview(service, ready)

    same = await service.reconcile(ready.site, done.preview.id, by=world.member)
    await service.remove(ready.site, done.preview.id, by=world.member)
    asked = len(world.host.calls)
    after = await service.reconcile(ready.site, done.preview.id, by=world.member)

    assert same == done
    assert after.removed
    assert len(world.host.calls) == asked


async def test_two_reconciles_at_once_settle_it_once(world: World) -> None:
    ready = await world.ready()
    service = world.service()
    unclear = await _unclear(world, service, ready)

    ends = await asyncio.gather(
        *(service.reconcile(ready.site, unclear.preview.id, by=world.member) for _ in range(3))
    )

    assert [record.state for record in ends] == ["ready"] * 3


async def test_a_pending_preview_can_be_neither_reconciled_nor_removed(world: World) -> None:
    ready = await world.ready()
    service = world.service()
    started = await service.start(ready.site, ready.version, by=world.member)

    with pytest.raises(PreviewInProgressError):
        await service.reconcile(ready.site, started.preview.id, by=world.member)
    with pytest.raises(PreviewInProgressError):
        await service.remove(ready.site, started.preview.id, by=world.member)

    assert world.host.calls == []


async def test_nothing_of_another_site_is_reached_through_this_one(world: World) -> None:
    ready, other = await world.ready(), await world.ready()
    service = world.service()
    await world.preview(service, ready)
    theirs = await world.preview(service, other)
    asked = len(world.host.calls)

    for act in (service.reconcile, service.remove):
        with pytest.raises(PreviewNotFoundError):
            await act(ready.site, theirs.preview.id, by=world.member)
        with pytest.raises(SiteNotFoundError):
            await act(uuid4(), theirs.preview.id, by=world.member)
    with pytest.raises(SiteNotFoundError):
        await service.list_for_site(uuid4(), limit=5)

    assert len(world.host.calls) == asked


# --- taking a link down


async def test_removing_reads_deletes_and_reads_again(world: World) -> None:
    ready = await world.ready()
    service = world.service()
    done = await world.preview(service, ready)

    removed = await service.remove(ready.site, done.preview.id, by=world.member)

    assert (removed.state, removed.removed, removed.address) == ("ready", True, None)
    assert world.host.calls[1:] == [DEPLOY, READ, DELETE, READ]
    newest, *_ = await world.activity(ready.client)
    assert (newest.kind, newest.preview_id) == (
        "site_version.preview_removal_started",
        done.preview.id,
    )
    # Asking again changes nothing and asks nothing.
    assert await service.remove(ready.site, done.preview.id, by=world.member) == removed
    assert len(world.host.calls) == 5


NO = PublishFailedError("no", nothing_changed=True)
HIDDEN = PublishUnexpectedError(f"unclear at {SECRET}")


@pytest.mark.parametrize(
    ("lands", "error", "then_reads", "ends", "calls"),
    [
        # It succeeded, but the deploy is still there: success is not proof.
        (False, None, None, ("unknown", "still_there"), [READ, DELETE, READ]),
        (True, None, HIDDEN, ("unknown", "not_confirmed"), [READ, DELETE, READ]),
        # Unclear errors are settled by the read alone.
        (True, HIDDEN, None, ("removed", None), [READ, DELETE, READ]),
        (False, HIDDEN, None, ("unknown", "still_there"), [READ, DELETE, READ]),
        (True, HIDDEN, HIDDEN, ("unknown", "unclear"), [READ, DELETE, READ]),
        (True, ValueError("a bug"), None, ("removed", None), [READ, DELETE, READ]),
        # A certain refusal needs no second look.
        (False, NO, None, ("failed", "nothing_changed"), [READ, DELETE]),
        # Gone between the read and the delete.
        (
            True,
            PublishNotFoundError("gone", nothing_changed=True),
            None,
            ("removed", None),
            [READ, DELETE, READ],
        ),
    ],
)
async def test_only_the_host_not_having_it_proves_a_link_is_gone(
    world: World,
    lands: bool,
    error: Exception | None,
    then_reads: PublishTargetError | None,
    ends: tuple[str, str | None],
    calls: list[tuple[str, ...]],
) -> None:
    ready = await world.ready()
    service = world.service()
    done = await world.preview(service, ready)
    world.host.delete_lands, world.host.delete_error = lands, error
    world.host.fail_reads_after_delete = then_reads

    record = await service.remove(ready.site, done.preview.id, by=world.member)

    assert _removal(record) == ends
    assert record.removed == (ends[0] == "removed")
    assert (record.address is None) == record.removed
    assert world.host.calls[2:] == calls


async def test_a_delete_that_never_answers_is_settled_by_the_read(world: World) -> None:
    ready = await world.ready()
    service = world.service(delete_seconds=0.05)
    done = await world.preview(service, ready)
    world.host.delete_hangs = True

    record = await service.remove(ready.site, done.preview.id, by=world.member)

    assert _removal(record) == ("removed", None)
    assert world.host.count("delete_draft_deploy") == 1


@pytest.mark.parametrize("changes", [{"draft": False}, {"live": True}, {"site_id": "host-site-9"}])
async def test_a_deploy_that_is_not_our_draft_is_never_deleted(
    world: World, changes: dict[str, object]
) -> None:
    ready = await world.ready()
    service = world.service()
    done = await world.preview(service, ready)
    world.host.set("deploy-2", **changes)

    record = await service.remove(ready.site, done.preview.id, by=world.member)

    assert _removal(record) == ("failed", "not_removable")
    assert world.host.calls[2:] == [READ]


async def test_a_deploy_that_a_publish_recorded_is_never_even_read(world: World) -> None:
    ready = await world.ready()
    await world.publish_build(ready)
    published = FakeHosting()
    await world.publish(published, ready)
    world.host = PreviewHosting.beside(published)
    service = world.service()
    # A host that says the draft is the deploy that the publish made.
    world.host.then(Step(answer={"deploy_id": "deploy-2"}))
    done = await world.preview(service, ready)
    world.host.calls.clear()

    record = await service.remove(ready.site, done.preview.id, by=world.member)

    assert _removal(record) == ("failed", "not_removable")
    assert world.host.calls == []


async def test_a_deploy_already_gone_is_removed_only_if_the_host_ever_showed_it(
    world: World,
) -> None:
    ready = await world.ready()
    service = world.service()
    seen = await world.preview(service, ready)
    world.host.then(Step(error=PublishUnexpectedError("unclear", deploy_id="deploy-3")))
    never_seen = await world.preview(service, ready)
    world.host.deploys.clear()

    first = await service.remove(ready.site, seen.preview.id, by=world.member)
    second = await service.remove(ready.site, never_seen.preview.id, by=world.member)

    assert (_removal(first), _removal(second)) == (("removed", None), ("unknown", "not_seen"))
    assert world.host.count("delete_draft_deploy") == 0


@pytest.mark.parametrize("error", [HIDDEN, ValueError("a bug")])
async def test_a_deploy_that_can_not_be_read_first_is_not_deleted(
    world: World, error: Exception
) -> None:
    ready = await world.ready()
    service = world.service()
    done = await world.preview(service, ready)
    world.host.read_error = error

    record = await service.remove(ready.site, done.preview.id, by=world.member)

    assert _removal(record) == ("unknown", "host_unavailable")
    assert world.host.count("delete_draft_deploy") == 0
    # A person asking again starts over, with a record of its own.
    world.host.read_error = None
    again = await service.remove(ready.site, done.preview.id, by=world.member)
    assert again.removed
    assert again.removal is not None
    assert record.removal is not None
    assert again.removal.removal.id != record.removal.removal.id


async def test_an_unknown_preview_can_be_removed_without_reconciling_it(world: World) -> None:
    ready = await world.ready()
    service = world.service()
    unclear = await _unclear(world, service, ready)

    record = await service.remove(ready.site, unclear.preview.id, by=world.member)

    assert (record.state, record.removed) == ("unknown", True)


async def test_a_failed_preview_has_nothing_to_take_down(world: World) -> None:
    ready = await world.ready()
    service = world.service()
    world.host.then(Step(answer={"state": "failed"}))
    done = await world.preview(service, ready)

    with pytest.raises(CannotRemovePreviewError):
        await service.remove(ready.site, done.preview.id, by=world.member)

    assert world.host.calls[2:] == []


async def test_two_removals_at_once_delete_once(world: World) -> None:
    ready = await world.ready()
    service = world.service()
    done = await world.preview(service, ready)

    ends = await asyncio.gather(
        *(service.remove(ready.site, done.preview.id, by=world.member) for _ in range(3)),
        return_exceptions=True,
    )

    assert all(
        isinstance(end, RemovalInProgressError) or (isinstance(end, PreviewRecord) and end.removed)
        for end in ends
    ), ends
    assert world.host.count("delete_draft_deploy") == 1


# --- stops and a database that goes away


async def test_a_restart_ends_what_was_left_and_asks_the_host_nothing(world: World) -> None:
    unbuilt, built, going = [await world.ready() for _ in range(3)]
    service = world.service()
    shown = await world.preview(service, going)
    first = await service.start(unbuilt.site, unbuilt.version, by=world.member)
    second = await service.start(built.site, built.version, by=world.member)
    await service.next()
    await world.builds().run((await service.next()).build)
    async with world.store.transaction() as tx:
        await tx.previews.add_removal(
            NewPreviewRemoval(preview_id=shown.preview.id, requested_by=world.member)
        )
    asked = len(world.host.calls)

    await world.builds().recover()
    count = await world.service().recover()

    assert count == 3
    assert _ended(await world.read(unbuilt.site, first.preview.id)) == ("failed", "build_failed")
    assert _ended(await world.read(built.site, second.preview.id)) == ("unknown", "interrupted")
    assert _removal(await world.read(going.site, shown.preview.id)) == ("unknown", "interrupted")
    assert await world.service().recover() == 0
    assert len(world.host.calls) == asked


class FlakyStore:
    """A store whose transactions fail after the host answered, for a while."""

    def __init__(self, store: PostgresStore, host: PreviewHosting, failures: int) -> None:
        self._store, self._host, self.failures = store, host, failures

    @asynccontextmanager
    async def transaction(self) -> AsyncIterator[Transaction]:
        """Open one, unless the host has answered and a failure is still due."""
        if self._host.count("deploy") and self.failures:
            self.failures -= 1
            raise StoreUnavailableError("the database is away")
        async with self._store.transaction() as tx:
            yield tx


async def _no_pause(seconds: float) -> None:
    del seconds


async def test_writing_a_result_is_tried_again_but_the_host_is_not(world: World) -> None:
    ready = await world.ready()
    flaky: Store = FlakyStore(world.store, world.host, len(RECORD_PAUSES))
    service = world.service(store=flaky, pause=_no_pause)

    done = await world.preview(service, ready)

    assert (_ended(done), world.host.count("deploy")) == (("ready", None), 1)


async def test_a_result_that_can_not_be_written_leaves_it_pending_and_says_nothing_private(
    world: World,
) -> None:
    ready = await world.ready()
    flaky: Store = FlakyStore(world.store, world.host, 99)
    service = world.service(store=flaky, pause=_no_pause)
    started = await service.start(ready.site, ready.version, by=world.member)

    with pytest.raises(PreviewNotRecordedError) as caught:
        await service.run(await service.next())

    for private in (SECRET, "deploy-2", "host-site", "fernbrook"):
        assert private not in str(caught.value)
    assert (await world.read(ready.site, started.preview.id)).state == "pending"
    assert world.host.count("deploy") == 1


# --- the real builder


def _real_builder() -> NodeSiteBuilder:
    node, uv = shutil.which("node"), shutil.which("uv")
    assert node is not None, "Node is needed: run make setup"
    assert uv is not None, "uv is needed: run make setup"
    return NodeSiteBuilder(
        builder_dir=ROOT / "web/apps/builder",
        node=Path(node),
        search_path=sorted({Path(node).parent, Path(uv).parent}),
        home=Path.home(),
        timeout_seconds=180,
    )


@pytest.mark.slow
async def test_what_a_real_link_serves_holds_nothing_written_for_the_team(world: World) -> None:
    world.builder, world.media = _real_builder(), FIXTURE / "media"
    data: dict[str, Any] = json.loads((FIXTURE / "site.json").read_text(encoding="utf-8"))
    data["business"]["tagline"] = {"placeholder": True, "note": NOTE}
    hidden = copy.deepcopy(data["pages"][0]["sections"][2])
    hidden.update({"id": "team-only", "hidden": True, "heading": "Hidden team heading"})
    data["pages"][0]["sections"].append(hidden)
    keys = [asset["storage_key"] for asset in data["media"]]
    ready = await world.ready(site_file=data)

    done = await world.preview(world.service(), ready)

    assert _ended(done) == ("ready", None)
    files = world.host.received[done.deploy_id or ""]
    assert files["_headers"] == (b"/*\n  X-Robots-Tag: noindex\n  Referrer-Policy: no-referrer\n")
    assert files["robots.txt"] == b"User-agent: *\nDisallow: /\n"
    assert "sitemap.xml" not in files
    pages = {name: body.decode() for name, body in files.items() if name.endswith(".html")}
    assert len(pages) > 1
    for name, page in pages.items():
        assert "Preview by Taban Digital" in page, name
        assert 'name="robots" content="noindex, nofollow"' in page, name
        assert "<script" not in page.lower(), name
    everything = b"\n".join(body for body in files.values())
    for private in (NOTE, "Hidden team heading", *keys):
        assert private.encode() not in everything, private
    assert any(FIXED in page for page in pages.values())
