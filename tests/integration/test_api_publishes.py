"""The publish routes, through HTTP, into PostgreSQL and the publish queue.

The host is `FakeHosting`, in memory: nothing here, or anywhere, publishes a
real site. The outputs are real folders, written by the test in place of a
builder. How each answer is judged is tested with the service.
"""

from __future__ import annotations

import asyncio
import threading
import time
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any
from uuid import UUID, uuid4

import pytest
import structlog
from fastapi.testclient import TestClient

from api_kit import app_settings, example, seed_team
from auth_kit import MEMBER_ID, STRANGER_ID, FakeKeySource, FakeTeam, Issuer, auth_settings, bearer
from fake_hosting import SECRET, FakeHosting, Step, deny_network
from taban_data_access import LocalBuildOutputs, PostgresStore, create_database_engine
from taban_domain import NewBuild, NewBuildResult, PublishUnexpectedError
from taban_services import PUBLISH_QUEUE_LIMIT, HostingTarget
from taban_studio.app import create_app
from taban_studio.logging import configure_logging

if TYPE_CHECKING:
    from collections.abc import Awaitable, Callable, Iterator
    from pathlib import Path

    import httpx2
    from fastapi import FastAPI

    from postgres_fixtures import Database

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


@dataclass(frozen=True)
class Ids:
    """A site that can be published."""

    client: str
    site: str
    version: str


class Kit:
    """The API with publishing set up on a host in memory, and what tests do with it."""

    def __init__(self, database: Database, folder: Path) -> None:
        self.database = database
        self.folder = folder
        self.host = FakeHosting()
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

    def in_store(self, work: Callable[[PostgresStore], Awaitable[None]]) -> None:
        """Do something in the database that no route does."""

        async def run() -> None:
            engine = create_database_engine(self.database.app)
            try:
                await work(PostgresStore(engine))
            finally:
                await engine.dispose()

        asyncio.run(run())

    def ready(self, client: str | None = None) -> Ids:
        """A site with a saved version and a finished publish build of it."""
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

        async def build(store: PostgresStore) -> None:
            async with store.transaction() as tx:
                added = await tx.builds.add(
                    NewBuild(
                        site_id=UUID(site),
                        version_id=UUID(version),
                        mode="publish",
                        base_url="https://fernbrook-gutters.example",
                        year=2026,
                        requested_by=MEMBER_ID,
                    )
                )
                made = self.folder / str(added.id)
                made.mkdir()
                (made / "index.html").write_text("<h1>Fictional</h1>\n")
                output = await LocalBuildOutputs(self.folder / "builds").keep(added.id, made)
                await tx.builds.finish(
                    NewBuildResult(build_id=added.id, outcome="succeeded", output=output)
                )

        self.in_store(build)
        return Ids(client, site, version)

    def publish(self, ids: Ids) -> httpx2.Response:
        """Ask for a publish."""
        return self.api.post(
            f"/v1/sites/{ids.site}/versions/{ids.version}/publishes", headers=auth()
        )

    def roll_back(self, ids: Ids, publish_id: str) -> httpx2.Response:
        """Ask for a rollback."""
        return self.api.post(
            f"/v1/sites/{ids.site}/publishes/{publish_id}/rollback", headers=auth()
        )

    def reconcile(self, ids: Ids, publish_id: str, body: Body | None = None) -> httpx2.Response:
        """Ask for a reconcile."""
        return self.api.post(
            f"/v1/sites/{ids.site}/publishes/{publish_id}/reconcile",
            headers=auth(),
            json=body or {},
        )

    def listed(self, ids: Ids, **query: object) -> httpx2.Response:
        """List a site's publishes."""
        return self.api.get(
            f"/v1/sites/{ids.site}/publishes",
            headers=auth(),
            params={key: str(value) for key, value in query.items()},
        )

    def newest(self, ids: Ids) -> Body:
        """The site's newest publish, once it has ended."""
        for _ in range(500):
            body: Body = self.listed(ids).json()["items"][0]
            if body["state"] != "pending":
                return body
            time.sleep(0.01)
        raise AssertionError("the publish did not end")

    def published(self, ids: Ids) -> Body:
        """Publish and wait for its end."""
        response = self.publish(ids)
        assert response.status_code == 202, response.text
        return self.newest(ids)


