"""Builds through the service: recorded, run one at a time, and every ending kept.

Most tests use a stand-in builder, so each way a build ends can be forced.
The tests marked `slow` run the real builder, Node and all, on fictional
sites: the same version built twice gives the same bytes, and a site that is
not ready is refused with the builder's reasons.

The pre-publish checks run against one fictional intake: Copperlark
Plumbing's (#72), which only travels to its customers and knows a street
address, with its phone unknown and no booking link.
"""

from __future__ import annotations

import asyncio
import copy
import json
import shutil
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from itertools import pairwise
from pathlib import Path
from typing import TYPE_CHECKING, Any
from uuid import UUID, uuid4

import pytest
from sqlalchemy import text

from taban_api_clients import NodeSiteBuilder
from taban_data_access import FileBuildLock, LocalBuildOutputs, LocalMediaFiles
from taban_domain import (
    BuilderResult,
    BuildNotFoundError,
    BuildReason,
    ClientNotFoundError,
    Intake,
    NewClient,
    SiteNotFoundError,
    SiteVersionNotFoundError,
    StandIn,
    UnreadableIntakeVersionError,
    intake_facts,
)
from taban_services import (
    NO_CLIENT,
    NO_INTAKE,
    UNREADABLE_INTAKE,
    BaseUrlError,
    BuildsBusyError,
    BuildService,
    ClientService,
    IntakeService,
    SiteService,
)

if TYPE_CHECKING:
    from sqlalchemy.ext.asyncio import AsyncEngine

    from taban_data_access import PostgresStore
    from taban_domain import (
        BuilderRun,
        BuilderStatus,
        IntakeVersion,
        NewBuildResult,
        Site,
        SiteVersion,
    )
    from taban_services import BuildView

pytestmark = pytest.mark.integration

ROOT = Path(__file__).resolve().parents[3]
FIXTURE = ROOT / "fixtures/sites/copperlark-plumbing"
FIXTURE_INTAKE = ROOT / "packages/taban-domain/tests/data/intakes/copperlark-plumbing.json"
NOW = datetime(2026, 12, 30, 12, 0, tzinfo=UTC)
BASE_URL = "https://copperlark-plumbing.example"


@dataclass
class FakeBuilder:
    """A stand-in builder that ends the way it is told, and notes each run."""

    status: BuilderStatus = "built"
    reasons: tuple[BuildReason, ...] = ()
    stand_ins: tuple[StandIn, ...] = ()
    write: bool = True
    gate: asyncio.Event | None = None
    intervals: list[tuple[float, float]] | None = None
    runs: list[BuilderRun] = field(default_factory=list)

    async def build(self, run: BuilderRun) -> BuilderResult:
        self.runs.append(run)
        loop = asyncio.get_running_loop()
        started = loop.time()
        if self.gate is not None:
            await self.gate.wait()
        if self.intervals is not None:
            await asyncio.sleep(0.05)
            self.intervals.append((started, loop.time()))
        if self.status == "built" and self.write:
            run.out_dir.mkdir()
            (run.out_dir / "index.html").write_text("<h1>Fictional</h1>\n")
        return BuilderResult(
            status=self.status,
            reasons=self.reasons,
            stand_ins=self.stand_ins,
            exit_code=0 if self.status == "built" else None if self.status == "timed_out" else 1,
            log="out a fictional build\n",
            started_at=NOW,
        )


Make = Callable[..., BuildService]


@pytest.fixture
def make(store: PostgresStore, tmp_path: Path) -> Make:
    """Build a service on the test database and fresh folders."""

    def build(
        builder: object = None,
        *,
        media: Path | None = None,
        queue_limit: int = 20,
        clock: Callable[[], datetime] = lambda: NOW,
        published: Callable[[], Awaitable[frozenset[UUID]]] | None = None,
        lock: Path | None = None,
        root: Path | None = None,
        intakes: object = None,
    ) -> BuildService:
        return BuildService(
            store,
            builder=builder if builder is not None else FakeBuilder(),  # type: ignore[arg-type]  # fakes
            media=LocalMediaFiles(media),
            outputs=LocalBuildOutputs(root or tmp_path / "builds"),
            lock=FileBuildLock(lock or tmp_path / "build.lock", poll_seconds=0.01),
            intakes=intakes if intakes is not None else IntakeService(store),  # type: ignore[arg-type]  # fakes
            queue_limit=queue_limit,
            clock=clock,
            published=published,
        )

    return build


