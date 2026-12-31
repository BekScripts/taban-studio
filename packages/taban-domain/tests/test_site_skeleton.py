"""The site skeleton: a valid site file holding facts, fixed labels and placeholders only.

The honesty rules are the test. Every string in a skeleton is a fact copied
from the same place in the intake's facts, a fixed label, an SEO pattern over
the name, trade and place, or a placeholder. The tables and the patterns are
written out again here, so a change to the module's own shows.
"""

import copy
import dataclasses
import json
import re
import unicodedata
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any, get_args

import pytest
from intake_samples import NA, SEEDS, UNKNOWN, known, mappable_intake
from pydantic import BaseModel

import taban_domain.skeleton as skeleton_module
from taban_domain import (
    FILLER_PATTERNS,
    PROFILES,
    Business,
    BusinessKind,
    Intake,
    IntakeFacts,
    Known,
    KnownServes,
    OutlinePage,
    OutlineSection,
    Placeholder,
    PriceListSection,
    SectionType,
    Serves,
    ServicesSection,
    SiteFile,
    SkeletonError,
    find_filler,
    find_placeholders,
    intake_facts,
    palette_allowed,
    parse_site_file,
    publish_problems,
    site_outline,
    site_skeleton,
)

pytestmark = pytest.mark.unit

KINDS: list[BusinessKind] = list(get_args(BusinessKind))
SERVES: list[Serves] = list(get_args(Serves))
INTAKES = Path(__file__).parent / "data" / "intakes"
FIXTURES = sorted(path.stem for path in INTAKES.glob("*.json"))

LABELS = {
    "": "Home",
    "services": "Services",
    "contact": "Contact",
    "quote": "Contact",
    "prices": "Prices",
    "menu": "Menu",
    "visit": "Visit",
}

SECTION_NOTES: dict[SectionType, dict[str, str]] = {
    "hero": {"heading": "Write the hero's heading."},
    "highlights": {
        f"items[{index}].label": "Write a highlight that restates a fact from the intake."
        for index in range(3)
    },
    "services": {"heading": "Write the services section's heading."},
    "about": {
        "heading": "Write the about section's heading.",
        "body": "Write the about text, from the intake's facts alone.",
    },
    "service_area_hours": {"heading": "Write the heading over the service areas and hours."},
    "cta_band": {"heading": "Write the prompt for the primary action."},
    "quote_form": {"heading": "Write the quote form's heading."},
    "booking": {"heading": "Write the booking section's heading."},
    "faq": {
        "heading": "Write the FAQ section's heading.",
        "items[0].question": "Write a question customers ask.",
        "items[0].answer": "Write the answer, from the intake's facts alone.",
    },
    "location": {},
    "price_list": {"groups[0].name": "Write the price group's name."},
}
"""Every placeholder the skeleton adds: by section type, then by field."""

REFUSED: tuple[SectionType, ...] = ("reviews", "team", "before_after", "gallery", "video")

ADDRESS = {
    "street": "12 Example Lane",
    "city": "Springfield",
    "region": "Example State",
    "postal_code": "00000",
}


def _intake(kind: BusinessKind = "trade", serves: Serves = "both", **changes: object) -> Intake:
    """An intake with every fact known, then fields replaced: `contact__phone=UNKNOWN`."""
    data: dict[str, Any] = {
        "business": {
            "name": known("Fernbrook Example Co."),
            "trade": known("fictional trade"),
            "kind": known(kind),
            "serves": known(serves),
            "address": known(ADDRESS),
            "service_areas": ["Chatham", "Lower Sorrel Bank"],
        },
        "contact": {
            "phone": known("+15555550123"),
            "lead_email": known("leads@fernbrook.example"),
            "booking_url": known("https://booking.example/fernbrook"),
            "order_url": known("https://order.example/fernbrook"),
        },
        "services": [
            {"name": "First service", "description": "By hand.", "price": known("from $90")},
            {"name": "Second service", "price": NA},
            {"name": "Third service", "price": UNKNOWN},
        ],
        "hours": known({"periods": [{"day": "mon", "opens": "08:00", "closes": "17:00"}]}),
        "package": known("business_site"),
    }
    for path, value in changes.items():
        *parents, last = path.split("__")
        target = data
        for part in parents:
            target = target[part]
        target[last] = copy.deepcopy(value)
    return Intake.model_validate(data)


