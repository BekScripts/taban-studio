import asyncio
import email.utils
import hashlib
import json
import os
import re
import socket
from collections.abc import Callable
from pathlib import Path
from typing import Any
from urllib.parse import unquote

import httpx2
import pytest

from taban_api_clients import NETLIFY_API_URL, NetlifyClient
from taban_domain import (
    DeployState,
    HostingSite,
    PublishFailedError,
    PublishNotAuthorisedError,
    PublishNotFoundError,
    PublishRateLimitedError,
    PublishTarget,
    PublishTargetError,
    PublishUnexpectedError,
    SiteDeploy,
)

FAKE_TOKEN = "fake-token-not-real"  # noqa: S105  # an obvious fake, never a real token
SECRET = "body-sentinel-never-shown"  # noqa: S105  # a marker, not a credential
SITE = "site-0001"
DEPLOY = "deploy-0001"
NOW = 1_000_000.0
API = httpx2.URL(NETLIFY_API_URL)

INDEX = b"<!doctype html><title>Fictional Falls Plumbing</title>"
ABOUT = b"<!doctype html><title>About</title>"
CSS = b"body { color: #123; }"
OUTSIDE = b"not for any site, not ever!!"


def sha1(data: bytes) -> str:
    return hashlib.sha1(data, usedforsecurity=False).hexdigest()


class Clock:
    """A clock that moves only when the client sleeps."""

    def __init__(self) -> None:
        self.now = 0.0
        self.sleeps: list[float] = []

    def __call__(self) -> float:
        return self.now

    async def sleep(self, seconds: float) -> None:
        self.sleeps.append(seconds)
        self.now += seconds


Respond = Callable[[httpx2.Request], httpx2.Response]


def _always(response: httpx2.Response) -> Respond:
    return lambda _request: response


class FakeNetlify:
    """The six Netlify endpoints the client may use, in memory, behind a MockTransport.

    Every request is recorded, and checked: it must go to the API's scheme and
    host, carry the fake bearer token in `Authorization`, and carry the token
    nowhere else.
    """

    def __init__(self) -> None:
        self.seen: list[httpx2.Request] = []
        self.queued: dict[str, list[Respond]] = {}
        self.create_state = "preparing"
        self.states = ["prepared", "ready"]
        self.required: list[str] | None = None
        self.draft = True
        self.offered: dict[str, str] = {}
        self.create_body: dict[str, Any] = {}
        self.uploads: dict[str, bytes] = {}
        self.on_required: Callable[[], object] | None = None

    def queue(self, op: str, *responses: httpx2.Response | Respond) -> None:
        for response in responses:
            respond = response if callable(response) else _always(response)
            self.queued.setdefault(op, []).append(respond)

    def ops(self) -> list[str]:
        return [self.op(request) for request in self.seen]

    async def handle(self, request: httpx2.Request) -> httpx2.Response:
        self.seen.append(request)
        self.check(request)
        op = self.op(request)
        if self.queued.get(op):
            return self.queued[op].pop(0)(request)
        return getattr(self, op)(request)  # type: ignore[no-any-return]  # each op returns a Response

    @staticmethod
    def check(request: httpx2.Request) -> None:
        assert request.url.scheme == API.scheme
        assert request.url.host == API.host
        assert request.url.path.startswith(API.path)
        assert request.headers["Authorization"] == f"Bearer {FAKE_TOKEN}"
        assert FAKE_TOKEN not in str(request.url)
        assert FAKE_TOKEN.encode() not in request.content
        for name, value in request.headers.items():
            assert name.lower() == "authorization" or FAKE_TOKEN not in value

    @staticmethod
    def op(request: httpx2.Request) -> str:
        path = request.url.path.removeprefix(API.path)
        routes = [
            ("POST", r"/sites", "createSite"),
            ("POST", r"/sites/[^/]+/deploys", "createSiteDeploy"),
            ("PUT", r"/deploys/[^/]+/files/.+", "uploadDeployFile"),
            ("GET", r"/sites/[^/]+/deploys/[^/]+", "getSiteDeploy"),
            ("POST", r"/sites/[^/]+/deploys/[^/]+/restore", "restoreSiteDeploy"),
            ("DELETE", r"/sites/[^/]+/deploys/[^/]+", "deleteSiteDeploy"),
        ]
        for method, pattern, name in routes:
            if request.method == method and re.fullmatch(pattern, path):
                return name
        raise AssertionError(f"not an endpoint the client may use: {request.method} {path}")

    def deploy(self, state: str, /, **extra: object) -> dict[str, object]:
        body: dict[str, object] = {
            "id": DEPLOY,
            "site_id": SITE,
            "state": state,
            "draft": self.draft,
            "deploy_ssl_url": f"https://{DEPLOY}--fictional-falls.netlify.example",
            "ssl_url": "https://fictional-falls.netlify.example",
            "admin_url": "https://app.netlify.example/sites/fictional-falls",
            "title": "not used",
        }
        body.update(extra)
        return body

    def createSite(self, request: httpx2.Request) -> httpx2.Response:  # noqa: N802
        name = json.loads(request.content)["name"]
        return httpx2.Response(
            201,
            json={
                "id": SITE,
                "name": name,
                "ssl_url": f"https://{name}.netlify.example",
                "admin_url": "https://app.netlify.example/sites/x",
                "state": "current",
                "build_settings": {"cmd": "unknown fields are ignored"},
            },
        )

    def createSiteDeploy(self, request: httpx2.Request) -> httpx2.Response:  # noqa: N802
        self.create_body = json.loads(request.content)
        self.offered = self.create_body["files"]
        return httpx2.Response(200, json=self.deploy(self.create_state))

    def getSiteDeploy(self, request: httpx2.Request) -> httpx2.Response:  # noqa: N802
        state = self.states.pop(0) if len(self.states) > 1 else self.states[0]
        extra: dict[str, object] = {}
        if state in ("prepared", "uploading"):
            wanted = (
                self.required if self.required is not None else sorted(set(self.offered.values()))
            )
            extra["required"] = wanted
            if self.on_required is not None:
                self.on_required()
                self.on_required = None
        return httpx2.Response(200, json=self.deploy(state, **extra))

    def uploadDeployFile(self, request: httpx2.Request) -> httpx2.Response:  # noqa: N802
        assert request.headers["Content-Type"] == "application/octet-stream"
        raw = request.url.raw_path.decode("ascii")
        path = "/" + unquote(raw.split(f"/deploys/{DEPLOY}/files/", 1)[1])
        self.uploads[path] = request.content
        return httpx2.Response(200, json={"id": "f1", "path": path, "sha": sha1(request.content)})

    def restoreSiteDeploy(self, request: httpx2.Request) -> httpx2.Response:  # noqa: N802
        self.draft = False
        return httpx2.Response(201, json=self.deploy("ready"))

    def deleteSiteDeploy(self, request: httpx2.Request) -> httpx2.Response:  # noqa: N802
        return httpx2.Response(204)


