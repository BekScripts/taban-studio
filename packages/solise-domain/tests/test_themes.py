from typing import Any, get_args

import pytest
from pydantic import ValidationError

from solise_domain import (
    CONTRAST_PAIRS,
    SCRIM_MINIMUM,
    THEMES,
    ThemeId,
    ThemeTokens,
    blend,
    check_theme,
    contrast_checks,
    contrast_ratio,
    scrim_contrast,
    theme_tokens_json_schema,
)

pytestmark = pytest.mark.unit


def _tokens_data(theme_id: ThemeId = "clean") -> dict[str, Any]:
    return THEMES[theme_id].model_dump(mode="json")


def test_the_catalogue_holds_exactly_the_theme_ids() -> None:
    assert list(THEMES) == list(get_args(ThemeId))


def test_the_catalogue_is_read_only() -> None:
    with pytest.raises(TypeError, match="does not support item assignment"):
        THEMES["clean"] = THEMES["warm"]  # type: ignore[index]  # proving it fails


def test_theme_tokens_cannot_be_changed_in_place() -> None:
    with pytest.raises(ValidationError, match="frozen"):
        THEMES["clean"].colours.primary = "#000000"  # type: ignore[misc]  # proving it fails


@pytest.mark.parametrize("theme_id", list(THEMES))
def test_theme_passes_every_contrast_pair(theme_id: ThemeId) -> None:
    failures = [
        f"{check.foreground} on {check.background}: {check.ratio:.2f}:1, needs {check.minimum}:1"
        for check in check_theme(THEMES[theme_id])
    ]

    assert failures == []


def test_contrast_checks_cover_every_pair_in_order() -> None:
    checks = contrast_checks(THEMES["clean"])

    assert [(c.foreground, c.background, c.minimum) for c in checks] == [
        (p.foreground, p.background, p.minimum) for p in CONTRAST_PAIRS
    ]


def test_check_theme_reports_a_failing_pair_with_its_ratio_and_minimum() -> None:
    data = _tokens_data()
    data["colours"]["muted_text"] = "#9aa3b0"
    tokens = ThemeTokens.model_validate(data)

    failures = check_theme(tokens)

    assert [(f.foreground, f.background, f.minimum) for f in failures] == [
        ("muted_text", "background", 4.5),
        ("muted_text", "surface", 4.5),
    ]
    assert failures[0].ratio == pytest.approx(2.55, abs=0.01)
    assert not failures[0].passes


def test_the_text_pairs_include_primary_on_background_and_surface() -> None:
    pairs = {(p.foreground, p.background) for p in CONTRAST_PAIRS}

    assert {("primary", "background"), ("primary", "surface")} <= pairs
    assert not any(p.foreground == "accent" for p in CONTRAST_PAIRS)


@pytest.mark.parametrize(
    ("path", "value", "message"),
    [
        (("colours", "primary"), "#1E4FB8", "should match pattern"),
        (("typography", "heading_weight"), 650, "multiple of 100"),
        (("typography", "heading_weight"), 700.0, "valid integer"),
        (("typography", "body_line_height"), 0.9, "greater than or equal to 1"),
        (
            ("typography", "scale", "lead"),
            {"at_phone": 0.5, "at_desktop": 0.5},
            "larger than the one before",
        ),
        (
            ("typography", "scale", "display"),
            {"at_phone": 4, "at_desktop": 3.5},
            "at_desktop must not be smaller than at_phone",
        ),
        (("typography", "heading_letter_spacing"), -0.2, "greater than or equal to -0.05"),
        (("typography", "heading_font"), "Georgia, serif", "must name its face's family"),
        (("typography", "heading_weight"), 400, None),
        (("typography", "heading_face", "file"), "comic-sans", "'inter', 'fraunces'"),
        (("typography", "heading_face", "fallback_font"), "Helvetica", "'Arial' or 'Georgia'"),
        (("typography", "heading_face", "weight_max"), 600, "heading_weight must be a weight"),
        (("typography", "heading_face", "size_adjust"), 250, "less than or equal to 200"),
        (("layout", "text_width"), 120, "less than or equal to 90"),
        (("layout", "section_space"), 4, "valid dictionary"),
        (("shape", "shadow"), "none", "'subtle', 'soft', 'glow' or 'flat'"),
        (("shape", "button_style"), "outline", "'solid' or 'pill'"),
        (("shape", "radius_small"), 2.0, "radius_small must not be larger"),
        (("shape", "button_style"), "ghost", "'solid' or 'pill'"),
        (("layout", "content_width"), 10, "greater than or equal to 30"),
    ],
)
def test_rejects_an_invalid_token(
    path: tuple[str, ...], value: object, message: str | None
) -> None:
    data = _tokens_data()
    target = data
    for key in path[:-1]:
        target = target[key]
    target[path[-1]] = value

    if message is None:
        # A valid change: the check on the line above it must not misfire.
        ThemeTokens.model_validate(data)
        return
    with pytest.raises(ValidationError, match=message):
        ThemeTokens.model_validate(data)


@pytest.mark.parametrize(
    ("space", "message"),
    [
        ([0.25, 0.5, 0.75, 1, 1.5, 2.5], "at least 7 items"),
        ([0.25, 0.5, 0.75, 1, 1.5, 2.5, 4, 6], "at most 7 items"),
        ([0.25, 0.5, 0.5, 1, 1.5, 2.5, 4], "larger than the one before"),
    ],
)
def test_rejects_a_spacing_scale_that_is_not_seven_rising_steps(
    space: list[float], message: str
) -> None:
    data = _tokens_data()
    data["space"] = space

    with pytest.raises(ValidationError, match=message):
        ThemeTokens.model_validate(data)


