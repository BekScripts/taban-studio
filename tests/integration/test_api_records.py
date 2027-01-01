"""The client, site and intake routes, through HTTP and into PostgreSQL."""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING, Any
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from api_kit import database_app, example, seed_team
from auth_kit import MEMBER_ID, STRANGER_ID, Issuer, bearer
from taban_domain import SiteFileError, parse_site_file

if TYPE_CHECKING:
    from collections.abc import Iterator

    import httpx2

    from postgres_fixtures import Database

pytestmark = pytest.mark.integration

ISSUER = Issuer()
NEW_CLIENT = {"name": "Fernbrook Gutters", "business_kind": "trade"}
Body = dict[str, Any]


def auth() -> dict[str, str]:
    """Headers with a token signed now: one made at import expires in a long run."""
    return bearer(ISSUER.token())


@pytest.fixture
def api(database: Database) -> Iterator[TestClient]:
    seed_team(database.app)
    with TestClient(database_app(database.app, ISSUER)) as client:
        yield client


@dataclass(frozen=True)
class Ids:
    client: str
    site: str
    version: str


@pytest.fixture
def ids(api: TestClient) -> Ids:
    client = api.post("/v1/clients", headers=auth(), json=NEW_CLIENT).json()["id"]
    site = api.post(f"/v1/clients/{client}/sites", headers=auth(), json={"name": "Main"}).json()
    version = api.post(
        f"/v1/sites/{site['id']}/versions",
        headers=auth(),
        json={"base_version_id": None, "site_file": example("minimal")},
    ).json()["id"]
    return Ids(client=client, site=site["id"], version=version)


def problem(response: httpx2.Response, status: int, code: str) -> Body:
    assert response.status_code == status, response.text
    assert response.headers["content-type"] == "application/problem+json"
    body: Body = response.json()
    assert body["code"] == code
    assert body["request_id"] == response.headers["x-request-id"]
    return body


@dataclass(frozen=True)
class Route:
    method: str
    path: str
    body: Body | None
    success: int
    invalid_path: str
    invalid_body: Body | None
    invalid_at: str

    def url(self, ids: Ids, **swap: str) -> str:
        values = {"client": ids.client, "site": ids.site, "version": ids.version, **swap}
        return self.path.format(**values)

    def call(self, api: TestClient, url: str, headers: dict[str, str], body: Body | None) -> Any:
        return api.request(self.method, url, headers=headers, json=body)


ROUTES = [
    Route("POST", "/v1/clients", NEW_CLIENT, 201, "/v1/clients", {"name": ""}, "body.name"),
    Route("GET", "/v1/clients", None, 200, "/v1/clients?status=gone", None, "query.status[0]"),
    Route("GET", "/v1/clients/{client}", None, 200, "/v1/clients/x", None, "path.client_id"),
    Route(
        "POST",
        "/v1/clients/{client}/archive",
        None,
        200,
        "/v1/clients/x/archive",
        None,
        "path.client_id",
    ),
    Route(
        "GET",
        "/v1/clients/{client}/activity",
        None,
        200,
        "/v1/clients/{client}/activity?limit=0",
        None,
        "query.limit",
    ),
    Route(
        "POST",
        "/v1/clients/{client}/sites",
        {"name": "Landing page"},
        201,
        "/v1/clients/{client}/sites",
        {"name": " "},
        "body.name",
    ),
    Route("GET", "/v1/sites/{site}", None, 200, "/v1/sites/x", None, "path.site_id"),
    Route(
        "POST",
        "/v1/sites/{site}/versions",
        None,
        201,
        "/v1/sites/{site}/versions",
        {"site_file": {}},
        "body.base_version_id",
    ),
    Route(
        "GET",
        "/v1/sites/{site}/versions",
        None,
        200,
        "/v1/sites/{site}/versions?before=0",
        None,
        "query.before",
    ),
    Route(
        "GET",
        "/v1/sites/{site}/versions/{version}",
        None,
        200,
        "/v1/sites/{site}/versions/x",
        None,
        "path.version_id",
    ),
    Route(
        "GET",
        "/v1/clients/{client}/intake",
        None,
        200,
        "/v1/clients/x/intake",
        None,
        "path.client_id",
    ),
    Route(
        "POST",
        "/v1/clients/{client}/intake/versions",
        {"base_version_id": None, "intake": {}},
        201,
        "/v1/clients/{client}/intake/versions",
        {
            "base_version_id": None,
            "intake": {"contact": {"phone": {"state": "known", "value": "5"}}},
        },
        "body.intake.contact.phone.known.value",
    ),
]
NAMES = [f"{route.method} {route.path}" for route in ROUTES]


def _body(route: Route, ids: Ids) -> Body | None:
    """The route's body; a site file save must name the site's current version."""
    if route.method == "POST" and route.path.startswith("/v1/sites/"):
        return {"base_version_id": ids.version, "site_file": example("minimal")}
    return route.body


