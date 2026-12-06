import pytest

from solise_domain import best_on_colour, contrast_ratio, floor_ratio
from solise_domain.themes._contrast import format_ratio, nearest_passing_shade

pytestmark = pytest.mark.unit


@pytest.mark.parametrize(
    ("first", "second", "expected"),
    [
        ("#000000", "#ffffff", 21.0),
        ("#ffffff", "#ffffff", 1.0),
        ("#777777", "#ffffff", 4.48),  # the classic "just fails AA" grey
        ("#767676", "#ffffff", 4.54),  # the classic "just passes AA" grey
        ("#1e4fb8", "#ffffff", 7.32),
        ("#ffcc00", "#ffffff", 1.51),
    ],
)
def test_contrast_ratio_matches_known_pairs(first: str, second: str, expected: float) -> None:
    assert contrast_ratio(first, second) == pytest.approx(expected, abs=0.01)


def test_contrast_ratio_ignores_argument_order() -> None:
    assert contrast_ratio("#1e4fb8", "#f1f4f8") == contrast_ratio("#f1f4f8", "#1e4fb8")


def test_contrast_ratio_ignores_letter_case() -> None:
    assert contrast_ratio("#F2A900", "#FFFFFF") == contrast_ratio("#f2a900", "#ffffff")


def test_very_dark_channels_use_the_linear_part_of_the_curve() -> None:
    # 0x0a / 255 = 0.039, under the 0.04045 threshold.
    assert contrast_ratio("#0a0a0a", "#000000") == pytest.approx(1.06, abs=0.01)


@pytest.mark.parametrize(
    ("fill", "expected"),
    [
        ("#ffffff", "#000000"),
        ("#000000", "#ffffff"),
        ("#1e4fb8", "#ffffff"),
        ("#ffd23f", "#000000"),
        ("#767676", "#000000"),  # 4.62 with black against 4.54 with white
        ("#757575", "#ffffff"),
    ],
)
def test_best_on_colour_picks_the_higher_contrast(fill: str, expected: str) -> None:
    assert best_on_colour(fill) == expected


@pytest.mark.parametrize(("ratio", "shown"), [(4.497, "4.49"), (4.5, "4.50"), (21.0, "21.00")])
def test_ratios_are_shown_rounded_down(ratio: float, shown: str) -> None:
    assert format_ratio(ratio) == shown


def test_floor_ratio_never_rounds_a_failing_ratio_up_to_the_minimum() -> None:
    assert floor_ratio(4.4999) == 4.49


def test_shade_search_returns_the_colour_itself_when_it_already_passes() -> None:
    assert nearest_passing_shade("#1e4fb8", ["#ffffff"], 4.5) == "#1e4fb8"


def test_shade_search_darkens_against_a_light_background() -> None:
    shade = nearest_passing_shade("#ffcc00", ["#ffffff"], 4.5)

    assert shade is not None
    assert contrast_ratio(shade, "#ffffff") >= 4.5
    assert contrast_ratio(shade, "#000000") < contrast_ratio("#ffcc00", "#000000")


def test_shade_search_lightens_against_a_dark_background() -> None:
    shade = nearest_passing_shade("#1e4fb8", ["#111318"], 4.5)

    assert shade is not None
    assert contrast_ratio(shade, "#111318") >= 4.5
    assert contrast_ratio(shade, "#ffffff") < contrast_ratio("#1e4fb8", "#ffffff")


def test_shade_search_keeps_the_hue_when_darkening() -> None:
    shade = nearest_passing_shade("#ffcc00", ["#ffffff"], 4.5)

    assert shade is not None
    red, green, blue = int(shade[1:3], 16), int(shade[3:5], 16), int(shade[5:7], 16)
    assert blue == 0
    assert green / red == pytest.approx(0xCC / 0xFF, abs=0.02)


def test_shade_search_gives_up_when_no_shade_can_pass() -> None:
    # Mid grey: neither black nor white reaches 21:1 against it.
    assert nearest_passing_shade("#ff0000", ["#777777"], 21) is None
