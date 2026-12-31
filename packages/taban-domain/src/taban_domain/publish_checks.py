"""Pre-publish checks on a site file: what must be true before it may be published.

The build service runs these on a publish build's site file before the
builder starts, and refuses the build with every problem found. A preview
build runs them too, and lists the same problems as notes, so the team sees
what will block publishing. The builder checks its own output's links
afterwards (`link.broken`); that check lives with the builder.

Each problem is a `BuildReason` with a dotted code, a location in the site
file in `find_placeholders`' format, and a message for the team. Messages
quote the site file and the intake, so they are stored with the build's
result and shown to the team, never logged.

The checks, in the order `publish_problems` lists them:

- `placeholder`: a fact still to fill in.
- `content.filler`: text that reads as filler (`FILLER_PATTERNS`).
- `media.alt`: alt text that tells someone who can't see the image nothing.
- `intake.missing`: no usable intake to check the contact facts against.
- `intake.mismatch`: a contact fact that differs from what `intake_facts`
  gives for the client's current intake, the team's verified record.
- `form.no_submission`: a quote form, which has nowhere to send its
  submissions until form delivery is built.
"""

import re
from dataclasses import dataclass
from pathlib import PurePosixPath
from typing import Final

from pydantic import BaseModel

from taban_domain.intake_facts import MissingFactsError, intake_facts
from taban_domain.records.builds import BuildReason
from taban_domain.records.intake import Intake
from taban_domain.site_file.business import Business, OpeningHours, PostalAddress
from taban_domain.site_file.find import find_placeholders
from taban_domain.site_file.placeholders import Placeholder
from taban_domain.site_file.sections import BeforeAfterSection, QuoteFormSection
from taban_domain.site_file.site import SiteFile


@dataclass(frozen=True)
class FillerPattern:
    """One kind of filler text.

    Attributes:
        name: The pattern as the team would write it, such as `lorem ipsum`.
        regex: Matches it case-insensitively, as whole words only, so
            "Toddler" is never "TODO".
    """

    name: str
    regex: re.Pattern[str]


def _words(name: str, pattern: str) -> FillerPattern:
    return FillerPattern(name, re.compile(pattern, re.IGNORECASE))


FILLER_PATTERNS: Final = (
    _words("lorem ipsum", r"\blorem\s+ipsum\b"),
    _words("TBD", r"\btbd\b"),
    _words("TBA", r"\btba\b"),
    _words("TODO", r"\btodo\b"),
    _words("FIXME", r"\bfixme\b"),
    _words("XXX", r"\bxxx\b"),
    _words("[insert…]", r"\[\s*insert\b[^\]]*\]"),
    _words("coming soon", r"\bcoming\s+soon\b"),
    _words("sample text", r"\bsample\s+text\b"),
    _words("your business name", r"\byour\s+business\s+name\b"),
)
"""Text that reads as filler. Each refuses even a sincere use ("New shop
coming soon"): the team rewords it."""

_NOT_WORDS: Final = frozenset(
    {
        "id",
        "storage_key",
        "phone",
        "lead_email",
        "url",
        "type",
        "layout",
        "kind",
        "icon",
        "day",
        "opens",
        "closes",
        "country",
        "language",
        "schema_version",
        "primary_action",
        "serves",
        "theme",
        "social",
    }
)
"""Fields that hold an address, a key, a code or a choice, never words. With
every field ending `_id`, `_ids` or `_url`, they are not checked for filler."""

_CAMERA_NAME: Final = re.compile(
    r"^(img|dsc[fn]?|pxl|mvimg|vid|gopr|dji|screenshot)[ _-]*\d[\d _-]*(\.[a-z0-9]+)?$",
    re.IGNORECASE,
)
"""A camera's or a phone's file name, such as `IMG_1234` or `PXL_20260101_1234`."""