def _fixture_intake(slug: str) -> Intake:
    return Intake.model_validate(json.loads((INTAKES / f"{slug}.json").read_text()))


def _facts_with(business: dict[str, object], serves: Serves = "both") -> IntakeFacts:
    """Facts made by hand, holding what `intake_facts` never gives."""
    facts = intake_facts(_intake("trade", serves))
    data = facts.business.model_dump(mode="json") | business
    return dataclasses.replace(facts, business=Business.model_validate(data))


def _to_ask(note: str) -> dict[str, object]:
    return {"placeholder": True, "note": note}


# The test's own rendering of the labels and the patterns


def _label(slug: str, serves: Serves) -> str:
    return "Contact" if (slug, serves) == ("visit", "on_site") else LABELS[slug]


def _place(intake: Intake) -> str:
    """The place, read from the intake: never the address of a business that only travels."""
    business = intake.business
    if isinstance(business.serves, KnownServes) and business.serves.value == "on_site":
        return business.service_areas[0]
    assert isinstance(business.address, Known)
    city: str = business.address.value.city
    return city


def _shortened(name: str, limit: int) -> str:
    if len(name) <= limit:
        return name
    for end in range(limit, 0, -1):
        if name[end] == " " and name[:end].strip():
            return name[:end].rstrip()
    end = limit
    while unicodedata.category(name[end])[0] == "M":
        end -= 1
    return name[:end]


def _seo(slug: str, label: str, name: str, trade: str, place: str) -> tuple[str, str]:
    """The title and description the approved patterns give."""
    if slug == "":
        titles = [f"{name} | {trade} in {place}", f"{name} | {trade}", name, _shortened(name, 60)]
        descriptions = [f"{name}, {trade} in {place}", f"{name}, {trade}", name]
    else:
        titles = [f"{label} | {name}", f"{label} | {_shortened(name, 60 - len(label) - 3)}"]
        descriptions = [
            f"{label}: {name}, {trade} in {place}",
            f"{label}: {name}, {trade}",
            f"{label}: {name}",
        ]
    return (
        next(title for title in titles if len(title) <= 60),
        next(text for text in descriptions if len(text) <= 160),
    )


# Walking a site file


def _leaves(value: object, path: str = "") -> Iterator[tuple[str, object]]:
    """Every value that holds no other, by path. A placeholder is one value, and so is `[]`."""
    if isinstance(value, Placeholder):
        yield path, value
    elif isinstance(value, BaseModel):
        for name in type(value).model_fields:
            yield from _leaves(getattr(value, name), f"{path}.{name}" if path else name)
    elif isinstance(value, list) and value:
        for index, item in enumerate(value):
            yield from _leaves(item, f"{path}[{index}]")
    else:
        yield path, value


def _note(text: str) -> Placeholder:
    return Placeholder(placeholder=True, note=text)


def _expected(intake: Intake, facts: IntakeFacts) -> dict[str, object]:
    """Every value the skeleton may hold, by path: nothing else is allowed in it.

    A fact is expected only where the facts have it, and an SEO string only as
    the whole pattern, so text that merely contains a fact is never accepted.
    """
    outline = site_outline(facts)
    business = facts.business
    expected: dict[str, object] = {
        "schema_version": 2,
        "theme.id": outline.themes[0],
        "theme.palette": outline.palettes[0],
        "theme.motion": "subtle",
        "primary_action": outline.primary_action,
        "media": [],
    }
    expected.update(_leaves(business, "business"))
    ids: dict[str, int] = {}
    for page_index, page in enumerate(outline.pages):
        at = f"pages[{page_index}]"
        label = _label(page.slug, business.serves)
        title, description = _seo(page.slug, label, business.name, business.trade, _place(intake))
        expected[f"{at}.slug"] = page.slug
        expected[f"{at}.nav_label"] = label
        expected[f"{at}.seo.title"] = title
        expected[f"{at}.seo.description"] = description
        for section_index, section in enumerate(page.sections):
            inside = f"{at}.sections[{section_index}]"
            count = ids[section.type] = ids.get(section.type, 0) + 1
            base = section.type.replace("_", "-")
            expected[f"{inside}.id"] = base if count == 1 else f"{base}-{count}"
            expected[f"{inside}.hidden"] = False
            expected[f"{inside}.type"] = section.type
            expected[f"{inside}.layout"] = section.layout
            for field, note in SECTION_NOTES[section.type].items():
                expected[f"{inside}.{field}"] = _note(note)
            if section.type == "services":
                for index, service in enumerate(facts.services):
                    expected[f"{inside}.items[{index}].name"] = service.name
            if section.type == "price_list":
                priced = [service for service in facts.services if service.price is not None]
                for index, service in enumerate(priced):
                    expected[f"{inside}.groups[0].items[{index}].name"] = service.name
                    expected[f"{inside}.groups[0].items[{index}].price"] = service.price
    return {path: value for path, value in expected.items() if value is not None}