@pytest.fixture
def kit(database: Database, tmp_path: Path) -> Iterator[Kit]:
    seed_team(database.app)
    made = Kit(database, tmp_path)
    with TestClient(made.app()) as client:
        made.api = client
        yield made


def problem(response: httpx2.Response, status: int, code: str) -> Body:
    assert response.status_code == status, response.text
    assert response.headers["content-type"] == "application/problem+json"
    body: Body = response.json()
    assert body["code"] == code
    return body


def test_a_publish_is_accepted_and_then_goes_live(kit: Kit) -> None:
    ids = kit.ready()

    accepted = kit.publish(ids)

    assert accepted.status_code == 202, accepted.text
    started = accepted.json()
    assert (started["state"], started["finished_at"], started["deploy_id"]) == (
        "pending",
        None,
        None,
    )
    assert started["hosting_name"].startswith("fernbrook-gutters-")
    done = kit.newest(ids)
    assert (done["id"], done["state"], done["reason"]) == (started["id"], "ready", None)
    assert (done["version_id"], done["requested_by"]) == (ids.version, str(MEMBER_ID))
    assert kit.host.calls[-1] == ("deploy", "host-site-1", "False")


def test_starting_a_publish_shows_in_the_clients_activity(kit: Kit) -> None:
    ids = kit.ready()
    done = kit.published(ids)

    entries = kit.api.get(f"/v1/clients/{ids.client}/activity", headers=auth()).json()["items"]

    assert (entries[0]["kind"], entries[0]["publish_id"], entries[0]["version_id"]) == (
        "site_version.publish_started",
        done["id"],
        ids.version,
    )


def test_a_rollback_goes_live_and_names_what_it_restores(kit: Kit) -> None:
    ids = kit.ready()
    first = kit.published(ids)
    kit.published(ids)

    accepted = kit.roll_back(ids, first["id"])

    assert accepted.status_code == 202, accepted.text
    done = kit.newest(ids)
    assert (done["id"], done["restores_id"]) == (accepted.json()["id"], first["id"])
    assert (done["state"], done["deploy_id"]) == ("ready", first["deploy_id"])


def test_a_second_start_is_refused_while_one_is_under_way(kit: Kit) -> None:
    ids = kit.ready()
    first = kit.published(ids)
    kit.host.gate = asyncio.Event()
    running = kit.publish(ids).json()["id"]

    problem(kit.publish(ids), 409, "publish.in_progress")
    problem(kit.roll_back(ids, first["id"]), 409, "publish.in_progress")
    problem(kit.reconcile(ids, running), 409, "publish.in_progress")

    kit.host.gate.set()
    assert kit.newest(ids)["state"] == "ready"


def test_many_starts_at_once_give_one_publish(kit: Kit) -> None:
    ids = kit.ready()
    kit.host.gate = asyncio.Event()
    statuses: list[int] = []

    threads = [
        threading.Thread(target=lambda: statuses.append(kit.publish(ids).status_code))
        for _ in range(6)
    ]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()

    assert sorted(statuses) == [202, 409, 409, 409, 409, 409]
    assert len(kit.listed(ids).json()["items"]) == 1
    kit.host.gate.set()


def _unknown(kit: Kit, deploy_id: str | None = None) -> tuple[Ids, Body]:
    ids = kit.ready()
    error = PublishUnexpectedError(f"unclear at {SECRET}", deploy_id=deploy_id)
    kit.host.then(Step(error=error))
    return ids, kit.published(ids)


def test_an_unknown_publish_holds_up_the_next_until_the_host_settles_it(kit: Kit) -> None:
    ids, unknown = _unknown(kit, "deploy-2")
    assert (unknown["state"], unknown["reason"]) == ("unknown", "unclear")
    problem(kit.publish(ids), 409, "publish.unresolved")

    settled = kit.reconcile(ids, unknown["id"])

    assert settled.status_code == 200, settled.text
    body = settled.json()
    assert (body["state"], body["reason"]) == ("ready", "unclear")
    assert (body["settlement"]["outcome"], body["settlement"]["settled_by"]) == (
        "ready",
        str(MEMBER_ID),
    )
    assert kit.publish(ids).status_code == 202


