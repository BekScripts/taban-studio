"""The site outline: pages and sections from an intake's facts, never more.

The honesty rules are the test. No address for a business that only travels,
no booking without a known booking link, no reviews, team or media the intake
doesn't hold, no price list without a price, and no image-led layout without a
photo. And nothing the facts support is left out.
"""

import copy
import dataclasses
import json
from pathlib import Path
from typing import Any, get_args

import pytest
from intake_samples import NA, SEEDS, UNKNOWN, known, mappable_intake

import taban_domain.profiles.outline as outline_module
from taban_domain import (
    ACTION_NEEDS,
    ACTION_SECTIONS,
    IMAGE_LED,
    PROFILES,
    SECTION_NEEDS,
    Business,
    BusinessKind,
    Intake,
    IntakeFacts,
    Known,
    KnownAddress,
    KnownServes,
    LeftOut,
    Needs,
    OutlineFact,
    PageSlot,
    PostalAddress,
    Profile,
    SectionSlot,
    Serves,
    SiteOutline,
    intake_facts,
    parse_site_file,
    site_outline,
)

pytestmark = pytest.mark.unit

KINDS: list[BusinessKind] = list(get_args(BusinessKind))
SERVES: list[Serves] = list(get_args(Serves))
INTAKES = Path(__file__).parent / "data" / "intakes"
SITES = Path(__file__).resolve().parents[3] / "fixtures" / "sites"
FIXTURES = sorted(path.stem for path in INTAKES.glob("*.json"))
NEVER_TODAY = {"reviews", "team", "gallery", "video", "before_after"}
"""Sections whose facts the intake can't hold yet."""

ADDRESS = {
    "street": "12 Example Lane",
    "city": "Springfield",
    "region": "Example State",
    "postal_code": "00000",
}