def _held(site: SiteFile) -> dict[str, object]:
    return {path: value for path, value in _leaves(site) if value is not None}


def _types(site: SiteFile) -> list[str]:
    return [section.type for page in site.pages for section in page.sections]


# Every fixture intake


@pytest.mark.parametrize("slug", FIXTURES)
def test_a_fixture_skeleton_holds_only_facts_labels_patterns_and_placeholders(slug: str) -> None:
    intake = _fixture_intake(slug)
    facts = intake_facts(intake)

    site = site_skeleton(facts)

    assert _held(site) == _expected(intake, facts)


@pytest.mark.parametrize("slug", FIXTURES)
def test_a_fixture_skeleton_survives_a_round_trip_through_json(slug: str) -> None:
    site = site_skeleton(intake_facts(_fixture_intake(slug)))

    assert parse_site_file(json.loads(site.model_dump_json())) == site


@pytest.mark.parametrize("slug", FIXTURES)
def test_a_fixture_skeleton_can_not_be_published(slug: str) -> None:
    intake = _fixture_intake(slug)
    site = site_skeleton(intake_facts(intake))

    problems = publish_problems(site, intake)

    placeholders = [path for path, value in _leaves(site) if isinstance(value, Placeholder)]
    assert placeholders
    assert [
        problem.location for problem in problems if problem.code == "placeholder"
    ] == placeholders
    assert {problem.code for problem in problems} <= {"placeholder", "form.no_submission"}


PLUMBING = "Copperlark Plumbing, plumber in Tinwhistle Hollow"
SALON = "Fern & Fade Studio, hair salon in Brindlemere"


@pytest.mark.parametrize(
    ("slug", "expected"),
    [
        (
            "copperlark-plumbing",
            [
                ("", "Home", "Copperlark Plumbing | plumber in Tinwhistle Hollow", PLUMBING),
                (
                    "services",
                    "Services",
                    "Services | Copperlark Plumbing",
                    f"Services: {PLUMBING}",
                ),
                ("contact", "Contact", "Contact | Copperlark Plumbing", f"Contact: {PLUMBING}"),
            ],
        ),
        (
            "fern-and-fade-studio",
            [
                ("", "Home", "Fern & Fade Studio | hair salon in Brindlemere", SALON),
                ("visit", "Visit", "Visit | Fern & Fade Studio", f"Visit: {SALON}"),
            ],
        ),
    ],
)
def test_the_labels_and_search_fields_of_two_fixtures(
    slug: str, expected: list[tuple[str, str, str, str]]
) -> None:
    site = site_skeleton(intake_facts(_fixture_intake(slug)))

    assert [
        (page.slug, page.nav_label, page.seo.title, page.seo.description) for page in site.pages
    ] == expected


# Property tests: the shared seeded intakes


@pytest.mark.parametrize("seed", SEEDS)
def test_property_a_skeleton_holds_only_facts_labels_patterns_and_placeholders(seed: int) -> None:
    intake = mappable_intake(seed)
    facts = intake_facts(intake)

    site = site_skeleton(facts)

    assert _held(site) == _expected(intake, facts)
    assert parse_site_file(site.model_dump(mode="json")) == site