_GENERIC_ALT: Final = re.compile(
    r"^((an?|the)\s+)?(image|photo|picture|logo)s?\.?$",
    re.IGNORECASE,
)
"""Alt text that is only a generic word: `photo`, `An image.`, `logo`."""


@dataclass(frozen=True)
class MissingIntake:
    """Why there is no intake to check a site's contact facts against.

    Attributes:
        message: Written for the team: which case it is, and what to do.
    """

    message: str


def publish_problems(site: SiteFile, intake: Intake | MissingIntake) -> list[BuildReason]:
    """List everything in a site file that stops it from being published.

    Args:
        site: A validated site file.
        intake: The client's current intake, or why there is none to use.

    Returns:
        Every problem, in the order the module lists the checks. Empty when
        the site file may be published, which the builder's link check then
        decides on its output.
    """
    return [
        *_placeholder_reasons(site),
        *find_filler(site),
        *find_poor_alt_text(site),
        *intake_problems(site, intake),
        *find_unsendable_forms(site),
    ]


def _placeholder_reasons(site: SiteFile) -> list[BuildReason]:
    return [
        BuildReason(
            code="placeholder",
            location=found.path,
            message=f"Cannot publish: {found.path} is a placeholder ({found.note}).",
        )
        for found in find_placeholders(site)
    ]


# Filler text


def find_filler(site: SiteFile) -> list[BuildReason]:
    """Find text that reads as filler, one reason per field (`content.filler`).

    Every text field is read: the business's facts, page titles and search
    fields, every section's text, and media alt text and captions. Phone
    numbers, addresses on the web, storage keys, ids and fixed choices are
    not words, so they are not read (`_NOT_WORDS`), and neither is a
    placeholder, which `placeholder` reports.

    Args:
        site: A validated site file.

    Returns:
        A reason for each field holding filler, in file order, naming the
        first pattern it holds.
    """
    found: list[BuildReason] = []
    _walk_text(site, "", found)
    return found


def _walk_text(value: object, path: str, found: list[BuildReason]) -> None:
    if isinstance(value, Placeholder):
        return
    if isinstance(value, str):
        matched = _first_filler(value)
        if matched is not None:
            found.append(
                BuildReason(
                    code="content.filler",
                    location=path,
                    message=(
                        f'Cannot publish: {path} holds "{matched}", which reads as filler '
                        "text. Write the real text, or reword it if it is meant."
                    ),
                )
            )
    elif isinstance(value, BaseModel):
        for name in type(value).model_fields:
            if name in _NOT_WORDS or name.endswith(("_id", "_ids", "_url")):
                continue
            _walk_text(getattr(value, name), f"{path}.{name}" if path else name, found)
    elif isinstance(value, list):
        for index, item in enumerate(value):
            _walk_text(item, f"{path}[{index}]", found)


def _first_filler(text: str) -> str | None:
    """The first filler in the text, as it is written there; None if none."""
    hits = [hit for pattern in FILLER_PATTERNS if (hit := pattern.regex.search(text))]
    if not hits:
        return None
    return min(hits, key=lambda hit: hit.start()).group(0)


# Alt text


def find_poor_alt_text(site: SiteFile) -> list[BuildReason]:
    """Find alt text that describes nothing, one reason per field (`media.alt`).

    The site file already requires alt text on every image. This catches
    the kinds that tell someone who can't see the image nothing: only
    spaces, the file's own name or storage key, a camera's file name such
    as `IMG_1234`, or only a generic word (`image`, `photo`, `picture`,
    `logo`).

    Args:
        site: A validated site file.

    Returns:
        A reason for each media asset's alt text, and each before-and-after
        pair's, that is one of those, in file order.
    """
    found: list[BuildReason] = []
    keys = {asset.id: asset.storage_key for asset in site.media}
    for index, asset in enumerate(site.media):
        if asset.alt is not None:
            _check_alt(found, f"media[{index}].alt", asset.alt, asset.storage_key, asset.kind)
    for page_index, page in enumerate(site.pages):
        for section_index, section in enumerate(page.sections):
            if not isinstance(section, BeforeAfterSection):
                continue
            for pair_index, pair in enumerate(section.pairs):
                prefix = f"pages[{page_index}].sections[{section_index}].pairs[{pair_index}]"
                for side, alt, media_id in (
                    ("before_alt", pair.before_alt, pair.before_id),
                    ("after_alt", pair.after_alt, pair.after_id),
                ):
                    if alt is not None:
                        _check_alt(found, f"{prefix}.{side}", alt, keys.get(media_id), "image")
    return found