@pytest.fixture
async def site(store: PostgresStore, member: UUID) -> Site:
    """A fictional client's site, with no version yet."""
    client = await ClientService(store).create(
        NewClient(name="Copperlark Plumbing", business_kind="trade"), by=member
    )
    return await SiteService(store).create(client.id, "Main site", by=member)


SaveFile = Callable[[Path | dict[str, Any]], Awaitable["SiteVersion"]]


@pytest.fixture
def save(store: PostgresStore, site: Site, member: UUID) -> SaveFile:
    """Save a site file, from disk or as data, as the site's next version."""

    async def saving(source: Path | dict[str, Any]) -> SiteVersion:
        sites = SiteService(store)
        current = (await sites.get(site.id)).site.current_version_id
        data = (
            json.loads(source.read_text(encoding="utf-8"))
            if isinstance(source, Path)
            else copy.deepcopy(source)
        )
        return await sites.save_version(
            site.id, base_version_id=current, site_file=data, note=None, by=member
        )

    return saving


@pytest.fixture
async def minimal(save: SaveFile) -> SiteVersion:
    """A version with no media and no placeholder."""
    return await save(ROOT / "contracts/examples/valid/minimal.json")


@pytest.fixture
async def full(save: SaveFile) -> SiteVersion:
    """A version with media, captions and placeholders."""
    return await save(ROOT / "contracts/examples/valid/full.json")


def _fixture_intake_data() -> dict[str, Any]:
    """Copperlark Plumbing's fictional intake (#72): it matches the fixture site's facts."""
    data: dict[str, Any] = json.loads(FIXTURE_INTAKE.read_text(encoding="utf-8"))
    return data


def _passing_data() -> dict[str, Any]:
    """The Copperlark Plumbing fixture without its quote form: it may be published."""
    data: dict[str, Any] = json.loads((FIXTURE / "site.json").read_text(encoding="utf-8"))
    contact = data["pages"][2]
    contact["sections"] = [s for s in contact["sections"] if s["type"] != "quote_form"]
    return data


SaveIntake = Callable[[Intake], Awaitable["IntakeVersion"]]


@pytest.fixture
def save_intake(store: PostgresStore, site: Site, member: UUID) -> SaveIntake:
    """Save an intake as the site's client's current intake."""

    async def saving(intake: Intake) -> IntakeVersion:
        intakes = IntakeService(store)
        current = (await intakes.get_current(site.client_id)).current
        saved = await intakes.save(
            site.client_id,
            base_version_id=None if current is None else current.id,
            intake=intake,
            by=member,
        )
        assert saved.current is not None
        return saved.current

    return saving


@pytest.fixture
async def intake(save_intake: SaveIntake) -> IntakeVersion:
    """The client's current intake: Copperlark Plumbing's, matching `passing`."""
    return await save_intake(Intake.model_validate(_fixture_intake_data()))


@pytest.fixture
async def passing(save: SaveFile, intake: IntakeVersion) -> SiteVersion:
    """A version that passes every pre-publish check against `intake`."""
    return await save(_passing_data())


@pytest.fixture
async def placeholders(save: SaveFile, intake: IntakeVersion) -> SiteVersion:
    """`passing`, with two placeholders and no other problem."""
    data = _passing_data()
    data["business"]["tagline"] = {"placeholder": True, "note": "Ask for a tagline"}
    data["business"]["service_areas"][2] = {"placeholder": True, "note": "Ask for a third area"}
    return await save(data)


async def _count(engine: AsyncEngine, table: str) -> int:
    async with engine.connect() as connection:
        result = await connection.execute(text(f"SELECT count(*) FROM taban.{table}"))  # noqa: S608 — fixed names
        return int(result.scalar_one())


async def _run_next(service: BuildService) -> None:
    await service.run(await service.next())


# Starting a build