@pytest.mark.parametrize("route", ROUTES, ids=NAMES)
def test_each_route_succeeds_for_a_member(api: TestClient, ids: Ids, route: Route) -> None:
    response = route.call(api, route.url(ids), auth(), _body(route, ids))

    assert response.status_code == route.success, response.text


@pytest.mark.parametrize("route", ROUTES, ids=NAMES)
def test_each_route_refuses_a_request_without_a_token(
    api: TestClient, ids: Ids, route: Route
) -> None:
    response = route.call(api, route.url(ids), {}, route.body)

    problem(response, 401, "auth.token_missing")


@pytest.mark.parametrize("route", ROUTES, ids=NAMES)
def test_each_route_refuses_someone_not_on_the_team(
    api: TestClient, ids: Ids, route: Route
) -> None:
    stranger = bearer(ISSUER.token(sub=STRANGER_ID))

    response = route.call(api, route.url(ids), stranger, route.body)

    problem(response, 403, "auth.not_team_member")


CODES = {
    "client": "client.not_found",
    "site": "site.not_found",
    "version": "site_version.not_found",
}
NOT_FOUND = [
    (route, swap, CODES[swap])
    for route in ROUTES
    for swap in CODES
    if "{" + swap + "}" in route.path
]


@pytest.mark.parametrize(
    ("route", "swap", "code"),
    NOT_FOUND,
    ids=[f"{route.method} {route.path} unknown {swap}" for route, swap, _ in NOT_FOUND],
)
def test_each_route_answers_not_found_for_an_unknown_id(
    api: TestClient, ids: Ids, route: Route, swap: str, code: str
) -> None:
    body = (
        json_save(ids)
        if route.path.startswith("/v1/sites/") and route.method == "POST"
        else (route.body)
    )

    response = route.call(api, route.url(ids, **{swap: str(uuid4())}), auth(), body)

    problem(response, 404, code)


@pytest.mark.parametrize("route", ROUTES, ids=NAMES)
def test_each_route_reports_invalid_input_in_the_problem_shape(
    api: TestClient, ids: Ids, route: Route
) -> None:
    url = route.invalid_path.format(client=ids.client, site=ids.site, version=ids.version)

    response = route.call(api, url, auth(), route.invalid_body)

    body = problem(response, 422, "request.invalid")
    assert route.invalid_at in [error["location"] for error in body["errors"]]


# Saving


def json_save(ids: Ids) -> Body:
    return {"base_version_id": ids.version, "site_file": example("minimal")}


def test_a_save_on_a_stale_base_is_refused_with_409(api: TestClient, ids: Ids) -> None:
    newer = api.post(f"/v1/sites/{ids.site}/versions", headers=auth(), json=json_save(ids))
    assert newer.status_code == 201

    stale = api.post(f"/v1/sites/{ids.site}/versions", headers=auth(), json=json_save(ids))

    body = problem(stale, 409, "site_version.conflict")
    assert "Read it again" in body["detail"]
    current = api.get(f"/v1/sites/{ids.site}", headers=auth()).json()["current_version_id"]
    assert current == newer.json()["id"]


def test_a_first_save_on_a_site_that_has_a_version_is_stale(api: TestClient, ids: Ids) -> None:
    response = api.post(
        f"/v1/sites/{ids.site}/versions",
        headers=auth(),
        json={"base_version_id": None, "site_file": example("minimal")},
    )

    problem(response, 409, "site_version.conflict")


def test_an_invalid_site_file_is_refused_with_the_paths_at_fault(api: TestClient, ids: Ids) -> None:
    broken = example("booking-without-url", "invalid")
    with pytest.raises(SiteFileError) as expected:
        parse_site_file(broken)

    response = api.post(
        f"/v1/sites/{ids.site}/versions",
        headers=auth(),
        json={"base_version_id": ids.version, "site_file": broken},
    )

    body = problem(response, 422, "site_file.invalid")
    assert [(e["location"], e["code"]) for e in body["errors"]] == [
        (f"body.site_file.{issue.location}" if issue.location else "body.site_file", "site_file")
        for issue in expected.value.issues
    ]


def test_a_site_file_with_no_schema_version_is_refused_at_its_path(
    api: TestClient, ids: Ids
) -> None:
    response = api.post(
        f"/v1/sites/{ids.site}/versions",
        headers=auth(),
        json={"base_version_id": ids.version, "site_file": {"pages": []}},
    )

    body = problem(response, 422, "site_file.invalid")
    assert [e["location"] for e in body["errors"]] == ["body.site_file.schema_version"]