@pytest.fixture
def fake() -> FakeNetlify:
    return FakeNetlify()


@pytest.fixture
def clock() -> Clock:
    return Clock()


@pytest.fixture
def client(fake: FakeNetlify, clock: Clock) -> NetlifyClient:
    return make(fake, clock)


def make(fake: FakeNetlify, clock: Clock, **options: Any) -> NetlifyClient:
    http = httpx2.AsyncClient(transport=httpx2.MockTransport(fake.handle))
    return NetlifyClient(
        http, FAKE_TOKEN, sleep=clock.sleep, clock=clock, now=lambda: NOW, **options
    )


@pytest.fixture
def out(tmp_path: Path) -> Path:
    """A built output folder: two pages, and a stylesheet held twice."""
    root = tmp_path / "out"
    (root / "about").mkdir(parents=True)
    (root / "assets").mkdir()
    (root / "index.html").write_bytes(INDEX)
    (root / "about/index.html").write_bytes(ABOUT)
    (root / "assets/site.css").write_bytes(CSS)
    (root / "assets/copy.css").write_bytes(CSS)
    outside = tmp_path / "outside"
    outside.mkdir()
    (outside / "secret.html").write_bytes(OUTSIDE)
    return root


def chain(error: BaseException) -> list[BaseException]:
    seen: list[BaseException] = []
    current: BaseException | None = error
    while current is not None and current not in seen:
        seen.append(current)
        current = current.__cause__ or current.__context__
    return seen


def request_bodies(fake: FakeNetlify) -> list[bytes]:
    return [request.content for request in fake.seen]


# Creating a site


@pytest.mark.unit
async def test_create_site_sends_only_the_name_to_post_sites(
    fake: FakeNetlify, client: NetlifyClient
) -> None:
    site = await client.create_site("fictional-falls-k3x9")

    assert site == HostingSite(
        site_id=SITE,
        name="fictional-falls-k3x9",
        address="https://fictional-falls-k3x9.netlify.example",
    )
    [request] = fake.seen
    assert (request.method, str(request.url)) == ("POST", NETLIFY_API_URL + "/sites")
    assert json.loads(request.content) == {"name": "fictional-falls-k3x9"}


@pytest.mark.unit
async def test_create_site_ignores_fields_it_does_not_use(
    fake: FakeNetlify, client: NetlifyClient
) -> None:
    fake.queue(
        "createSite",
        httpx2.Response(
            201,
            json={"id": SITE, "name": "n", "ssl_url": "https://n.example", "new_field": [1, 2]},
        ),
    )

    site = await client.create_site("n")

    assert site.site_id == SITE


@pytest.mark.unit
async def test_create_site_refuses_an_answer_without_an_id(
    fake: FakeNetlify, client: NetlifyClient
) -> None:
    fake.queue("createSite", httpx2.Response(201, json={"name": "n", "ssl_url": "https://n.ex"}))

    with pytest.raises(PublishUnexpectedError, match="createSite lacks a valid 'id'"):
        await client.create_site("n")


@pytest.mark.unit
async def test_create_site_refuses_an_id_that_could_change_a_url(
    fake: FakeNetlify, client: NetlifyClient
) -> None:
    answer = {"id": "../deploys", "name": "n", "ssl_url": "https://n.example"}
    fake.queue("createSite", httpx2.Response(201, json=answer))

    with pytest.raises(PublishUnexpectedError, match="createSite lacks a valid 'id'"):
        await client.create_site("n")


@pytest.mark.unit
@pytest.mark.parametrize(
    "address",
    [
        "http://n.example",
        "https://",
        "javascript:alert(1)",
        "https://user@n.example",
        "https://n.example/path",
        "https://n.example/?q=1",
        "https://n.example\n",
        "//n.example",
        "https://[not-an-address",
    ],
)
async def test_create_site_refuses_an_address_that_is_not_plain_https(
    fake: FakeNetlify, client: NetlifyClient, address: str
) -> None:
    fake.queue(
        "createSite", httpx2.Response(201, json={"id": SITE, "name": "n", "ssl_url": address})
    )

    with pytest.raises(PublishUnexpectedError, match="lacks a valid 'ssl_url'"):
        await client.create_site("n")


# Reading, restoring and deleting deploys


@pytest.mark.unit
@pytest.mark.parametrize(
    ("netlify_state", "state"),
    [
        ("ready", "ready"),
        ("error", "failed"),
        ("rejected", "failed"),
        ("processing", "pending"),
        ("preparing", "pending"),
        ("a-state-not-yet-invented", "pending"),
    ],
)
async def test_get_deploy_maps_netlifys_state(
    fake: FakeNetlify, client: NetlifyClient, netlify_state: str, state: DeployState
) -> None:
    fake.states = [netlify_state]

    deploy = await client.get_deploy(SITE, DEPLOY)

    assert deploy == SiteDeploy(
        deploy_id=DEPLOY,
        site_id=SITE,
        state=state,
        draft=True,
        address=f"https://{DEPLOY}--fictional-falls.netlify.example",
    )
    assert str(fake.seen[0].url) == f"{NETLIFY_API_URL}/sites/{SITE}/deploys/{DEPLOY}"


