"""The build routes, through HTTP, into PostgreSQL and the build queue.

The builder is a stand-in, so a build ends at once and the way the test says.
The real builder runs in the service tests.
"""

from __future__ import annotations

import asyncio
import json
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from datetime import UTC, datetime
from itertools import pairwise
from pathlib import Path
from typing import TYPE_CHECKING, Any
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient

from api_kit import app_settings, database_app, example, seed_team
from auth_kit import MEMBER_ID, FakeKeySource, Issuer, bearer
from taban_data_access import PostgresStore, create_database_engine
from taban_domain import BuilderResult
from taban_services import QUEUE_LIMIT
from taban_studio.app import create_app

if TYPE_CHECKING:
    from collections.abc import Callable, Iterator

    import httpx2
    from fastapi import FastAPI

    from postgres_fixtures import Database
    from taban_domain import BuilderRun

pytestmark = pytest.mark.integration

ISSUER = Issuer()
BASE_URL = "https://fernbrook-gutters.example"
ROOT = Path(__file__).resolve().parents[2]
COPPERLARK = ROOT / "fixtures/sites/copperlark-plumbing/site.json"
COPPERLARK_INTAKE = ROOT / "packages/taban-domain/tests/data/intakes/copperlark-plumbing.json"
Body = dict[str, Any]


def auth() -> dict[str, str]:
    """Headers with a token signed now: one made at import expires in a long run."""
    return bearer(ISSUER.token())


@dataclass
class StandInBuilder:
    """Writes one page, unless told to wait; notes when each build ran."""

    gate: threading.Event | None = None
    intervals: list[tuple[float, float]] = field(default_factory=list)

    async def build(self, run: BuilderRun) -> BuilderResult:
        started = time.monotonic()
        while self.gate is not None and not self.gate.is_set():
            await asyncio.sleep(0.01)
        await asyncio.sleep(0.02)
        run.out_dir.mkdir()
        (run.out_dir / "index.html").write_text("<h1>Fernbrook Gutters</h1>\n")
        self.intervals.append((started, time.monotonic()))
        return BuilderResult(
            status="built",
            reasons=(),
            stand_ins=(),
            exit_code=0,
            log="out build-site: wrote 1 files to <work>/out\n",
            started_at=datetime.now(UTC),
        )


def builds_app(
    database: Database, tmp_path: Path, builder: StandInBuilder | None = None
) -> FastAPI:
    """The API with builds set up, on this test's folders, with a stand-in builder."""
    settings = app_settings(
        database.app, build_dir=tmp_path / "builds", build_lock_path=tmp_path / "build.lock"
    )
    return create_app(
        settings,
        jwks=FakeKeySource(ISSUER.key_set()),
        builder=builder if builder is not None else StandInBuilder(),
    )


@pytest.fixture
def builder() -> StandInBuilder:
    return StandInBuilder()


@pytest.fixture
def api(database: Database, tmp_path: Path, builder: StandInBuilder) -> Iterator[TestClient]:
    seed_team(database.app)
    with TestClient(builds_app(database, tmp_path, builder)) as client:
        yield client


@dataclass(frozen=True)
class Ids:
    client: str
    site: str
    version: str


def _site_with(api: TestClient, name: str) -> Ids:
    client = api.post(
        "/v1/clients", headers=auth(), json={"name": "Fernbrook Gutters", "business_kind": "trade"}
    ).json()["id"]
    site = api.post(f"/v1/clients/{client}/sites", headers=auth(), json={"name": "Main"}).json()
    version = api.post(
        f"/v1/sites/{site['id']}/versions",
        headers=auth(),
        json={"base_version_id": None, "site_file": example(name)},
    ).json()["id"]
    return Ids(client=client, site=site["id"], version=version)


@pytest.fixture
def minimal(api: TestClient) -> Ids:
    return _site_with(api, "minimal")


