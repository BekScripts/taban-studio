from typing import Any

import pytest

from solise_domain import (
    THEMES,
    SiteFileError,
    Theme,
    ThemeId,
    apply_overrides,
    check_theme,
    contrast_ratio,
    parse_site_file,
    passing_primary_shade,
    resolve_theme,
)

pytestmark = pytest.mark.unit

EDGE_COLOURS = ["#000000", "#ffffff", "#767676", "#777777", "#ffcc00", "#f2a900", "#1a6fb5"]


def test_without_overrides_the_catalogue_theme_is_returned() -> None:
    assert resolve_theme(Theme(id="warm")) == THEMES["warm"]


def test_a_primary_override_replaces_primary_and_recomputes_on_primary() -> None:
    tokens = resolve_theme(Theme(id="bold", primary_colour="#1A6FB5"))

    assert tokens.colours.primary == "#1a6fb5"
    assert tokens.colours.on_primary == "#ffffff"
    assert tokens.colours.accent == THEMES["bold"].colours.accent


def test_an_accent_override_replaces_accent_and_recomputes_on_accent() -> None:
    tokens = resolve_theme(Theme(id="clean", accent_colour="#F2A900"))

    assert tokens.colours.accent == "#f2a900"
    assert tokens.colours.on_accent == "#000000"
    assert tokens.colours.primary == THEMES["clean"].colours.primary


def test_overrides_leave_every_other_token_alone() -> None:
    tokens = apply_overrides("warm", "#1a6fb5", "#f2a900")

    assert tokens.typography == THEMES["warm"].typography
    assert tokens.space == THEMES["warm"].space
    assert tokens.shape == THEMES["warm"].shape
    assert tokens.layout == THEMES["warm"].layout


def test_overrides_never_change_the_catalogue() -> None:
    apply_overrides("clean", "#000000", "#000000")

    assert THEMES["clean"].colours.primary == "#1e4fb8"


@pytest.mark.parametrize("theme_id", list(THEMES))
@pytest.mark.parametrize("colour", EDGE_COLOURS)
def test_an_accent_override_never_fails_a_contrast_pair(theme_id: ThemeId, colour: str) -> None:
    assert check_theme(apply_overrides(theme_id, accent_colour=colour)) == []


def _with_theme(site_data: dict[str, Any], **theme: str) -> dict[str, Any]:
    site_data["theme"] = theme
    return site_data


def test_rejects_an_unknown_theme_listing_the_valid_ids(site_data: dict[str, Any]) -> None:
    with pytest.raises(
        SiteFileError,
        match=r"theme\.id: 'classic' .* 'clean', 'warm', 'bold', 'soft', 'rich' or 'editorial'",
    ):
        parse_site_file(_with_theme(site_data, id="classic"))


def test_low_contrast_primary_names_each_failing_colour_and_ratio(
    site_data: dict[str, Any],
) -> None:
    with pytest.raises(SiteFileError) as caught:
        parse_site_file(_with_theme(site_data, id="clean", primary_colour="#ffcc00"))

    [issue] = caught.value.issues
    assert issue.location == "theme.primary_colour"
    assert "1.51:1 against its background (#ffffff)" in issue.message
    assert "1.37:1 against its surface (#f1f4f8)" in issue.message
    assert "at least 4.5:1" in issue.message


def test_low_contrast_primary_suggests_using_it_as_the_accent(site_data: dict[str, Any]) -> None:
    with pytest.raises(SiteFileError, match="Use it as accent_colour instead"):
        parse_site_file(_with_theme(site_data, id="clean", primary_colour="#ffcc00"))


def test_low_contrast_primary_suggests_the_nearest_passing_shade(
    site_data: dict[str, Any],
) -> None:
    with pytest.raises(SiteFileError, match="try #876c00, the nearest shade"):
        parse_site_file(_with_theme(site_data, id="clean", primary_colour="#ffcc00"))


def test_only_the_failing_colour_is_named(site_data: dict[str, Any]) -> None:
    # #66788f passes the background (4.51) but not the surface (4.09).
    with pytest.raises(SiteFileError) as caught:
        parse_site_file(_with_theme(site_data, id="clean", primary_colour="#66788f"))

    message = caught.value.issues[0].message
    assert "against its surface" in message
    assert "against its background" not in message


def test_a_low_contrast_colour_is_accepted_as_the_accent(site_data: dict[str, Any]) -> None:
    site = parse_site_file(_with_theme(site_data, id="clean", accent_colour="#ffcc00"))

    assert site.theme.accent_colour == "#ffcc00"


@pytest.mark.parametrize("theme_id", list(THEMES))
@pytest.mark.parametrize("colour", [*EDGE_COLOURS, "#3ddc97", "#c2410c", "#8a3a1c", "#ffd23f"])
def test_a_suggested_shade_passes_when_used_as_the_primary(
    site_data: dict[str, Any], theme_id: ThemeId, colour: str
) -> None:
    shade = passing_primary_shade(theme_id, colour)
    assert shade is not None

    site = parse_site_file(_with_theme(site_data, id=theme_id, primary_colour=shade))

    assert check_theme(resolve_theme(site.theme)) == []


@pytest.mark.parametrize("theme_id", list(THEMES))
def test_a_suggested_shade_is_the_colour_itself_when_it_already_passes(theme_id: ThemeId) -> None:
    primary = THEMES[theme_id].colours.primary

    assert passing_primary_shade(theme_id, primary) == primary


def test_a_dark_theme_suggests_a_lighter_shade(site_data: dict[str, Any]) -> None:
    with pytest.raises(SiteFileError) as caught:
        parse_site_file(_with_theme(site_data, id="bold", primary_colour="#1e4fb8"))

    shade = passing_primary_shade("bold", "#1e4fb8")
    assert shade is not None
    assert f"try {shade}" in caught.value.issues[0].message
    assert contrast_ratio(shade, "#ffffff") < contrast_ratio("#1e4fb8", "#ffffff")