@pytest.mark.unit
@pytest.mark.parametrize(
    ("field", "value", "problem"),
    [
        ("site_id", "site-other", "is about another site"),
        ("id", "deploy-other", "is about another deploy"),
        ("id", "../../sites", "lacks a valid 'id'"),
        ("deploy_ssl_url", "http://plain.example", "lacks a valid 'deploy_ssl_url'"),
        ("state", 3, "lacks a valid 'state'"),
        ("draft", "yes", "lacks a valid 'draft'"),
    ],
)
async def test_get_deploy_refuses_an_answer_it_cannot_trust(
    fake: FakeNetlify, client: NetlifyClient, field: str, value: object, problem: str
) -> None:
    fake.queue("getSiteDeploy", httpx2.Response(200, json=fake.deploy("ready", **{field: value})))

    with pytest.raises(PublishUnexpectedError, match=re.escape(problem)):
        await client.get_deploy(SITE, DEPLOY)


@pytest.mark.unit
async def test_a_deploy_without_an_address_yet_has_none(
    fake: FakeNetlify, client: NetlifyClient
) -> None:
    fake.queue("getSiteDeploy", httpx2.Response(200, json=fake.deploy("new", deploy_ssl_url=None)))

    deploy = await client.get_deploy(SITE, DEPLOY)

    assert deploy.address is None


@pytest.mark.unit
async def test_restore_posts_to_the_named_deploys_restore(
    fake: FakeNetlify, client: NetlifyClient
) -> None:
    fake.draft = False

    deploy = await client.restore_deploy(SITE, DEPLOY)

    assert (deploy.deploy_id, deploy.state, deploy.draft) == (DEPLOY, "ready", False)
    [request] = fake.seen
    assert request.method == "POST"
    assert str(request.url) == f"{NETLIFY_API_URL}/sites/{SITE}/deploys/{DEPLOY}/restore"


@pytest.mark.unit
async def test_delete_draft_reads_the_deploy_then_deletes_it(
    fake: FakeNetlify, client: NetlifyClient
) -> None:
    fake.states = ["ready"]

    await client.delete_draft_deploy(SITE, DEPLOY)

    assert fake.ops() == ["getSiteDeploy", "deleteSiteDeploy"]
    assert str(fake.seen[1].url) == f"{NETLIFY_API_URL}/sites/{SITE}/deploys/{DEPLOY}"


@pytest.mark.unit
@pytest.mark.parametrize("draft", [False, None])
async def test_delete_refuses_a_deploy_that_is_not_a_draft(
    fake: FakeNetlify, client: NetlifyClient, draft: bool | None
) -> None:
    fake.queue("getSiteDeploy", httpx2.Response(200, json=fake.deploy("ready", draft=draft)))

    with pytest.raises(PublishFailedError, match="only a draft deploy may be deleted"):
        await client.delete_draft_deploy(SITE, DEPLOY)

    assert fake.ops() == ["getSiteDeploy"]


@pytest.mark.unit
@pytest.mark.parametrize("bad", ["", "../sites", "a/b", "a?b", "a#b", "a b", "x" * 65, "é"])
async def test_ids_that_could_change_the_url_are_refused_before_any_request(
    fake: FakeNetlify, client: NetlifyClient, bad: str
) -> None:
    with pytest.raises(ValueError, match="id is 1 to 64 letters, digits and hyphens"):
        await client.get_deploy(SITE, bad)
    with pytest.raises(ValueError, match="id is 1 to 64 letters, digits and hyphens"):
        await client.restore_deploy(bad, DEPLOY)
    with pytest.raises(ValueError, match="id is 1 to 64 letters, digits and hyphens"):
        await client.delete_draft_deploy(SITE, bad)
    with pytest.raises(ValueError, match="id is 1 to 64 letters, digits and hyphens"):
        await client.deploy(bad, Path("unused"), draft=True)

    assert fake.seen == []


# Errors, retries and where requests go


@pytest.mark.unit
@pytest.mark.parametrize(
    ("status", "error"),
    [
        (401, PublishNotAuthorisedError),
        (403, PublishNotAuthorisedError),
        (404, PublishNotFoundError),
    ],
)
async def test_a_refusal_is_its_typed_error_and_is_not_retried(
    fake: FakeNetlify, client: NetlifyClient, status: int, error: type[PublishTargetError]
) -> None:
    fake.queue("getSiteDeploy", httpx2.Response(status))

    with pytest.raises(error, match=f"getSiteDeploy: HTTP {status}"):
        await client.get_deploy(SITE, DEPLOY)

    assert len(fake.seen) == 1


@pytest.mark.unit
@pytest.mark.parametrize("status", [400, 409, 422, 418])
async def test_another_client_error_is_unexpected(
    fake: FakeNetlify, client: NetlifyClient, status: int
) -> None:
    fake.queue("createSite", httpx2.Response(status, json={"message": "name taken"}))

    with pytest.raises(PublishUnexpectedError, match=f"createSite is HTTP {status}"):
        await client.create_site("n")

    assert len(fake.seen) == 1


@pytest.mark.unit
async def test_a_429_waits_as_retry_after_asks_then_succeeds(
    fake: FakeNetlify, client: NetlifyClient, clock: Clock
) -> None:
    fake.queue("getSiteDeploy", httpx2.Response(429, headers={"Retry-After": "7"}))
    fake.states = ["ready"]

    deploy = await client.get_deploy(SITE, DEPLOY)

    assert deploy.state == "ready"
    assert clock.sleeps == [7.0]


