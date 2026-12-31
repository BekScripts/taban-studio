"""`POST /v1/themes/contrast` answers with the site file's own rules."""

import json
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from auth_kit import STRANGER_ID, FakeKeySource, Issuer, auth_app, bearer
from taban_domain import (
    PALETTES,
    THEMES,
    PaletteId,
    SiteFileError,
    ThemeId,
    floor_ratio,
    parse_site_file,
    passing_primary_shade,
)

ISSUER = Issuer()
MINIMAL = Path(__file__).parents[2] / "contracts" / "examples" / "valid" / "minimal.json"
# Fictional colours: a pale yellow no light theme can take as primary, a dark
# green every light theme can, and a mid grey that fails some and passes others.
PALE = "#FFCC00"
DARK = "#1f4d2e"
GREY = "#808080"


@pytest.fixture
def client() -> Iterator[TestClient]:
    with TestClient(auth_app(FakeKeySource(ISSUER.key_set()))) as test_client:
        yield test_client


def check(client: TestClient, body: dict[str, Any]) -> Any:
    response = client.post("/v1/themes/contrast", json=body, headers=bearer(ISSUER.token()))
    assert response.status_code == 200, response.text
    return response.json()


def site_file_issues(theme: dict[str, Any]) -> list[str]:
    """The locations `parse_site_file` reports for a theme, in an otherwise valid file."""
    raw = json.loads(MINIMAL.read_text())
    raw["theme"] = theme
    try:
        parse_site_file(raw)
    except SiteFileError as error:
        return [issue.location for issue in error.issues]
    return []


CHOICES: list[tuple[ThemeId, PaletteId | None, str]] = [
    (theme_id, palette_id, colour)
    for theme_id in THEMES
    for palette_id in [None, *PALETTES]
    for colour in (PALE, DARK, GREY)
]


@pytest.mark.unit
def test_needs_a_signed_in_member() -> None:
    with TestClient(auth_app(FakeKeySource(ISSUER.key_set()))) as client:
        body = {"id": "clean"}
        assert client.post("/v1/themes/contrast", json=body).status_code == 401
        stranger = client.post(
            "/v1/themes/contrast", json=body, headers=bearer(ISSUER.token(sub=STRANGER_ID))
        )

    assert stranger.status_code == 403
    assert stranger.headers["content-type"] == "application/problem+json"


@pytest.mark.unit
@pytest.mark.parametrize(
    ("body", "location"),
    [
        ({"id": "neon"}, "body.id"),
        ({"id": "clean", "palette": "lava"}, "body.palette"),
        ({"id": "clean", "primary_colour": "#fff"}, "body.primary_colour"),
        ({"id": "clean", "primary_colour": "red"}, "body.primary_colour"),
        ({"id": "clean", "accent_colour": "#gggggg"}, "body.accent_colour"),
        ({"id": "clean", "motion": "subtle"}, "body.motion"),
        ({}, "body.id"),
    ],
)
def test_refuses_what_the_site_file_would_not_hold(
    client: TestClient, body: dict[str, Any], location: str
) -> None:
    response = client.post("/v1/themes/contrast", json=body, headers=bearer(ISSUER.token()))

    assert response.status_code == 422
    assert response.headers["content-type"] == "application/problem+json"
    problem = response.json()
    assert problem["code"] == "request.invalid"
    assert location in [error["location"] for error in problem["errors"]]


@pytest.mark.unit
@pytest.mark.parametrize(("theme_id", "palette_id", "colour"), CHOICES)
def test_agrees_with_the_site_file(
    client: TestClient, theme_id: ThemeId, palette_id: PaletteId | None, colour: str
) -> None:
    theme: dict[str, Any] = {"id": theme_id, "primary_colour": colour}
    if palette_id is not None:
        theme["palette"] = palette_id
    answer = check(client, theme)
    issues = site_file_issues(theme)

    assert answer["palette_allowed"] == ("theme.palette" not in issues)
    if not answer["palette_allowed"]:
        assert answer["primary"] is None
        return
    primary = answer["primary"]
    assert primary["passes"] == ("theme.primary_colour" not in issues)
    assert primary["colour"] == colour.lower()
    assert primary["passing_primary_shade"] == passing_primary_shade(theme_id, colour, palette_id)
    as_accent = {**theme, "primary_colour": None, "accent_colour": colour}
    assert primary["may_use_as_accent"] == (site_file_issues(as_accent) == [])
    assert [c["against"] for c in primary["checks"]] == ["background", "surface"]


@pytest.mark.unit
def test_a_failing_primary_offers_its_shade_and_the_accent(client: TestClient) -> None:
    primary = check(client, {"id": "clean", "primary_colour": PALE})["primary"]

    assert primary["passes"] is False
    assert all(not c["passes"] and c["minimum"] == 4.5 for c in primary["checks"])
    assert all(c["ratio"] == floor_ratio(c["ratio"]) for c in primary["checks"])
    assert primary["passing_primary_shade"] is not None
    assert primary["passing_primary_shade"] != PALE.lower()
    assert primary["may_use_as_accent"] is True
    # The shade it offers is one the site file accepts.
    assert (
        site_file_issues({"id": "clean", "primary_colour": primary["passing_primary_shade"]}) == []
    )
    assert site_file_issues({"id": "clean", "accent_colour": PALE}) == []


@pytest.mark.unit
def test_a_passing_primary_is_its_own_shade(client: TestClient) -> None:
    primary = check(client, {"id": "clean", "primary_colour": DARK})["primary"]

    assert primary["passes"] is True
    assert primary["passing_primary_shade"] == DARK


@pytest.mark.unit
def test_a_palette_not_made_for_the_theme_is_reported_alone(client: TestClient) -> None:
    answer = check(client, {"id": "bold", "palette": "sage", "primary_colour": PALE})

    assert answer["palette_allowed"] is False
    assert answer["primary"] is None
    assert answer["allowed_palettes"] == [
        palette_id for palette_id, palette in PALETTES.items() if "bold" in palette.themes
    ]


@pytest.mark.unit
def test_no_override_and_no_palette(client: TestClient) -> None:
    answer = check(client, {"id": "warm"})

    assert answer == {
        "theme": "warm",
        "palette": None,
        "palette_allowed": True,
        "allowed_palettes": [p for p, palette in PALETTES.items() if "warm" in palette.themes],
        "primary": None,
    }
