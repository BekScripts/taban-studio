"""Palettes: named sets of three colours a site file can lay over a theme (ADR 0017).

A palette is a mood: a light **tone**, a **deep** colour and an **accent**.
The theme keeps its fonts, shapes and spacing; its colours, and its scrim's,
come from the palette, by one fixed rule (`palette_tokens`).

Each palette lists the themes it is made for. Contrast is the floor: a test
checks every listed pair against every contrast pair, the scrim over a pure
white and a pure black frame, and the scrim's darkness, so a pair that fails
cannot be listed. Design decides which passing pairs are listed: a playful
palette is not offered for a dark restaurant theme.
"""

from collections.abc import Mapping
from dataclasses import dataclass
from types import MappingProxyType
from typing import Literal

from solise_domain.themes._contrast import (
    best_on_colour,
    contrast_ratio,
    nearest_passing_shade,
    relative_luminance,
)
from solise_domain.themes.catalogue import THEMES, ThemeId
from solise_domain.themes.checks import (
    NON_TEXT_MINIMUM,
    SCRIM_MINIMUM,
    TEXT_MINIMUM,
    check_theme,
    scrim_contrast,
)
from solise_domain.themes.tokens import ThemeTokens

PaletteId = Literal[
    "harbour",
    "sage",
    "mint",
    "terracotta",
    "honey",
    "clay",
    "moss",
    "noir",
    "plum",
    "signal",
    "candy",
    "clinic",
]
"""The id of a palette in `PALETTES`. A site file's `theme.palette` must be one."""

Mood = Literal["calm", "fresh", "warm", "earthy", "luxurious", "bold", "playful", "clinical"]

DARK_THEMES: frozenset[ThemeId] = frozenset({"bold", "rich"})
"""Themes drawn light on dark. Every other theme is dark on light."""

MARGIN = 0.1
"""How far above a minimum a derived muted text or border colour stays."""

VEIL_LUMINANCE = 0.05
"""The darkest a scrim colour may be and still count as a veil, not a tint."""


@dataclass(frozen=True)
class Palette:
    """A named mood of three colours, and the themes it is made for.

    Attributes:
        mood: What it is for: calm, fresh, warm, earthy, luxurious, bold,
            playful or clinical.
        tone: The light mood colour: the surface of a light theme, the text of a dark one.
        deep: The dark mood colour: the primary of a light theme, the ground of a dark one.
        accent: The accent fill; on a dark theme, also the primary (lightened if it must).
        themes: The themes it may be used with, in order of preference.
    """

    mood: Mood
    tone: str
    deep: str
    accent: str
    themes: tuple[ThemeId, ...]


PALETTES: Mapping[PaletteId, Palette] = MappingProxyType(
    {
        "harbour": Palette(
            "calm", "#e8eef2", "#1f3a4d", "#d9822b", ("clean", "warm", "soft", "bold", "editorial")
        ),
        "sage": Palette(
            "calm", "#e9efe6", "#2f4a3a", "#c96f53", ("clean", "warm", "soft", "editorial")
        ),
        "mint": Palette("fresh", "#e3f4ee", "#0f5c4a", "#f2b134", ("clean", "soft", "bold")),
        "terracotta": Palette(
            "warm", "#f6e7dc", "#7a2e1b", "#e0a43b", ("clean", "warm", "rich", "editorial")
        ),
        "honey": Palette("warm", "#fbf0d9", "#5a3a12", "#2f7d6d", ("clean", "warm", "rich")),
        "clay": Palette("earthy", "#efe6da", "#4a3b2a", "#8a9a5b", ("warm", "soft", "rich")),
        "moss": Palette("earthy", "#e7e9dc", "#3a4429", "#b5651d", ("clean", "warm", "rich")),
        "noir": Palette(
            "luxurious",
            "#f1ede6",
            "#1a1a1f",
            "#b8975a",
            ("clean", "soft", "bold", "rich", "editorial"),
        ),
        "plum": Palette(
            "luxurious", "#f3ecf1", "#4b1f3f", "#c9a14a", ("soft", "rich", "editorial")
        ),
        "signal": Palette("bold", "#fff4e0", "#12161f", "#e63946", ("clean", "bold", "editorial")),
        "candy": Palette("playful", "#fdeef4", "#5b2a86", "#ff7a59", ("clean", "soft")),
        "clinic": Palette("clinical", "#eef3f7", "#0e4f6e", "#2bb3a3", ("clean", "soft")),
    }
)
"""Every palette, keyed by id. Read-only."""