@pytest.mark.unit
async def test_a_retry_after_date_is_read_against_the_wall_clock(
    fake: FakeNetlify, client: NetlifyClient, clock: Clock
) -> None:
    when = email.utils.formatdate(NOW + 12, usegmt=True)
    fake.queue("getSiteDeploy", httpx2.Response(429, headers={"Retry-After": when}))
    fake.states = ["ready"]

    await client.get_deploy(SITE, DEPLOY)

    assert clock.sleeps == [12.0]


@pytest.mark.unit
async def test_a_429_without_retry_after_waits_for_the_rate_limit_reset(
    fake: FakeNetlify, client: NetlifyClient, clock: Clock
) -> None:
    reset = httpx2.Response(429, headers={"X-RateLimit-Reset": str(int(NOW) + 5)})
    fake.queue("getSiteDeploy", reset)
    fake.states = ["ready"]

    await client.get_deploy(SITE, DEPLOY)

    assert clock.sleeps == [5.0]


@pytest.mark.unit
@pytest.mark.parametrize("value", ["soon", "\u00b2", "1.5", "-3"])
async def test_a_retry_after_it_cannot_read_falls_back_to_backing_off(
    fake: FakeNetlify, client: NetlifyClient, clock: Clock, value: str
) -> None:
    fake.queue(
        "getSiteDeploy", httpx2.Response(503, headers={"Retry-After": value.encode("latin-1")})
    )
    fake.states = ["ready"]

    await client.get_deploy(SITE, DEPLOY)

    assert clock.sleeps == [1.0]


@pytest.mark.unit
async def test_a_429_every_time_backs_off_then_is_rate_limited(
    fake: FakeNetlify, client: NetlifyClient, clock: Clock
) -> None:
    fake.queue("getSiteDeploy", *[httpx2.Response(429)] * 4)

    with pytest.raises(PublishRateLimitedError, match="getSiteDeploy answered HTTP 429"):
        await client.get_deploy(SITE, DEPLOY)

    assert len(fake.seen) == 4
    assert clock.sleeps == [1.0, 2.0, 4.0]


@pytest.mark.unit
async def test_a_wait_longer_than_allowed_stops_at_once(
    fake: FakeNetlify, client: NetlifyClient, clock: Clock
) -> None:
    fake.queue("getSiteDeploy", httpx2.Response(429, headers={"Retry-After": "3600"}))

    with pytest.raises(PublishRateLimitedError, match="limiting requests") as raised:
        await client.get_deploy(SITE, DEPLOY)

    assert raised.value.retry_after == 3600.0
    assert len(fake.seen) == 1
    assert clock.sleeps == []


@pytest.mark.unit
@pytest.mark.parametrize("status", [500, 502, 503, 504])
async def test_a_server_error_on_a_read_is_retried(
    fake: FakeNetlify, client: NetlifyClient, status: int
) -> None:
    fake.queue("getSiteDeploy", httpx2.Response(status))
    fake.states = ["ready"]

    deploy = await client.get_deploy(SITE, DEPLOY)

    assert deploy.state == "ready"
    assert len(fake.seen) == 2


@pytest.mark.unit
async def test_a_server_error_every_time_fails_after_the_tries_allowed(
    fake: FakeNetlify, client: NetlifyClient
) -> None:
    fake.queue("restoreSiteDeploy", *[httpx2.Response(503)] * 4)

    with pytest.raises(PublishFailedError, match="answered HTTP 503, after 4 tries"):
        await client.restore_deploy(SITE, DEPLOY)

    assert len(fake.seen) == 4


@pytest.mark.unit
@pytest.mark.parametrize("status", [500, 502, 503, 504])
async def test_a_server_error_on_create_site_is_not_retried(
    fake: FakeNetlify, client: NetlifyClient, status: int
) -> None:
    fake.queue("createSite", httpx2.Response(status))

    with pytest.raises(PublishFailedError, match="the site may have been created, so check"):
        await client.create_site("n")

    assert len(fake.seen) == 1


@pytest.mark.unit
async def test_a_timeout_on_create_site_is_not_retried(fake: FakeNetlify, clock: Clock) -> None:
    async def slow(request: httpx2.Request) -> httpx2.Response:
        fake.seen.append(request)
        await asyncio.sleep(1)
        return httpx2.Response(201)

    http = httpx2.AsyncClient(transport=httpx2.MockTransport(slow))
    client = NetlifyClient(http, FAKE_TOKEN, request_seconds=0.02, sleep=clock.sleep, clock=clock)

    with pytest.raises(PublishFailedError, match="createSite timed out; the site may have been"):
        await client.create_site("n")

    assert len(fake.seen) == 1


@pytest.mark.unit
async def test_a_read_error_on_create_site_is_not_retried(
    fake: FakeNetlify, client: NetlifyClient
) -> None:
    def broken(request: httpx2.Request) -> httpx2.Response:
        raise httpx2.ReadError("connection reset", request=request)

    fake.queue("createSite", broken)

    with pytest.raises(PublishFailedError, match=r"in transit \(ReadError\); the site may have"):
        await client.create_site("n")

    assert len(fake.seen) == 1


@pytest.mark.unit
async def test_a_connection_that_could_not_be_made_is_retried_even_for_create_site(
    fake: FakeNetlify, client: NetlifyClient
) -> None:
    def refused(request: httpx2.Request) -> httpx2.Response:
        raise httpx2.ConnectError("refused", request=request)

    fake.queue("createSite", refused)

    site = await client.create_site("n")

    assert site.site_id == SITE
    assert len(fake.seen) == 2


