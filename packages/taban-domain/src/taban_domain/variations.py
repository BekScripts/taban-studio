"""Design variations: up to three looks for one intake's site, without AI.

Every variation is the site skeleton with another theme, another palette and
other section layouts. Each choice comes from the lists the kind's profile
approves, best first, so nothing here invents a look. The facts, pages,
sections, their order and every placeholder are the skeleton's own.
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from itertools import combinations, permutations
from typing import Final, Literal

from taban_domain.intake_facts import IntakeFacts
from taban_domain.profiles.catalogue import PROFILES
from taban_domain.profiles.model import SectionType
from taban_domain.profiles.outline import section_layouts
from taban_domain.site_file.parsing import parse_site_file
from taban_domain.site_file.site import SiteFile
from taban_domain.skeleton import site_skeleton
from taban_domain.themes.catalogue import ThemeId
from taban_domain.themes.palettes import PaletteId, palette_allowed

WANTED: Final = 3
"""How many variations there are when the profile's lists are long enough."""

type Look = tuple[ThemeId, PaletteId]

ShortOf = Literal["themes", "palettes", "pairs"]
"""Why there are fewer than three variations: the profile lists fewer than three
themes, or fewer than three palettes, or enough of both but no three pairs that
are made for each other. The first that is true."""


@dataclass(frozen=True)
class RepeatedLayout:
    """A section drawn with the same layout as in an earlier variation.

    Attributes:
        page: The slug of its page: empty for the home page.
        section: The section's id.
        layout: The layout.
        same_as: The number of the first variation that draws it this way.
    """

    page: str
    section: str
    layout: str
    same_as: int


@dataclass(frozen=True)
class DesignVariation:
    """One look for the site.

    Attributes:
        number: Its place, from 1. Variation 1 is the site skeleton.
        site: The complete site file. Like the skeleton, it holds placeholders,
            so it can be previewed but never published as it is.
        repeated: The sections that look the same as in an earlier variation,
            because the profile has no further layout for them. In page order.
    """

    number: int
    site: SiteFile
    repeated: tuple[RepeatedLayout, ...]


@dataclass(frozen=True)
class DesignVariations:
    """The looks one intake's site can have.

    Attributes:
        variations: One to three variations, best first.
        short_of: What the profile has too few of when there are fewer than
            three. `None` when there are three.
    """

    variations: tuple[DesignVariation, ...]
    short_of: ShortOf | None


def design_variations(facts: IntakeFacts) -> DesignVariations:
    """Build up to three design variations of one site, without AI.

    Variation 1 is `site_skeleton(facts)`, unchanged. Each of the others has a
    theme and a palette of its own and, for each section, the next layout its
    profile allows. When a section has no further layout the last one is used
    again and listed in `repeated`. Only the theme, the palette and the layouts
    differ, so words written for one variation's slots fit them all.

    When the profile can't give three different looks there are fewer
    variations, and `short_of` says why: no theme or palette is used twice.
    The same facts always give the same variations.

    Args:
        facts: The intake's facts, from `intake_facts`. They are not changed.

    Returns:
        The variations, each accepted by `parse_site_file`.

    Raises:
        SkeletonError: The skeleton can't be built from the outline.
        SiteFileError: A variation breaks a rule of the site file. That is a
            bug in a profile or here, never a problem with the intake.
    """
    profile = PROFILES[facts.business.kind]
    skeleton = site_skeleton(facts)
    layouts = section_layouts(facts)
    looks = _looks(profile.themes, profile.palettes)
    sites = [skeleton, *(_restyle(skeleton, looks[i], layouts, i) for i in range(1, len(looks)))]
    return DesignVariations(
        variations=tuple(
            DesignVariation(index + 1, site, _repeated(site, sites[:index]))
            for index, site in enumerate(sites)
        ),
        short_of=_short_of(profile.themes, profile.palettes, len(looks)),
    )


def _looks(themes: Sequence[ThemeId], palettes: Sequence[PaletteId]) -> tuple[Look, ...]:
    """Up to three pairs made for each other, with no theme or palette twice.

    The first pair is always the first theme with the first palette, as in the
    skeleton. Themes and palettes are chosen together, because taking the next
    free palette for each theme can leave a later theme with none. As many pairs
    as possible come first, then the best-ranked themes, then the best-ranked
    palettes for them.
    """
    first = (themes[0], palettes[0])
    for more in range(min(WANTED, len(themes), len(palettes)) - 1, 0, -1):
        for next_themes in combinations(themes[1:], more):
            for next_palettes in permutations(palettes[1:], more):
                pairs = tuple(zip(next_themes, next_palettes, strict=True))
                if all(palette_allowed(palette, theme) for theme, palette in pairs):
                    return (first, *pairs)
    return (first,)


def _short_of(
    themes: Sequence[ThemeId], palettes: Sequence[PaletteId], found: int
) -> ShortOf | None:
    if found == WANTED:
        return None
    if len(themes) < WANTED:
        return "themes"
    return "palettes" if len(palettes) < WANTED else "pairs"


def _restyle(
    skeleton: SiteFile,
    look: Look,
    layouts: Mapping[tuple[str, SectionType], tuple[str, ...]],
    index: int,
) -> SiteFile:
    """The skeleton in another look, each section with its layout at `index`, or its last."""
    data = skeleton.model_dump(mode="json", exclude_unset=True)
    data["theme"]["id"], data["theme"]["palette"] = look
    for page in data["pages"]:
        for section in page["sections"]:
            usable = layouts[page["slug"], section["type"]]
            section["layout"] = usable[min(index, len(usable) - 1)]
    return parse_site_file(data)


def _repeated(site: SiteFile, earlier: Sequence[SiteFile]) -> tuple[RepeatedLayout, ...]:
    """The sections whose layout an earlier variation already has, in page order."""
    repeated: list[RepeatedLayout] = []
    for page_index, page in enumerate(site.pages):
        for section_index, section in enumerate(page.sections):
            used = [before.pages[page_index].sections[section_index].layout for before in earlier]
            if section.layout in used:
                same_as = used.index(section.layout) + 1
                repeated.append(RepeatedLayout(page.slug, section.id, section.layout, same_as))
    return tuple(repeated)