def _ready(api: TestClient, change: Callable[[Body], None] = lambda _: None) -> Ids:
    """Copperlark Plumbing without its quote form, with its fictional intake (#72) saved."""
    site_file: Body = json.loads(COPPERLARK.read_text(encoding="utf-8"))
    contact = site_file["pages"][2]
    contact["sections"] = [s for s in contact["sections"] if s["type"] != "quote_form"]
    change(site_file)
    client = api.post(
        "/v1/clients",
        headers=auth(),
        json={"name": "Copperlark Plumbing", "business_kind": "trade"},
    ).json()["id"]
    intake = json.loads(COPPERLARK_INTAKE.read_text(encoding="utf-8"))
    saved = api.post(
        f"/v1/clients/{client}/intake/versions",
        headers=auth(),
        json={"base_version_id": None, "intake": intake},
    )
    assert saved.status_code == 201, saved.text
    site = api.post(f"/v1/clients/{client}/sites", headers=auth(), json={"name": "Main"}).json()
    version = api.post(
        f"/v1/sites/{site['id']}/versions",
        headers=auth(),
        json={"base_version_id": None, "site_file": site_file},
    ).json()["id"]
    return Ids(client=client, site=site["id"], version=version)


def start(api: TestClient, ids: Ids, body: Body) -> httpx2.Response:
    return api.post(
        f"/v1/sites/{ids.site}/versions/{ids.version}/builds", headers=auth(), json=body
    )


def finished(api: TestClient, build_id: str) -> Body:
    """Read the build until it has ended."""
    for _ in range(500):
        body: Body = api.get(f"/v1/builds/{build_id}", headers=auth()).json()
        if body["status"] not in ("queued", "running"):
            return body
        time.sleep(0.01)
    raise AssertionError(f"build {build_id} did not end")


def problem(response: httpx2.Response, status: int, code: str) -> Body:
    assert response.status_code == status, response.text
    assert response.headers["content-type"] == "application/problem+json"
    body: Body = response.json()
    assert body["code"] == code
    return body


def test_a_publish_build_is_accepted_and_then_succeeds_with_its_output(api: TestClient) -> None:
    ready = _ready(api)
    intake = api.get(f"/v1/clients/{ready.client}/intake", headers=auth()).json()["current"]

    response = start(api, ready, {"mode": "publish", "base_url": BASE_URL})

    assert response.status_code == 202, response.text
    accepted = response.json()
    assert response.headers["location"] == f"/v1/builds/{accepted['id']}"
    assert (accepted["status"], accepted["mode"], accepted["base_url"]) == (
        "queued",
        "publish",
        BASE_URL,
    )
    assert accepted["year"] == datetime.now(UTC).year
    done = finished(api, accepted["id"])
    assert (done["status"], done["failure"], done["reasons"], done["exit_code"]) == (
        "succeeded",
        None,
        [],
        0,
    )
    assert done["log"] == (
        f"checked against intake version {intake['id']}\n"
        "out build-site: wrote 1 files to <work>/out\n"
    )
    assert done["output"]["kept"] is True
    assert len(done["output"]["hash"]) == 64
    assert done["output"]["file_count"] == 1


def test_a_build_writes_one_activity_entry_naming_it(api: TestClient, minimal: Ids) -> None:
    build_id = start(api, minimal, {"mode": "preview"}).json()["id"]

    entries = api.get(f"/v1/clients/{minimal.client}/activity", headers=auth()).json()["items"]

    assert (entries[0]["kind"], entries[0]["build_id"], entries[0]["version_id"]) == (
        "site_version.build_started",
        build_id,
        minimal.version,
    )


def _with_placeholders(site_file: Body) -> None:
    site_file["business"]["tagline"] = {"placeholder": True, "note": "Ask for a tagline"}
    site_file["business"]["service_areas"][2] = {"placeholder": True, "note": "Ask for an area"}


def test_a_publish_build_with_placeholders_is_refused_with_every_one(api: TestClient) -> None:
    ids = _ready(api, _with_placeholders)

    build_id = start(api, ids, {"mode": "publish", "base_url": BASE_URL}).json()["id"]

    done = finished(api, build_id)
    assert (done["status"], done["output"], done["started_at"]) == ("refused", None, None)
    locations = [reason["location"] for reason in done["reasons"]]
    assert "business.service_areas[2]" in locations
    assert {reason["code"] for reason in done["reasons"]} == {"placeholder"}