@pytest.mark.unit
async def test_a_read_that_times_out_every_time_fails(fake: FakeNetlify, clock: Clock) -> None:
    async def slow(request: httpx2.Request) -> httpx2.Response:
        fake.seen.append(request)
        await asyncio.sleep(1)
        return httpx2.Response(200)

    http = httpx2.AsyncClient(transport=httpx2.MockTransport(slow))
    client = NetlifyClient(http, FAKE_TOKEN, request_seconds=0.02, sleep=clock.sleep, clock=clock)

    with pytest.raises(PublishFailedError, match="getSiteDeploy timed out, after 4 tries"):
        await client.get_deploy(SITE, DEPLOY)

    assert len(fake.seen) == 4


@pytest.mark.unit
@pytest.mark.parametrize("status", [301, 302, 307, 308])
async def test_a_redirect_elsewhere_is_never_followed(
    fake: FakeNetlify, client: NetlifyClient, status: int
) -> None:
    moved = httpx2.Response(status, headers={"Location": "https://elsewhere.example/steal"})
    fake.queue("getSiteDeploy", moved)

    with pytest.raises(PublishUnexpectedError, match=f"redirect \\(HTTP {status}\\)"):
        await client.get_deploy(SITE, DEPLOY)

    assert len(fake.seen) == 1


@pytest.mark.unit
async def test_requests_go_to_the_clients_base_url_not_the_http_clients(
    fake: FakeNetlify, clock: Clock
) -> None:
    http = httpx2.AsyncClient(
        base_url="https://elsewhere.example", transport=httpx2.MockTransport(fake.handle)
    )
    client = NetlifyClient(http, FAKE_TOKEN, sleep=clock.sleep, clock=clock)

    await client.create_site("n")

    assert str(fake.seen[0].url) == NETLIFY_API_URL + "/sites"


@pytest.mark.unit
async def test_an_answer_that_is_not_json_is_unexpected(
    fake: FakeNetlify, client: NetlifyClient
) -> None:
    fake.queue("getSiteDeploy", httpx2.Response(200, content=b"<html>" + SECRET.encode()))

    with pytest.raises(PublishUnexpectedError, match="getSiteDeploy is not a JSON object"):
        await client.get_deploy(SITE, DEPLOY)


@pytest.mark.unit
async def test_an_answer_larger_than_the_limit_is_unexpected(
    fake: FakeNetlify, clock: Clock
) -> None:
    fake.queue("getSiteDeploy", httpx2.Response(200, content=b"x" * 2048))
    client = make(fake, clock, max_response_bytes=1024)

    with pytest.raises(PublishUnexpectedError, match="larger than 1024 bytes"):
        await client.get_deploy(SITE, DEPLOY)


def _respond(status: int, **kwargs: Any) -> Respond:
    return lambda _request: httpx2.Response(status, **kwargs)


def _raise(error: type[httpx2.TransportError]) -> Respond:
    def handler(request: httpx2.Request) -> httpx2.Response:
        raise error(f"{SECRET} {FAKE_TOKEN}", request=request)

    return handler


LEAKY_BODY = {"message": SECRET, "echo": FAKE_TOKEN}


@pytest.mark.unit
@pytest.mark.parametrize(
    ("op", "respond"),
    [
        ("createSite", _respond(401, json=LEAKY_BODY)),
        ("createSite", _respond(404, json=LEAKY_BODY)),
        ("createSite", _respond(422, json=LEAKY_BODY)),
        ("createSite", _respond(500, json=LEAKY_BODY)),
        ("createSite", _respond(302, headers={"Location": f"https://x.example/{SECRET}"})),
        ("createSite", _respond(201, content=f"{SECRET} {FAKE_TOKEN}".encode())),
        ("createSite", _respond(201, json={"id": SECRET, "name": "n", "ssl_url": FAKE_TOKEN})),
        ("createSite", _respond(201, json={"id": SITE, "name": "n", "ssl_url": SECRET})),
        ("createSite", _raise(httpx2.ReadError)),
        ("getSiteDeploy", _respond(429, json=LEAKY_BODY)),
        ("getSiteDeploy", _respond(503, json=LEAKY_BODY)),
        ("getSiteDeploy", _raise(httpx2.ConnectError)),
        ("getSiteDeploy", _raise(httpx2.RemoteProtocolError)),
    ],
)
async def test_no_error_carries_the_token_or_what_netlify_sent(
    fake: FakeNetlify, client: NetlifyClient, op: str, respond: Respond
) -> None:
    fake.queue(op, *[respond] * 4)

    with pytest.raises(PublishTargetError) as raised:
        if op == "createSite":
            await client.create_site("n")
        else:
            await client.get_deploy(SITE, DEPLOY)

    for error in chain(raised.value):
        for text in (str(error), repr(error), repr(error.args)):
            assert FAKE_TOKEN not in text
            assert SECRET not in text
            assert "elsewhere" not in text


@pytest.mark.unit
def test_the_client_never_shows_its_token() -> None:
    client = NetlifyClient(httpx2.AsyncClient(), FAKE_TOKEN)

    assert FAKE_TOKEN not in repr(client)
    assert FAKE_TOKEN not in str(client)


@pytest.mark.unit
@pytest.mark.parametrize("token", ["", "fake token", "fake-token\nX-Other: 1", "fake\x00"])
def test_a_token_that_is_empty_or_could_break_a_header_is_refused(token: str) -> None:
    with pytest.raises(ValueError, match="a token is required") as raised:
        NetlifyClient(httpx2.AsyncClient(), token)

    assert token not in str(raised.value) or not token


@pytest.mark.unit
@pytest.mark.parametrize(
    "base_url",
    [
        "http://api.netlify.com/api/v1",
        "https://",
        "https://user:pw@api.netlify.com/api/v1",
        "https://api.netlify.com/api/v1?x=1",
        "https://api.netlify.com/api/v1#x",
    ],
)
def test_a_base_url_that_is_not_plain_https_is_refused(base_url: str) -> None:
    with pytest.raises(ValueError, match="plain https address"):
        NetlifyClient(httpx2.AsyncClient(), FAKE_TOKEN, base_url=base_url)


