"""The starter themes, keyed by id.

A test checks every theme here against every contrast pair in `checks.py`, so a
theme that fails one cannot be merged. To add a theme, follow the `site-theme`
skill.
"""

from collections.abc import Mapping
from types import MappingProxyType
from typing import Literal

from solise_domain.themes.tokens import (
    ThemeColours,
    ThemeLayout,
    ThemeShape,
    ThemeTokens,
    ThemeTypography,
    TypeScale,
)

ThemeId = Literal["clean", "warm", "bold"]
"""The id of a theme in `THEMES`. A site file's `theme.id` must be one of these."""

SYSTEM_SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif'
SYSTEM_SERIF = '"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif'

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
    typography=ThemeTypography(
        heading_font=SYSTEM_SANS,
        body_font=SYSTEM_SANS,
        heading_weight=700,
        body_line_height=1.6,
        heading_line_height=1.2,
        scale=TypeScale(small=0.875, body=1, lead=1.25, subheading=1.5, heading=2, display=3),
    ),
    space=(0.25, 0.5, 0.75, 1, 1.5, 2.5, 4),
    shape=ThemeShape(radius_small=0.25, radius_large=0.5, button_style="solid", shadow="none"),
    layout=ThemeLayout(content_width=72),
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
    typography=ThemeTypography(
        heading_font=SYSTEM_SERIF,
        body_font=SYSTEM_SANS,
        heading_weight=600,
        body_line_height=1.65,
        heading_line_height=1.25,
        scale=TypeScale(
            small=0.875, body=1.0625, lead=1.25, subheading=1.5, heading=2.125, display=3.25
        ),
    ),
    space=(0.25, 0.5, 1, 1.5, 2, 3, 5),
    shape=ThemeShape(radius_small=0.75, radius_large=1.5, button_style="pill", shadow="soft"),
    layout=ThemeLayout(content_width=68),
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
    typography=ThemeTypography(
        heading_font=SYSTEM_SANS,
        body_font=SYSTEM_SANS,
        heading_weight=800,
        body_line_height=1.55,
        heading_line_height=1.1,
        scale=TypeScale(
            small=0.875, body=1, lead=1.25, subheading=1.625, heading=2.25, display=3.5
        ),
    ),
    space=(0.25, 0.5, 0.75, 1, 1.5, 2, 3.5),
    shape=ThemeShape(radius_small=0.125, radius_large=0.25, button_style="outline", shadow="none"),
    layout=ThemeLayout(content_width=76),
)

THEMES: Mapping[ThemeId, ThemeTokens] = MappingProxyType(
    {"clean": _CLEAN, "warm": _WARM, "bold": _BOLD}
)
"""Every theme, keyed by id. Read-only."""