def test_a_preview_of_the_same_version_builds(api: TestClient) -> None:
    ids = _site_with(api, "full")

    build_id = start(api, ids, {"mode": "preview"}).json()["id"]

    assert finished(api, build_id)["status"] == "succeeded"


@pytest.mark.parametrize(
    ("body", "location"),
    [
        ({"mode": "publish"}, "body"),
        ({"mode": "publish", "base_url": "http://fernbrook-gutters.example"}, "body"),
        ({"mode": "publish", "base_url": f"{BASE_URL}/?page=1"}, "body"),
        ({"mode": "publish", "base_url": "https://user:secret@fernbrook.example"}, "body"),
        ({"mode": "draft"}, "body.mode"),
        ({"mode": "preview", "base_url": ""}, "body.base_url"),
        ({"mode": "preview", "extra": True}, "body.extra"),
    ],
)
def test_a_build_request_that_breaks_a_rule_is_invalid(
    api: TestClient, minimal: Ids, body: Body, location: str
) -> None:
    refused = problem(start(api, minimal, body), 422, "request.invalid")

    assert [error["location"] for error in refused["errors"]] == [location]
    assert "secret" not in str(refused)


def test_a_publish_address_with_a_path_is_refused_unrepeated_and_unrecorded(
    api: TestClient, minimal: Ids
) -> None:
    address = "https://private-client-name.example/hunter2"

    response = start(api, minimal, {"mode": "publish", "base_url": address})

    refused = problem(response, 422, "request.invalid")
    assert [error["location"] for error in refused["errors"]] == ["body"]
    assert "exactly an https:// address and its host" in refused["errors"][0]["message"]
    assert "private-client-name" not in response.text
    assert "hunter2" not in response.text
    activity = api.get(f"/v1/clients/{minimal.client}/activity", headers=auth()).json()["items"]
    assert "site_version.build_started" not in [entry["kind"] for entry in activity]


def test_a_preview_accepts_an_address_with_a_path(api: TestClient, minimal: Ids) -> None:
    address = "https://private-client-name.example/hunter2"

    response = start(api, minimal, {"mode": "preview", "base_url": address})

    assert response.status_code == 202, response.text
    assert response.json()["base_url"] == address


def test_an_unknown_site_or_version_is_not_found(api: TestClient, minimal: Ids) -> None:
    other = _site_with(api, "minimal")

    problem(
        start(api, Ids(minimal.client, str(uuid4()), minimal.version), {"mode": "preview"}),
        404,
        "site.not_found",
    )
    problem(
        start(api, Ids(minimal.client, minimal.site, other.version), {"mode": "preview"}),
        404,
        "site_version.not_found",
    )


def test_an_unknown_build_is_not_found(api: TestClient) -> None:
    problem(api.get(f"/v1/builds/{uuid4()}", headers=auth()), 404, "build.not_found")


def test_an_unreadable_version_is_named_and_never_queued(
    api: TestClient, minimal: Ids, database: Database
) -> None:
    async def store_unreadable() -> str:
        engine = create_database_engine(database.app)
        try:
            async with PostgresStore(engine).transaction() as tx:
                stored = await tx.versions.add(
                    UUID(minimal.site),
                    number=99,
                    site_file={"schema_version": 2},
                    schema_version=2,
                    note=None,
                    saved_by=MEMBER_ID,
                )
            return str(stored.id)
        finally:
            await engine.dispose()

    unreadable = asyncio.run(store_unreadable())
    ids = Ids(minimal.client, minimal.site, unreadable)

    problem(start(api, ids, {"mode": "preview"}), 500, "site_version.unreadable")
    problem(
        api.get(f"/v1/sites/{ids.site}/versions/{unreadable}", headers=auth()),
        500,
        "site_version.unreadable",
    )


