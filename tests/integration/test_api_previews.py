"""The preview routes, through HTTP, into PostgreSQL and the preview queue.

The host is `PreviewHosting`, in memory: it fails the test when asked for
anything but a draft. The builder is a stand-in that writes one page. How each
answer of the host's is judged is tested with the service.
"""

from __future__ import annotations

import asyncio
import json
import time
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any
from uuid import UUID, uuid4

import pytest
import structlog
from fastapi.testclient import TestClient

from api_kit import app_settings, example, seed_team
from auth_kit import MEMBER_ID, STRANGER_ID, FakeKeySource, FakeTeam, Issuer, auth_settings, bearer
from fake_hosting import SECRET, PreviewHosting, Step, deny_network
from taban_data_access import PostgresStore, create_database_engine
from taban_domain import BuilderResult, PublishUnexpectedError
from taban_services import HostingTarget
from taban_studio.app import create_app
from taban_studio.logging import configure_logging

if TYPE_CHECKING:
    from collections.abc import Iterator
    from pathlib import Path

    import httpx2
    from fastapi import FastAPI

    from postgres_fixtures import Database
    from taban_domain import BuilderRun

pytestmark = pytest.mark.integration

ISSUER = Issuer()
CLIENT_NAME = "Fernbrook Gutters"
Body = dict[str, Any]


def auth() -> dict[str, str]:
    """Headers with a token signed now: one made at import expires in a long run."""
    return bearer(ISSUER.token())


@pytest.fixture(autouse=True)
def _no_network(monkeypatch: pytest.MonkeyPatch) -> None:
    deny_network(monkeypatch)


class OnePageBuilder:
    """Writes one page in place of Node, unless told to fail."""

    fails = False

    async def build(self, run: BuilderRun) -> BuilderResult:
        """Write the page."""
        if not self.fails:
            run.out_dir.mkdir()
            (run.out_dir / "index.html").write_text("<h1>Fictional</h1>\n")
        return BuilderResult(
            status="crashed" if self.fails else "built",
            reasons=(),
            stand_ins=(),
            log="",
            exit_code=3 if self.fails else 0,
            started_at=datetime(2026, 12, 31, 12, 0, tzinfo=UTC),
        )


@dataclass(frozen=True)
class Ids:
    """A site with a version to show."""

    client: str
    site: str
    version: str


class Kit:
    """The API with previews set up on a host in memory, and what tests do with it."""

    def __init__(self, database: Database, folder: Path, monkeypatch: pytest.MonkeyPatch) -> None:
        self.database, self.folder = database, folder
        self.host, self.builder = PreviewHosting(), OnePageBuilder()
        monkeypatch.setattr("taban_studio.app.NodeSiteBuilder", lambda **_: self.builder)
        self.api: TestClient

    def app(self, **overrides: object) -> FastAPI:
        """The API as it would run with a host."""
        settings = app_settings(
            self.database.app,
            build_dir=self.folder / "builds",
            build_lock_path=self.folder / "build.lock",
            **overrides,
        )
        return create_app(
            settings,
            jwks=FakeKeySource(ISSUER.key_set()),
            hosting=HostingTarget("fake", self.host),
        )

    def ready(self, client: str | None = None) -> Ids:
        """A site with a saved version."""
        if client is None:
            client = self.api.post(
                "/v1/clients", headers=auth(), json={"name": CLIENT_NAME, "business_kind": "trade"}
            ).json()["id"]
        site = self.api.post(
            f"/v1/clients/{client}/sites", headers=auth(), json={"name": "Main"}
        ).json()["id"]
        version = self.api.post(
            f"/v1/sites/{site}/versions",
            headers=auth(),
            json={"base_version_id": None, "site_file": example("minimal")},
        ).json()["id"]
        return Ids(str(client), site, version)

    def preview(self, ids: Ids) -> httpx2.Response:
        """Ask for a preview link."""
        return self.api.post(
            f"/v1/sites/{ids.site}/versions/{ids.version}/previews", headers=auth()
        )

    def publish(self, ids: Ids) -> httpx2.Response:
        """Ask for a publish, which shares the client's hosting site."""
        return self.api.post(
            f"/v1/sites/{ids.site}/versions/{ids.version}/publishes", headers=auth()
        )

    def act(self, ids: Ids, preview_id: str, verb: str) -> httpx2.Response:
        """Reconcile or remove a preview."""
        return self.api.post(f"/v1/sites/{ids.site}/previews/{preview_id}/{verb}", headers=auth())

    def listed(self, ids: Ids, **query: object) -> httpx2.Response:
        """List a site's previews."""
        return self.api.get(
            f"/v1/sites/{ids.site}/previews",
            headers=auth(),
            params={key: str(value) for key, value in query.items()},
        )

    def previewed(self, ids: Ids) -> Body:
        """Make a preview link and wait for its end."""
        response = self.preview(ids)
        assert response.status_code == 202, response.text
        return self.ended(ids)

    def ended(self, ids: Ids) -> Body:
        """The site's newest preview, once it has ended."""
        for _ in range(500):
            body: Body = self.listed(ids).json()["items"][0]
            if body["state"] != "pending":
                return body
            time.sleep(0.01)
        raise AssertionError("the preview did not end")

    def deploy_ids(self, ids: Ids) -> list[str]:
        """What the database holds and no answer may: each preview's deploy."""
        found: list[str] = []

        async def read() -> None:
            engine = create_database_engine(self.database.app)
            try:
                async with PostgresStore(engine).transaction() as tx:
                    page = await tx.previews.list_for_site(UUID(ids.site), limit=50)
                    found.extend(record.deploy_id or "" for record in page.items)
            finally:
                await engine.dispose()

        asyncio.run(read())
        return found


