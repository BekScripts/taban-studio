"""The site outline: which pages and sections a site has, from an intake's facts alone.

`site_outline` picks the profile for the business's kind and keeps what the
facts support. It is pure and deterministic, and it holds no words: no page
names, no headings, no section ids. Writing those is generation's job, and so
is turning the outline into a site file.
"""

from collections.abc import Iterable
from dataclasses import dataclass
from typing import Final

from taban_domain.intake_facts import IntakeFacts
from taban_domain.profiles.catalogue import PROFILES
from taban_domain.profiles.model import (
    ACTION_NEEDS,
    ACTION_SECTIONS,
    FRAMING,
    IMAGE_LED,
    SECTION_NEEDS,
    Needs,
    OutlineFact,
    SectionSlot,
    SectionType,
)
from taban_domain.site_file.business import Business, BusinessKind, OpeningHours, PostalAddress
from taban_domain.site_file.site import PrimaryAction
from taban_domain.themes.catalogue import ThemeId
from taban_domain.themes.palettes import PaletteId

FALLBACK_ACTION: Final[PrimaryAction] = "call"
"""The action when no preferred one's fact is known. Every profile lists it."""


@dataclass(frozen=True)
class OutlineSection:
    """A section the site will have.

    Attributes:
        type: The section type.
        layout: The layout to draw it with.
    """

    type: SectionType
    layout: str


@dataclass(frozen=True)
class OutlinePage:
    """A page the site will have.

    Attributes:
        slug: The page's path: empty for the home page.
        purpose: What the page is for, from the profile. A note, never site text.
        sections: The sections, in order. Never empty.
    """

    slug: str
    purpose: str
    sections: tuple[OutlineSection, ...]


@dataclass(frozen=True)
class LeftOut:
    """A section or page of the profile the outline left out, and why.

    Attributes:
        page: The slug of the page it is on, or of the page left out.
        section: The section left out; `None` when it is the whole page.
        missing: The facts it needed that the intake doesn't give.
        reason: Why, in words for the team.
    """

    page: str
    section: SectionType | None
    missing: tuple[OutlineFact, ...]
    reason: str


@dataclass(frozen=True)
class SiteOutline:
    """The plan of a site: its pages, sections, layouts, action and looks. No words.

    Attributes:
        kind: The kind of business, from the intake.
        pages: The pages, home first.
        primary_action: What the site's main buttons ask visitors to do.
        action_waits_for: The fact the primary action still needs, when it
            is the fallback `call` and the phone is not known yet. `None`
            when the action's fact is known.
        themes: The themes that suit the business, best first.
        palettes: The palettes that suit the business, best first.
        left_out: Every section and page of the profile left out, in
            profile order.
    """

    kind: BusinessKind
    pages: tuple[OutlinePage, ...]
    primary_action: PrimaryAction
    action_waits_for: OutlineFact | None
    themes: tuple[ThemeId, ...]
    palettes: tuple[PaletteId, ...]
    left_out: tuple[LeftOut, ...]


def site_outline(facts: IntakeFacts) -> SiteOutline:
    """Plan a site from an intake's facts, without AI.

    The profile is the one for the intake's kind of business. Each section is
    kept only when the facts it needs are present (`SECTION_NEEDS` plus the
    profile's own conditions); a placeholder never counts. Its layout is the
    profile's first, skipping image-led ones while there are no photos. A page
    other than home is left out when only its hero or call-to-action band
    would remain.

    The primary action is the profile's first whose fact is known and, for
    `quote` and `booking`, whose section is in the outline. When none is, it
    is `call`, waiting for the phone number: nothing else claims a way to
    reach the business.

    It gives every page in the profile that the facts support, whatever
    package was sold: cutting a Launch Page down to one page is generation's
    job.

    Args:
        facts: The intake's facts, from `intake_facts`.

    Returns:
        The outline, with everything left out and why.
    """
    profile = PROFILES[facts.business.kind]
    present = _present(facts)
    pages: list[OutlinePage] = []
    left_out: list[LeftOut] = []
    for page in profile.pages:
        kept: list[OutlineSection] = []
        dropped: list[LeftOut] = []
        for slot in page.sections:
            section, missing = _place(slot, present)
            if section is None:
                dropped.append(LeftOut(page.slug, slot.type, missing, _reason(missing, facts)))
            else:
                kept.append(section)
        left_out.extend(dropped)
        if page.slug and all(section.type in FRAMING for section in kept):
            missing = _unique(fact for entry in dropped for fact in entry.missing)
            reason = "Nothing but its framing would be left. " + _reason(missing, facts)
            left_out.append(LeftOut(page.slug, None, missing, reason))
        else:
            pages.append(OutlinePage(page.slug, page.purpose, tuple(kept)))
    in_outline = {section.type for page in pages for section in page.sections}
    action = next(
        (action for action in profile.actions if _ready(action, present, in_outline)), None
    )
    return SiteOutline(
        kind=profile.kind,
        pages=tuple(pages),
        primary_action=action or FALLBACK_ACTION,
        action_waits_for=None if action else ACTION_NEEDS[FALLBACK_ACTION],
        themes=profile.themes,
        palettes=profile.palettes,
        left_out=tuple(left_out),
    )


