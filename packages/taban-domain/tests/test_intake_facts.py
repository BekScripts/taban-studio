"""Intake facts: an intake mapped to the site file's facts, without AI.

The honesty rules are the test: a known value passes unchanged, an unknown one
becomes a placeholder and never a value, and nothing appears that the intake
didn't give.
"""

import copy
import json
import random
from collections.abc import Callable, Iterator
from pathlib import Path
from typing import Any, get_args

import pytest
from pydantic import BaseModel

from taban_domain import (
    BusinessKind,
    FactPlaceholder,
    Intake,
    IntakeFacts,
    IntakeGap,
    Known,
    KnownAddress,
    KnownServes,
    MissingFactsError,
    NotApplicable,
    OpeningHours,
    Placeholder,
    PostalAddress,
    Serves,
    SiteFile,
    Unknown,
    find_placeholders,
    intake_facts,
    parse_site_file,
)

pytestmark = pytest.mark.unit

INTAKES = Path(__file__).parent / "data" / "intakes"
SITES = Path(__file__).resolve().parents[3] / "fixtures" / "sites"
FIXTURES = sorted(path.stem for path in INTAKES.glob("*.json"))

TAGLINE_NOTE = "Generation writes this: one line under the name, from the intake."
ABOUT_NOTE = "Generation writes this: a paragraph about the business, from the intake."
NOTES = {
    "contact.phone": "Ask the client for the public phone number",
    "contact.lead_email": "Ask the client for the email address where leads go",
    "contact.booking_url": "Ask the client for the online booking link",
    "contact.order_url": "Ask the client for the online ordering link",
    "hours": "Ask the client for the opening hours",
}
"""Every placeholder note, written out here rather than derived from the code."""


def _price_note(name: str) -> str:
    return f"Ask the client for the price of {name}"


def known(value: object) -> dict[str, object]:
    return {"state": "known", "value": value}


NA: dict[str, object] = {"state": "not_applicable"}
UNKNOWN: dict[str, object] = {"state": "unknown"}

ADDRESS = {
    "street": "12 Example Lane",
    "city": "Springfield",
    "region": "Example State",
    "postal_code": "00000",
}

BASE: dict[str, Any] = {
    "business": {
        "name": known("Fernbrook Gutters"),
        "trade": known("gutter cleaner"),
        "kind": known("home_services"),
        "serves": known("both"),
        "address": known(ADDRESS),
        "service_areas": ["Springfield", "Chatham"],
    },
    "contact": {
        "phone": known("+15555550123"),
        "lead_email": known("leads@fernbrook.example"),
        "booking_url": known("https://booking.example/fernbrook"),
        "order_url": NA,
    },
    "services": [
        {"name": "Gutter cleaning", "description": "Cleared by hand.", "price": known("from $90")}
    ],
    "hours": known(
        {"periods": [{"day": "mon", "opens": "08:00", "closes": "17:00"}], "note": "Call first."}
    ),
    "presence": {
        "website": known("http://fernbrook.example"),
        "facebook": known("https://social.example/fernbrook"),
        "google_business_profile": NA,
        "instagram": NA,
    },
    "package": known("site_booking"),
}
"""A complete intake: every fact known or not applicable."""


def _with(**changes: object) -> Intake:
    """The base intake, with fields replaced: `contact__phone=UNKNOWN`."""
    data = copy.deepcopy(BASE)
    for path, value in changes.items():
        *parents, last = path.split("__")
        target = data
        for part in parents:
            target = target[part]
        target[last] = value
    return Intake.model_validate(data)


def _fixture_intake(slug: str) -> Intake:
    return Intake.model_validate_json((INTAKES / f"{slug}.json").read_text())


def _fixture_site(slug: str) -> SiteFile:
    return parse_site_file(json.loads((SITES / slug / "site.json").read_text()))