@pytest.fixture
def kit(database: Database, tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Kit]:
    seed_team(database.app)
    made = Kit(database, tmp_path, monkeypatch)
    with TestClient(made.app()) as client:
        made.api = client
        yield made


def problem(response: httpx2.Response, status: int, code: str) -> Body:
    assert response.status_code == status, response.text
    assert response.headers["content-type"] == "application/problem+json"
    body: Body = response.json()
    assert body["code"] == code
    return body


def test_a_preview_is_accepted_and_then_has_an_address(kit: Kit) -> None:
    ids = kit.ready()

    started = kit.preview(ids)
    assert started.status_code == 202, started.text
    assert (started.json()["state"], started.json()["address"]) == ("pending", None)
    done = kit.ended(ids)

    assert (done["id"], done["state"], done["reason"]) == (started.json()["id"], "ready", None)
    assert done["address"] == f"https://deploy-2--draft.{SECRET}.example"
    assert (done["version_id"], done["requested_by"]) == (ids.version, str(MEMBER_ID))
    assert (done["settlement"], done["removal"]) == (None, None)
    assert kit.host.calls[-1] == ("deploy", "host-site-1", "True")


def test_starting_a_preview_shows_in_the_clients_activity(kit: Kit) -> None:
    ids = kit.ready()
    done = kit.previewed(ids)

    entry = kit.api.get(f"/v1/clients/{ids.client}/activity", headers=auth()).json()["items"][0]

    assert (entry["kind"], entry["preview_id"], entry["build_id"]) == (
        "site_version.preview_started",
        done["id"],
        done["build_id"],
    )


def test_an_unknown_preview_has_no_address_until_the_host_settles_it(kit: Kit) -> None:
    ids = kit.ready()
    kit.host.then(Step(error=PublishUnexpectedError("unclear", deploy_id="deploy-2")))
    unknown = kit.previewed(ids)
    assert (unknown["state"], unknown["reason"], unknown["address"]) == (
        "unknown",
        "unclear",
        None,
    )

    settled = kit.act(ids, unknown["id"], "reconcile")

    assert settled.status_code == 200, settled.text
    body = settled.json()
    assert (body["state"], body["settlement"]["outcome"]) == ("ready", "ready")
    assert body["address"].startswith("https://deploy-2--draft.")


def test_removing_takes_the_address_away(kit: Kit) -> None:
    ids = kit.ready()
    done = kit.previewed(ids)

    removed = kit.act(ids, done["id"], "remove")

    assert removed.status_code == 200, removed.text
    body = removed.json()
    assert (body["address"], body["removal"]["state"], body["removal"]["reason"]) == (
        None,
        "removed",
        None,
    )
    assert body["removal"]["requested_by"] == str(MEMBER_ID)
    assert kit.listed(ids).json()["items"] == [body]


def test_no_answer_gives_the_deploys_id_and_none_may_be_cached(kit: Kit) -> None:
    ids = kit.ready()
    kit.host.then(Step(answer={"address": "https://somewhere-else.example"}))
    started = kit.preview(ids)
    kit.ended(ids)
    preview_id = started.json()["id"]
    answers = [
        started,
        kit.listed(ids),
        kit.act(ids, preview_id, "reconcile"),
        kit.act(ids, preview_id, "remove"),
        kit.listed(ids),
    ]

    (deploy_id,) = kit.deploy_ids(ids)
    assert deploy_id == "deploy-2"
    for answer in answers:
        assert answer.headers["cache-control"] == "no-store"
        assert deploy_id not in answer.text
        assert "host-site" not in answer.text
        assert "fernbrook" not in answer.text
        assert "deploy_id" not in json.dumps(answer.json())