@pytest.mark.parametrize("seed", SEEDS)
def test_property_every_fact_is_copied_exactly(seed: int) -> None:
    facts = intake_facts(mappable_intake(seed))

    site = site_skeleton(facts)

    assert site.business == facts.business
    for page in site.pages:
        for section in page.sections:
            if isinstance(section, ServicesSection):
                assert [item.name for item in section.items] == [
                    service.name for service in facts.services
                ]
                assert all(item.description is None for item in section.items)
            if isinstance(section, PriceListSection):
                (group,) = section.groups
                assert [(item.name, item.price) for item in group.items] == [
                    (service.name, service.price)
                    for service in facts.services
                    if service.price is not None
                ]


@pytest.mark.parametrize("seed", SEEDS)
def test_property_no_placeholder_is_filled_in(seed: int) -> None:
    facts = intake_facts(mappable_intake(seed))

    site = site_skeleton(facts)

    held = _held(site)
    for page_index, page in enumerate(site.pages):
        for section_index, section in enumerate(page.sections):
            for field, note in SECTION_NOTES[section.type].items():
                path = f"pages[{page_index}].sections[{section_index}].{field}"
                assert held[path] == _note(note)
    for fact in facts.placeholders:
        if fact.path.startswith("business."):
            assert held[fact.path] == _note(fact.note)


@pytest.mark.parametrize("seed", SEEDS)
def test_property_publishing_is_refused_for_every_placeholder(seed: int) -> None:
    intake = mappable_intake(seed)
    site = site_skeleton(intake_facts(intake))

    problems = publish_problems(site, intake)

    placeholders = [
        (path, value.note) for path, value in _leaves(site) if isinstance(value, Placeholder)
    ]
    assert {"business.tagline", "business.about"} < {path for path, _ in placeholders}
    assert [(found.path, found.note) for found in find_placeholders(site)] == placeholders
    assert [problem.location for problem in problems if problem.code == "placeholder"] == [
        path for path, _ in placeholders
    ]
    assert not [problem for problem in problems if problem.code.startswith("intake.")]


TRAVELLING = [
    seed
    for seed in SEEDS
    if isinstance(serves := mappable_intake(seed).business.serves, KnownServes)
    and serves.value == "on_site"
]


@pytest.mark.parametrize("seed", TRAVELLING)
def test_property_a_business_that_only_travels_has_no_address_anywhere(seed: int) -> None:
    data = mappable_intake(seed).model_dump(mode="json")
    # A known address, each part of it easy to find, in place of the seed's own.
    parts = {part: f"HOME-{part}" for part in ("street", "city", "region", "postal_code")}
    data["business"]["address"] = known({**parts, "country": "US"})
    intake = Intake.model_validate(data)

    site = site_skeleton(intake_facts(intake))

    assert site.business.address is None
    assert "HOME-" not in site.model_dump_json()
    assert "location" not in _types(site)


@pytest.mark.parametrize("seed", SEEDS)
def test_property_booking_and_ordering_need_a_known_link(seed: int) -> None:
    intake = mappable_intake(seed)

    site = site_skeleton(intake_facts(intake))

    if not isinstance(intake.contact.booking_url, Known):
        assert "booking" not in _types(site)
        assert site.primary_action != "booking"
    if not isinstance(intake.contact.order_url, Known):
        assert site.primary_action != "order"


@pytest.mark.parametrize("seed", SEEDS)
def test_property_the_same_intake_always_gives_the_same_file(seed: int) -> None:
    facts = intake_facts(mappable_intake(seed))
    before = copy.deepcopy(facts)

    first = site_skeleton(facts)
    second = site_skeleton(facts)
    fresh = site_skeleton(intake_facts(mappable_intake(seed)))

    assert first.model_dump_json() == second.model_dump_json() == fresh.model_dump_json()
    assert facts == before


@pytest.mark.parametrize("seed", SEEDS)
def test_property_section_ids_are_unique_and_never_the_shells(seed: int) -> None:
    site = site_skeleton(intake_facts(mappable_intake(seed)))

    ids = [section.id for page in site.pages for section in page.sections]
    assert len(ids) == len(set(ids))
    assert "main" not in ids


