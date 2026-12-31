"""`POST /v1/themes/contrast`: whether a theme choice reads well, and what to do if not.

The team app's structure controls ask this before saving a new look, so a
theme or palette switch that makes the primary override fail is shown as a
choice instead of a refused save. The answers are the site file's own rules,
from `taban_domain`: the same checks `parse_site_file` runs on save.

The route is stateless. It reads no database and logs nothing of what is
posted.
"""

from __future__ import annotations

from typing import Annotated, Literal, Self

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from taban_domain import (
    PALETTES,
    PaletteId,
    ThemeId,
    apply_overrides,
    base_tokens,
    contrast_checks,
    floor_ratio,
    palette_allowed,
    passing_primary_shade,
)

router = APIRouter(tags=["themes"])

Colour = Annotated[str, StringConstraints(pattern=r"^#[0-9a-fA-F]{6}$")]
"""A colour as `#rrggbb`, in either case: what the site file accepts."""


class ThemeContrastIn(BaseModel):
    """A theme choice to check: the site file's `theme`, without its motion."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    id: ThemeId = Field(description="The theme.")
    palette: PaletteId | None = Field(
        default=None, description="A palette, or null for the theme's own colours."
    )
    primary_colour: Colour | None = Field(
        default=None, description="The primary override as #rrggbb, or null for none."
    )
    accent_colour: Colour | None = Field(
        default=None, description="The accent override as #rrggbb, or null for none."
    )


class PrimaryCheckOut(BaseModel):
    """One contrast pair the primary colour is drawn in."""

    model_config = ConfigDict(frozen=True)

    against: Literal["background", "surface"] = Field(
        description="The colour role the primary is drawn on."
    )
    against_colour: str = Field(description="That role's colour, as lowercase #rrggbb.")
    ratio: float = Field(description="The contrast ratio, rounded down to two decimal places.")
    minimum: float = Field(description="The lowest ratio that passes.")
    passes: bool = Field(description="Whether the ratio reaches the minimum.")


class PrimaryOverrideOut(BaseModel):
    """What the site file's rules say about a primary override."""

    model_config = ConfigDict(frozen=True)

    colour: str = Field(description="The override, as lowercase #rrggbb.")
    passes: bool = Field(description="Whether the site file accepts it as the primary colour.")
    checks: list[PrimaryCheckOut] = Field(description="Every pair the primary is drawn in.")
    passing_primary_shade: str | None = Field(
        description=(
            "The nearest shade of the same hue that passes, as lowercase #rrggbb: the colour "
            "itself when it passes, or null when no shade does."
        )
    )
    may_use_as_accent: bool = Field(
        description="Whether the site file accepts the colour as the accent override instead."
    )


class ThemeContrastOut(BaseModel):
    """Whether a theme choice can be saved, and the ways to make it saveable."""

    model_config = ConfigDict(frozen=True)

    theme: ThemeId = Field(description="The theme checked.")
    palette: PaletteId | None = Field(description="The palette checked, as sent.")
    palette_allowed: bool = Field(
        description="Whether the palette is made for the theme; true when there is none."
    )
    allowed_palettes: list[PaletteId] = Field(
        description="Every palette made for the theme, in the catalogue's order."
    )
    primary: PrimaryOverrideOut | None = Field(
        description=(
            "The primary override's checks; null when there is none, or when the palette "
            "isn't made for the theme (the site file reports only that, then)."
        )
    )

    @classmethod
    def check(cls, choice: ThemeContrastIn) -> Self:
        """Check a theme choice against the site file's rules.

        Args:
            choice: The theme, palette and overrides.

        Returns:
            The answer.
        """
        allowed = choice.palette is None or palette_allowed(choice.palette, choice.id)
        return cls(
            theme=choice.id,
            palette=choice.palette,
            palette_allowed=allowed,
            allowed_palettes=[
                palette_id
                for palette_id, palette in PALETTES.items()
                if choice.id in palette.themes
            ],
            primary=_primary(choice) if allowed and choice.primary_colour is not None else None,
        )


def _primary(choice: ThemeContrastIn) -> PrimaryOverrideOut:
    colour = (choice.primary_colour or "").lower()
    background = base_tokens(choice.id, choice.palette).colours
    tokens = apply_overrides(choice.id, colour, choice.accent_colour, palette=choice.palette)
    checks = [
        PrimaryCheckOut(
            against="surface" if check.background == "surface" else "background",
            against_colour=getattr(background, check.background),
            ratio=floor_ratio(check.ratio),
            minimum=check.minimum,
            passes=check.passes,
        )
        for check in contrast_checks(tokens)
        if check.foreground == "primary"
    ]
    as_accent = apply_overrides(choice.id, None, colour, palette=choice.palette)
    return PrimaryOverrideOut(
        colour=colour,
        passes=all(check.passes for check in checks),
        checks=checks,
        passing_primary_shade=passing_primary_shade(choice.id, colour, choice.palette),
        may_use_as_accent=all(
            check.passes for check in contrast_checks(as_accent) if check.foreground == "on_accent"
        ),
    )


@router.post(
    "/themes/contrast",
    summary="Check a theme choice's contrast",
    description=(
        "Whether a theme, palette and colour overrides can be saved in a site file, and "
        "the ways to make them saveable: the palettes made for the theme, the primary "
        "override's contrast ratios, the nearest passing shade, and whether the colour "
        "may be the accent instead. Reads and stores nothing."
    ),
)
async def check_theme_contrast(body: ThemeContrastIn) -> ThemeContrastOut:
    """Check a theme choice against the site file's contrast and palette rules.

    Args:
        body: The theme, palette and overrides.

    Returns:
        Whether it passes, and the choices that would make it pass.
    """
    return ThemeContrastOut.check(body)
