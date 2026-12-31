"""The site skeleton: a complete, valid site file from an intake's facts, without AI.

`site_skeleton` runs `site_outline` and fills the outline in with facts alone.
Every piece of writing is left as a placeholder that says what to write, so
the team can preview the site, and the pre-publish checks refuse to publish
it. Generation later replaces the placeholders.

The site file has three strings that can't be a placeholder: a page's
`nav_label`, `seo.title` and `seo.description`. The label comes from a fixed
table, and the other two from fixed patterns over the business's name, trade
and place. No word in a skeleton comes from anywhere else.
"""

import unicodedata
from collections.abc import Collection, Iterable, Mapping
from types import MappingProxyType
from typing import Final

from taban_domain.intake_facts import IntakeFacts
from taban_domain.profiles.model import SectionType
from taban_domain.profiles.outline import OutlinePage, SiteOutline, site_outline
from taban_domain.site_file.business import Business, PostalAddress, Serves
from taban_domain.site_file.parsing import parse_site_file
from taban_domain.site_file.site import SiteFile

SHELL_IDS: Final = frozenset({"main"})
"""The element ids the page shell writes itself, which no section may take.

Copied by hand from `web/packages/sections/src/shell`, because Python can't
render the shell. `shell-ids.test.ts` in that package fails when the shell's
ids change: update both together."""

NAV_LABELS: Final[Mapping[str, str]] = MappingProxyType(
    {
        "": "Home",
        "services": "Services",
        "contact": "Contact",
        "quote": "Contact",
        "prices": "Prices",
        "menu": "Menu",
        "visit": "Visit",
    }
)
"""Each profile page's name in the navigation, by slug.

`quote` is "Contact", because the page is kept without its quote form when the
business has only booking, hours or questions to show there."""

TRAVELLING_NAV_LABELS: Final[Mapping[str, str]] = MappingProxyType({"visit": "Contact"})
"""The labels that differ for a business that only travels: it has no place to visit."""

NOTES: Final[Mapping[str, str]] = MappingProxyType(
    {
        "hero.heading": "Write the hero's heading.",
        "highlights.items.label": "Write a highlight that restates a fact from the intake.",
        "services.heading": "Write the services section's heading.",
        "about.heading": "Write the about section's heading.",
        "about.body": "Write the about text, from the intake's facts alone.",
        "service_area_hours.heading": "Write the heading over the service areas and hours.",
        "cta_band.heading": "Write the prompt for the primary action.",
        "quote_form.heading": "Write the quote form's heading.",
        "booking.heading": "Write the booking section's heading.",
        "faq.heading": "Write the FAQ section's heading.",
        "faq.items.question": "Write a question customers ask.",
        "faq.items.answer": "Write the answer, from the intake's facts alone.",
        "price_list.groups.name": "Write the price group's name.",
    }
)
"""What each placeholder the skeleton adds asks for, by section type and field.
Fixed words: none holds anything from the intake."""

_HIGHLIGHTS: Final = 3
"""The fewest highlights a section may hold."""

_TITLE_LIMIT: Final = 60
_DESCRIPTION_LIMIT: Final = 160
"""The site file's length limits for `seo.title` and `seo.description`."""


class SkeletonError(ValueError):
    """The outline holds something the skeleton can't build from facts alone.

    The message names the section type or the page slug, never intake text.
    """


def site_skeleton(facts: IntakeFacts) -> SiteFile:
    """Build a complete, valid site file from an intake's facts, without AI.

    The pages, sections, layouts, primary action, theme and palette are the
    outline's. The business, the service names and the prices are the facts',
    unchanged. Everything else that has to be written is a placeholder with a
    fixed note, optional fields are left out, and there is no media. The same
    facts always give the same file.

    Args:
        facts: The intake's facts, from `intake_facts`. They are not changed.

    Returns:
        The site file, once `parse_site_file` has accepted it. It always holds
        placeholders, so it can be previewed but never published as it is.

    Raises:
        SkeletonError: The outline holds a section whose facts the intake
            can't hold, or a page with no navigation label.
        SiteFileError: The result breaks a rule of the site file. That is a
            bug in the outline or here, never a problem with the intake.
    """
    return _assemble(facts, site_outline(facts))


def _assemble(facts: IntakeFacts, outline: SiteOutline) -> SiteFile:
    """Fill an outline in with the facts, and return it once the parser accepts it."""
    used = set(SHELL_IDS)
    return parse_site_file(
        {
            "schema_version": 2,
            "business": facts.business.model_dump(mode="json"),
            "theme": {
                "id": outline.themes[0],
                "palette": outline.palettes[0],
                "motion": "subtle",
            },
            "primary_action": outline.primary_action,
            "pages": [_page(facts, page, used) for page in outline.pages],
            "media": [],
        }
    )


