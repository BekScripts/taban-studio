"""The starter themes, keyed by id.

A test checks every theme here against every contrast pair in `checks.py`, so a
theme that fails one cannot be merged. To add a theme, follow the `site-theme`
skill.
"""

from collections.abc import Mapping
from types import MappingProxyType
from typing import Literal

from solise_domain.themes.tokens import (
    FluidSize,
    FontFace,
    ThemeColours,
    ThemeLayout,
    ThemeScrim,
    ThemeShape,
    ThemeTokens,
    ThemeTypography,
    TypeScale,
)

ThemeId = Literal["clean", "warm", "bold", "soft", "rich", "editorial"]
"""The id of a theme in `THEMES`. A site file's `theme.id` must be one of these."""

SYSTEM_SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif'
SYSTEM_SERIF = '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif'

# The fallback numbers are computed from the fonts' published metrics
# (`@capsizecss/metrics`); a test in `@solise/sections` recomputes them.
INTER = FontFace(
    family="Inter",
    file="inter",
    weight_min=100,
    weight_max=900,
    fallback_font="Arial",
    size_adjust=107.12,
    ascent_override=90.44,
    descent_override=22.52,
    line_gap_override=0,
)
FRAUNCES = FontFace(
    family="Fraunces",
    file="fraunces",
    weight_min=100,
    weight_max=900,
    fallback_font="Georgia",
    size_adjust=105.2,
    ascent_override=92.96,
    descent_override=24.24,
    line_gap_override=0,
)
SOURCE_SANS = FontFace(
    family="Source Sans 3",
    file="source-sans-3",
    weight_min=200,
    weight_max=900,
    fallback_font="Arial",
    size_adjust=93.76,
    ascent_override=109.21,
    descent_override=42.66,
    line_gap_override=0,
)
ARCHIVO = FontFace(
    family="Archivo",
    file="archivo",
    weight_min=100,
    weight_max=900,
    fallback_font="Arial",
    size_adjust=98.7,
    ascent_override=88.96,
    descent_override=21.28,
    line_gap_override=0,
)


CORMORANT = FontFace(
    family="Cormorant",
    file="cormorant",
    weight_min=300,
    weight_max=700,
    fallback_font="Georgia",
    size_adjust=88.16,
    ascent_override=104.81,
    descent_override=32.56,
    line_gap_override=0,
)
"""Headings only: its letters are small and fine, so it is never used below
22px on a phone, and never for body text, small print or labels."""
JOST = FontFace(
    family="Jost",
    file="jost",
    weight_min=100,
    weight_max=900,
    fallback_font="Arial",
    size_adjust=96.01,
    ascent_override=111.45,
    descent_override=39.06,
    line_gap_override=0,
)
PLAYFAIR = FontFace(
    family="Playfair Display",
    file="playfair-display",
    weight_min=400,
    weight_max=900,
    fallback_font="Georgia",
    size_adjust=101.39,
    ascent_override=106.72,
    descent_override=24.76,
    line_gap_override=0,
)
FIGTREE = FontFace(
    family="Figtree",
    file="figtree",
    weight_min=300,
    weight_max=900,
    fallback_font="Arial",
    size_adjust=100.72,
    ascent_override=94.32,
    descent_override=24.82,
    line_gap_override=0,
)


ANTON = FontFace(
    family="Anton",
    file="anton",
    weight_min=400,
    weight_max=400,
    fallback_font="Arial",
    size_adjust=90.69,
    ascent_override=129.7,
    descent_override=36.29,
    line_gap_override=0,
)
"""A condensed poster face, one weight. Only for headings drawn at 24px or more
on a phone: smaller headings in its theme use the body face in bold."""
INSTRUMENT_SANS = FontFace(
    family="Instrument Sans",
    file="instrument-sans",
    weight_min=400,
    weight_max=700,
    fallback_font="Arial",
    size_adjust=102.74,
    ascent_override=94.42,
    descent_override=24.33,
    line_gap_override=0,
)


def _stack(face: FontFace, system: str) -> str:
    """A font stack: the web font, its metric-matched fallback, then device fonts."""
    name = f'"{face.family}"' if " " in face.family else face.family
    return f'{name}, "{face.family} Fallback", {system}'


def _size(at_phone: float, at_desktop: float) -> FluidSize:
    return FluidSize(at_phone=at_phone, at_desktop=at_desktop)