def test_an_unknown_publish_is_accepted_only_when_asked_to(kit: Kit) -> None:
    ids, unknown = _unknown(kit)

    looked = kit.reconcile(ids, unknown["id"])
    assert (looked.status_code, looked.json()["settlement"]) == (200, None)

    accepted = kit.reconcile(ids, unknown["id"], {"accept_unknown": True}).json()

    assert (accepted["state"], accepted["settlement"]["outcome"]) == ("unknown", "accepted")
    entries = kit.api.get(f"/v1/clients/{ids.client}/activity", headers=auth()).json()["items"]
    assert (entries[0]["kind"], entries[0]["publish_id"], entries[0]["actor_id"]) == (
        "site_version.publish_accepted",
        unknown["id"],
        str(MEMBER_ID),
    )
    assert kit.host.count("deploy") == 1


@pytest.mark.parametrize("value", ["true", 1, None])
def test_accepting_takes_a_real_true(kit: Kit, value: object) -> None:
    ids, unknown = _unknown(kit)

    refused = problem(
        kit.reconcile(ids, unknown["id"], {"accept_unknown": value}), 422, "request.invalid"
    )

    assert [error["location"] for error in refused["errors"]] == ["body.accept_unknown"]


def test_an_unclear_hosting_site_has_its_own_refusal(kit: Kit) -> None:
    ids = kit.ready()
    kit.host.create_error = PublishUnexpectedError("unclear")
    unknown = kit.published(ids)
    assert unknown["reason"] == "hosting_site_unclear"

    refused = kit.reconcile(ids, unknown["id"], {"accept_unknown": True})

    problem(refused, 409, "publish.hosting_site_unclear")
    problem(kit.publish(ids), 409, "publish.unresolved")


def test_a_deploy_still_being_worked_on_can_not_be_accepted(kit: Kit) -> None:
    ids, unknown = _unknown(kit, "deploy-2")
    kit.host.set("deploy-2", state="pending")

    refused = kit.reconcile(ids, unknown["id"], {"accept_unknown": True})

    problem(refused, 409, "publish.still_working")


def test_a_host_that_can_not_be_asked_is_unavailable(kit: Kit) -> None:
    ids, unknown = _unknown(kit, "deploy-2")
    kit.host.read_error = PublishUnexpectedError(f"unclear at {SECRET}")

    refused = kit.reconcile(ids, unknown["id"])

    problem(refused, 503, "publish.host_unavailable")
    assert refused.headers["retry-after"] == "30"
    assert SECRET not in refused.text


def test_what_can_not_be_published_or_restored_says_why(kit: Kit) -> None:
    ids = kit.ready()
    only = kit.published(ids)
    second = kit.ready(ids.client)
    unbuilt = kit.api.post(
        f"/v1/sites/{ids.site}/versions",
        headers=auth(),
        json={"base_version_id": ids.version, "site_file": example("full")},
    ).json()["id"]

    problem(kit.roll_back(ids, only["id"]), 409, "publish.cannot_restore")
    problem(kit.publish(second), 409, "publish.other_site")
    problem(kit.publish(Ids(ids.client, ids.site, unbuilt)), 409, "publish.build_needed")
    kit.api.post(f"/v1/clients/{ids.client}/archive", headers=auth())
    problem(kit.publish(ids), 409, "client.archived")


def test_nothing_of_another_site_is_reached_through_this_one(kit: Kit) -> None:
    ids, other = kit.ready(), kit.ready()
    kit.published(ids)
    theirs = kit.published(other)["id"]

    problem(kit.publish(Ids(ids.client, ids.site, other.version)), 404, "site_version.not_found")
    problem(kit.roll_back(ids, theirs), 404, "publish.not_found")
    problem(kit.reconcile(ids, theirs), 404, "publish.not_found")
    refused = problem(kit.listed(ids, before=theirs), 422, "request.invalid")
    assert [(error["location"], error["code"]) for error in refused["errors"]] == [
        ("query.before", "cursor")
    ]