def test_an_archived_client_takes_no_new_site_or_version(api: TestClient, ids: Ids) -> None:
    api.post(f"/v1/clients/{ids.client}/archive", headers=auth())

    site = api.post(f"/v1/clients/{ids.client}/sites", headers=auth(), json={"name": "More"})
    save = api.post(f"/v1/sites/{ids.site}/versions", headers=auth(), json=json_save(ids))

    problem(site, 409, "client.archived")
    problem(save, 409, "client.archived")


def test_an_older_site_file_is_saved_at_the_current_schema_version(
    api: TestClient, ids: Ids
) -> None:
    older = parse_site_file(example("minimal")).model_dump(mode="json")
    older.update(schema_version=1)
    older["business"] = {k: v for k, v in older["business"].items() if k not in ("kind", "serves")}

    response = api.post(
        f"/v1/sites/{ids.site}/versions",
        headers=auth(),
        json={"base_version_id": ids.version, "site_file": older},
    )

    assert response.status_code == 201, response.text
    assert response.json()["schema_version"] == 2
    assert response.json()["site_file"]["schema_version"] == 2


# Paging


def test_activity_cannot_be_paged_through_another_clients_entry(api: TestClient, ids: Ids) -> None:
    other = api.post(
        "/v1/clients", headers=auth(), json={"name": "Dogwood Detailing", "business_kind": "auto"}
    ).json()["id"]
    theirs = api.get(f"/v1/clients/{other}/activity", headers=auth()).json()["items"][0]["id"]

    response = api.get(f"/v1/clients/{ids.client}/activity?before={theirs}", headers=auth())

    body = problem(response, 422, "request.invalid")
    assert [(e["location"], e["code"]) for e in body["errors"]] == [("query.before", "cursor")]


def test_an_unknown_activity_cursor_is_refused(api: TestClient, ids: Ids) -> None:
    response = api.get(f"/v1/clients/{ids.client}/activity?before={uuid4()}", headers=auth())

    problem(response, 422, "request.invalid")


def test_activity_pages_follow_each_other(api: TestClient, ids: Ids) -> None:
    first = api.get(f"/v1/clients/{ids.client}/activity?limit=2", headers=auth()).json()
    last = first["items"][-1]["id"]

    rest = api.get(f"/v1/clients/{ids.client}/activity?limit=2&before={last}", headers=auth())

    kinds = [e["kind"] for e in first["items"] + rest.json()["items"]]
    assert first["has_more"] is True
    assert rest.json()["has_more"] is False
    assert kinds == ["site_version.saved", "site.created", "client.created"]


# The round trip


def test_a_client_site_and_site_file_round_trip(api: TestClient) -> None:
    full = example("full")

    client = api.post(
        "/v1/clients",
        headers=auth(),
        json={**NEW_CLIENT, "email": "hello@fernbrook.example", "phone": "+15555550123"},
    )
    site = api.post(
        f"/v1/clients/{client.json()['id']}/sites", headers=auth(), json={"name": "Main"}
    )
    saved = api.post(
        f"/v1/sites/{site.json()['id']}/versions",
        headers=auth(),
        json={"base_version_id": None, "site_file": full, "note": "first draft"},
    )
    read = api.get(f"/v1/sites/{site.json()['id']}", headers=auth())
    one = api.get(f"/v1/sites/{site.json()['id']}/versions/{saved.json()['id']}", headers=auth())
    listed = api.get(f"/v1/sites/{site.json()['id']}/versions", headers=auth())
    found = api.get(f"/v1/clients/{client.json()['id']}", headers=auth())
    stale = api.post(
        f"/v1/sites/{site.json()['id']}/versions",
        headers=auth(),
        json={"base_version_id": None, "site_file": full},
    )
    activity = api.get(f"/v1/clients/{client.json()['id']}/activity", headers=auth())

    assert [r.status_code for r in (client, site, saved, read, one, listed, found)] == [
        201,
        201,
        201,
        200,
        200,
        200,
        200,
    ]
    expected = parse_site_file(full).model_dump(mode="json")
    assert read.json()["current_version"]["site_file"] == expected
    assert one.json()["site_file"] == expected
    assert (saved.json()["number"], saved.json()["note"]) == (1, "first draft")
    assert saved.json()["saved_by"] == str(MEMBER_ID)
    assert [v["number"] for v in listed.json()["items"]] == [1]
    assert [s["id"] for s in found.json()["sites"]] == [site.json()["id"]]
    assert found.json()["phone"] == "+15555550123"
    problem(stale, 409, "site_version.conflict")
    assert {e["actor_id"] for e in activity.json()["items"]} == {str(MEMBER_ID)}


def test_archived_clients_are_listed_only_when_asked_for(api: TestClient, ids: Ids) -> None:
    api.post(f"/v1/clients/{ids.client}/archive", headers=auth())

    default = api.get("/v1/clients", headers=auth()).json()["items"]
    archived = api.get("/v1/clients?status=archived", headers=auth()).json()["items"]

    assert default == []
    assert [c["id"] for c in archived] == [ids.client]