def _intake(kind: BusinessKind, serves: Serves, **changes: object) -> Intake:
    """An intake with every fact known, then fields replaced: `contact__phone=UNKNOWN`."""
    data: dict[str, Any] = {
        "business": {
            "name": known("Fernbrook Example Co."),
            "trade": known("fictional trade"),
            "kind": known(kind),
            "serves": known(serves),
            "address": known(ADDRESS),
            "service_areas": ["Springfield", "Chatham"],
        },
        "contact": {
            "phone": known("+15555550123"),
            "lead_email": known("leads@fernbrook.example"),
            "booking_url": known("https://booking.example/fernbrook"),
            "order_url": known("https://order.example/fernbrook"),
        },
        "services": [
            {"name": "First service", "price": known("from $90")},
            {"name": "Second service", "price": NA},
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


def _outline(intake: Intake) -> SiteOutline:
    return site_outline(intake_facts(intake))


def _types(outline: SiteOutline) -> list[str]:
    return [section.type for page in outline.pages for section in page.sections]


EVERY_KIND_AND_SERVES = [(kind, serves) for kind in KINDS for serves in SERVES]


# Rules for every kind and every way of serving customers


@pytest.mark.parametrize("kind", KINDS)
def test_a_business_that_only_travels_gets_no_address_bearing_section(
    kind: BusinessKind,
) -> None:
    intake = _intake(kind, "on_site")

    outline = _outline(intake)

    assert "location" not in _types(outline)
    reasons = [entry.reason for entry in outline.left_out if entry.section == "location"]
    assert all("only travels" in reason for reason in reasons)


@pytest.mark.parametrize("kind", KINDS)
@pytest.mark.parametrize("serves", ["at_location", "both"])
def test_a_business_customers_visit_gets_its_location_section(
    kind: BusinessKind, serves: Serves
) -> None:
    profile_types = {slot.type for page in PROFILES[kind].pages for slot in page.sections}

    outline = _outline(_intake(kind, serves))

    assert ("location" in _types(outline)) == ("location" in profile_types)


@pytest.mark.parametrize(("kind", "serves"), EVERY_KIND_AND_SERVES)
@pytest.mark.parametrize("booking", [NA, UNKNOWN], ids=["not_applicable", "unknown"])
def test_booking_not_known_gives_no_booking_section_or_action(
    kind: BusinessKind, serves: Serves, booking: dict[str, object]
) -> None:
    intake = _intake(kind, serves, contact__booking_url=booking)

    outline = _outline(intake)

    assert "booking" not in _types(outline)
    assert outline.primary_action != "booking"


@pytest.mark.parametrize(("kind", "serves"), EVERY_KIND_AND_SERVES)
def test_there_is_never_a_reviews_team_or_media_section(kind: BusinessKind, serves: Serves) -> None:
    outline = _outline(_intake(kind, serves))

    assert not NEVER_TODAY & set(_types(outline))


@pytest.mark.parametrize("kind", KINDS)
def test_reviews_are_left_out_with_the_reason(kind: BusinessKind) -> None:
    has_reviews = any(
        slot.type == "reviews" for page in PROFILES[kind].pages for slot in page.sections
    )

    outline = _outline(_intake(kind, "both"))

    reviews = [entry for entry in outline.left_out if entry.section == "reviews"]
    assert bool(reviews) == has_reviews
    for entry in reviews:
        assert entry.missing == ("reviews",)
        assert "needs real ones" in entry.reason


@pytest.mark.parametrize(("kind", "serves"), EVERY_KIND_AND_SERVES)
@pytest.mark.parametrize("price", [NA, UNKNOWN], ids=["not_applicable", "unknown"])
def test_there_is_no_price_list_without_a_known_price(
    kind: BusinessKind, serves: Serves, price: dict[str, object]
) -> None:
    services = [{"name": "First service", "price": price}]

    outline = _outline(_intake(kind, serves, services=services))

    assert "price_list" not in _types(outline)


@pytest.mark.parametrize(("kind", "serves"), EVERY_KIND_AND_SERVES)
def test_no_layout_needs_a_photo_the_intake_does_not_hold(
    kind: BusinessKind, serves: Serves
) -> None:
    outline = _outline(_intake(kind, serves))

    for page in outline.pages:
        for section in page.sections:
            assert section.layout not in IMAGE_LED.get(section.type, frozenset()), section


@pytest.mark.parametrize("kind", KINDS)
def test_unknown_phone_and_lead_email_fall_back_to_a_call_waiting_for_the_phone(
    kind: BusinessKind,
) -> None:
    intake = _intake(
        kind,
        "both",
        contact={
            "phone": UNKNOWN,
            "lead_email": UNKNOWN,
            "booking_url": NA,
            "order_url": NA,
        },
    )

    outline = _outline(intake)

    assert outline.primary_action == "call"
    assert outline.action_waits_for == "phone"
    assert not {"quote_form", "booking"} & set(_types(outline))


@pytest.mark.parametrize(("kind", "serves"), EVERY_KIND_AND_SERVES)
def test_with_every_fact_known_the_first_preferred_action_is_chosen(
    kind: BusinessKind, serves: Serves
) -> None:
    outline = _outline(_intake(kind, serves))

    assert outline.primary_action == PROFILES[kind].actions[0]
    assert outline.action_waits_for is None


@pytest.mark.parametrize("kind", KINDS)
def test_a_quote_needs_a_known_lead_email(kind: BusinessKind) -> None:
    outline = _outline(_intake(kind, "both", contact__lead_email=UNKNOWN))

    assert outline.primary_action != "quote"
    assert "quote_form" not in _types(outline)


@pytest.mark.parametrize("kind", KINDS)
def test_highlights_and_faq_need_services(kind: BusinessKind) -> None:
    outline = _outline(_intake(kind, "both", services=[]))

    assert not {"highlights", "faq", "services"} & set(_types(outline))


@pytest.mark.parametrize("kind", KINDS)
def test_highlights_and_faq_need_where_or_when_the_business_works(kind: BusinessKind) -> None:
    intake = _intake(kind, "at_location", business__service_areas=[], hours=UNKNOWN)

    outline = _outline(intake)

    assert not {"highlights", "faq", "service_area_hours"} & set(_types(outline))
    for entry in outline.left_out:
        if entry.section in ("highlights", "faq"):
            assert entry.missing == ("service_areas", "hours")


@pytest.mark.parametrize(("kind", "serves"), EVERY_KIND_AND_SERVES)
def test_the_outline_has_a_home_page_first_and_no_empty_page(
    kind: BusinessKind, serves: Serves
) -> None:
    outline = _outline(_intake(kind, serves, services=[], hours=UNKNOWN))

    assert outline.pages[0].slug == ""
    assert all(page.sections for page in outline.pages)
    for page in outline.pages[1:]:
        assert {section.type for section in page.sections} - {"hero", "cta_band"}


def test_a_page_with_only_its_framing_left_is_left_out_whole() -> None:
    services = [{"name": "Cut", "price": NA}]

    outline = _outline(_intake("beauty", "at_location", services=services))

    assert "prices" not in [page.slug for page in outline.pages]
    assert (
        LeftOut("prices", "price_list", ("prices",), "No service has a known price yet.")
        in outline.left_out
    )
    page = [entry for entry in outline.left_out if entry.page == "prices" and entry.section is None]
    assert page == [
        LeftOut(
            "prices",
            None,
            ("prices",),
            "Nothing but its framing would be left. No service has a known price yet.",
        )
    ]


def test_an_unknown_booking_link_is_reported_as_still_to_ask() -> None:
    outline = _outline(_intake("beauty", "at_location", contact__booking_url=UNKNOWN))

    reasons = {entry.reason for entry in outline.left_out if entry.section == "booking"}

    assert reasons == {"The online booking link is still unknown."}


def test_no_online_booking_is_reported_as_none() -> None:
    outline = _outline(_intake("beauty", "at_location", contact__booking_url=NA))

    reasons = {entry.reason for entry in outline.left_out if entry.section == "booking"}

    assert reasons == {"The business has no online booking."}


def test_the_outline_copies_the_profiles_looks() -> None:
    outline = _outline(_intake("trade", "on_site"))

    assert outline.kind == "trade"
    assert outline.themes == PROFILES["trade"].themes
    assert outline.palettes == PROFILES["trade"].palettes


# The outline's own guards, for facts intake_facts never hands it


def _travelling_with_an_address(kind: BusinessKind) -> IntakeFacts:
    """Facts made by hand: a business that only travels, still holding a known address.

    `intake_facts` always drops such an address, so only hand-made facts reach
    the outline's own check. The site file's `Business` model accepts them.
    """
    facts = intake_facts(_intake(kind, "both"))
    business = Business.model_validate(
        facts.business.model_dump(mode="json") | {"serves": "on_site"}
    )
    assert isinstance(business.address, PostalAddress)
    return dataclasses.replace(facts, business=business)


@pytest.mark.parametrize("kind", KINDS)
def test_a_travelling_business_holding_an_address_still_gets_no_location(
    kind: BusinessKind,
) -> None:
    facts = _travelling_with_an_address(kind)

    outline = site_outline(facts)

    assert "location" not in _types(outline)
    location = [entry for entry in outline.left_out if entry.section == "location"]
    assert location
    for entry in location:
        assert entry.missing == ("address",)
        assert entry.reason == (
            "The business only travels to its customers, so no address is published."
        )


def _profile_with_unreachable(action_section: str) -> Profile:
    """A trade profile whose quote form or booking needs a price it can't have, preferred first."""
    unmet = Needs(all_of=("prices",))
    home = PageSlot(
        "",
        "A home page for the test.",
        (
            SectionSlot("hero", ("centered",)),
            SectionSlot(
                "quote_form", ("split",), unmet if action_section == "quote_form" else Needs()
            ),
            SectionSlot("booking", ("button",), unmet if action_section == "booking" else Needs()),
            SectionSlot("cta_band", ("inset",)),
        ),
    )
    # The unreachable action comes first, so choosing it anyway would show.
    first, second = ("quote", "booking") if action_section == "quote_form" else ("booking", "quote")
    return dataclasses.replace(PROFILES["trade"], pages=(home,), actions=(first, second, "call"))


@pytest.mark.parametrize(
    ("section", "expected"),
    [("quote_form", "booking"), ("booking", "quote")],
)
def test_a_known_contact_whose_section_is_left_out_falls_to_the_next_action(
    section: str, expected: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    profile = _profile_with_unreachable(section)
    monkeypatch.setattr(outline_module, "PROFILES", {"trade": profile})
    services = [{"name": "First service", "price": NA}]
    intake = _intake("trade", "both", services=services)

    outline = _outline(intake)

    assert section not in _types(outline)
    assert outline.primary_action == expected
    assert outline.action_waits_for is None


@pytest.mark.parametrize("known_phone", [True, False], ids=["phone_known", "phone_unknown"])
def test_with_both_sections_left_out_the_action_falls_through_to_call(
    known_phone: bool, monkeypatch: pytest.MonkeyPatch
) -> None:
    unmet = Needs(all_of=("prices",))
    profile = _profile_with_unreachable("quote_form")
    home = profile.pages[0]
    sections = tuple(
        dataclasses.replace(slot, needs=unmet) if slot.type == "booking" else slot
        for slot in home.sections
    )
    profile = dataclasses.replace(profile, pages=(dataclasses.replace(home, sections=sections),))
    monkeypatch.setattr(outline_module, "PROFILES", {"trade": profile})
    phone = known("+15555550123") if known_phone else UNKNOWN
    services = [{"name": "First service", "price": NA}]
    intake = _intake("trade", "both", services=services, contact__phone=phone)

    outline = _outline(intake)

    assert not {"quote_form", "booking"} & set(_types(outline))
    assert outline.primary_action == "call"
    assert outline.action_waits_for == (None if known_phone else "phone")


# Property tests: the shared seeded intakes, through intake_facts and site_outline


def _present(intake: Intake) -> set[OutlineFact]:
    """The facts the intake gives, worked out here from the intake, not from the outline."""
    business, contact = intake.business, intake.contact
    serves = business.serves.value if isinstance(business.serves, KnownServes) else None
    checks: dict[OutlineFact, bool] = {
        "phone": isinstance(contact.phone, Known),
        "lead_email": isinstance(contact.lead_email, Known),
        "address": serves != "on_site" and isinstance(business.address, KnownAddress),
        "service_areas": bool(business.service_areas),
        "hours": isinstance(intake.hours, Known),
        "booking_url": isinstance(contact.booking_url, Known),
        "order_url": isinstance(contact.order_url, Known),
        "services": bool(intake.services),
        "prices": any(isinstance(service.price, Known) for service in intake.services),
    }
    return {fact for fact, found in checks.items() if found}


def _holds(needs: Needs, present: set[OutlineFact]) -> bool:
    one_of = not needs.one_of or bool(present & set(needs.one_of))
    return set(needs.all_of) <= present and one_of


def _kind(intake: Intake) -> BusinessKind:
    assert isinstance(intake.business.kind, Known)
    kind: BusinessKind = intake.business.kind.value
    return kind


@pytest.mark.parametrize("seed", SEEDS)
def test_property_the_outline_obeys_the_honesty_rules(seed: int) -> None:
    intake = mappable_intake(seed)
    present = _present(intake)

    outline = _outline(intake)

    types = set(_types(outline))
    assert not NEVER_TODAY & types
    if "address" not in present:
        assert "location" not in types
    if "booking_url" not in present:
        assert "booking" not in types
        assert outline.primary_action != "booking"
    if "order_url" not in present:
        assert outline.primary_action != "order"
    if "lead_email" not in present:
        assert "quote_form" not in types
        assert outline.primary_action != "quote"
    if "prices" not in present:
        assert "price_list" not in types
    if "services" not in present or not present & {"service_areas", "hours"}:
        assert not {"highlights", "faq"} & types
    for page in outline.pages:
        for section in page.sections:
            assert section.layout not in IMAGE_LED.get(section.type, frozenset())


@pytest.mark.parametrize("seed", SEEDS)
def test_property_nothing_the_facts_support_is_left_out(seed: int) -> None:
    intake = mappable_intake(seed)
    present = _present(intake)
    profile = PROFILES[_kind(intake)]

    outline = _outline(intake)

    pages = {page.slug: page for page in outline.pages}
    for page in profile.pages:
        kept = [
            slot
            for slot in page.sections
            if _holds(SECTION_NEEDS[slot.type], present) and _holds(slot.needs, present)
        ]
        if page.slug and all(slot.type in ("hero", "cta_band") for slot in kept):
            assert page.slug not in pages
            continue
        expected = [
            (
                slot.type,
                next(
                    layout
                    for layout in slot.layouts
                    if layout not in IMAGE_LED.get(slot.type, frozenset())
                ),
            )
            for slot in kept
        ]
        assert [(section.type, section.layout) for section in pages[page.slug].sections] == expected


@pytest.mark.parametrize("seed", SEEDS)
def test_property_everything_left_out_names_facts_the_intake_lacks(seed: int) -> None:
    intake = mappable_intake(seed)
    present = _present(intake)
    profile = PROFILES[_kind(intake)]

    outline = _outline(intake)

    for entry in outline.left_out:
        assert entry.missing, entry
        assert not set(entry.missing) & present, entry
        assert entry.reason, entry
    in_outline = {(page.slug, section.type) for page in outline.pages for section in page.sections}
    accounted = in_outline | {(entry.page, entry.section) for entry in outline.left_out}
    for page in profile.pages:
        for slot in page.sections:
            assert (page.slug, slot.type) in accounted or (
                slot.type in ("hero", "cta_band") and (page.slug, None) in accounted
            )


@pytest.mark.parametrize("seed", SEEDS)
def test_property_the_action_is_the_first_whose_fact_and_section_are_there(seed: int) -> None:
    intake = mappable_intake(seed)
    present = _present(intake)
    profile = PROFILES[_kind(intake)]

    outline = _outline(intake)

    types = set(_types(outline))
    ready = [
        action
        for action in profile.actions
        if ACTION_NEEDS[action] in present
        and (action not in ACTION_SECTIONS or ACTION_SECTIONS[action] in types)
    ]
    if ready:
        assert (outline.primary_action, outline.action_waits_for) == (ready[0], None)
    else:
        assert (outline.primary_action, outline.action_waits_for) == ("call", "phone")
        assert "phone" not in present


@pytest.mark.parametrize("seed", SEEDS)
def test_property_the_outline_is_the_same_every_time(seed: int) -> None:
    intake = mappable_intake(seed)
    before = intake.model_copy(deep=True)

    outline = _outline(intake)

    assert _outline(intake) == outline
    assert site_outline(intake_facts(mappable_intake(seed))) == outline
    assert intake == before


# The fixture sites


@pytest.mark.parametrize("slug", FIXTURES)
def test_a_fixture_outline_holds_only_sections_its_profile_has(slug: str) -> None:
    intake = Intake.model_validate_json((INTAKES / f"{slug}.json").read_text())
    site = parse_site_file(json.loads((SITES / slug / "site.json").read_text()))
    profile = PROFILES[site.business.kind]

    outline = _outline(intake)

    profile_types = {slot.type for page in profile.pages for slot in page.sections}
    assert outline.kind == site.business.kind
    assert set(_types(outline)) <= profile_types