def _site_around(facts: IntakeFacts) -> SiteFile:
    """A whole site file around the facts, with fixed sections. A test helper only."""
    sections: list[dict[str, Any]] = [
        {"id": "hero", "type": "hero", "layout": "centered", "heading": "Welcome"}
    ]
    if facts.services:
        items = [
            service.model_dump(mode="json", exclude={"price"}, exclude_none=True)
            for service in facts.services
        ]
        sections.append(
            {"id": "services", "type": "services", "layout": "grid", "heading": "Services"}
            | {"items": items}
        )
    priced = [service for service in facts.services if service.price is not None]
    if priced:
        prices = [service.model_dump(mode="json", exclude_none=True) for service in priced]
        sections.append(
            {"id": "prices", "type": "price_list", "layout": "columns"}
            | {"groups": [{"name": "Prices", "items": prices}]}
        )
    return parse_site_file(
        {
            "schema_version": 2,
            "business": facts.business.model_dump(mode="json", exclude_none=True),
            "theme": {"id": "clean"},
            "primary_action": "call",
            "pages": [
                {
                    "slug": "",
                    "nav_label": "Home",
                    "seo": {"title": "Home", "description": "A fictional business."},
                    "sections": sections,
                }
            ],
        }
    )


def _site_items(site: SiteFile) -> list[dict[str, Any]]:
    """The fixture site's priced items, or else its last services section's items."""
    sections = [section for page in site.pages for section in page.sections]
    priced = [
        {"name": item.name, "description": item.description, "price": item.price}
        for section in sections
        if section.type == "price_list"
        for group in section.groups
        for item in group.items
    ]
    if priced:
        return priced
    services = [section for section in sections if section.type == "services"][-1]
    return [
        {"name": item.name, "description": item.description, "price": None}
        for item in services.items
    ]


# The fixture intakes


def test_there_is_a_fixture_intake_for_every_fixture_site() -> None:
    sites = sorted(path.name for path in SITES.iterdir() if path.is_dir())

    assert sites == FIXTURES


@pytest.mark.parametrize("slug", FIXTURES)
def test_a_fixture_intake_gives_its_sites_business_facts(slug: str) -> None:
    site = _fixture_site(slug)

    facts = intake_facts(_fixture_intake(slug))

    written = {"tagline", "about"}
    assert facts.business.model_dump(exclude=written) == site.business.model_dump(exclude=written)


@pytest.mark.parametrize("slug", FIXTURES)
def test_a_fixture_intake_leaves_only_the_written_text_to_fill(slug: str) -> None:
    facts = intake_facts(_fixture_intake(slug))

    assert facts.placeholders == [
        FactPlaceholder("business.tagline", None, TAGLINE_NOTE),
        FactPlaceholder("business.about", None, ABOUT_NOTE),
    ]
    assert facts.left_out == []


@pytest.mark.parametrize("slug", FIXTURES)
def test_a_fixture_intake_gives_its_sites_services(slug: str) -> None:
    facts = intake_facts(_fixture_intake(slug))

    assert [service.model_dump() for service in facts.services] == _site_items(_fixture_site(slug))


@pytest.mark.parametrize("slug", FIXTURES)
def test_a_site_around_a_fixture_intakes_facts_is_valid(slug: str) -> None:
    facts = intake_facts(_fixture_intake(slug))

    site = _site_around(facts)

    assert [found.path for found in find_placeholders(site)] == [
        "business.tagline",
        "business.about",
    ]


def test_a_fixture_business_that_only_travels_drops_its_known_address() -> None:
    intake = _fixture_intake("copperlark-plumbing")

    facts = intake_facts(intake)

    assert isinstance(intake.business.address, KnownAddress)
    assert facts.business.address is None


# Field by field


@pytest.mark.parametrize(
    ("path", "intake_field", "value"),
    [
        ("phone", "contact.phone", "+15555550199"),
        ("lead_email", "contact.lead_email", "quotes@example.com"),
        ("booking_url", "contact.booking_url", "https://booking.example/x"),
        ("order_url", "contact.order_url", "https://order.example/x"),
    ],
)
def test_a_known_contact_fact_is_copied_unchanged(path: str, intake_field: str, value: str) -> None:
    intake = _with(**{intake_field.replace(".", "__"): known(value)})

    facts = intake_facts(intake)

    assert getattr(facts.business, path) == value


