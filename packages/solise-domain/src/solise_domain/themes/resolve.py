"""Turning a site file's theme choice into the final tokens a site is drawn with."""

from typing import TYPE_CHECKING

from solise_domain.themes._contrast import best_on_colour, nearest_passing_shade
from solise_domain.themes.catalogue import THEMES, ThemeId
from solise_domain.themes.checks import CONTRAST_PAIRS
from solise_domain.themes.palettes import PaletteId, palette_tokens
from solise_domain.themes.tokens import ThemeTokens

if TYPE_CHECKING:
    # Only for the annotation: site_file imports this module, so a runtime
    # import here would be circular.
    from solise_domain.site_file.site import Theme


def resolve_theme(site_theme: "Theme") -> ThemeTokens:
    """Return the tokens for a site file's theme, with its palette and overrides applied.

    A palette replaces the theme's colours and scrim (`palette_tokens`). Then an
    override replaces `primary` or `accent`, and that colour's `on_` colour
    becomes black or white, whichever contrasts more with it. The result is not
    checked: `parse_site_file` rejects a palette not made for the theme, and an
    override that fails a contrast pair.

    Args:
        site_theme: The site file's `theme`.

    Returns:
        The final tokens.
    """
    return apply_overrides(
        site_theme.id,
        site_theme.primary_colour,
        site_theme.accent_colour,
        palette=site_theme.palette,
    )


def base_tokens(theme_id: ThemeId, palette: PaletteId | None = None) -> ThemeTokens:
    """Return a theme's tokens before overrides: its own, or in a palette's colours.

    Args:
        theme_id: The theme in `THEMES`.
        palette: A palette in `PALETTES`, or None for the theme's own colours.

    Returns:
        The tokens.
    """
    return THEMES[theme_id] if palette is None else palette_tokens(palette, theme_id)


def apply_overrides(
    theme_id: ThemeId,
    primary_colour: str | None = None,
    accent_colour: str | None = None,
    *,
    palette: PaletteId | None = None,
) -> ThemeTokens:
    """Return a theme's tokens, in a palette if given, with optional overrides.

    Args:
        theme_id: The theme in `THEMES`.
        primary_colour: Replaces the primary colour, as `#rrggbb` in either case.
        accent_colour: Replaces the accent colour, as `#rrggbb` in either case.
        palette: A palette in `PALETTES` whose colours the theme takes first.

    Returns:
        The final tokens. Override colours are lowercased.
    """
    tokens = base_tokens(theme_id, palette)
    changes: dict[str, str] = {}
    if primary_colour is not None:
        changes["primary"] = primary_colour.lower()
        changes["on_primary"] = best_on_colour(primary_colour)
    if accent_colour is not None:
        changes["accent"] = accent_colour.lower()
        changes["on_accent"] = best_on_colour(accent_colour)
    if not changes:
        return tokens
    return tokens.model_copy(update={"colours": tokens.colours.model_copy(update=changes)})


def passing_primary_shade(
    theme_id: ThemeId, colour: str, palette: PaletteId | None = None
) -> str | None:
    """Suggest the nearest shade of a colour that would pass as the theme's primary.

    Args:
        theme_id: The theme in `THEMES`.
        colour: The primary colour that was asked for, as `#rrggbb`.
        palette: The palette the theme is drawn in, if any: its background and
            surface are what the primary must read on.

    Returns:
        The closest darker or lighter shade of the same hue that passes every
        contrast pair `primary` is drawn on, or `None` if there is none.
    """
    colours = base_tokens(theme_id, palette).colours
    pairs = [pair for pair in CONTRAST_PAIRS if pair.foreground == "primary"]
    against = [getattr(colours, pair.background) for pair in pairs]
    return nearest_passing_shade(colour, against, max(pair.minimum for pair in pairs))
