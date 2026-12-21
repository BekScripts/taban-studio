"""Colour contrast per WCAG 2.x, and the shade search used to suggest a passing colour.

Colours are `#rrggbb` strings throughout. The maths follows WCAG 2.2's
definitions of relative luminance and contrast ratio, including the 0.04045
threshold of the sRGB transfer function.
"""

from collections.abc import Sequence
from typing import Literal

BLACK = "#000000"
WHITE = "#ffffff"
_STEPS = 100
"""The shade search moves 1% of the way towards black or white per step."""


def _rgb(colour: str) -> tuple[int, int, int]:
    return int(colour[1:3], 16), int(colour[3:5], 16), int(colour[5:7], 16)


def _hex(red: int, green: int, blue: int) -> str:
    return f"#{red:02x}{green:02x}{blue:02x}"


def _linear(channel: int) -> float:
    value = channel / 255
    if value <= 0.04045:
        return value / 12.92
    return float(((value + 0.055) / 1.055) ** 2.4)


def relative_luminance(colour: str) -> float:
    """Return a colour's relative luminance, from 0 (black) to 1 (white).

    Args:
        colour: A colour written as `#rrggbb`, in either case.

    Returns:
        The WCAG 2.x relative luminance.
    """
    red, green, blue = _rgb(colour)
    return 0.2126 * _linear(red) + 0.7152 * _linear(green) + 0.0722 * _linear(blue)


def contrast_ratio(first: str, second: str) -> float:
    """Return the WCAG 2.x contrast ratio between two colours.

    The order of the arguments does not matter.

    Args:
        first: A colour written as `#rrggbb`.
        second: Another colour written as `#rrggbb`.

    Returns:
        The ratio, from 1.0 (identical luminance) to 21.0 (black and white).
    """
    lighter, darker = sorted((relative_luminance(first), relative_luminance(second)), reverse=True)
    return (lighter + 0.05) / (darker + 0.05)


def best_on_colour(colour: str) -> str:
    """Return black or white, whichever reads better on top of a colour.

    Args:
        colour: The fill colour, written as `#rrggbb`.

    Returns:
        `#000000` or `#ffffff`, whichever has the higher contrast ratio against
        `colour`. Black wins a tie.
    """
    if contrast_ratio(BLACK, colour) >= contrast_ratio(WHITE, colour):
        return BLACK
    return WHITE


def format_ratio(ratio: float) -> str:
    """Show a contrast ratio to two decimal places, rounded down.

    Rounding down means a ratio just under a minimum never displays as the
    minimum itself: 4.497 shows as 4.49, not 4.50.

    Args:
        ratio: A contrast ratio.

    Returns:
        The ratio as text, for example `"4.49"`.
    """
    return f"{floor_ratio(ratio):.2f}"


def floor_ratio(ratio: float) -> float:
    """Round a contrast ratio down to two decimal places.

    Args:
        ratio: A contrast ratio.

    Returns:
        The ratio, rounded down to the nearest 0.01.
    """
    return int(ratio * 100) / 100


def _mix(colour: str, target: Literal["black", "white"], amount: float) -> str:
    """Move a colour `amount` (0 to 1) of the way towards black or white.

    Scaling every channel by the same factor keeps the hue unchanged.
    """
    channels = _rgb(colour)
    if target == "black":
        mixed = [channel * (1 - amount) for channel in channels]
    else:
        mixed = [channel + (255 - channel) * amount for channel in channels]
    red, green, blue = (int(value + 0.5) for value in mixed)
    return _hex(red, green, blue)


def nearest_passing_shade(colour: str, against: Sequence[str], minimum: float) -> str | None:
    """Find the closest darker or lighter shade of a colour that reaches a contrast minimum.

    The colour is moved towards black, and separately towards white, 1% of the
    way per step. Whichever direction reaches the minimum against every colour
    in `against` in fewer steps wins; darker wins a tie.

    Args:
        colour: The starting colour, written as `#rrggbb`.
        against: The colours the shade must contrast with.
        minimum: The contrast ratio the shade must reach against each of them.

    Returns:
        The shade in lowercase `#rrggbb`, or `None` if neither direction ever
        reaches the minimum.
    """
    for step in range(_STEPS + 1):
        for target in ("black", "white"):
            shade = _mix(colour.lower(), target, step / _STEPS)
            if all(contrast_ratio(shade, other) >= minimum for other in against):
                return shade
    return None