@pytest.mark.parametrize(
    ("path", "intake_field"),
    [
        ("phone", "contact.phone"),
        ("lead_email", "contact.lead_email"),
        ("booking_url", "contact.booking_url"),
        ("order_url", "contact.order_url"),
        ("hours", "hours"),
    ],
)
def test_an_unknown_fillable_fact_becomes_a_placeholder_saying_what_to_ask(
    path: str, intake_field: str
) -> None:
    intake = _with(**{intake_field.replace(".", "__"): UNKNOWN})

    facts = intake_facts(intake)

    note = NOTES[intake_field]
    assert getattr(facts.business, path) == Placeholder(placeholder=True, note=note)
    assert FactPlaceholder(f"business.{path}", intake_field, note) in facts.placeholders


@pytest.mark.parametrize("path", ["booking_url", "order_url"])
def test_a_link_the_business_lacks_is_left_out(path: str) -> None:
    facts = intake_facts(_with(**{f"contact__{path}": NA}))

    assert getattr(facts.business, path) is None
    assert all(found.path != f"business.{path}" for found in facts.placeholders)


def test_known_hours_are_copied_with_their_note() -> None:
    periods = [
        {"day": "fri", "opens": "22:00", "closes": "02:00"},
        {"day": "mon", "opens": "08:00", "closes": "12:00"},
        {"day": "mon", "opens": "13:00", "closes": "17:00"},
    ]

    facts = intake_facts(_with(hours=known({"periods": periods, "note": "Late on Fridays."})))

    assert facts.business.hours == OpeningHours.model_validate(
        {"periods": periods, "note": "Late on Fridays."}
    )


def test_known_hours_without_a_note_have_no_note() -> None:
    hours = {"periods": [{"day": "tue", "opens": "09:00", "closes": "17:00"}]}

    facts = intake_facts(_with(hours=known(hours)))

    assert isinstance(facts.business.hours, OpeningHours)
    assert facts.business.hours.note is None


@pytest.mark.parametrize("serves", ["at_location", "both"])
def test_a_known_address_is_copied_when_customers_come_to_the_business(serves: str) -> None:
    facts = intake_facts(_with(business__serves=known(serves)))

    assert facts.business.address == PostalAddress.model_validate(ADDRESS)


@pytest.mark.parametrize("address", [known(ADDRESS), UNKNOWN, NA])
def test_a_business_that_only_travels_never_carries_an_address(address: object) -> None:
    facts = intake_facts(_with(business__serves=known("on_site"), business__address=address))

    assert facts.business.address is None
    assert all(found.path != "business.address" for found in facts.placeholders)
    assert all(gap.field != "business.address" for gap in facts.left_out)


def test_service_areas_are_copied_in_order() -> None:
    areas = ["Chatham", "Springfield", "Chatham", "Café Ñandú"]

    facts = intake_facts(_with(business__service_areas=areas))

    assert facts.business.service_areas == areas


def test_no_service_areas_is_an_empty_list_when_customers_come_to_the_business() -> None:
    facts = intake_facts(_with(business__serves=known("at_location"), business__service_areas=[]))

    assert facts.business.service_areas == []


@pytest.mark.parametrize("name", ["facebook", "instagram", "google_business_profile"])
def test_a_known_social_link_is_copied(name: str) -> None:
    facts = intake_facts(_with(**{f"presence__{name}": known("https://social.example/x")}))

    assert getattr(facts.business.social, name) == "https://social.example/x"


@pytest.mark.parametrize("name", ["facebook", "instagram", "google_business_profile"])
def test_an_unknown_social_link_is_left_out_and_listed(name: str) -> None:
    facts = intake_facts(_with(**{f"presence__{name}": UNKNOWN}))

    assert getattr(facts.business.social, name) is None
    assert [gap.field for gap in facts.left_out] == [f"presence.{name}"]


@pytest.mark.parametrize("name", ["facebook", "instagram", "google_business_profile"])
def test_a_social_link_the_business_lacks_is_left_out_unlisted(name: str) -> None:
    facts = intake_facts(_with(**{f"presence__{name}": NA}))

    assert getattr(facts.business.social, name) is None
    assert facts.left_out == []