async def test_a_started_build_is_recorded_queued_with_one_activity_entry(
    make: Make, site: Site, minimal: SiteVersion, member: UUID, store: PostgresStore
) -> None:
    service = make()

    view = await service.start(site.id, minimal.id, mode="preview", base_url=None, by=member)

    assert (view.status, view.output_kept, view.record.result) == ("queued", False, None)
    assert (view.record.build.year, view.record.build.requested_by) == (2026, member)
    page = await ClientService(store).activity(site.client_id, limit=1)
    assert [(entry.kind, entry.build_id) for entry in page.items] == [
        ("site_version.build_started", view.record.build.id)
    ]
    assert (await service.get(view.record.build.id)).status == "queued"


@pytest.mark.parametrize(
    ("mode", "base_url", "problem"),
    [
        ("publish", None, "needs the site's address"),
        ("publish", "http://copperlark-plumbing.example", "exactly an https:// address"),
        ("publish", "https://copperlark-plumbing.example/?page=1", "exactly an https:// address"),
        ("publish", "https://copperlark-plumbing.example/shop", "exactly an https:// address"),
    ],
)
async def test_a_build_whose_address_does_not_fit_its_mode_is_refused_unrecorded(
    make: Make,
    site: Site,
    minimal: SiteVersion,
    member: UUID,
    app_engine: AsyncEngine,
    mode: str,
    base_url: str | None,
    problem: str,
) -> None:
    with pytest.raises(BaseUrlError, match=problem):
        await make().start(site.id, minimal.id, mode=mode, base_url=base_url, by=member)  # type: ignore[arg-type]  # parametrised mode

    assert await _count(app_engine, "builds") == 0


async def test_an_unknown_site_or_version_is_refused_and_frees_its_place(
    make: Make, site: Site, minimal: SiteVersion, member: UUID
) -> None:
    service = make(queue_limit=1)

    with pytest.raises(SiteNotFoundError, match="no site"):
        await service.start(uuid4(), minimal.id, mode="preview", base_url=None, by=member)
    with pytest.raises(SiteVersionNotFoundError, match="has no version"):
        await service.start(site.id, uuid4(), mode="preview", base_url=None, by=member)

    view = await service.start(site.id, minimal.id, mode="preview", base_url=None, by=member)
    assert view.status == "queued"


async def test_a_full_queue_refuses_a_build_and_records_nothing(
    make: Make, site: Site, minimal: SiteVersion, member: UUID, app_engine: AsyncEngine
) -> None:
    service = make(queue_limit=2)
    for _ in range(2):
        await service.start(site.id, minimal.id, mode="preview", base_url=None, by=member)

    with pytest.raises(BuildsBusyError, match="queue is full"):
        await service.start(site.id, minimal.id, mode="preview", base_url=None, by=member)

    assert await _count(app_engine, "builds") == 2
    await _run_next(service)
    await service.start(site.id, minimal.id, mode="preview", base_url=None, by=member)


async def test_an_unknown_build_is_not_found(make: Make) -> None:
    with pytest.raises(BuildNotFoundError, match="no build"):
        await make().get(uuid4())


# Running a build


async def test_a_finished_build_succeeds_with_its_output_kept(
    make: Make, site: Site, minimal: SiteVersion, member: UUID, tmp_path: Path
) -> None:
    builder = FakeBuilder()
    service = make(builder)
    started = await service.start(site.id, minimal.id, mode="preview", base_url=None, by=member)

    await _run_next(service)

    view = await service.get(started.record.build.id)
    result = view.record.result
    assert result is not None
    assert (view.status, view.output_kept, result.log, result.started_at) == (
        "succeeded",
        True,
        "out a fictional build\n",
        NOW,
    )
    assert result.output is not None
    assert result.output.file_count == 1
    kept = tmp_path / "builds/outputs" / str(started.record.build.id)
    assert (kept / "index.html").read_text() == "<h1>Fictional</h1>\n"
    assert not (tmp_path / "builds/work" / str(started.record.build.id)).exists()


