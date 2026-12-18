"""Palettes: every curated pair passes every contrast rule, and validation keeps to the list."""

import json
from pathlib import Path
from typing import Any, get_args

import pytest

from solise_domain import (
    PALETTES,
    THEMES,
    PaletteId,
    SiteFileError,
    apply_overrides,
    contrast_ratio,
    palette_allowed,
    palette_failures,
    palette_tokens,
    parse_site_file,
)

pytestmark = pytest.mark.unit

CURATED = [
    (palette_id, theme_id)
    for palette_id, palette in PALETTES.items()
    for theme_id in palette.themes
]
NOT_CURATED = [
    (palette_id, theme_id)
    for palette_id, palette in PALETTES.items()
    for theme_id in THEMES
    if theme_id not in palette.themes
]


def test_there_are_twelve_palettes_across_every_mood() -> None:
    assert list(PALETTES) == list(get_args(PaletteId))
    assert len(PALETTES) == 12
    assert {palette.mood for palette in PALETTES.values()} == {
        "calm",
        "fresh",
        "warm",
        "earthy",
        "luxurious",
        "bold",
        "playful",
        "clinical",
    }


def test_every_palette_is_made_for_two_themes_or_more() -> None:
    for palette in PALETTES.values():
        assert len(palette.themes) >= 2
        assert len(set(palette.themes)) == len(palette.themes)
        assert set(palette.themes) <= set(THEMES)


def test_every_theme_has_a_palette_made_for_it() -> None:
    for theme_id in THEMES:
        assert any(palette_allowed(palette_id, theme_id) for palette_id in PALETTES)


@pytest.mark.parametrize(("palette_id", "theme_id"), CURATED)
def test_a_curated_pair_passes_every_contrast_pair_and_the_scrim(
    palette_id: PaletteId, theme_id: Any
) -> None:
    assert palette_failures(palette_id, theme_id) == []


@pytest.mark.parametrize(("palette_id", "theme_id"), CURATED)
def test_a_palette_changes_only_the_colours_and_the_scrim(
    palette_id: PaletteId, theme_id: Any
) -> None:
    theme = THEMES[theme_id]
    tokens = palette_tokens(palette_id, theme_id)

    assert tokens.typography == theme.typography
    assert tokens.shape == theme.shape
    assert tokens.space == theme.space
    assert tokens.layout == theme.layout
    assert tokens.scrim.opacity == theme.scrim.opacity
    assert tokens.colours.accent == PALETTES[palette_id].accent


@pytest.mark.parametrize(("palette_id", "theme_id"), CURATED)
def test_a_light_theme_takes_the_deep_colour_as_primary_a_dark_one_reads_the_accent(
    palette_id: PaletteId, theme_id: Any
) -> None:
    palette = PALETTES[palette_id]
    colours = palette_tokens(palette_id, theme_id).colours

    if theme_id in ("bold", "rich"):
        assert contrast_ratio(colours.text, colours.background) > 12
        assert contrast_ratio(colours.primary, colours.background) >= 4.5
    else:
        assert colours.surface == palette.tone
        assert colours.primary == palette.deep


MINIMAL = Path(__file__).resolve().parents[3] / "contracts" / "examples" / "valid" / "minimal.json"


def _site(theme: dict[str, str]) -> dict[str, Any]:
    site: dict[str, Any] = json.loads(MINIMAL.read_text(encoding="utf-8"))
    site["theme"] = theme
    return site


@pytest.mark.parametrize(("palette_id", "theme_id"), NOT_CURATED)
def test_a_pair_that_is_not_curated_is_refused_naming_the_themes_it_is_made_for(
    palette_id: PaletteId, theme_id: str
) -> None:
    with pytest.raises(SiteFileError) as raised:
        parse_site_file(_site({"id": theme_id, "palette": palette_id}))

    (issue,) = raised.value.issues
    assert issue.location == "theme.palette"
    assert f"is not made for the {theme_id!r} theme" in issue.message
    for allowed in PALETTES[palette_id].themes:
        assert allowed in issue.message


def test_a_primary_override_is_checked_against_the_palettes_colours() -> None:
    with pytest.raises(SiteFileError) as raised:
        parse_site_file(_site({"id": "clean", "palette": "moss", "primary_colour": "#9aa06a"}))

    (issue,) = raised.value.issues
    background = palette_tokens("moss", "clean").colours.background
    assert issue.location == "theme.primary_colour"
    assert "with the moss palette" in issue.message
    assert background in issue.message


def test_an_override_applies_on_top_of_the_palette() -> None:
    tokens = apply_overrides("clean", accent_colour="#00FF00", palette="candy")

    assert tokens.colours.accent == "#00ff00"
    assert tokens.colours.background == palette_tokens("candy", "clean").colours.background


def test_the_editorial_theme_passes_every_pair_and_keeps_anton_to_large_headings() -> None:
    from solise_domain import check_theme

    editorial = THEMES["editorial"]
    typography = editorial.typography
    phone_px = {
        name: getattr(typography.scale, name).at_phone * 16
        for name in ("subheading", "heading", "display")
    }

    assert check_theme(editorial) == []
    assert typography.heading_face.family == "Anton"
    # Anton only at 24px or more on a phone: section and page headings are,
    # and every heading at subheading size uses the body face, bold.
    assert phone_px["heading"] >= 24
    assert phone_px["display"] >= 24
    assert phone_px["subheading"] < 24
    assert typography.small_heading_face == "body"
    assert editorial.shape.shadow == "flat"