def _check_alt(
    found: list[BuildReason], path: str, alt: str, storage_key: str | None, kind: str
) -> None:
    problem = _alt_problem(alt, storage_key)
    if problem is not None:
        found.append(
            BuildReason(
                code="media.alt",
                location=path,
                message=f"Cannot publish: {path} is {problem}. Describe what the {kind} shows.",
            )
        )


def _alt_problem(alt: str, storage_key: str | None) -> str | None:
    text = alt.strip()
    if not text:
        return "blank"
    if storage_key is not None and _plain(text) in _file_names(storage_key):
        return f'only the file\'s name ("{text}")'
    if _CAMERA_NAME.match(text):
        return f'a camera\'s file name ("{text}")'
    if _GENERIC_ALT.match(text):
        return f'only a generic word ("{text}")'
    return None


def _file_names(storage_key: str) -> set[str]:
    """The storage key, its file name, and the name without its extension, made plain."""
    path = PurePosixPath(storage_key)
    return {_plain(storage_key), _plain(path.name), _plain(path.stem)}


def _plain(text: str) -> str:
    """Case-folded, with hyphens, underscores and runs of spaces read as one space."""
    return re.sub(r"[\s_-]+", " ", text).strip().casefold()


# Contact facts against the intake


@dataclass(frozen=True)
class _Fact:
    location: str
    words: str


_FACTS: Final = (
    _Fact("name", "business name"),
    _Fact("kind", "kind of business"),
    _Fact("serves", "way the business serves its customers"),
    _Fact("phone", "phone number"),
    _Fact("lead_email", "email address for leads"),
    _Fact("address", "address"),
    _Fact("service_areas", "service areas"),
    _Fact("hours", "opening hours"),
    _Fact("booking_url", "booking link"),
    _Fact("order_url", "online ordering link"),
)
"""The contact facts compared with the intake, in order, with their names in
plain words. The social links follow, one by one."""

_SOCIAL: Final = (
    _Fact("facebook", "Facebook link"),
    _Fact("instagram", "Instagram link"),
    _Fact("google_business_profile", "Google Business Profile link"),
    _Fact("yelp", "Yelp link"),
)

_FIX: Final = "Correct the intake, or change the site to match it."


def intake_problems(site: SiteFile, intake: Intake | MissingIntake) -> list[BuildReason]:
    """Compare a site's contact facts with the client's intake.

    The intake is the team's verified record of the business. The site's
    name, kind, how it serves customers, phone, lead email, address,
    service areas, hours, booking and ordering links and social links must
    each be exactly what `intake_facts` gives for it (`intake.mismatch`).
    A field whose site value holds a placeholder is skipped: `placeholder`
    reports it. A fact the intake doesn't know is a mismatch when the site
    states one, since nothing verifies it.

    Args:
        site: A validated site file.
        intake: The client's current intake, or why there is none to use.

    Returns:
        One `intake.missing` reason when there is no usable intake, or when
        `intake_facts` refuses it (each gap listed); otherwise a reason for
        each fact that differs. Empty when every fact matches.
    """
    if isinstance(intake, MissingIntake):
        return [BuildReason(code="intake.missing", message=intake.message)]
    try:
        facts = intake_facts(intake).business
    except MissingFactsError as error:
        gaps = "\n".join(f"- {gap.label}" for gap in error.missing)
        return [
            BuildReason(
                code="intake.missing",
                message=(
                    "Cannot publish: the client's intake lacks facts every site needs, so "
                    f"the site's contact details can't be checked against it:\n{gaps}\n"
                    "Fill them in on the intake."
                ),
            )
        ]
    found: list[BuildReason] = []
    for fact in _FACTS:
        _compare(found, site.business, facts, fact, f"business.{fact.location}")
    for fact in _SOCIAL:
        _compare(
            found, site.business.social, facts.social, fact, f"business.social.{fact.location}"
        )
    return found