def mix(colour: str, toward: str, share: float) -> str:
    """Return `colour` moved `share` of the way to `toward`, channel by channel.

    Args:
        colour: The starting colour, as `#rrggbb`.
        toward: The colour to move toward, as `#rrggbb`.
        share: How far, from 0 (`colour`) to 1 (`toward`).

    Returns:
        The mixed colour, as lowercase `#rrggbb`.
    """
    start = [int(colour[i : i + 2], 16) for i in (1, 3, 5)]
    end = [int(toward[i : i + 2], 16) for i in (1, 3, 5)]
    return "#" + "".join(
        f"{round(a * (1 - share) + b * share):02x}" for a, b in zip(start, end, strict=True)
    )


def _furthest(start: str, toward: str, against: tuple[str, ...], minimum: float) -> str:
    """The furthest step from `start` toward `toward` that still keeps `minimum` against all."""
    best = start
    for step in range(101):
        candidate = mix(start, toward, step / 100)
        if all(contrast_ratio(candidate, other) >= minimum + MARGIN for other in against):
            best = candidate
        else:
            break
    return best


def palette_tokens(palette_id: PaletteId, theme_id: ThemeId) -> ThemeTokens:
    """Return a theme's tokens with its colours and scrim taken from a palette.

    On a light theme the tone is the surface (and, mixed half with white, the
    background), the deep colour is the primary, and text is the deep colour
    mixed half with black. On a dark theme the deep colour, mixed most of the
    way to black, is the background and surface, the tone (lightened) is the
    text, and the primary is the nearest shade of the accent that reads as
    text. Muted text and borders are the furthest mix of the text colour that
    still keeps their minimum, and the scrim is the deep colour nearly black.

    Args:
        palette_id: The palette in `PALETTES`.
        theme_id: The theme in `THEMES`; whether the palette is made for it is
            not checked here (`palette_allowed`).

    Returns:
        The theme's tokens in the palette's colours.
    """
    palette = PALETTES[palette_id]
    tokens = THEMES[theme_id]
    if theme_id in DARK_THEMES:
        background = mix(palette.deep, "#000000", 0.78)
        surface = mix(palette.deep, "#000000", 0.66)
        text = mix(palette.tone, "#ffffff", 0.5)
        primary = (
            nearest_passing_shade(palette.accent, [background, surface], TEXT_MINIMUM + MARGIN)
            or palette.accent
        )
        muted_toward = background
        scrim = mix(palette.deep, "#000000", 0.85)
    else:
        background = mix(palette.tone, "#ffffff", 0.5)
        surface = palette.tone
        text = mix(palette.deep, "#000000", 0.5)
        primary = palette.deep
        muted_toward = surface
        scrim = mix(palette.deep, "#000000", 0.75)
    colours = tokens.colours.model_copy(
        update={
            "background": background,
            "surface": surface,
            "text": text,
            "muted_text": _furthest(text, muted_toward, (background, surface), TEXT_MINIMUM),
            "border": _furthest(text, background, (background,), NON_TEXT_MINIMUM),
            "primary": primary,
            "on_primary": best_on_colour(primary),
            "accent": palette.accent,
            "on_accent": best_on_colour(palette.accent),
        }
    )
    return tokens.model_copy(
        update={
            "colours": colours,
            "scrim": tokens.scrim.model_copy(update={"colour": scrim, "text": "#ffffff"}),
        }
    )


def palette_allowed(palette_id: PaletteId, theme_id: ThemeId) -> bool:
    """Whether a palette is made for a theme.

    Args:
        palette_id: The palette in `PALETTES`.
        theme_id: The theme in `THEMES`.

    Returns:
        True when the theme is in the palette's `themes`.
    """
    return theme_id in PALETTES[palette_id].themes


def palette_failures(palette_id: PaletteId, theme_id: ThemeId) -> list[str]:
    """Every contrast rule a palette breaks with a theme, described.

    Args:
        palette_id: The palette in `PALETTES`.
        theme_id: The theme in `THEMES`.

    Returns:
        One line per broken rule: a contrast pair, the scrim over white or
        black, or a scrim too light to be a veil. Empty when it passes.
    """
    tokens = palette_tokens(palette_id, theme_id)
    failures = [
        f"{check.foreground} on {check.background}: {check.ratio:.2f} < {check.minimum:g}"
        for check in check_theme(tokens)
    ]
    over_white, over_black = scrim_contrast(tokens)
    if min(over_white, over_black) < SCRIM_MINIMUM:
        failures.append(f"scrim text: {min(over_white, over_black):.2f} < {SCRIM_MINIMUM:g}")
    if relative_luminance(tokens.scrim.colour) >= VEIL_LUMINANCE:
        failures.append("scrim colour too light to be a veil")
    return failures
