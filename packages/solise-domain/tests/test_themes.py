from typing import Any, get_args

import pytest
from pydantic import ValidationError

from solise_domain import (
    CONTRAST_PAIRS,
    THEMES,
    ThemeId,
    ThemeTokens,
    check_theme,
    contrast_checks,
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
        (("typography", "scale", "lead"), 0.5, "larger than the one before"),
        (("shape", "radius_small"), 2.0, "radius_small must not be larger"),
        (("shape", "button_style"), "ghost", "'solid', 'outline' or 'pill'"),
        (("layout", "content_width"), 10, "greater than or equal to 30"),
    ],
)
def test_rejects_an_invalid_token(path: tuple[str, ...], value: object, message: str) -> None:
    data = _tokens_data()
    target = data
    for key in path[:-1]:
        target = target[key]
    target[path[-1]] = value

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