async def test_the_builder_gets_the_parsed_site_file_and_the_build_inputs(
    make: Make, site: Site, passing: SiteVersion, member: UUID
) -> None:
    builder = FakeBuilder(gate=asyncio.Event())
    service = make(builder)
    await service.start(site.id, passing.id, mode="publish", base_url=BASE_URL, by=member)
    running = asyncio.create_task(_run_next(service))
    while not builder.runs:
        await asyncio.sleep(0.01)

    run = builder.runs[0]
    written = json.loads(run.site_file.read_text(encoding="utf-8"))
    assert written == passing.site_file.model_dump(mode="json")
    assert (run.mode, run.base_url, run.year, run.stand_ins) == ("publish", BASE_URL, 2026, False)
    assert run.media_dir.is_dir()
    assert builder.gate is not None
    builder.gate.set()
    await running


async def test_a_running_build_says_so_and_the_next_waits(
    make: Make, site: Site, minimal: SiteVersion, member: UUID
) -> None:
    builder = FakeBuilder(gate=asyncio.Event())
    service = make(builder)
    first = await service.start(site.id, minimal.id, mode="preview", base_url=None, by=member)
    second = await service.start(site.id, minimal.id, mode="preview", base_url=None, by=member)
    running = asyncio.create_task(_run_next(service))
    while not builder.runs:
        await asyncio.sleep(0.01)

    statuses = [(await service.get(view.record.build.id)).status for view in (first, second)]

    assert statuses == ["running", "queued"]
    assert builder.gate is not None
    builder.gate.set()
    await running


async def test_a_publish_build_with_placeholders_is_refused_with_every_one_before_node(
    make: Make, site: Site, placeholders: SiteVersion, member: UUID
) -> None:
    builder = FakeBuilder()
    service = make(builder)
    started = await service.start(
        site.id, placeholders.id, mode="publish", base_url=BASE_URL, by=member
    )

    await _run_next(service)

    result = (await service.get(started.record.build.id)).record.result
    assert result is not None
    assert (result.outcome, result.started_at, builder.runs) == ("refused", None, [])
    locations = [reason.location for reason in result.reasons]
    assert len(locations) > 1
    assert "business.service_areas[2]" in locations
    assert {reason.code for reason in result.reasons} == {"placeholder"}


async def test_a_storage_key_through_a_link_fails_the_build_before_node(
    make: Make, site: Site, full: SiteVersion, member: UUID, tmp_path: Path
) -> None:
    media = tmp_path / "media/examples/fictional-falls"
    media.mkdir(parents=True)
    (tmp_path / "secret.jpg").write_bytes(b"not for any site")
    (media / "van.jpg").symlink_to(tmp_path / "secret.jpg")
    builder = FakeBuilder()
    service = make(builder, media=tmp_path / "media")
    started = await service.start(site.id, full.id, mode="preview", base_url=None, by=member)

    await _run_next(service)

    result = (await service.get(started.record.build.id)).record.result
    assert result is not None
    assert (result.outcome, result.failure, builder.runs) == ("failed", "builder_error", [])
    assert [(reason.code, reason.media) for reason in result.reasons] == [
        ("media.unsafe_key", "van-photo")
    ]


async def test_a_preview_asks_for_stand_ins_and_lists_each_one(
    make: Make, site: Site, passing: SiteVersion, member: UUID
) -> None:
    builder = FakeBuilder(stand_ins=(StandIn(media="van-photo", storage_key="van.jpg"),))
    service = make(builder)
    started = await service.start(site.id, passing.id, mode="preview", base_url=None, by=member)

    await _run_next(service)

    result = (await service.get(started.record.build.id)).record.result
    assert result is not None
    assert builder.runs[0].stand_ins
    assert result.outcome == "succeeded"
    assert [(reason.code, reason.media) for reason in result.reasons] == [
        ("media.stand_in", "van-photo")
    ]


@pytest.mark.parametrize(
    ("status", "outcome", "failure"),
    [
        ("refused", "refused", None),
        ("invalid", "failed", "builder_error"),
        ("crashed", "failed", "builder_crashed"),
        ("timed_out", "failed", "timed_out"),
    ],
)
async def test_each_way_the_builder_ends_becomes_the_builds_result(
    make: Make,
    site: Site,
    minimal: SiteVersion,
    member: UUID,
    status: BuilderStatus,
    outcome: str,
    failure: str | None,
) -> None:
    reason = BuildReason(code="media.missing", message="No file.", media="van-photo")
    service = make(FakeBuilder(status=status, reasons=(reason,)))
    started = await service.start(site.id, minimal.id, mode="preview", base_url=None, by=member)

    await _run_next(service)

    view = await service.get(started.record.build.id)
    assert view.record.result is not None
    assert (view.status, view.record.result.failure, view.output_kept) == (outcome, failure, False)
    assert view.record.result.reasons == (reason,)
    assert view.record.result.log == "out a fictional build\n"