def test_the_seeds_cover_what_the_property_tests_are_about() -> None:
    sites = [site_skeleton(intake_facts(mappable_intake(seed))) for seed in SEEDS]

    assert {kind for kind in KINDS if any(site.business.kind == kind for site in sites)} == set(
        KINDS
    )
    assert {type_ for site in sites for type_ in _types(site)} == set(SECTION_NOTES)
    assert len(TRAVELLING) > 100
    assert any(
        isinstance(value, Placeholder) and path.endswith(".price")
        for site in sites
        for path, value in _leaves(site)
    )


# Navigation labels


def test_every_page_of_every_profile_has_a_label_that_fits() -> None:
    slugs = {page.slug for profile in PROFILES.values() for page in profile.pages}

    assert dict(skeleton_module.NAV_LABELS) == LABELS
    assert slugs == set(LABELS)
    assert all(0 < len(label) <= 30 for label in LABELS.values())


@pytest.mark.parametrize("kind", KINDS)
@pytest.mark.parametrize("serves", SERVES)
def test_no_two_pages_of_a_site_share_a_label(kind: BusinessKind, serves: Serves) -> None:
    site = site_skeleton(intake_facts(_intake(kind, serves)))

    labels = [page.nav_label for page in site.pages]

    assert labels == [_label(page.slug, serves) for page in PROFILES[kind].pages]
    assert len(labels) == len(set(labels))


@pytest.mark.parametrize(
    ("serves", "label"), [("on_site", "Contact"), ("at_location", "Visit"), ("both", "Visit")]
)
def test_a_business_that_only_travels_has_no_page_called_visit(serves: Serves, label: str) -> None:
    site = site_skeleton(intake_facts(_intake("beauty", serves)))

    assert [page.nav_label for page in site.pages if page.slug == "visit"] == [label]


# Search fields


def _home_and_services(site: SiteFile) -> tuple[str, str, str, str]:
    home, services = site.pages[0], site.pages[1]
    assert (home.slug, services.slug) == ("", "services")
    return home.seo.title, home.seo.description, services.seo.title, services.seo.description


def _site_named(name: str, trade: str = "plumber", place: str = "Chatham") -> SiteFile:
    intake = _intake(
        serves="on_site",
        business__name=known(name),
        business__trade=known(trade),
        business__service_areas=[place],
    )
    return site_skeleton(intake_facts(intake))


LONG_NAME = "Marrowgate East Family Garden Care and Seasonal Hedge Trimming Company"
CUT_NAME = "Marrowgate East Family Garden Care and Seasonal"


@pytest.mark.parametrize(
    ("name", "trade", "place", "expected"),
    [
        pytest.param(
            "N" * 20,
            "t" * 20,
            "P" * 13,
            (
                f"{'N' * 20} | {'t' * 20} in {'P' * 13}",
                f"{'N' * 20}, {'t' * 20} in {'P' * 13}",
                f"Services | {'N' * 20}",
                f"Services: {'N' * 20}, {'t' * 20} in {'P' * 13}",
            ),
            id="exactly_60_characters_fits",
        ),
        pytest.param(
            "N" * 20,
            "t" * 20,
            "P" * 14,
            (
                f"{'N' * 20} | {'t' * 20}",
                f"{'N' * 20}, {'t' * 20} in {'P' * 14}",
                f"Services | {'N' * 20}",
                f"Services: {'N' * 20}, {'t' * 20} in {'P' * 14}",
            ),
            id="one_more_drops_the_place",
        ),
        pytest.param(
            "Fernbrook",
            "T" * 60,
            "P" * 80,
            (
                "Fernbrook",
                f"Fernbrook, {'T' * 60} in {'P' * 80}",
                "Services | Fernbrook",
                f"Services: Fernbrook, {'T' * 60}",
            ),
            id="the_longest_trade_and_place",
        ),
        pytest.param(
            LONG_NAME,
            "gardener",
            "Chatham",
            (
                f"{CUT_NAME} Hedge",
                f"{LONG_NAME}, gardener in Chatham",
                f"Services | {CUT_NAME}",
                f"Services: {LONG_NAME}, gardener in Chatham",
            ),
            id="a_name_cut_at_a_word",
        ),
        pytest.param(
            "N" * 100,
            "T" * 60,
            "Chatham",
            ("N" * 60, "N" * 100, f"Services | {'N' * 49}", f"Services: {'N' * 100}"),
            id="the_longest_name_with_no_space",
        ),
        pytest.param(
            "Ab " * 33 + "c",
            "T" * 58,
            "Chatham",
            (
                ("Ab " * 20).rstrip(),
                f"{'Ab ' * 33}c, {'T' * 58}",
                f"Services | {('Ab ' * 16).rstrip()}",
                f"Services: {'Ab ' * 33}c",
            ),
            id="the_longest_name_with_spaces",
        ),
        pytest.param(
            "Café Ñandú",
            "taquería",
            "Ñandú Flats",
            (
                "Café Ñandú | taquería in Ñandú Flats",
                "Café Ñandú, taquería in Ñandú Flats",
                "Services | Café Ñandú",
                "Services: Café Ñandú, taquería in Ñandú Flats",
            ),
            id="accents",
        ),
    ],
)
def test_the_first_pattern_that_fits_is_used(
    name: str, trade: str, place: str, expected: tuple[str, str, str, str]
) -> None:
    assert _home_and_services(_site_named(name, trade, place)) == expected