_CLEAN = ThemeTokens(
    colours=ThemeColours(
        background="#ffffff",
        surface="#f1f4f8",
        text="#16202e",
        muted_text="#4a5567",
        border="#8590a2",
        primary="#1e4fb8",
        on_primary="#ffffff",
        accent="#c2410c",
        on_accent="#ffffff",
    ),
    scrim=ThemeScrim(colour="#0f172a", opacity=0.62, text="#ffffff"),
    typography=ThemeTypography(
        heading_font=_stack(INTER, SYSTEM_SANS),
        body_font=_stack(INTER, SYSTEM_SANS),
        heading_face=INTER,
        body_face=INTER,
        heading_weight=700,
        body_line_height=1.6,
        heading_line_height=1.1,
        heading_letter_spacing=-0.02,
        scale=TypeScale(
            small=_size(0.875, 0.875),
            body=_size(1, 1.0625),
            lead=_size(1.125, 1.25),
            subheading=_size(1.25, 1.5),
            heading=_size(1.625, 2.375),
            display=_size(2.125, 3.375),
        ),
    ),
    space=(0.25, 0.5, 0.75, 1, 1.5, 2.5, 4),
    shape=ThemeShape(radius_small=0.25, radius_large=0.5, button_style="solid", shadow="subtle"),
    layout=ThemeLayout(content_width=72, section_space=_size(2.5, 5), text_width=68),
)

_WARM = ThemeTokens(
    colours=ThemeColours(
        background="#fbf7f1",
        surface="#f3e8da",
        text="#2e2219",
        muted_text="#62524a",
        border="#a08876",
        primary="#8a3a1c",
        on_primary="#ffffff",
        accent="#b5531c",
        on_accent="#ffffff",
    ),
    scrim=ThemeScrim(colour="#2a1a12", opacity=0.64, text="#fffaf3"),
    typography=ThemeTypography(
        heading_font=_stack(FRAUNCES, SYSTEM_SERIF),
        body_font=_stack(SOURCE_SANS, SYSTEM_SANS),
        heading_face=FRAUNCES,
        body_face=SOURCE_SANS,
        heading_weight=600,
        body_line_height=1.6,
        heading_line_height=1.1,
        heading_letter_spacing=-0.01,
        scale=TypeScale(
            small=_size(0.875, 0.9375),
            body=_size(1.0625, 1.125),
            lead=_size(1.125, 1.3125),
            subheading=_size(1.25, 1.5),
            heading=_size(1.625, 2.375),
            display=_size(2.125, 3.375),
        ),
    ),
    space=(0.25, 0.5, 1, 1.5, 2, 3, 5),
    shape=ThemeShape(radius_small=0.75, radius_large=1.5, button_style="pill", shadow="soft"),
    layout=ThemeLayout(content_width=68, section_space=_size(3, 5.5), text_width=68),
)

_BOLD = ThemeTokens(
    colours=ThemeColours(
        background="#111318",
        surface="#1c2029",
        text="#f4f5f7",
        muted_text="#aab2bf",
        border="#6b7384",
        primary="#ffd23f",
        on_primary="#111318",
        accent="#3ddc97",
        on_accent="#111318",
    ),
    scrim=ThemeScrim(colour="#0b0d11", opacity=0.6, text="#ffffff"),
    typography=ThemeTypography(
        heading_font=_stack(ARCHIVO, SYSTEM_SANS),
        body_font=_stack(INTER, SYSTEM_SANS),
        heading_face=ARCHIVO,
        body_face=INTER,
        heading_weight=800,
        body_line_height=1.55,
        heading_line_height=1.1,
        heading_letter_spacing=-0.02,
        scale=TypeScale(
            small=_size(0.875, 0.875),
            body=_size(1, 1.0625),
            lead=_size(1.125, 1.25),
            subheading=_size(1.25, 1.625),
            heading=_size(1.75, 2.5),
            display=_size(2.25, 3.5),
        ),
    ),
    space=(0.25, 0.5, 0.75, 1, 1.5, 2, 3.5),
    shape=ThemeShape(radius_small=0.125, radius_large=0.25, button_style="solid", shadow="glow"),
    layout=ThemeLayout(content_width=76, section_space=_size(2.5, 4.5), text_width=68),
)