def test_each_refusal_has_its_own_code(kit: Kit) -> None:
    ids = kit.ready()
    kit.host.gate = asyncio.Event()
    running = kit.preview(ids).json()["id"]

    problem(kit.preview(ids), 409, "preview.in_progress")
    problem(kit.act(ids, running, "reconcile"), 409, "preview.in_progress")
    problem(kit.act(ids, running, "remove"), 409, "preview.in_progress")

    kit.host.gate.set()
    assert kit.ended(ids)["state"] == "ready"
    kit.builder.fails = True
    failed = kit.previewed(ids)
    assert (failed["state"], failed["reason"]) == ("failed", "build_failed")
    problem(kit.act(ids, failed["id"], "remove"), 409, "preview.cannot_remove")
    problem(kit.preview(kit.ready(ids.client)), 409, "publish.other_site")
    kit.api.post(f"/v1/clients/{ids.client}/archive", headers=auth())
    problem(kit.preview(ids), 409, "client.archived")


def test_the_fourth_unknown_preview_is_refused(kit: Kit) -> None:
    ids = kit.ready()
    for number in range(3):
        kit.host.then(
            Step(error=PublishUnexpectedError("unclear", deploy_id=f"deploy-{number + 2}"))
        )
        assert kit.previewed(ids)["state"] == "unknown"

    problem(kit.preview(ids), 409, "preview.too_many_unknown")

    newest = kit.listed(ids).json()["items"][0]["id"]
    assert kit.act(ids, newest, "reconcile").json()["state"] == "ready"
    assert kit.previewed(ids)["state"] == "ready"


def test_a_publish_waits_while_a_first_preview_makes_the_hosting_site(kit: Kit) -> None:
    ids = kit.ready()
    kit.host.create_hangs = True
    assert kit.preview(ids).status_code == 202

    problem(kit.publish(ids), 409, "hosting_site.in_progress")


def test_an_unclear_hosting_site_refuses_both_kinds(kit: Kit) -> None:
    ids = kit.ready()
    kit.host.create_error = PublishUnexpectedError("unclear")
    assert kit.previewed(ids)["reason"] == "hosting_site_unclear"

    problem(kit.preview(ids), 409, "hosting_site.unclear")
    problem(kit.publish(ids), 409, "hosting_site.unclear")


def test_a_host_that_can_not_be_asked_is_unavailable(kit: Kit) -> None:
    ids = kit.ready()
    kit.host.then(Step(error=PublishUnexpectedError("unclear", deploy_id="deploy-2")))
    unknown = kit.previewed(ids)
    kit.host.read_error = PublishUnexpectedError(f"unclear at {SECRET}")

    refused = kit.act(ids, unknown["id"], "reconcile")

    problem(refused, 503, "preview.host_unavailable")
    assert refused.headers["retry-after"] == "30"
    assert SECRET not in refused.text


def test_nothing_of_another_site_is_reached_through_this_one(kit: Kit) -> None:
    ids, other = kit.ready(), kit.ready()
    theirs = kit.previewed(other)["id"]
    asked = len(kit.host.calls)
    nowhere = Ids(str(uuid4()), str(uuid4()), str(uuid4()))

    problem(kit.preview(Ids(ids.client, ids.site, other.version)), 404, "site_version.not_found")
    problem(kit.act(ids, theirs, "reconcile"), 404, "preview.not_found")
    problem(kit.act(ids, theirs, "remove"), 404, "preview.not_found")
    refused = problem(kit.listed(ids, before=theirs), 422, "request.invalid")
    assert [(error["location"], error["code"]) for error in refused["errors"]] == [
        ("query.before", "cursor")
    ]
    problem(kit.preview(nowhere), 404, "site.not_found")
    problem(kit.listed(nowhere), 404, "site.not_found")
    problem(kit.act(nowhere, theirs, "remove"), 404, "site.not_found")
    assert len(kit.host.calls) == asked


def test_a_sites_previews_are_paged_newest_first(kit: Kit) -> None:
    ids = kit.ready()
    made = [kit.previewed(ids)["id"] for _ in range(3)]

    page = kit.listed(ids, limit=2).json()
    rest = kit.listed(ids, limit=2, before=page["items"][-1]["id"]).json()

    assert ([item["id"] for item in page["items"]], page["has_more"]) == (made[:0:-1], True)
    assert ([item["id"] for item in rest["items"]], rest["has_more"]) == (made[:1], False)


