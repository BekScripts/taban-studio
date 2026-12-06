"""The contrast pairs every theme must pass, and the checks that test them."""

from dataclasses import dataclass

from solise_domain.themes._contrast import contrast_ratio
from solise_domain.themes.tokens import ColourRole, ThemeTokens

TEXT_MINIMUM = 4.5
"""WCAG AA for body text."""
NON_TEXT_MINIMUM = 3.0
"""WCAG AA for borders and other non-text elements."""


@dataclass(frozen=True)
class ContrastPair:
    """Two colour roles a section puts on top of each other, and the ratio they need.

    Attributes:
        foreground: The role drawn on top: text, a border, an icon.
        background: The role it is drawn on.
        minimum: The lowest contrast ratio that passes.
    """

    foreground: ColourRole
    background: ColourRole
    minimum: float


CONTRAST_PAIRS: tuple[ContrastPair, ...] = (
    ContrastPair("text", "background", TEXT_MINIMUM),
    ContrastPair("text", "surface", TEXT_MINIMUM),
    ContrastPair("muted_text", "background", TEXT_MINIMUM),
    ContrastPair("muted_text", "surface", TEXT_MINIMUM),
    ContrastPair("primary", "background", TEXT_MINIMUM),
    ContrastPair("primary", "surface", TEXT_MINIMUM),
    ContrastPair("on_primary", "primary", TEXT_MINIMUM),
    ContrastPair("on_accent", "accent", TEXT_MINIMUM),
    ContrastPair("border", "background", NON_TEXT_MINIMUM),
)
"""Every pair a section may use. `primary` is checked as text because links and
outline buttons draw text in it; `accent` is never text, so it is checked only
under `on_accent`."""


@dataclass(frozen=True)
class ContrastCheck:
    """The result of checking one contrast pair in one theme.

    Attributes:
        foreground: The role drawn on top.
        background: The role it is drawn on.
        ratio: The measured contrast ratio, unrounded.
        minimum: The lowest ratio that passes.
    """

    foreground: ColourRole
    background: ColourRole
    ratio: float
    minimum: float

    @property
    def passes(self) -> bool:
        """Whether the ratio reaches the minimum."""
        return self.ratio >= self.minimum


def contrast_checks(tokens: ThemeTokens) -> list[ContrastCheck]:
    """Check every pair in `CONTRAST_PAIRS` against a theme's colours.

    Args:
        tokens: The theme to check.

    Returns:
        One check per pair, in the order of `CONTRAST_PAIRS`, passing or not.
    """
    colours = tokens.colours
    return [
        ContrastCheck(
            foreground=pair.foreground,
            background=pair.background,
            ratio=contrast_ratio(
                getattr(colours, pair.foreground), getattr(colours, pair.background)
            ),
            minimum=pair.minimum,
        )
        for pair in CONTRAST_PAIRS
    ]


def check_theme(tokens: ThemeTokens) -> list[ContrastCheck]:
    """Return every contrast pair a theme fails.

    Args:
        tokens: The theme to check.

    Returns:
        The failing checks, each with its ratio and the minimum it needs.
        Empty when the theme passes every pair.
    """
    return [check for check in contrast_checks(tokens) if not check.passes]