def test_the_tagline_and_about_are_always_placeholders_for_generation() -> None:
    facts = intake_facts(_with())

    assert facts.business.tagline == Placeholder(placeholder=True, note=TAGLINE_NOTE)
    assert facts.business.about == Placeholder(placeholder=True, note=ABOUT_NOTE)


def test_maps_and_yelp_links_are_never_set_even_from_other_links() -> None:
    yelp = [{"label": "Yelp", "url": "https://www.yelp.com/biz/fernbrook"}]

    facts = intake_facts(_with(presence__other_links=yelp))

    assert facts.business.maps_url is None
    assert facts.business.social.yelp is None


@pytest.mark.parametrize(
    ("price", "expected"),
    [
        (known("Market price"), "Market price"),
        (UNKNOWN, Placeholder(placeholder=True, note=_price_note("Gutter cleaning"))),
        (NA, None),
    ],
)
def test_a_services_price_follows_its_state(price: object, expected: object) -> None:
    service = {"name": "Gutter cleaning", "price": price}

    facts = intake_facts(_with(services=[service]))

    assert facts.services[0].price == expected
    assert facts.services[0].description is None


def test_an_unknown_price_is_listed_with_its_service() -> None:
    services = [
        {"name": "Gutter cleaning", "price": known("$90")},
        {"name": "Downpipe repair", "price": UNKNOWN},
    ]

    facts = intake_facts(_with(services=services))

    assert facts.placeholders[-1] == FactPlaceholder(
        "services[1].price", "services.1.price", _price_note("Downpipe repair")
    )


def test_no_services_map_to_no_services() -> None:
    facts = intake_facts(_with(services=[]))

    assert facts.services == []


def test_a_draft_maps_with_every_gap_a_placeholder() -> None:
    intake = Intake.model_validate(
        {
            "business": {
                "name": known("Fernbrook Gutters"),
                "trade": known("gutter cleaner"),
                "kind": known("home_services"),
                "serves": known("on_site"),
                "service_areas": ["Springfield"],
            }
        }
    )

    facts = intake_facts(intake)

    assert [(found.path, found.field) for found in facts.placeholders] == [
        ("business.tagline", None),
        ("business.about", None),
        ("business.phone", "contact.phone"),
        ("business.lead_email", "contact.lead_email"),
        ("business.hours", "hours"),
        ("business.booking_url", "contact.booking_url"),
        ("business.order_url", "contact.order_url"),
    ]
    assert [gap.field for gap in facts.left_out] == [
        "presence.facebook",
        "presence.instagram",
        "presence.google_business_profile",
    ]


# Refusals

AT_LOCATION = {"business__serves": known("at_location")}
ON_SITE = {"business__serves": known("on_site")}
BOTH = {"business__serves": known("both")}


@pytest.mark.parametrize(
    ("changes", "fields"),
    [
        ({"business__name": UNKNOWN}, ["business.name"]),
        ({"business__trade": UNKNOWN}, ["business.trade"]),
        ({"business__kind": UNKNOWN}, ["business.kind"]),
        ({"business__serves": UNKNOWN}, ["business.serves"]),
        (AT_LOCATION | {"business__address": UNKNOWN}, ["business.address"]),
        (AT_LOCATION | {"business__address": NA}, ["business.address"]),
        (BOTH | {"business__address": NA}, ["business.address"]),
        (ON_SITE | {"business__service_areas": []}, ["business.service_areas"]),
        (BOTH | {"business__service_areas": []}, ["business.service_areas"]),
        (
            BOTH | {"business__address": UNKNOWN, "business__service_areas": []},
            ["business.address", "business.service_areas"],
        ),
    ],
)
def test_refuses_an_intake_missing_a_fact_that_cant_be_a_placeholder(
    changes: dict[str, object], fields: list[str]
) -> None:
    intake = _with(**changes)

    with pytest.raises(MissingFactsError, match="The intake can't make a site file yet") as error:
        intake_facts(intake)

    assert [gap.field for gap in error.value.missing] == fields


def test_a_refusal_lists_every_gap_with_its_label() -> None:
    with pytest.raises(MissingFactsError, match=r"- business\.name: The business's name") as error:
        intake_facts(Intake())

    assert error.value.missing == (
        IntakeGap("business.name", "The business's name"),
        IntakeGap("business.trade", "What they do, in a word or two"),
        IntakeGap("business.kind", "What kind of business it is"),
        IntakeGap(
            "business.serves", "Whether customers come to them, they go to customers, or both"
        ),
    )