async def test_a_build_whose_output_cannot_be_kept_fails(
    make: Make, site: Site, minimal: SiteVersion, member: UUID
) -> None:
    service = make(FakeBuilder(write=False))
    started = await service.start(site.id, minimal.id, mode="preview", base_url=None, by=member)

    await _run_next(service)

    result = (await service.get(started.record.build.id)).record.result
    assert result is not None
    assert (result.outcome, result.failure) == ("failed", "output_error")


async def test_a_build_the_service_failed_is_recorded_as_internal(
    make: Make, site: Site, minimal: SiteVersion, member: UUID
) -> None:
    service = make()
    started = await service.start(site.id, minimal.id, mode="preview", base_url=None, by=member)

    await service.fail(started.record.build.id)

    view = await service.get(started.record.build.id)
    assert (view.status, view.record.result and view.record.result.failure) == (
        "failed",
        "internal",
    )


# One at a time


async def test_two_services_on_one_lock_never_build_at_once(
    make: Make, site: Site, minimal: SiteVersion, member: UUID, tmp_path: Path
) -> None:
    intervals: list[tuple[float, float]] = []
    services = [
        make(FakeBuilder(intervals=intervals), root=tmp_path / f"builds-{index}")
        for index in range(2)
    ]
    for service in services:
        for _ in range(2):
            await service.start(site.id, minimal.id, mode="preview", base_url=None, by=member)

    await asyncio.gather(
        *(_run_next(service) for service in services for _ in range(2)),
    )

    intervals.sort()
    assert len(intervals) == 4
    assert all(end <= start for (_, end), (start, _) in pairwise(intervals))


# Start-up and keeping outputs


async def test_recover_records_unfinished_builds_as_interrupted_and_clears_work(
    make: Make, site: Site, minimal: SiteVersion, member: UUID, tmp_path: Path
) -> None:
    started = await make().start(site.id, minimal.id, mode="preview", base_url=None, by=member)
    leftover = tmp_path / "builds/work" / str(uuid4())
    leftover.mkdir(parents=True)

    service = make()
    recovered = await service.recover()

    view = await service.get(started.record.build.id)
    assert recovered == 1
    assert view.record.result is not None
    assert (view.status, view.record.result.failure) == ("failed", "interrupted")
    assert not leftover.exists()
    assert await service.recover() == 0


async def test_prune_keeps_the_latest_three_and_published_once_they_are_old(
    make: Make, site: Site, minimal: SiteVersion, member: UUID
) -> None:
    service = make()
    ids = []
    for _ in range(5):
        view = await service.start(site.id, minimal.id, mode="preview", base_url=None, by=member)
        await _run_next(service)
        ids.append(view.record.build.id)

    async def published() -> frozenset[UUID]:
        return frozenset({ids[0]})

    soon = make(published=published)
    later = make(published=published, clock=lambda: datetime.now(UTC) + timedelta(days=15))

    assert await soon.prune() == 0
    assert await later.prune() == 1
    kept = [(await later.get(build_id)).output_kept for build_id in ids]
    assert kept == [True, False, True, True, True]
    assert (await later.get(ids[1])).status == "succeeded"


async def test_prune_removes_an_output_with_no_build_record(make: Make, tmp_path: Path) -> None:
    orphan = tmp_path / "builds/outputs" / str(uuid4())
    orphan.mkdir(parents=True)
    (orphan / "index.html").write_text("left behind")

    assert await make().prune() == 1
    assert not orphan.exists()


# The real builder