@pytest.mark.parametrize(
    "name",
    [LONG_NAME, "N" * 100, "Ab " * 33 + "c", "É" * 100, "Ñandú " * 16 + "Café", "e\u0301" * 50],
)
def test_a_cut_name_is_only_ever_the_start_of_the_name(name: str) -> None:
    title, _, services, _ = _home_and_services(_site_named(name))

    for shown in (title, services.removeprefix("Services | ")):
        assert name.startswith(shown)
        assert 0 < len(shown) <= 60
    assert len(services) <= 60


def test_a_cut_never_parts_a_letter_from_its_accent() -> None:
    # The 61st character is the accent on the 60th.
    name = "N" * 59 + "e\u0301" + "N" * 30

    title, *_ = _home_and_services(_site_named(name))

    assert title == "N" * 59


def test_a_name_that_starts_with_a_space_is_still_cut_to_some_text() -> None:
    title, *_ = _home_and_services(_site_named(" " + "N" * 99))

    assert title == " " + "N" * 59


def test_a_name_that_is_all_accents_is_still_cut_to_the_limit() -> None:
    title, *_ = _home_and_services(_site_named("\u0301" * 100))

    assert title == "\u0301" * 60


def test_the_name_and_trade_keep_their_own_capitals() -> None:
    title, *_ = _home_and_services(_site_named("fernbrook LTD", "HVAC & plumbing"))

    assert title == "fernbrook LTD | HVAC & plumbing in Chatham"


UNKNOWN_ADDRESS = _to_ask("ASK-ADDRESS")
UNKNOWN_AREA = _to_ask("ASK-AREA")


@pytest.mark.parametrize(
    ("serves", "business", "trade"),
    [
        pytest.param("both", {}, "fictional trade in Springfield", id="the_known_city"),
        pytest.param(
            "both",
            {"address": UNKNOWN_ADDRESS},
            "fictional trade in Chatham",
            id="an_unknown_address_gives_the_first_area",
        ),
        pytest.param(
            "on_site",
            {"service_areas": [UNKNOWN_AREA, "Lower Sorrel Bank", "Chatham"]},
            "fictional trade in Lower Sorrel Bank",
            id="an_unknown_first_area_gives_the_next",
        ),
        pytest.param(
            "both",
            {"address": UNKNOWN_ADDRESS, "service_areas": [UNKNOWN_AREA]},
            "fictional trade",
            id="nothing_known_gives_no_place",
        ),
        pytest.param(
            "at_location",
            {"address": UNKNOWN_ADDRESS, "service_areas": []},
            "fictional trade",
            id="an_unknown_address_and_no_areas_gives_no_place",
        ),
        pytest.param(
            "on_site",
            {"address": ADDRESS},
            "fictional trade in Chatham",
            id="a_travelling_business_never_uses_its_address",
        ),
    ],
)
def test_the_place_is_only_ever_a_known_one(
    serves: Serves, business: dict[str, object], trade: str
) -> None:
    site = site_skeleton(_facts_with(business, serves))

    for page in site.pages:
        name = "Fernbrook Example Co."
        start = f"{page.nav_label}: {name}" if page.slug else name
        assert page.seo.description == f"{start}, {trade}"
    assert site.pages[0].seo.title == f"Fernbrook Example Co. | {trade}"