@pytest.mark.unit
def test_at_least_one_try_is_required() -> None:
    with pytest.raises(ValueError, match="max_attempts must be at least 1"):
        NetlifyClient(httpx2.AsyncClient(), FAKE_TOKEN, max_attempts=0)


@pytest.mark.unit
def test_the_client_is_a_publish_target(client: NetlifyClient) -> None:
    target: PublishTarget = client

    assert target is client


# The network guard


@pytest.mark.unit
async def test_a_client_without_an_injected_transport_cannot_reach_netlify() -> None:
    client = NetlifyClient(httpx2.AsyncClient(), FAKE_TOKEN)

    with pytest.raises(RuntimeError, match="tests may not reach the network"):
        await client.create_site("n")


@pytest.mark.unit
def test_a_raw_socket_cannot_reach_the_network() -> None:
    with pytest.raises(RuntimeError, match="tests may not reach the network"):
        socket.create_connection(("api.netlify.com", 443))


# Deploying an output folder


@pytest.mark.integration
async def test_deploy_offers_the_sha1_of_every_file_by_its_path(
    fake: FakeNetlify, client: NetlifyClient, out: Path
) -> None:
    await client.deploy(SITE, out, draft=True)

    assert fake.create_body == {
        "files": {
            "/index.html": sha1(INDEX),
            "/about/index.html": sha1(ABOUT),
            "/assets/site.css": sha1(CSS),
            "/assets/copy.css": sha1(CSS),
        },
        "draft": True,
        "async": True,
    }
    assert str(fake.seen[0].url) == f"{NETLIFY_API_URL}/sites/{SITE}/deploys"


@pytest.mark.integration
async def test_deploy_says_when_it_is_not_a_draft(
    fake: FakeNetlify, client: NetlifyClient, out: Path
) -> None:
    fake.draft = False

    deploy = await client.deploy(SITE, out, draft=False)

    assert fake.create_body["draft"] is False
    assert deploy.draft is False


@pytest.mark.integration
async def test_deploy_uploads_each_requested_file_once_and_is_ready(
    fake: FakeNetlify, client: NetlifyClient, out: Path
) -> None:
    deploy = await client.deploy(SITE, out, draft=True)

    assert deploy == SiteDeploy(
        deploy_id=DEPLOY,
        site_id=SITE,
        state="ready",
        draft=True,
        address=f"https://{DEPLOY}--fictional-falls.netlify.example",
    )
    assert sorted(fake.uploads.values()) == sorted([INDEX, ABOUT, CSS])
    assert fake.ops().count("uploadDeployFile") == 3


@pytest.mark.integration
async def test_deploy_uploads_only_the_files_netlify_asks_for(
    fake: FakeNetlify, client: NetlifyClient, out: Path
) -> None:
    fake.required = [sha1(ABOUT)]

    await client.deploy(SITE, out, draft=True)

    assert fake.uploads == {"/about/index.html": ABOUT}


@pytest.mark.integration
async def test_deploy_polls_while_netlify_prepares(
    fake: FakeNetlify, client: NetlifyClient, clock: Clock, out: Path
) -> None:
    fake.states = ["preparing", "preparing", "prepared", "processing", "ready"]

    deploy = await client.deploy(SITE, out, draft=True)

    assert deploy.state == "ready"
    assert fake.ops() == [
        "createSiteDeploy",
        "getSiteDeploy",
        "getSiteDeploy",
        "getSiteDeploy",
        *["uploadDeployFile"] * 3,
        "getSiteDeploy",
        "getSiteDeploy",
    ]
    assert clock.sleeps == [2.0] * 5


@pytest.mark.integration
async def test_a_deploy_ready_with_nothing_required_uploads_nothing(
    fake: FakeNetlify, client: NetlifyClient, out: Path
) -> None:
    fake.create_state = "ready"

    deploy = await client.deploy(SITE, out, draft=True)

    assert deploy.state == "ready"
    assert fake.ops() == ["createSiteDeploy"]


@pytest.mark.integration
async def test_a_deploy_not_ready_without_a_required_list_is_unexpected(
    fake: FakeNetlify, client: NetlifyClient, out: Path
) -> None:
    fake.queue("getSiteDeploy", httpx2.Response(200, json=fake.deploy("uploading")))

    with pytest.raises(PublishUnexpectedError, match="gives no list of files to upload"):
        await client.deploy(SITE, out, draft=True)

    assert "uploadDeployFile" not in fake.ops()


@pytest.mark.integration
@pytest.mark.parametrize("state", ["error", "rejected"])
async def test_a_deploy_that_fails_while_preparing_is_failed(
    fake: FakeNetlify, client: NetlifyClient, out: Path, state: str
) -> None:
    fake.states = ["preparing", state]

    deploy = await client.deploy(SITE, out, draft=True)

    assert deploy.state == "failed"
    assert "uploadDeployFile" not in fake.ops()


@pytest.mark.integration
async def test_a_deploy_that_fails_after_its_upload_is_failed(
    fake: FakeNetlify, client: NetlifyClient, out: Path
) -> None:
    fake.states = ["prepared", "processing", "error"]

    deploy = await client.deploy(SITE, out, draft=True)

    assert deploy.state == "failed"


@pytest.mark.integration
async def test_a_deploy_still_processing_at_the_deadline_is_pending(
    fake: FakeNetlify, clock: Clock, out: Path
) -> None:
    fake.states = ["prepared", "processing"]
    client = make(fake, clock, deploy_seconds=11.0, poll_seconds=2.0)

    deploy = await client.deploy(SITE, out, draft=True)

    assert (deploy.deploy_id, deploy.state) == (DEPLOY, "pending")
    assert clock.now <= 11.0


