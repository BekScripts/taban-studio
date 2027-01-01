"""The intake routes, through HTTP and into PostgreSQL: three states, drafts, and stale saves."""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

import pytest
from fastapi.testclient import TestClient

from api_kit import database_app, seed_team
from auth_kit import MEMBER_ID, Issuer, bearer

if TYPE_CHECKING:
    from collections.abc import Iterator

    import httpx2

    from postgres_fixtures import Database

pytestmark = pytest.mark.integration

ISSUER = Issuer()
Body = dict[str, Any]


def auth() -> dict[str, str]:
    """Headers with a token signed now: one made at import expires in a long run."""
    return bearer(ISSUER.token())


def known(value: object) -> Body:
    return {"state": "known", "value": value}


NA: Body = {"state": "not_applicable"}

COMPLETE: Body = {
    "business": {
        "name": known("Fernbrook Gutters"),
        "trade": known("gutter cleaner"),
        "kind": known("home_services"),
        "serves": known("on_site"),
        "address": NA,
        "service_areas": ["Springfield"],
    },
    "contact": {
        "phone": known("+15555550123"),
        "lead_email": known("leads@fernbrook.example"),
        "booking_url": NA,
    },
    "services": [{"name": "Gutter cleaning", "price": NA}],
    "hours": known({"periods": [{"day": "mon", "opens": "08:00", "closes": "17:00"}]}),
    "presence": {"website": known("http://fernbrook.example")},
    "package": known("business_site"),
}


@pytest.fixture
def api(database: Database) -> Iterator[TestClient]:
    seed_team(database.app)
    with TestClient(database_app(database.app, ISSUER)) as client:
        yield client


@pytest.fixture
def client_id(api: TestClient) -> str:
    response = api.post(
        "/v1/clients", headers=auth(), json={"name": "Fernbrook Gutters", "business_kind": "trade"}
    )
    client: str = response.json()["id"]
    return client


def problem(response: httpx2.Response, status: int, code: str) -> Body:
    assert response.status_code == status, response.text
    assert response.headers["content-type"] == "application/problem+json"
    body: Body = response.json()
    assert body["code"] == code
    return body


def save(api: TestClient, client_id: str, base: str | None, intake: Body) -> httpx2.Response:
    return api.post(
        f"/v1/clients/{client_id}/intake/versions",
        headers=auth(),
        json={"base_version_id": base, "intake": intake},
    )


def test_a_new_client_has_no_intake_and_misses_everything(api: TestClient, client_id: str) -> None:
    body = api.get(f"/v1/clients/{client_id}/intake", headers=auth()).json()

    assert body["current"] is None
    assert body["complete"] is False
    assert body["missing"][0] == {"field": "business.name", "label": "The business's name"}


def test_a_complete_intake_round_trips_with_each_state_written_out(
    api: TestClient, client_id: str
) -> None:
    saved = save(api, client_id, None, COMPLETE)
    assert saved.status_code == 201, saved.text

    body = api.get(f"/v1/clients/{client_id}/intake", headers=auth()).json()
    intake = body["current"]["intake"]
    assert (body["complete"], body["missing"]) == (True, [])
    assert body["current"]["id"] == saved.json()["current"]["id"]
    assert (body["current"]["number"], body["current"]["saved_by"]) == (1, str(MEMBER_ID))
    assert intake["contact"]["phone"] == known("+15555550123")
    assert intake["contact"]["booking_url"] == NA
    assert intake["contact"]["order_url"] == {"state": "unknown"}
    assert intake["services"][0]["price"] == NA
    client = api.get(f"/v1/clients/{client_id}", headers=auth()).json()
    assert client["current_intake_version_id"] == body["current"]["id"]


def test_a_draft_saves_and_says_what_it_lacks(api: TestClient, client_id: str) -> None:
    response = save(api, client_id, None, {"business": {"name": known("Fernbrook Gutters")}})

    body = response.json()
    assert response.status_code == 201
    assert body["complete"] is False
    assert "business.name" not in [gap["field"] for gap in body["missing"]]
    assert "contact.phone" in [gap["field"] for gap in body["missing"]]


def test_each_save_is_a_new_version_recorded_in_the_activity(
    api: TestClient, client_id: str
) -> None:
    first = save(api, client_id, None, {}).json()["current"]
    second = save(api, client_id, first["id"], COMPLETE).json()["current"]

    activity = api.get(f"/v1/clients/{client_id}/activity", headers=auth()).json()["items"]
    assert second["number"] == 2
    assert [(e["kind"], e["intake_version_id"]) for e in activity[:2]] == [
        ("intake.saved", second["id"]),
        ("intake.saved", first["id"]),
    ]


def test_a_save_on_a_stale_base_is_refused_and_changes_nothing(
    api: TestClient, client_id: str
) -> None:
    first = save(api, client_id, None, {}).json()["current"]
    newer = save(api, client_id, first["id"], COMPLETE).json()["current"]

    stale = save(api, client_id, first["id"], {})
    first_again = save(api, client_id, None, {})

    body = problem(stale, 409, "intake.conflict")
    problem(first_again, 409, "intake.conflict")
    assert "Read it again" in body["detail"]
    current = api.get(f"/v1/clients/{client_id}/intake", headers=auth()).json()["current"]
    assert current["id"] == newer["id"]


def test_an_archived_clients_intake_is_read_only(api: TestClient, client_id: str) -> None:
    api.post(f"/v1/clients/{client_id}/archive", headers=auth())

    problem(save(api, client_id, None, COMPLETE), 409, "client.archived")
    assert api.get(f"/v1/clients/{client_id}/intake", headers=auth()).status_code == 200


@pytest.mark.parametrize(
    ("intake", "location"),
    [
        ({"contact": {"phone": NA}}, "body.intake.contact.phone"),
        ({"contact": {"booking_url": known("http://book.example")}}, None),
        ({"presence": {"facebook": known("facebook.example")}}, None),
        ({"business": {"kind": known("bakery")}}, "body.intake.business.kind.known.value"),
        ({"hours": known({"periods": []})}, "body.intake.hours.known.value.periods"),
        ({"contact": {"fax": known("+15555550123")}}, "body.intake.contact.fax"),
    ],
)
def test_a_malformed_fact_is_refused_at_its_path(
    api: TestClient, client_id: str, intake: Body, location: str | None
) -> None:
    body = problem(save(api, client_id, None, intake), 422, "request.invalid")

    locations = [error["location"] for error in body["errors"]]
    if location is not None:
        assert location in locations
    assert all(loc.startswith("body.intake.") for loc in locations)
    assert api.get(f"/v1/clients/{client_id}/intake", headers=auth()).json()["current"] is None