def _compare(
    found: list[BuildReason], site: BaseModel, verified: BaseModel, fact: _Fact, path: str
) -> None:
    ours = getattr(site, fact.location)
    theirs = getattr(verified, fact.location)
    if _has_placeholder(ours) or ours == theirs:
        return
    if (
        isinstance(verified, Business)
        and fact.location == "address"
        and verified.serves == "on_site"
    ):
        message = (
            f"Cannot publish: the site shows the address {_shown(ours)}, but the "
            "business only travels to its customers, so the site must not show one. "
            "Remove the address from the site."
        )
        found.append(BuildReason(code="intake.mismatch", location=path, message=message))
        return
    if ours is None:
        stated = f"the site has no {fact.words}"
    else:
        stated = f"the site's {fact.words} is {_shown(ours)}"
    if theirs is None:
        verified_as = "the intake has none"
    elif _has_placeholder(theirs):
        verified_as = "the intake doesn't know it yet"
    else:
        verified_as = f"the intake's is {_shown(theirs)}"
    found.append(
        BuildReason(
            code="intake.mismatch",
            location=path,
            message=f"Cannot publish: {stated}, but {verified_as}. {_FIX}",
        )
    )


def _has_placeholder(value: object) -> bool:
    if isinstance(value, Placeholder):
        return True
    if isinstance(value, BaseModel):
        return any(_has_placeholder(getattr(value, name)) for name in type(value).model_fields)
    if isinstance(value, list):
        return any(_has_placeholder(item) for item in value)
    return False


def _shown(value: object) -> str:
    """A fact, quoted as the team would read it."""
    if isinstance(value, PostalAddress):
        return (
            f'"{value.street}, {value.city}, {value.region} {value.postal_code}, {value.country}"'
        )
    if isinstance(value, OpeningHours):
        periods = "; ".join(
            f"{period.day} {period.opens} to {period.closes}" for period in value.periods
        )
        shown = f'"{periods}"' if periods else "no opening periods"
        return shown if value.note is None else f'{shown} with the note "{value.note}"'
    if isinstance(value, list):
        return ", ".join(f'"{item}"' for item in value) if value else "none"
    return f'"{value}"'


# Quote forms


def find_unsendable_forms(site: SiteFile) -> list[BuildReason]:
    """Find quote forms, which have nowhere to send yet (`form.no_submission`).

    Until form delivery is built, a form a visitor fills in would go
    nowhere, so a published site may not show one. A hidden quote form is
    not rendered, so it is not refused. Form delivery replaces this check
    with one that the form's submissions have somewhere to go.

    Args:
        site: A validated site file.

    Returns:
        A reason for each visible quote form section, in file order.
    """
    return [
        BuildReason(
            code="form.no_submission",
            location=f"pages[{page_index}].sections[{section_index}]",
            message=(
                f"Cannot publish: pages[{page_index}].sections[{section_index}] is a quote "
                "form, and Taban Studio can't deliver form submissions yet, so a visitor's "
                "request would go nowhere. Remove the form, or hide it, until form delivery "
                "is built."
            ),
        )
        for page_index, page in enumerate(site.pages)
        for section_index, section in enumerate(page.sections)
        if isinstance(section, QuoteFormSection) and not section.hidden
    ]
