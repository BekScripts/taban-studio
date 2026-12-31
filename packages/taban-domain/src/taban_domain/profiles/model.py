"""The profile model: what a kind of business's site holds, as plain data.

A profile lists pages, each with ordered section slots, and the looks,
primary actions, tone and facts that suit one kind of business. It holds no
words: a page's purpose and the tone are notes for the team and the later
prompt, never site text.

The honesty rules are not in the profiles. They are the fixed tables here,
`SECTION_NEEDS` and `ACTION_NEEDS`, which every profile obeys and can only
add to. A slip in a profile can't put a reviews, location or booking section
where the facts don't support one.
"""

from collections.abc import Mapping
from dataclasses import dataclass
from types import MappingProxyType
from typing import Final, Literal

from taban_domain.site_file.business import BusinessKind
from taban_domain.site_file.site import PrimaryAction
from taban_domain.themes.catalogue import ThemeId
from taban_domain.themes.palettes import PaletteId

OutlineFact = Literal[
    "phone",
    "lead_email",
    "address",
    "service_areas",
    "hours",
    "booking_url",
    "order_url",
    "services",
    "prices",
    "reviews",
    "team",
    "photos",
    "video",
    "before_after",
]
"""A fact the outline checks for, each either present in an `IntakeFacts` or not.

A placeholder never counts as present. `reviews`, `team`, `photos`, `video`
and `before_after` are never present today: the intake holds none of them.
"""

SectionType = Literal[
    "hero",
    "highlights",
    "services",
    "about",
    "reviews",
    "gallery",
    "service_area_hours",
    "cta_band",
    "quote_form",
    "booking",
    "faq",
    "location",
    "price_list",
    "team",
    "video",
    "before_after",
]
"""A section type, as the site file names it. Always the keys of `SECTION_LAYOUTS`."""


@dataclass(frozen=True)
class Needs:
    """The facts something needs before the outline keeps it.

    Attributes:
        all_of: Facts that must all be present.
        one_of: Facts of which at least one must be present. Empty: no such
            condition.
    """

    all_of: tuple[OutlineFact, ...] = ()
    one_of: tuple[OutlineFact, ...] = ()


ALWAYS: Final = Needs()
"""No condition: the section is always in the outline."""


@dataclass(frozen=True)
class SectionSlot:
    """A section a profile places on a page.

    Attributes:
        type: The section type.
        layouts: The layouts allowed for this kind, best first. The outline
            takes the first, skipping image-led ones while there are no photos.
        needs: Conditions on top of `SECTION_NEEDS[type]`, which always applies.
    """

    type: SectionType
    layouts: tuple[str, ...]
    needs: Needs = ALWAYS


@dataclass(frozen=True)
class PageSlot:
    """A page a profile gives the site.

    Attributes:
        slug: The page's path: empty for the home page.
        purpose: What the page is for, as a note for the team and the later
            prompt. Never site text.
        sections: The sections, in order.
    """

    slug: str
    purpose: str
    sections: tuple[SectionSlot, ...]


@dataclass(frozen=True)
class Profile:
    """What a site for one kind of business holds.

    Attributes:
        kind: The kind of business.
        pages: The pages, home first.
        themes: The themes that suit the kind, best first.
        palettes: The palettes that suit the kind, best first.
        actions: The primary actions, in order of preference. The fact each
            needs is fixed in `ACTION_NEEDS`.
        tone: Plain notes for the later prompt, such as 'Warm and short.'
            Guidance, never site text.
        ask_for: The intake fields that matter most for this kind, most
            important first, dotted as in `IntakeGap`: `contact.booking_url`,
            and `services.*.price` for every service's price.
    """

    kind: BusinessKind
    pages: tuple[PageSlot, ...]
    themes: tuple[ThemeId, ...]
    palettes: tuple[PaletteId, ...]
    actions: tuple[PrimaryAction, ...]
    tone: tuple[str, ...]
    ask_for: tuple[str, ...]


_FACTS_TO_STATE: Final = Needs(all_of=("services",), one_of=("service_areas", "hours"))

SECTION_NEEDS: Mapping[SectionType, Needs] = MappingProxyType(
    {
        "hero": ALWAYS,
        "about": ALWAYS,
        "cta_band": ALWAYS,
        "highlights": _FACTS_TO_STATE,
        "faq": _FACTS_TO_STATE,
        "services": Needs(all_of=("services",)),
        "quote_form": Needs(all_of=("lead_email",)),
        "booking": Needs(all_of=("booking_url",)),
        "location": Needs(all_of=("address",)),
        "service_area_hours": Needs(one_of=("service_areas", "hours")),
        "price_list": Needs(all_of=("prices",)),
        "reviews": Needs(all_of=("reviews",)),
        "team": Needs(all_of=("team",)),
        "gallery": Needs(all_of=("photos",)),
        "video": Needs(all_of=("video",)),
        "before_after": Needs(all_of=("before_after",)),
    }
)
"""What each section type needs, whatever the profile says. The honesty rules.

No reviews section without real reviews, no location for a business that only
travels, no booking section without a known booking link, no team without
team facts, no price list without a known price.

`highlights` and `faq` need the services and where or when the business
works, because generation must write them from those facts alone. Every
highlight and every FAQ answer restates a fact from the intake: never a
licence, insurance, a guarantee, years in business, a price the intake
doesn't hold, or a result. `hero`, `about` and `cta_band` are always present
under the same rule: they state only what the intake states.
"""

ACTION_NEEDS: Mapping[PrimaryAction, OutlineFact] = MappingProxyType(
    {"call": "phone", "quote": "lead_email", "booking": "booking_url", "order": "order_url"}
)
"""The fact each primary action needs before the outline chooses it."""

ACTION_SECTIONS: Mapping[PrimaryAction, SectionType] = MappingProxyType(
    {"quote": "quote_form", "booking": "booking"}
)
"""The section an action's buttons lead to. The outline chooses the action only
when that section is in it."""

IMAGE_LED: Mapping[SectionType, frozenset[str]] = MappingProxyType(
    {"hero": frozenset({"cover", "split"}), "about": frozenset({"split", "overlap"})}
)
"""Layouts drawn around a photo. Without photos, the outline takes the next layout."""

FRAMING: Final[frozenset[SectionType]] = frozenset({"hero", "cta_band"})
"""Sections that frame a page's content but are none of it. A page other than
home with nothing else is left out."""