@pytest.mark.parametrize("kind", KINDS)
def test_no_note_reaches_a_label_or_a_search_field(kind: BusinessKind) -> None:
    facts = _facts_with(
        {
            "kind": kind,
            "address": UNKNOWN_ADDRESS,
            "service_areas": [UNKNOWN_AREA],
            "phone": _to_ask("ASK-PHONE"),
        }
    )

    site = site_skeleton(facts)

    for page in site.pages:
        for text in (page.nav_label, page.seo.title, page.seo.description):
            assert isinstance(text, str)
            assert not re.search(r"ASK-|Write |placeholder|note", text)


@pytest.mark.parametrize("kind", KINDS)
@pytest.mark.parametrize("serves", SERVES)
def test_the_fixed_words_hold_no_filler(kind: BusinessKind, serves: Serves) -> None:
    site = site_skeleton(intake_facts(_intake(kind, serves)))

    assert find_filler(site) == []
    for note in skeleton_module.NOTES.values():
        assert not any(pattern.regex.search(note) for pattern in FILLER_PATTERNS)


# Ids


def test_ids_count_up_across_pages_and_not_within_each() -> None:
    site = site_skeleton(intake_facts(_fixture_intake("quillfeather-kitchen")))

    assert [[section.id for section in page.sections] for page in site.pages] == [
        ["hero", "highlights", "about", "location", "cta-band"],
        ["hero-2", "price-list"],
        ["location-2", "service-area-hours", "booking", "faq"],
    ]


def test_an_id_the_shell_uses_is_never_taken(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(skeleton_module, "SHELL_IDS", frozenset({"main", "hero", "hero-3"}))

    site = site_skeleton(intake_facts(_fixture_intake("quillfeather-kitchen")))

    ids = [section.id for page in site.pages for section in page.sections]
    assert [id_ for id_ in ids if id_.startswith("hero")] == ["hero-2", "hero-4"]


def test_the_shells_ids_are_the_ones_the_web_side_checks() -> None:
    # `web/packages/sections/src/shell-ids.test.ts` holds the shell to the same list.
    assert frozenset({"main"}) == skeleton_module.SHELL_IDS


# Looks


@pytest.mark.parametrize("kind", KINDS)
def test_the_first_palette_is_made_for_the_first_theme(kind: BusinessKind) -> None:
    profile = PROFILES[kind]

    site = site_skeleton(intake_facts(_intake(kind)))

    assert palette_allowed(profile.palettes[0], profile.themes[0])
    assert (site.theme.id, site.theme.palette) == (profile.themes[0], profile.palettes[0])
    assert site.theme.motion == "subtle"


# Refusals


def _assembled_with(change: Callable[[OutlinePage], OutlinePage]) -> SiteFile:
    """A skeleton of an outline made by hand: the real one, its last page changed."""
    facts = _facts_with({"name": "SECRET-NAME", "trade": "SECRET-TRADE"})
    outline = site_outline(facts)
    pages = (*outline.pages[:-1], change(outline.pages[-1]))
    return skeleton_module._assemble(facts, dataclasses.replace(outline, pages=pages))


@pytest.mark.parametrize("section_type", REFUSED)
def test_a_section_the_intake_has_no_facts_for_is_refused(section_type: SectionType) -> None:
    extra = OutlineSection(section_type, "grid")

    with pytest.raises(SkeletonError, match=f"'{section_type}' section") as refused:
        _assembled_with(lambda page: dataclasses.replace(page, sections=(*page.sections, extra)))

    assert "SECRET" not in str(refused.value)


def test_a_page_with_no_label_is_refused() -> None:
    with pytest.raises(SkeletonError, match="no navigation label for the page 'offers'") as refused:
        _assembled_with(lambda page: dataclasses.replace(page, slug="offers"))

    assert "SECRET" not in str(refused.value)


def test_every_section_type_is_either_built_or_refused() -> None:
    assert set(SECTION_NOTES) | set(REFUSED) == set(get_args(SectionType))
    assert not set(SECTION_NOTES) & set(REFUSED)