@pytest.mark.integration
async def test_a_deploy_still_preparing_at_the_deadline_fails_without_a_second_deploy(
    fake: FakeNetlify, clock: Clock, out: Path
) -> None:
    fake.states = ["preparing"]
    client = make(fake, clock, deploy_seconds=11.0, poll_seconds=2.0)

    with pytest.raises(PublishFailedError, match=f"deploy {DEPLOY} ran out of time before its"):
        await client.deploy(SITE, out, draft=True)

    assert fake.ops().count("createSiteDeploy") == 1
    assert clock.now <= 11.0


@pytest.mark.integration
async def test_creating_a_deploy_cut_off_by_the_deadline_may_have_created_it(
    fake: FakeNetlify, clock: Clock, out: Path
) -> None:
    async def slow(request: httpx2.Request) -> httpx2.Response:
        fake.seen.append(request)
        await asyncio.sleep(1)
        return httpx2.Response(200)

    http = httpx2.AsyncClient(transport=httpx2.MockTransport(slow))
    client = NetlifyClient(http, FAKE_TOKEN, deploy_seconds=0.02, sleep=clock.sleep, clock=clock)

    with pytest.raises(PublishFailedError, match="the deploy may have been created, so check"):
        await client.deploy(SITE, out, draft=True)

    assert len(fake.seen) == 1


@pytest.mark.integration
async def test_upload_retries_stop_at_the_deadline(
    fake: FakeNetlify, clock: Clock, out: Path
) -> None:
    fake.queue("uploadDeployFile", *[httpx2.Response(503, headers={"Retry-After": "30"})] * 4)
    client = make(fake, clock, deploy_seconds=50.0)

    with pytest.raises(PublishFailedError, match="before its upload finished"):
        await client.deploy(SITE, out, draft=True)

    assert fake.ops().count("uploadDeployFile") == 2
    assert fake.ops().count("createSiteDeploy") == 1
    assert clock.now <= 50.0


@pytest.mark.integration
async def test_an_upload_that_fails_once_is_retried(
    fake: FakeNetlify, client: NetlifyClient, out: Path
) -> None:
    fake.queue("uploadDeployFile", httpx2.Response(500))

    deploy = await client.deploy(SITE, out, draft=True)

    assert deploy.state == "ready"
    assert fake.ops().count("uploadDeployFile") == 4


@pytest.mark.integration
@pytest.mark.parametrize("status", [500, 503])
async def test_a_server_error_creating_a_deploy_is_not_retried(
    fake: FakeNetlify, client: NetlifyClient, out: Path, status: int
) -> None:
    fake.queue("createSiteDeploy", httpx2.Response(status))

    with pytest.raises(PublishFailedError, match="the deploy may have been created, so check"):
        await client.deploy(SITE, out, draft=True)

    assert fake.ops() == ["createSiteDeploy"]


@pytest.mark.integration
async def test_a_request_for_a_file_never_offered_is_unexpected(
    fake: FakeNetlify, client: NetlifyClient, out: Path
) -> None:
    fake.required = [sha1(OUTSIDE)]

    with pytest.raises(PublishUnexpectedError, match="asks for a file that was not offered"):
        await client.deploy(SITE, out, draft=True)

    assert "uploadDeployFile" not in fake.ops()


@pytest.mark.integration
async def test_upload_paths_are_percent_encoded(
    fake: FakeNetlify, client: NetlifyClient, tmp_path: Path
) -> None:
    root = tmp_path / "site"
    (root / "café menu").mkdir(parents=True)
    (root / "café menu/prix fixe.html").write_bytes(INDEX)

    await client.deploy(SITE, root, draft=True)

    put = next(r for r in fake.seen if r.method == "PUT")
    assert put.url.raw_path.decode() == (
        f"/api/v1/deploys/{DEPLOY}/files/caf%C3%A9%20menu/prix%20fixe.html"
    )
    assert fake.uploads == {"/café menu/prix fixe.html": INDEX}


@pytest.mark.integration
async def test_a_file_changed_after_it_was_read_is_not_uploaded(
    fake: FakeNetlify, client: NetlifyClient, out: Path
) -> None:
    fake.required = [sha1(INDEX)]
    fake.on_required = lambda: (out / "index.html").write_bytes(
        OUTSIDE[: len(INDEX)].ljust(len(INDEX))
    )

    with pytest.raises(
        PublishFailedError, match=r"changed during deploy deploy-0001: '/index\.html'"
    ):
        await client.deploy(SITE, out, draft=True)

    assert "uploadDeployFile" not in fake.ops()


@pytest.mark.integration
async def test_a_file_that_grew_after_it_was_read_is_not_uploaded(
    fake: FakeNetlify, client: NetlifyClient, out: Path
) -> None:
    fake.required = [sha1(ABOUT)]
    fake.on_required = lambda: (out / "about/index.html").write_bytes(ABOUT + OUTSIDE)

    with pytest.raises(PublishFailedError, match=r"'/about/index\.html' was not uploaded"):
        await client.deploy(SITE, out, draft=True)

    assert not any(OUTSIDE in body for body in request_bodies(fake))


# Refusing an output folder


def _link_file(root: Path) -> None:
    (root / "secret.html").symlink_to(root.parent / "outside/secret.html")


def _link_folder(root: Path) -> None:
    (root / "more").symlink_to(root.parent / "outside", target_is_directory=True)


def _link_inside(root: Path) -> None:
    (root / "home.html").symlink_to(root / "index.html")


def _fifo(root: Path) -> None:
    os.mkfifo(root / "pipe")


def _hash_name(root: Path) -> None:
    (root / "a#b.html").write_bytes(INDEX)


def _query_name(root: Path) -> None:
    (root / "assets/a?b.css").write_bytes(CSS)


def _backslash_name(root: Path) -> None:
    (root / "a\\b.html").write_bytes(INDEX)