@pytest.mark.parametrize(
    "changes",
    [
        {"contact__phone": UNKNOWN, "contact__lead_email": UNKNOWN, "hours": UNKNOWN},
        {"services": [], "package": UNKNOWN},
        {"package": known("site_booking"), "contact__booking_url": UNKNOWN},
    ],
)
def test_maps_an_incomplete_intake_whose_gaps_can_be_placeholders(
    changes: dict[str, object],
) -> None:
    facts = intake_facts(_with(**changes))

    assert facts.business.name == "Fernbrook Gutters"


# Property tests: many generated intakes, each from a fixed seed


SEEDS = range(500)
MARKER = "MATERIAL-NEVER-COPIED"
"""Put in every piece of material, so a copy of any of it is easy to find."""

KINDS: list[BusinessKind] = list(get_args(BusinessKind))
SERVES: list[Serves] = list(get_args(Serves))
NAMES = ["Fictional Falls Plumbing Co.", "Café Ñandú", "TBD", "Q", "N" * 100, "Ann's & Co"]
TRADES = ["plumber", "nail salon", "lawn care", "x", "T" * 60, "taquería"]
PLACES = ["Springfield", "Chatham", "Lower Sorrel Bank", "Ñandú Flats", "P" * 80, "Q"]
SERVICE_NAMES = ["Gutter cleaning", "Gutter cleaning", "Haircut", "S" * 120, "Ice cream"]
PRICES = ["$14", "from $45", "Market price", "9" * 24, "0"]
DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
TIMES = ["00:00", "07:30", "12:00", "17:45", "22:00", "23:59"]


def _state(rng: random.Random, value: object, *, na: bool = False) -> dict[str, object]:
    roll = rng.random()
    if roll < 0.5:
        return known(value)
    if na and roll < 0.75:
        return NA
    return UNKNOWN


def _random_intake(rng: random.Random, *, mappable: bool) -> Intake:
    """An intake with each fact in a random state. `mappable` keeps the refused facts given."""
    serves = rng.choice(SERVES)
    address = {
        "street": rng.choice(PLACES),
        "city": rng.choice(PLACES),
        "region": "Example State",
        "postal_code": rng.choice(["00000", "62701-1234"]),
        "country": rng.choice(["US", "CA"]),
    }
    areas = rng.choices(PLACES, k=rng.choice([0, 0, 1, 3, 30]))
    if mappable and serves != "on_site":
        address_fact = known(address)
    else:
        address_fact = _state(rng, address, na=True)
    if mappable and serves != "at_location" and not areas:
        areas = [rng.choice(PLACES)]
    required = {
        "name": known(rng.choice(NAMES)),
        "trade": known(rng.choice(TRADES)),
        "kind": known(rng.choice(KINDS)),
        "serves": known(serves),
    }
    if not mappable:
        required = {key: fact if rng.random() < 0.8 else UNKNOWN for key, fact in required.items()}
    periods = [
        {"day": rng.choice(DAYS), "opens": rng.choice(TIMES), "closes": rng.choice(TIMES)}
        for _ in range(rng.randint(1, 14))
    ]
    hours: dict[str, object] = {"periods": periods}
    if rng.random() < 0.5:
        hours["note"] = rng.choice(["Call first.", "N" * 200, "24/7 call-outs"])
    services = []
    for _ in range(rng.choice([0, 1, 2, 5, 40])):
        service = {
            "name": rng.choice(SERVICE_NAMES),
            "price": _state(rng, rng.choice(PRICES), na=True),
        }
        if rng.random() < 0.5:
            service["description"] = rng.choice(["Done by hand.", "D" * 300])
        services.append(service)
    return Intake.model_validate(
        {
            "business": {**required, "address": address_fact, "service_areas": areas},
            "contact": {
                "phone": _state(rng, f"+1555555{rng.randint(1000, 9999)}"),
                "lead_email": _state(rng, f"leads{rng.randint(1, 99)}@example.com"),
                "booking_url": _state(rng, "https://booking.example/b", na=True),
                "order_url": _state(rng, "https://order.example/o", na=True),
            },
            "services": services,
            "hours": _state(rng, hours),
            "presence": {
                "website": _state(
                    rng, f"{rng.choice(['http', 'https'])}://{MARKER}.example", na=True
                ),
                "facebook": _state(rng, "https://social.example/f", na=True),
                "google_business_profile": _state(rng, "https://maps.example/g", na=True),
                "instagram": _state(rng, "https://social.example/i", na=True),
                "other_links": [
                    {"label": "Yelp", "url": f"https://yelp.example/{MARKER}/{index}"}
                    for index in range(rng.choice([0, 1, 10]))
                ],
            },
            "package": _state(rng, rng.choice(["launch_page", "business_site", "site_booking"])),
            "notes": rng.choice([None, f"{MARKER}: the owner prefers texts."]),
        }
    )