def section_layouts(facts: IntakeFacts) -> dict[tuple[str, SectionType], tuple[str, ...]]:
    """Every layout the facts allow each of the profile's sections, best first.

    The outline draws a section with the first. The design variations use the
    others, so both follow one rule. Only for use inside this package.

    Args:
        facts: The intake's facts, from `intake_facts`.

    Returns:
        The layouts, by page slug and section type: no type is twice on a page.
        Sections the outline leaves out are included.
    """
    present = _present(facts)
    return {
        (page.slug, slot.type): _usable_layouts(slot, present)
        for page in PROFILES[facts.business.kind].pages
        for slot in page.sections
    }


def _present(facts: IntakeFacts) -> frozenset[OutlineFact]:
    """The facts the intake gives. A placeholder or a not-applicable fact is absent."""
    business = facts.business
    checks: dict[OutlineFact, bool] = {
        "phone": isinstance(business.phone, str),
        "lead_email": isinstance(business.lead_email, str),
        # intake_facts already drops a travelling business's address; this checks again.
        "address": business.serves != "on_site" and isinstance(business.address, PostalAddress),
        "service_areas": any(isinstance(area, str) for area in business.service_areas),
        "hours": isinstance(business.hours, OpeningHours),
        "booking_url": isinstance(business.booking_url, str),
        "order_url": isinstance(business.order_url, str),
        "services": bool(facts.services),
        "prices": any(isinstance(service.price, str) for service in facts.services),
    }
    # reviews, team, photos, video and before_after: the intake holds none of them yet.
    return frozenset(fact for fact, found in checks.items() if found)


def _place(
    slot: SectionSlot, present: frozenset[OutlineFact]
) -> tuple[OutlineSection | None, tuple[OutlineFact, ...]]:
    """The slot as a section, or `None` and the facts it is missing."""
    missing = _unique(
        [*_missing(SECTION_NEEDS[slot.type], present), *_missing(slot.needs, present)]
    )
    if missing:
        return None, missing
    layouts = _usable_layouts(slot, present)
    if not layouts:
        return None, ("photos",)
    return OutlineSection(slot.type, layouts[0]), ()


def _usable_layouts(slot: SectionSlot, present: frozenset[OutlineFact]) -> tuple[str, ...]:
    """The slot's layouts, best first, without the image-led ones while there are no photos."""
    image_led = frozenset() if "photos" in present else IMAGE_LED.get(slot.type, frozenset())
    return tuple(layout for layout in slot.layouts if layout not in image_led)


def _missing(needs: Needs, present: frozenset[OutlineFact]) -> list[OutlineFact]:
    missing = [fact for fact in needs.all_of if fact not in present]
    if needs.one_of and not present.intersection(needs.one_of):
        missing.extend(needs.one_of)
    return missing


def _ready(
    action: PrimaryAction, present: frozenset[OutlineFact], in_outline: set[SectionType]
) -> bool:
    section = ACTION_SECTIONS.get(action)
    return ACTION_NEEDS[action] in present and (section is None or section in in_outline)


def _unique(facts: Iterable[OutlineFact]) -> tuple[OutlineFact, ...]:
    return tuple(dict.fromkeys(facts))


_REASONS: Final[dict[OutlineFact, str]] = {
    "phone": "The intake has no phone number yet.",
    "lead_email": "The intake has no email address for leads yet.",
    "service_areas": "The intake names no places the business travels to.",
    "hours": "The intake has no opening hours yet.",
    "services": "The intake lists no services yet.",
    "prices": "No service has a known price yet.",
    "reviews": "The intake holds no reviews, and a reviews section needs real ones.",
    "team": "The intake names nobody on the team.",
    "photos": "The intake holds no photos.",
    "video": "The intake holds no video.",
    "before_after": "The intake holds no before-and-after photos.",
}
"""Why each fact is absent, in words for the team, where one reason fits every case."""


def _reason(missing: tuple[OutlineFact, ...], facts: IntakeFacts) -> str:
    return " ".join(_why(fact, facts.business) for fact in missing)


def _why(fact: OutlineFact, business: Business) -> str:
    if fact == "address":
        if business.serves == "on_site":
            return "The business only travels to its customers, so no address is published."
        return "The intake has no street address yet."
    if fact == "booking_url":
        return _link_reason("booking", business.booking_url)
    if fact == "order_url":
        return _link_reason("ordering", business.order_url)
    return _REASONS[fact]


def _link_reason(what: str, link: object) -> str:
    if link is None:
        return f"The business has no online {what}."
    return f"The online {what} link is still unknown."