def test_an_unknown_site_is_not_found(kit: Kit) -> None:
    nowhere = Ids(str(uuid4()), str(uuid4()), str(uuid4()))

    problem(kit.publish(nowhere), 404, "site.not_found")
    problem(kit.roll_back(nowhere, str(uuid4())), 404, "site.not_found")
    problem(kit.reconcile(nowhere, str(uuid4())), 404, "site.not_found")
    problem(kit.listed(nowhere), 404, "site.not_found")


def test_a_sites_publishes_are_paged_newest_first(kit: Kit) -> None:
    ids = kit.ready()
    made = [kit.published(ids)["id"] for _ in range(3)]

    page = kit.listed(ids, limit=2).json()
    rest = kit.listed(ids, limit=2, before=page["items"][-1]["id"]).json()

    assert ([item["id"] for item in page["items"]], page["has_more"]) == (made[:0:-1], True)
    assert ([item["id"] for item in rest["items"]], rest["has_more"]) == (made[:1], False)


def test_a_full_queue_is_busy(kit: Kit) -> None:
    kit.host.gate = asyncio.Event()
    # One runs and the rest wait; the first may be taken off the queue at any time.
    running = kit.ready()
    assert kit.publish(running).status_code == 202
    for _ in range(500):
        if kit.host.count("deploy") == 1:
            break
        time.sleep(0.01)
    for _ in range(PUBLISH_QUEUE_LIMIT):
        assert kit.publish(kit.ready()).status_code == 202

    refused = kit.publish(kit.ready())

    problem(refused, 503, "publish.busy")
    assert refused.headers["retry-after"] == "30"
    kit.host.gate.set()


def test_a_publish_cut_short_by_a_stop_is_unknown_after_the_restart(
    database: Database, tmp_path: Path
) -> None:
    seed_team(database.app)
    kit = Kit(database, tmp_path)
    kit.host.gate = asyncio.Event()
    with TestClient(kit.app()) as api:
        kit.api = api
        ids = kit.ready()
        assert kit.publish(ids).status_code == 202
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
    ("POST", f"/v1/sites/{uuid4()}/versions/{uuid4()}/publishes"),
    ("GET", f"/v1/sites/{uuid4()}/publishes"),
    ("POST", f"/v1/sites/{uuid4()}/publishes/{uuid4()}/rollback"),
    ("POST", f"/v1/sites/{uuid4()}/publishes/{uuid4()}/reconcile"),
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
    body: Body | None = {} if path.endswith("reconcile") else None

    assert api.request(method, path, json=body).status_code == 401
    assert api.request(method, path, headers=stranger, json=body).status_code == 403
    problem(api.request(method, path, headers=auth(), json=body), 503, "publish.not_configured")


def test_a_configured_api_still_has_no_host(database: Database, tmp_path: Path) -> None:
    seed_team(database.app)
    settings = app_settings(
        database.app, build_dir=tmp_path / "builds", build_lock_path=tmp_path / "build.lock"
    )
    with TestClient(create_app(settings, jwks=FakeKeySource(ISSUER.key_set()))) as api:
        for method, path in ROUTES:
            body: Body | None = {} if path.endswith("reconcile") else None
            problem(
                api.request(method, path, headers=auth(), json=body), 503, "publish.not_configured"
            )


@pytest.mark.usefixtures("restore_root_logging")
def test_no_address_name_or_host_message_reaches_the_logs(
    database: Database, tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    seed_team(database.app)
    kit = Kit(database, tmp_path)
    app = kit.app(log_level="DEBUG", log_json=True)
    configure_logging(app_settings(database.app, log_level="DEBUG", log_json=True))
    structlog.configure(cache_logger_on_first_use=False)

    with TestClient(app) as api:
        kit.api = api
        ids, unknown = _unknown(kit, "deploy-2")
        kit.host.read_error = PublishUnexpectedError(f"unclear at {SECRET}")
        assert kit.reconcile(ids, unknown["id"]).status_code == 503
        kit.host.read_error = None
        assert kit.reconcile(ids, unknown["id"]).status_code == 200
        answers = kit.listed(ids).text

    captured = capsys.readouterr()
    logged = captured.out + captured.err
    assert "publish finished" in logged
    assert "PublishUnexpectedError" in logged
    assert unknown["id"] in logged
    for private in (SECRET, CLIENT_NAME, "fernbrook"):
        assert private not in logged
    assert SECRET not in answers