def _rng(seed: int) -> random.Random:
    return random.Random(seed)  # noqa: S311  # reproducible test data, not a secret


def _mappable(seed: int) -> Intake:
    return _random_intake(_rng(seed), mappable=True)


def _value(fact: object) -> object:
    """A known fact's value; fails the test if the fact isn't known."""
    assert isinstance(fact, Known), fact
    return fact.value


def _dump(value: object) -> object:
    return value.model_dump() if isinstance(value, BaseModel) else value


FILLABLE: list[tuple[str, str, Callable[[Intake], object]]] = [
    ("contact.phone", "phone", lambda intake: intake.contact.phone),
    ("contact.lead_email", "lead_email", lambda intake: intake.contact.lead_email),
    ("contact.booking_url", "booking_url", lambda intake: intake.contact.booking_url),
    ("contact.order_url", "order_url", lambda intake: intake.contact.order_url),
    ("hours", "hours", lambda intake: intake.hours),
]
"""Each intake fact whose site file field takes a placeholder, and that field."""

SOCIAL = ["facebook", "instagram", "google_business_profile"]


def _strings(value: object) -> Iterator[str]:
    """Every string in a model, except inside placeholders."""
    if isinstance(value, Placeholder):
        return
    if isinstance(value, BaseModel):
        for name in type(value).model_fields:
            yield from _strings(getattr(value, name))
    elif isinstance(value, list | tuple):
        for item in value:
            yield from _strings(item)
    elif isinstance(value, str):
        yield value


def _expected_refusal(intake: Intake) -> list[str]:
    """The refused gaps, worked out here from the rules, not from `intake_gaps`."""
    business = intake.business
    fields = [
        f"business.{name}"
        for name in ("name", "trade", "kind", "serves")
        if isinstance(getattr(business, name), Unknown)
    ]
    serves = business.serves.value if isinstance(business.serves, KnownServes) else None
    if serves in ("at_location", "both") and not isinstance(business.address, KnownAddress):
        fields.append("business.address")
    if serves in ("on_site", "both") and not business.service_areas:
        fields.append("business.service_areas")
    return fields


@pytest.mark.parametrize("seed", SEEDS)
def test_property_refuses_exactly_when_a_required_fact_is_missing(seed: int) -> None:
    intake = _random_intake(_rng(seed), mappable=False)
    expected = _expected_refusal(intake)

    if expected:
        with pytest.raises(MissingFactsError, match="can't make a site file") as error:
            intake_facts(intake)
        assert [gap.field for gap in error.value.missing] == expected
    else:
        assert intake_facts(intake).business.name == _value(intake.business.name)


@pytest.mark.parametrize("seed", SEEDS)
def test_property_known_values_pass_unchanged(seed: int) -> None:
    intake = _mappable(seed)

    facts = intake_facts(intake)

    business, given = facts.business, intake.business
    for name in ("name", "trade", "kind", "serves"):
        assert getattr(business, name) == getattr(given, name).value
    assert business.service_areas == given.service_areas
    if _value(given.serves) == "on_site":
        assert business.address is None
    else:
        assert business.address == _value(given.address)
    for field, path, fact in FILLABLE:
        given_fact = fact(intake)
        if isinstance(given_fact, Known):
            assert _dump(getattr(business, path)) == _dump(given_fact.value), field
    for name in SOCIAL:
        given_link = getattr(intake.presence, name)
        if given_link.state == "known":
            assert getattr(business.social, name) == given_link.value
    for service, given_service in zip(facts.services, intake.services, strict=True):
        assert service.name == given_service.name
        assert service.description == given_service.description
        if isinstance(given_service.price, Known):
            assert service.price == given_service.price.value