def test_rejects_an_unknown_token() -> None:
    data = _tokens_data()
    data["colours"]["link"] = "#000000"

    with pytest.raises(ValidationError, match="Extra inputs are not permitted"):
        ThemeTokens.model_validate(data)


@pytest.mark.parametrize("theme_id", list(THEMES))
def test_every_theme_round_trips_through_json(theme_id: ThemeId) -> None:
    assert ThemeTokens.model_validate(_tokens_data(theme_id)) == THEMES[theme_id]


def test_token_schema_describes_every_field_without_titles() -> None:
    schema = theme_tokens_json_schema()

    assert schema["$schema"] == "https://json-schema.org/draft/2020-12/schema"
    assert schema["title"] == "ThemeTokens"
    defs: Any = schema["$defs"]
    for name, model in defs.items():
        for field, prop in model["properties"].items():
            assert "title" not in prop, f"{name}.{field}"
            assert prop.get("description"), f"{name}.{field}"


@pytest.mark.parametrize("theme_id", get_args(ThemeId))
def test_every_theme_fills_its_primary_button(theme_id: ThemeId) -> None:
    assert THEMES[theme_id].shape.button_style in {"solid", "pill"}


@pytest.mark.parametrize("theme_id", get_args(ThemeId))
def test_every_theme_keeps_body_text_readable(theme_id: ThemeId) -> None:
    typography = THEMES[theme_id].typography
    body = typography.scale.body

    # 16 to 18px, with a line height of about 1.5 to 1.6.
    assert 1 <= body.at_phone <= body.at_desktop <= 1.125
    assert 1.5 <= typography.body_line_height <= 1.6
    assert typography.heading_line_height < typography.body_line_height
    assert 60 <= THEMES[theme_id].layout.text_width <= 75


@pytest.mark.parametrize("theme_id", get_args(ThemeId))
def test_every_theme_loads_at_most_two_font_files(theme_id: ThemeId) -> None:
    typography = THEMES[theme_id].typography

    assert len({typography.heading_face.file, typography.body_face.file}) <= 2
    assert typography.heading_font.startswith(typography.heading_face.family) or (
        typography.heading_font.startswith(f'"{typography.heading_face.family}"')
    )


@pytest.mark.parametrize("theme_id", get_args(ThemeId))
def test_scrim_text_reads_over_the_lightest_and_darkest_photo(theme_id: ThemeId) -> None:
    over_white, over_black = scrim_contrast(THEMES[theme_id])

    assert over_white >= SCRIM_MINIMUM, f"over white: {over_white:.2f}"
    assert over_black >= SCRIM_MINIMUM, f"over black: {over_black:.2f}"


@pytest.mark.parametrize("theme_id", get_args(ThemeId))
def test_scrim_button_text_reads_on_its_fill(theme_id: ThemeId) -> None:
    scrim = THEMES[theme_id].scrim

    # The button on a scrim is filled with the scrim's text colour and
    # lettered in the scrim's own colour, solid.
    assert contrast_ratio(scrim.colour, scrim.text) >= SCRIM_MINIMUM


def test_blend_mixes_a_colour_over_another_by_its_opacity() -> None:
    assert blend("#000000", 0.5, "#ffffff") == "#808080"
    assert blend("#000000", 1, "#ffffff") == "#000000"
    assert blend("#102030", 0.6, "#000000") == "#0a131d"


def test_a_scrim_too_thin_to_read_over_white_is_caught() -> None:
    data = _tokens_data()
    data["scrim"] = {"colour": "#000000", "opacity": 0.5, "text": "#ffffff"}

    over_white, _ = scrim_contrast(ThemeTokens.model_validate(data))

    assert over_white < SCRIM_MINIMUM


def test_scrim_opacity_has_a_floor() -> None:
    data = _tokens_data()
    data["scrim"]["opacity"] = 0.3

    with pytest.raises(ValidationError, match=r"greater than or equal to 0\.5"):
        ThemeTokens.model_validate(data)


ROOT_FONT_PX = 16
SMALLEST_FINE_HEADING_PX = 20
"""The smallest a heading set in a fine, small-lettered face may be on a phone."""


@pytest.mark.parametrize("theme_id", get_args(ThemeId))
def test_a_fine_heading_face_is_never_set_small(theme_id: ThemeId) -> None:
    typography = THEMES[theme_id].typography
    if typography.heading_face.file != "cormorant":
        return

    # Headings only: the body face is a different family.
    assert typography.body_face.file != "cormorant"
    # Every heading role, at its smallest (a 375px phone), is 20px or more.
    scale = typography.scale
    for role in (scale.subheading, scale.heading, scale.display):
        assert role.at_phone * ROOT_FONT_PX >= SMALLEST_FINE_HEADING_PX


def test_the_two_new_themes_suit_beauty_and_food() -> None:
    soft, rich = THEMES["soft"], THEMES["rich"]

    assert soft.typography.heading_face.family == "Cormorant"
    assert soft.typography.body_face.family == "Jost"
    assert rich.typography.heading_face.family == "Playfair Display"
    assert rich.typography.body_face.family == "Figtree"
    # rich is dark, like bold, but warm: its background is redder than it is blue.
    background = rich.colours.background
    assert int(background[1:3], 16) > int(background[5:7], 16)