def test_builds_are_unavailable_without_a_build_folder(database: Database, minimal: Ids) -> None:
    with TestClient(database_app(database.app, ISSUER)) as plain:
        refused = problem(start(plain, minimal, {"mode": "preview"}), 503, "build.unavailable")
        problem(plain.get(f"/v1/builds/{uuid4()}", headers=auth()), 503, "build.unavailable")

    assert "BUILD_DIR" not in refused["detail"]


def test_a_full_queue_answers_busy_with_retry_after(
    database: Database, tmp_path: Path, minimal: Ids
) -> None:
    gate = threading.Event()
    with TestClient(builds_app(database, tmp_path, StandInBuilder(gate=gate))) as api:
        first = start(api, minimal, {"mode": "preview"}).json()["id"]
        while api.get(f"/v1/builds/{first}", headers=auth()).json()["status"] != "running":
            time.sleep(0.01)
        for _ in range(QUEUE_LIMIT):
            assert start(api, minimal, {"mode": "preview"}).status_code == 202

        busy = start(api, minimal, {"mode": "preview"})

        problem(busy, 503, "build.busy")
        assert busy.headers["retry-after"] == "30"
        gate.set()


def test_concurrent_requests_are_all_built_one_at_a_time(
    api: TestClient, minimal: Ids, builder: StandInBuilder
) -> None:
    with ThreadPoolExecutor(max_workers=4) as pool:
        responses = list(pool.map(lambda _: start(api, minimal, {"mode": "preview"}), range(4)))

    assert [response.status_code for response in responses] == [202] * 4
    results = [finished(api, response.json()["id"]) for response in responses]
    assert {result["status"] for result in results} == {"succeeded"}
    assert len({result["output"]["hash"] for result in results}) == 1
    intervals = sorted(builder.intervals)
    assert all(end <= begin for (_, end), (begin, _) in pairwise(intervals))


def test_a_build_unfinished_at_shutdown_is_interrupted_at_the_next_start(
    database: Database, tmp_path: Path, minimal: Ids
) -> None:
    gate = threading.Event()
    with TestClient(builds_app(database, tmp_path, StandInBuilder(gate=gate))) as first:
        build_id = start(first, minimal, {"mode": "preview"}).json()["id"]
        while first.get(f"/v1/builds/{build_id}", headers=auth()).json()["status"] != "running":
            time.sleep(0.01)

    with TestClient(builds_app(database, tmp_path)) as again:
        done = again.get(f"/v1/builds/{build_id}", headers=auth()).json()

    assert (done["status"], done["failure"]) == ("failed", "interrupted")
    assert not (tmp_path / "builds/work" / build_id).exists()


def test_a_quote_site_left_without_a_quote_form_opens_and_is_refused_publishing(
    database: Database, tmp_path: Path
) -> None:
    # The site file has no rule tying `quote` to a quote form, so an older
    # version without one is saved and read. The team app refuses to make one
    # (#36); publishing refuses it in the builder, since its buttons lead to
    # "#quote" and nothing on the page has that id (#53).
    seed_team(database.app)
    settings = app_settings(
        database.app,
        build_dir=tmp_path / "builds",
        build_lock_path=tmp_path / "build.lock",
        media_dir=COPPERLARK.parent / "media",
    )
    with TestClient(create_app(settings, jwks=FakeKeySource(ISSUER.key_set()))) as api:
        ids = _ready(api, lambda site_file: site_file.update(primary_action="quote"))
        opened = api.get(f"/v1/sites/{ids.site}/versions/{ids.version}", headers=auth())
        build = start(api, ids, {"mode": "publish", "base_url": BASE_URL})
        assert build.status_code == 202, build.text
        done: Body = {}
        for _ in range(1200):
            done = api.get(f"/v1/builds/{build.json()['id']}", headers=auth()).json()
            if done["status"] not in ("queued", "running"):
                break
            time.sleep(0.1)

    assert opened.status_code == 200, opened.text
    assert opened.json()["site_file"]["primary_action"] == "quote"
    assert done["status"] == "refused", done
    assert [(reason["code"], reason["location"]) for reason in done["reasons"]] == [
        ("link.broken", "pages[0]")
    ]
    assert '"#quote"' in done["reasons"][0]["message"]