@pytest.mark.parametrize("seed", SEEDS)
def test_property_unknowns_become_placeholders_never_values(seed: int) -> None:
    intake = _mappable(seed)

    facts = intake_facts(intake)

    for field, path, fact in FILLABLE:
        if isinstance(fact(intake), Unknown):
            note = NOTES[field]
            assert getattr(facts.business, path) == Placeholder(placeholder=True, note=note)
            assert FactPlaceholder(f"business.{path}", field, note) in facts.placeholders
    for name in SOCIAL:
        if isinstance(getattr(intake.presence, name), Unknown):
            assert getattr(facts.business.social, name) is None
            assert f"presence.{name}" in [gap.field for gap in facts.left_out]
    for index, given in enumerate(intake.services):
        if isinstance(given.price, Unknown):
            note = _price_note(given.name)
            assert facts.services[index].price == Placeholder(placeholder=True, note=note)
            assert (
                FactPlaceholder(f"services[{index}].price", f"services.{index}.price", note)
                in facts.placeholders
            )


@pytest.mark.parametrize("seed", SEEDS)
def test_property_not_applicable_is_left_out(seed: int) -> None:
    intake = _mappable(seed)

    facts = intake_facts(intake)

    for _, path, fact in FILLABLE:
        if isinstance(fact(intake), NotApplicable):
            assert getattr(facts.business, path) is None
    for name in SOCIAL:
        if isinstance(getattr(intake.presence, name), NotApplicable):
            assert getattr(facts.business.social, name) is None
    for service, given in zip(facts.services, intake.services, strict=True):
        if isinstance(given.price, NotApplicable):
            assert service.price is None


@pytest.mark.parametrize("seed", SEEDS)
def test_property_nothing_is_invented(seed: int) -> None:
    intake = _mappable(seed)
    given = {
        *_strings(intake.business),
        *_strings(intake.contact),
        *_strings(intake.services),
        *_strings(intake.hours),
        *(string for name in SOCIAL for string in _strings(getattr(intake.presence, name))),
    }
    allowed_notes = {TAGLINE_NOTE, ABOUT_NOTE, *NOTES.values()} | {
        _price_note(service.name) for service in intake.services
    }

    facts = intake_facts(intake)

    assert set(_strings(facts.business)) | set(_strings(facts.services)) <= given
    assert {found.note for found in facts.placeholders} <= allowed_notes
    assert facts.business.maps_url is None
    assert facts.business.social.yelp is None
    dumped = json.dumps(
        [facts.business.model_dump(), [service.model_dump() for service in facts.services]]
    )
    assert MARKER not in dumped


@pytest.mark.parametrize("seed", SEEDS)
def test_property_material_and_package_change_nothing(seed: int) -> None:
    intake = _mappable(seed)
    before = intake.model_copy(deep=True)
    changed = intake.model_copy(
        update={
            "presence": intake.presence.model_copy(
                update={"website": NotApplicable(), "other_links": []}
            ),
            "notes": None,
            "package": Unknown(),
        }
    )

    facts = intake_facts(intake)

    assert intake == before
    assert intake_facts(intake) == facts
    assert intake_facts(changed) == facts


@pytest.mark.parametrize("seed", SEEDS)
def test_property_the_facts_pass_the_site_files_own_validation(seed: int) -> None:
    intake = _mappable(seed)
    facts = intake_facts(intake)

    site = _site_around(facts)

    found = find_placeholders(site)
    in_business = [place.path for place in found if place.path.startswith("business.")]
    listed = [place.path for place in facts.placeholders if place.path.startswith("business.")]
    assert in_business == listed
    prices = [place for place in found if place.path.endswith(".price")]
    assert len(prices) == sum(isinstance(service.price, Unknown) for service in intake.services)