@pytest.mark.integration
@pytest.mark.parametrize(
    ("change", "problem"),
    [
        (_link_file, "'/secret.html' is a link"),
        (_link_folder, "'/more' is a link"),
        (_link_inside, "'/home.html' is a link"),
        (_fifo, "'/pipe' is not a regular file"),
        (_hash_name, "'/a#b.html' has a name Netlify cannot serve"),
        (_query_name, "'/assets/a?b.css' has a name Netlify cannot serve"),
        (_backslash_name, "has a name Netlify cannot serve"),
    ],
)
async def test_a_folder_holding_something_other_than_plain_files_is_refused_before_any_request(
    fake: FakeNetlify,
    client: NetlifyClient,
    out: Path,
    change: Callable[[Path], None],
    problem: str,
) -> None:
    change(out)

    with pytest.raises(PublishFailedError, match=re.escape(problem)):
        await client.deploy(SITE, out, draft=True)

    assert fake.seen == []


@pytest.mark.integration
async def test_a_folder_that_cannot_be_read_is_refused_before_any_request(
    fake: FakeNetlify, client: NetlifyClient, out: Path
) -> None:
    (out / "about").chmod(0)
    try:
        with pytest.raises(PublishFailedError, match="the output folder could not be read"):
            await client.deploy(SITE, out, draft=True)
    finally:
        (out / "about").chmod(0o755)

    assert fake.seen == []


@pytest.mark.integration
async def test_an_output_folder_that_cannot_be_opened_is_refused(
    fake: FakeNetlify, client: NetlifyClient, out: Path
) -> None:
    out.chmod(0)
    try:
        with pytest.raises(PublishFailedError, match="the output folder could not be opened"):
            await client.deploy(SITE, out, draft=True)
    finally:
        out.chmod(0o755)

    assert fake.seen == []


@pytest.mark.integration
async def test_an_output_folder_that_is_itself_a_link_is_refused(
    fake: FakeNetlify, client: NetlifyClient, out: Path, tmp_path: Path
) -> None:
    link = tmp_path / "linked-out"
    link.symlink_to(out, target_is_directory=True)

    with pytest.raises(PublishFailedError, match="the output folder is a link"):
        await client.deploy(SITE, link, draft=True)

    assert fake.seen == []


@pytest.mark.integration
@pytest.mark.parametrize(
    ("make_folder", "problem"),
    [
        (lambda p: None, "the output folder does not exist"),
        (lambda p: p.write_bytes(INDEX), "the output folder is not a folder"),
        (lambda p: p.mkdir(), "the output folder holds no files"),
        (lambda p: (p / "empty").mkdir(parents=True), "the output folder holds no files"),
    ],
)
async def test_a_missing_or_empty_output_folder_is_refused(
    fake: FakeNetlify,
    client: NetlifyClient,
    tmp_path: Path,
    make_folder: Callable[[Path], object],
    problem: str,
) -> None:
    folder = tmp_path / "out"
    make_folder(folder)

    with pytest.raises(PublishFailedError, match=problem):
        await client.deploy(SITE, folder, draft=True)

    assert fake.seen == []


@pytest.mark.integration
@pytest.mark.parametrize(
    ("limit", "problem"),
    [
        ({"max_files": 3}, "holds more than 3 files"),
        ({"max_file_bytes": len(INDEX) - 1}, "'/index.html' is larger than"),
        ({"max_total_bytes": len(INDEX) + len(ABOUT)}, "holds more than"),
    ],
)
async def test_a_folder_over_a_limit_is_refused_before_any_request(
    fake: FakeNetlify, clock: Clock, out: Path, limit: dict[str, int], problem: str
) -> None:
    client = make(fake, clock, **limit)

    with pytest.raises(PublishFailedError, match=re.escape(problem)):
        await client.deploy(SITE, out, draft=True)

    assert fake.seen == []


@pytest.mark.integration
async def test_a_folder_swapped_for_a_link_after_the_scan_is_never_read_through(
    fake: FakeNetlify, client: NetlifyClient, out: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # The outside files are byte-identical to the scanned ones, and the swap
    # leaves the original folder empty: only refusing the link stops the read.
    outside = out.parent / "outside"
    (outside / "site.css").write_bytes(CSS)
    (outside / "copy.css").write_bytes(CSS)
    behind_link = {
        (info.st_dev, info.st_ino)
        for info in (path.stat() for path in [outside, outside / "site.css", outside / "copy.css"])
    }
    opened: list[tuple[int, int]] = []
    real_open = os.open

    def recording_open(*args: Any, **kwargs: Any) -> int:
        fd = real_open(*args, **kwargs)
        info = os.fstat(fd)
        opened.append((info.st_dev, info.st_ino))
        return fd

    monkeypatch.setattr(os, "open", recording_open)
    fake.required = [sha1(CSS)]

    def swap() -> None:
        moved = out.parent / "assets-moved"
        (out / "assets").rename(moved)
        for file in moved.iterdir():
            file.unlink()
        (out / "assets").symlink_to(outside, target_is_directory=True)

    fake.on_required = swap

    with pytest.raises(PublishFailedError, match="output folder changed during deploy"):
        await client.deploy(SITE, out, draft=True)

    assert list((out.parent / "assets-moved").iterdir()) == []
    assert "uploadDeployFile" not in fake.ops()
    assert fake.uploads == {}
    assert opened
    assert behind_link.isdisjoint(opened)


@pytest.mark.integration
async def test_an_output_folder_swapped_for_a_link_after_the_scan_is_still_read_from_the_original(
    fake: FakeNetlify, client: NetlifyClient, out: Path
) -> None:
    outside = out.parent / "outside"
    (outside / "index.html").write_bytes(OUTSIDE[: len(INDEX)].ljust(len(INDEX)))

    def swap() -> None:
        out.rename(out.parent / "out-moved")
        out.symlink_to(outside, target_is_directory=True)

    fake.on_required = swap

    deploy = await client.deploy(SITE, out, draft=True)

    assert deploy.state == "ready"
    assert fake.uploads["/index.html"] == INDEX
    assert not any(OUTSIDE[:8] in body for body in request_bodies(fake))