# Light, calm and elegant: beauty and wellness (salons, spas, refined barbers).
_SOFT = ThemeTokens(
    colours=ThemeColours(
        background="#fdfaf8",
        surface="#f4ebe8",
        text="#2b2630",
        muted_text="#5e5562",
        border="#978a90",
        primary="#8a3f5c",
        on_primary="#ffffff",
        accent="#4f7a64",
        on_accent="#ffffff",
    ),
    scrim=ThemeScrim(colour="#2b1f27", opacity=0.66, text="#ffffff"),
    typography=ThemeTypography(
        heading_font=_stack(CORMORANT, SYSTEM_SERIF),
        body_font=_stack(JOST, SYSTEM_SANS),
        heading_face=CORMORANT,
        body_face=JOST,
        heading_weight=600,
        body_line_height=1.6,
        heading_line_height=1.1,
        heading_letter_spacing=0,
        # Cormorant sets small: every heading size is about a tenth larger
        # than the other themes', and the smallest is 22px on a phone.
        scale=TypeScale(
            small=_size(0.875, 0.9375),
            body=_size(1.0625, 1.125),
            lead=_size(1.1875, 1.3125),
            subheading=_size(1.375, 1.75),
            heading=_size(1.75, 2.625),
            display=_size(2.375, 3.75),
        ),
    ),
    space=(0.25, 0.5, 1, 1.5, 2, 3, 5),
    shape=ThemeShape(radius_small=0.5, radius_large=1.5, button_style="pill", shadow="soft"),
    layout=ThemeLayout(content_width=68, section_space=_size(3, 5.5), text_width=68),
)

# Warm, deep and appetising: food and hospitality (restaurants, cafes, bakeries).
_RICH = ThemeTokens(
    colours=ThemeColours(
        background="#1b1310",
        surface="#2a1c17",
        text="#f8f0e6",
        muted_text="#cbb9a8",
        border="#8b7362",
        primary="#e8b45c",
        on_primary="#1b1310",
        accent="#b84a28",
        on_accent="#ffffff",
    ),
    scrim=ThemeScrim(colour="#140d0a", opacity=0.62, text="#fff8ef"),
    typography=ThemeTypography(
        heading_font=_stack(PLAYFAIR, SYSTEM_SERIF),
        body_font=_stack(FIGTREE, SYSTEM_SANS),
        heading_face=PLAYFAIR,
        body_face=FIGTREE,
        heading_weight=700,
        body_line_height=1.6,
        heading_line_height=1.1,
        heading_letter_spacing=-0.01,
        scale=TypeScale(
            small=_size(0.875, 0.875),
            body=_size(1, 1.0625),
            lead=_size(1.125, 1.25),
            subheading=_size(1.25, 1.5),
            heading=_size(1.625, 2.375),
            display=_size(2.125, 3.375),
        ),
    ),
    space=(0.25, 0.5, 0.75, 1, 1.5, 2.5, 4),
    shape=ThemeShape(radius_small=0.375, radius_large=0.75, button_style="solid", shadow="glow"),
    layout=ThemeLayout(content_width=72, section_space=_size(2.75, 5), text_width=68),
)

# Poster-style: fashion, barbers, tattoo studios, boutiques and bold brands.
# Oversized condensed headlines, tight leading, square corners and flat colour
# blocks on newsprint cream.
_EDITORIAL = ThemeTokens(
    colours=ThemeColours(
        background="#f3efe6",
        surface="#e6dfd0",
        text="#121110",
        muted_text="#4d4a44",
        border="#857f73",
        primary="#b3261e",
        on_primary="#ffffff",
        accent="#ffcf33",
        on_accent="#121110",
    ),
    scrim=ThemeScrim(colour="#121110", opacity=0.62, text="#ffffff"),
    typography=ThemeTypography(
        heading_font=_stack(ANTON, SYSTEM_SANS),
        body_font=_stack(INSTRUMENT_SANS, SYSTEM_SANS),
        heading_face=ANTON,
        body_face=INSTRUMENT_SANS,
        heading_weight=400,
        body_line_height=1.55,
        heading_line_height=1.0,
        heading_letter_spacing=0.01,
        # Anton is for large headings only: a heading at subheading size
        # (22px on a phone) is set in Instrument Sans, bold.
        small_heading_face="body",
        scale=TypeScale(
            small=_size(0.875, 0.875),
            body=_size(1, 1.0625),
            lead=_size(1.125, 1.3125),
            subheading=_size(1.375, 1.75),
            heading=_size(2.0, 3.25),
            display=_size(2.75, 4.5),
        ),
    ),
    space=(0.25, 0.5, 0.75, 1, 1.5, 2.5, 4.5),
    shape=ThemeShape(radius_small=0, radius_large=0, button_style="solid", shadow="flat"),
    layout=ThemeLayout(content_width=78, section_space=_size(3, 6.5), text_width=62),
)

THEMES: Mapping[ThemeId, ThemeTokens] = MappingProxyType(
    {
        "clean": _CLEAN,
        "warm": _WARM,
        "bold": _BOLD,
        "soft": _SOFT,
        "rich": _RICH,
        "editorial": _EDITORIAL,
    }
)
"""Every theme, keyed by id. Read-only."""