def test_a_preview_cut_short_by_a_stop_is_unknown_after_the_restart(
    database: Database, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    seed_team(database.app)
    kit = Kit(database, tmp_path, monkeypatch)
    kit.host.gate = asyncio.Event()
    with TestClient(kit.app()) as api:
        kit.api = api
        ids = kit.ready()
        assert kit.preview(ids).status_code == 202
        for _ in range(500):
            if kit.host.count("deploy") == 1:
                break
            time.sleep(0.01)

    with TestClient(kit.app()) as api:
        kit.api = api
        record = kit.listed(ids).json()["items"][0]

    assert (record["state"], record["reason"]) == ("unknown", "interrupted")
    assert kit.host.count("deploy") == 1


# --- with no host, which is how it runs everywhere today


class UntouchableStore:
    """A store that fails the test when anything reads or writes through it."""

    def transaction(self) -> None:
        raise AssertionError("nothing may be read before the refusal")


ROUTES = [
    ("POST", f"/v1/sites/{uuid4()}/versions/{uuid4()}/previews"),
    ("GET", f"/v1/sites/{uuid4()}/previews"),
    ("POST", f"/v1/sites/{uuid4()}/previews/{uuid4()}/reconcile"),
    ("POST", f"/v1/sites/{uuid4()}/previews/{uuid4()}/remove"),
]


@pytest.mark.parametrize(("method", "path"), ROUTES)
def test_with_no_host_every_route_answers_503_after_sign_in_and_before_any_read(
    method: str, path: str
) -> None:
    app = create_app(
        auth_settings(),
        jwks=FakeKeySource(ISSUER.key_set()),
        team=FakeTeam({MEMBER_ID: "member"}),
        store=UntouchableStore(),  # type: ignore[arg-type]  # it must never be used
    )
    api = TestClient(app)
    stranger = bearer(ISSUER.token(sub=STRANGER_ID))

    assert api.request(method, path).status_code == 401
    assert api.request(method, path, headers=stranger).status_code == 403
    problem(api.request(method, path, headers=auth()), 503, "preview.not_configured")


def test_a_configured_api_still_has_no_host(database: Database, tmp_path: Path) -> None:
    seed_team(database.app)
    settings = app_settings(
        database.app, build_dir=tmp_path / "builds", build_lock_path=tmp_path / "build.lock"
    )
    with TestClient(create_app(settings, jwks=FakeKeySource(ISSUER.key_set()))) as api:
        for method, path in ROUTES:
            problem(api.request(method, path, headers=auth()), 503, "preview.not_configured")


@pytest.mark.usefixtures("restore_root_logging")
def test_no_address_deploy_id_name_or_host_message_reaches_the_logs(
    database: Database,
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    seed_team(database.app)
    kit = Kit(database, tmp_path, monkeypatch)
    app = kit.app(log_level="DEBUG", log_json=True)
    configure_logging(app_settings(database.app, log_level="DEBUG", log_json=True))
    structlog.configure(cache_logger_on_first_use=False)
    hidden = PublishUnexpectedError(f"unclear at {SECRET}", deploy_id="deploy-3")

    with TestClient(app) as api:
        kit.api = api
        ids = kit.ready()
        ready = kit.previewed(ids)
        kit.host.then(Step(error=hidden), Step(answer={"draft": False}))
        unknown, wrong = kit.previewed(ids), kit.previewed(ids)
        kit.host.read_error = hidden
        assert kit.act(ids, unknown["id"], "reconcile").status_code == 503
        assert kit.act(ids, ready["id"], "remove").json()["removal"]["state"] == "unknown"
        kit.host.read_error = None
        assert kit.act(ids, unknown["id"], "reconcile").status_code == 200
        kit.host.delete_error = hidden
        assert kit.act(ids, ready["id"], "remove").json()["removal"]["state"] == "removed"
        deploys = kit.deploy_ids(ids)

    captured = capsys.readouterr()
    logged = captured.out + captured.err
    assert deploys == ["deploy-4", "deploy-3", "deploy-2"]
    assert wrong["reason"] == "wrong_answer"
    lines = [json.loads(line) for line in logged.splitlines() if line.startswith("{")]
    levels = {line.get("reason"): line["level"] for line in lines if "duration_ms" in line}
    assert levels["wrong_answer"] == "error"
    for shown in ("preview finished", "preview reconciled", "preview removal finished"):
        assert shown in logged
    assert "PublishUnexpectedError" in logged
    assert unknown["id"] in logged
    for private in (SECRET, CLIENT_NAME, "fernbrook", "host-site", *deploys):
        assert private not in logged, private