def _page(facts: IntakeFacts, page: OutlinePage, used: set[str]) -> dict[str, object]:
    label = _nav_label(page.slug, facts.business.serves)
    sections: list[dict[str, object]] = []
    for section in page.sections:
        section_id = _section_id(section.type, used)
        used.add(section_id)
        sections.append(
            {
                "id": section_id,
                "type": section.type,
                "layout": section.layout,
                **_content(section.type, facts),
            }
        )
    return {
        "slug": page.slug,
        "nav_label": label,
        "seo": {
            "title": _seo_title(facts.business, page.slug, label),
            "description": _seo_description(facts.business, page.slug, label),
        },
        "sections": sections,
    }


def _nav_label(slug: str, serves: Serves) -> str:
    if serves == "on_site" and slug in TRAVELLING_NAV_LABELS:
        return TRAVELLING_NAV_LABELS[slug]
    if slug not in NAV_LABELS:
        raise SkeletonError(f"There is no navigation label for the page {slug!r}.")
    return NAV_LABELS[slug]


def _section_id(section_type: str, used: Collection[str]) -> str:
    """The section type with hyphens, then `-2`, `-3` and so on: the first one free."""
    base = section_type.replace("_", "-")
    candidate, number = base, 1
    while candidate in used:
        number += 1
        candidate = f"{base}-{number}"
    return candidate


def _content(section_type: SectionType, facts: IntakeFacts) -> dict[str, object]:
    """A section's own fields: its facts, and a placeholder for each required text."""
    match section_type:
        case "hero" | "service_area_hours" | "cta_band" | "quote_form" | "booking":
            return {"heading": _write(f"{section_type}.heading")}
        case "highlights":
            return {"items": [{"label": _write("highlights.items.label")}] * _HIGHLIGHTS}
        case "services":
            return {
                "heading": _write("services.heading"),
                "items": [{"name": service.name} for service in facts.services],
            }
        case "about":
            return {"heading": _write("about.heading"), "body": _write("about.body")}
        case "faq":
            return {
                "heading": _write("faq.heading"),
                "items": [
                    {
                        "question": _write("faq.items.question"),
                        "answer": _write("faq.items.answer"),
                    }
                ],
            }
        case "price_list":
            # An unknown price is copied as the facts' own placeholder. A service
            # with no published price (`None`) belongs in no price list.
            items = [
                service.model_dump(mode="json", include={"name", "price"})
                for service in facts.services
                if service.price is not None
            ]
            return {"groups": [{"name": _write("price_list.groups.name"), "items": items}]}
        case "location":
            return {}
        case _:
            # reviews, team, before_after, gallery and video, and any type added later.
            raise SkeletonError(
                f"The skeleton can't build a {section_type!r} section: "
                "an intake holds no facts to fill it with."
            )


def _write(field: str) -> dict[str, object]:
    return {"placeholder": True, "note": NOTES[field]}


# Search fields. Only the business's name, trade and place, and the page's label.


def _place(business: Business) -> str | None:
    """The city customers come to, or the first known place the business travels to.

    A business that only travels never has its address used, even if the facts
    hold one: the search fields are shown to everyone.
    """
    if business.serves != "on_site" and isinstance(business.address, PostalAddress):
        return business.address.city
    return next((area for area in business.service_areas if isinstance(area, str)), None)


def _trades(business: Business) -> list[str]:
    """The trade as the search fields word it, longest first."""
    place = _place(business)
    return [business.trade] if place is None else [f"{business.trade} in {place}", business.trade]


def _seo_title(business: Business, slug: str, label: str) -> str:
    if slug:
        prefix = f"{label} | "
        return prefix + _cut(business.name, _TITLE_LIMIT - len(prefix))
    titles = (f"{business.name} | {trade}" for trade in _trades(business))
    return _first_fitting(titles, _TITLE_LIMIT) or _cut(business.name, _TITLE_LIMIT)


def _seo_description(business: Business, slug: str, label: str) -> str:
    # The label and the longest name together are always within the limit.
    start = f"{label}: {business.name}" if slug else business.name
    descriptions = (f"{start}, {trade}" for trade in _trades(business))
    return _first_fitting(descriptions, _DESCRIPTION_LIMIT) or start


def _first_fitting(candidates: Iterable[str], limit: int) -> str | None:
    return next((text for text in candidates if len(text) <= limit), None)


def _cut(text: str, limit: int) -> str:
    """Shorten a name to `limit` characters, at a word boundary when it has one.

    A first word longer than the limit is cut inside, but never between a
    letter and its combining accent. Nothing is added to show the cut.
    """
    if len(text) <= limit:
        return text
    words = text[: text.rfind(" ", 0, limit + 1) + 1].rstrip()
    if words:
        return words
    end = limit
    while end > 0 and unicodedata.category(text[end]).startswith("M"):
        end -= 1
    return text[: end or limit]