def real_builder() -> NodeSiteBuilder:
    """The builder as the API runs it."""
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
async def test_building_one_version_twice_gives_byte_identical_output(
    make: Make, passing: SiteVersion, site: Site, member: UUID, tmp_path: Path
) -> None:
    version = passing
    service = make(real_builder(), media=FIXTURE / "media")
    views = []
    for _ in range(2):
        views.append(
            await service.start(site.id, version.id, mode="publish", base_url=BASE_URL, by=member)
        )
        await _run_next(service)

    results = [(await service.get(view.record.build.id)).record.result for view in views]
    assert all(result is not None and result.outcome == "succeeded" for result in results), [
        result and result.log for result in results
    ]
    outputs = [result.output for result in results if result is not None]
    assert outputs[0] == outputs[1]
    folders = [tmp_path / "builds/outputs" / str(view.record.build.id) for view in views]
    files = [sorted(path.relative_to(folder) for path in folder.rglob("*")) for folder in folders]
    assert files[0] == files[1]
    for relative in files[0]:
        first, second = (folder / relative for folder in folders)
        if first.is_file():
            assert first.read_bytes() == second.read_bytes(), relative


@pytest.mark.slow
async def test_the_real_builder_refuses_a_publish_build_whose_media_is_missing(
    make: Make, passing: SiteVersion, site: Site, member: UUID
) -> None:
    version = passing
    service = make(real_builder(), media=None)
    started = await service.start(site.id, version.id, mode="publish", base_url=BASE_URL, by=member)

    await _run_next(service)

    result = (await service.get(started.record.build.id)).record.result
    assert result is not None
    assert result.outcome == "refused", result.log
    assert {reason.code for reason in result.reasons} == {"media.missing"}
    assert result.exit_code == 1


@pytest.mark.slow
async def test_the_real_builder_draws_stand_ins_in_a_preview_with_no_media(
    make: Make, passing: SiteVersion, site: Site, member: UUID
) -> None:
    version = passing
    service = make(real_builder(), media=None)
    started = await service.start(site.id, version.id, mode="preview", base_url=None, by=member)

    await _run_next(service)

    view = await service.get(started.record.build.id)
    assert view.record.result is not None
    assert view.status == "succeeded", view.record.result.log
    assert {reason.code for reason in view.record.result.reasons} == {"media.stand_in"}
    assert view.output_kept


# Pre-publish checks, against one fictional intake


def _shared_intake_data() -> dict[str, Any]:
    """Copperlark Plumbing's intake with its phone unknown: it travels, knows an address."""
    data = _fixture_intake_data()
    data["contact"]["phone"] = {"state": "unknown"}
    return data


def _site_from(intake: Intake) -> dict[str, Any]:
    """A site file made as generation will: facts from `intake_facts`, the rest from the fixture."""
    fixture: dict[str, Any] = json.loads((FIXTURE / "site.json").read_text(encoding="utf-8"))
    business = intake_facts(intake).business.model_dump(mode="json", exclude_none=True)
    business["tagline"] = fixture["business"]["tagline"]
    business["about"] = fixture["business"]["about"]
    return fixture | {"business": business}


def _without_quote_form(data: dict[str, Any]) -> dict[str, Any]:
    contact = data["pages"][2]
    contact["sections"] = [s for s in contact["sections"] if s["type"] != "quote_form"]
    return data


def _output_text(folder: Path) -> dict[str, str]:
    """Every file in an output folder, as text whatever its bytes."""
    return {
        str(path.relative_to(folder)): path.read_bytes().decode("latin-1")
        for path in sorted(folder.rglob("*"))
        if path.is_file()
    }


Codes = list[tuple[str, str | None]]


def _codes(reasons: tuple[BuildReason, ...]) -> Codes:
    return [(reason.code, reason.location) for reason in reasons]


@dataclass(frozen=True)
class Shared:
    """The shared intake's site, saved, and the intake version it is checked against."""

    version: SiteVersion
    intake: IntakeVersion


@pytest.fixture
async def shared(save: SaveFile, save_intake: SaveIntake) -> Shared:
    """The shared intake, saved, and a site made from it with the fixture's pages."""
    intake = Intake.model_validate(_shared_intake_data())
    stored = await save_intake(intake)
    return Shared(await save(_site_from(intake)), stored)


@pytest.fixture
async def ready(save: SaveFile, save_intake: SaveIntake) -> Shared:
    """The same site with the intake's phone known, the site matching, and no quote form."""
    intake = Intake.model_validate(_fixture_intake_data())
    stored = await save_intake(intake)
    return Shared(await save(_without_quote_form(_site_from(intake))), stored)


async def _result_of(
    service: BuildService, site: Site, version: SiteVersion, member: UUID, *, publish: bool
) -> tuple[BuildView, NewBuildResult]:
    started = await service.start(
        site.id,
        version.id,
        mode="publish" if publish else "preview",
        base_url=BASE_URL if publish else None,
        by=member,
    )
    await _run_next(service)
    view = await service.get(started.record.build.id)
    assert view.record.result is not None
    return view, view.record.result


@pytest.mark.slow
async def test_a_preview_of_the_shared_intakes_site_shows_its_facts_honestly(
    make: Make, site: Site, shared: Shared, member: UUID, tmp_path: Path
) -> None:
    service = make(real_builder(), media=FIXTURE / "media")

    view, result = await _result_of(service, site, shared.version, member, publish=False)

    assert view.status == "succeeded", result.log
    assert _codes(result.reasons) == [
        ("check.placeholder", "business.phone"),
        ("check.form.no_submission", "pages[2].sections[1]"),
    ]
    assert result.log.startswith(f"checked against intake version {shared.intake.id}\n")
    files = _output_text(tmp_path / "builds/outputs" / str(view.record.build.id))
    pages = {name: page for name, page in files.items() if name.endswith(".html")}
    assert "Needs:</strong> Ask the client for the public phone number" in pages["index.html"]
    address = _fixture_intake_data()["business"]["address"]["value"]
    for name, content in files.items():
        for fact in (address["street"], "Bellows", address["postal_code"]):
            assert fact not in content, (name, fact)
    site_file = shared.version.site_file
    assert site_file.business.address is None
    assert site_file.business.booking_url is None
    assert all(s.type != "booking" for page in site_file.pages for s in page.sections)
    assert not any("srcDoc" in page for page in pages.values())


@pytest.mark.slow
async def test_a_previews_notes_reach_no_output_file_and_not_the_log(
    make: Make, site: Site, shared: Shared, member: UUID, tmp_path: Path
) -> None:
    service = make(real_builder(), media=FIXTURE / "media")

    view, result = await _result_of(service, site, shared.version, member, publish=False)

    assert result.reasons
    files = _output_text(tmp_path / "builds/outputs" / str(view.record.build.id))
    for note in result.reasons:
        assert note.message not in result.log, note.code
        assert note.code not in result.log
        for name, content in files.items():
            assert note.message not in content, (name, note.code)
            assert note.code not in content, (name, note.code)
    assert not any("check." in content for content in files.values())


async def test_a_publish_build_of_the_shared_intakes_site_is_refused_before_the_builder(
    make: Make, site: Site, shared: Shared, member: UUID
) -> None:
    builder = FakeBuilder()

    _, result = await _result_of(make(builder), site, shared.version, member, publish=True)

    assert (result.outcome, result.started_at, builder.runs) == ("refused", None, [])
    assert _codes(result.reasons) == [
        ("placeholder", "business.phone"),
        ("form.no_submission", "pages[2].sections[1]"),
    ]
    assert result.log == f"checked against intake version {shared.intake.id}\n"


@pytest.mark.slow
async def test_the_site_with_its_phone_known_and_no_quote_form_publishes(
    make: Make, site: Site, ready: Shared, member: UUID
) -> None:
    service = make(real_builder(), media=FIXTURE / "media")

    view, result = await _result_of(service, site, ready.version, member, publish=True)

    assert view.status == "succeeded", result.log
    assert result.reasons == ()
    assert result.log.startswith(f"checked against intake version {ready.intake.id}\n")


def _heading(data: dict[str, Any]) -> None:
    data["pages"][0]["sections"][0]["heading"] = "Plumbing help, coming soon"


def _alt(data: dict[str, Any]) -> None:
    data["media"][0]["alt"] = "photo"


def _phone(data: dict[str, Any]) -> None:
    data["business"]["phone"] = "+15555550199"


def _address(data: dict[str, Any]) -> None:
    data["business"]["address"] = _fixture_intake_data()["business"]["address"]["value"]


def _quote_form(data: dict[str, Any]) -> None:
    fixture = json.loads((FIXTURE / "site.json").read_text(encoding="utf-8"))
    data["pages"][2]["sections"] = fixture["pages"][2]["sections"]


@pytest.mark.parametrize(
    ("change", "code", "location"),
    [
        (_heading, "content.filler", "pages[0].sections[0].heading"),
        (_alt, "media.alt", "media[0].alt"),
        (_phone, "intake.mismatch", "business.phone"),
        (_address, "intake.mismatch", "business.address"),
        (_quote_form, "form.no_submission", "pages[2].sections[1]"),
    ],
)
async def test_each_problem_alone_refuses_publishing_with_exactly_its_reason(
    make: Make,
    save: SaveFile,
    site: Site,
    ready: Shared,
    member: UUID,
    change: Callable[[dict[str, Any]], None],
    code: str,
    location: str,
) -> None:
    data = ready.version.site_file.model_dump(mode="json")
    change(data)
    version = await save(data)
    builder = FakeBuilder()

    _, result = await _result_of(make(builder), site, version, member, publish=True)

    assert (result.outcome, builder.runs) == ("refused", [])
    assert _codes(result.reasons) == [(code, location)]


@pytest.mark.slow
async def test_a_missing_fragment_alone_refuses_publishing_in_the_builder(
    make: Make, save: SaveFile, site: Site, ready: Shared, member: UUID
) -> None:
    # Asking for quotes with no quote form: the buttons lead to "#quote".
    data = ready.version.site_file.model_dump(mode="json") | {"primary_action": "quote"}
    version = await save(data)
    service = make(real_builder(), media=FIXTURE / "media")

    _, result = await _result_of(service, site, version, member, publish=True)

    assert (result.outcome, result.exit_code) == ("refused", 1), result.log
    assert _codes(result.reasons) == [("link.broken", "pages[0]")]
    assert '"#quote"' in result.reasons[0].message
    assert '"#quote"' not in result.log


@pytest.mark.slow
async def test_a_preview_lists_a_broken_link_as_a_note(
    make: Make, save: SaveFile, site: Site, ready: Shared, member: UUID
) -> None:
    data = ready.version.site_file.model_dump(mode="json") | {"primary_action": "quote"}
    version = await save(data)
    service = make(real_builder(), media=FIXTURE / "media")

    view, result = await _result_of(service, site, version, member, publish=False)

    assert view.status == "succeeded", result.log
    assert _codes(result.reasons) == [("check.link.broken", "pages[0]")]


async def test_a_client_with_no_intake_is_refused_saying_so(
    make: Make, save: SaveFile, site: Site, member: UUID
) -> None:
    version = await save(_passing_data())
    builder = FakeBuilder()

    _, result = await _result_of(make(builder), site, version, member, publish=True)

    assert (result.outcome, builder.runs, result.log) == ("refused", [], "")
    assert [(r.code, r.location, r.message) for r in result.reasons] == [
        ("intake.missing", None, NO_INTAKE)
    ]


@dataclass(frozen=True)
class FailingIntakes:
    """An intake service whose read fails the way it is told."""

    error: Exception

    async def get_current(self, client_id: UUID) -> object:
        raise self.error


@pytest.mark.parametrize(
    ("error", "message"),
    [
        (UnreadableIntakeVersionError("intake version x could not be read"), UNREADABLE_INTAKE),
        (ClientNotFoundError("no client"), NO_CLIENT),
    ],
)
async def test_an_intake_that_cannot_be_read_is_refused_saying_which_case(
    make: Make, site: Site, passing: SiteVersion, member: UUID, error: Exception, message: str
) -> None:
    builder = FakeBuilder()
    service = make(builder, intakes=FailingIntakes(error))

    _, result = await _result_of(service, site, passing, member, publish=True)

    assert (result.outcome, builder.runs) == ("refused", [])
    assert [(r.code, r.message) for r in result.reasons] == [("intake.missing", message)]


async def test_a_preview_with_no_intake_lists_it_as_a_note_and_builds(
    make: Make, save: SaveFile, site: Site, member: UUID
) -> None:
    version = await save(_passing_data())

    view, result = await _result_of(make(), site, version, member, publish=False)

    assert view.status == "succeeded"
    assert [(r.code, r.message) for r in result.reasons] == [("check.intake.missing", NO_INTAKE)]
