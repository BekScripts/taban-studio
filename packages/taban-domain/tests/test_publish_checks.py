"""Pre-publish checks on a site file: each one refuses exactly its own problem.

The passing site is the Copperlark Plumbing fixture with its quote form
removed, checked against its fictional fixture intake (#72). Each test breaks
one thing and expects exactly one reason, with its code and location.
"""

import copy
import json
from pathlib import Path
from typing import Any

import pytest

from taban_domain import (
    FILLER_PATTERNS,
    BuildReason,
    Intake,
    MissingIntake,
    SiteFile,
    find_filler,
    find_poor_alt_text,
    find_unsendable_forms,
    intake_problems,
    parse_site_file,
    publish_problems,
)

pytestmark = pytest.mark.unit

SITES = Path(__file__).resolve().parents[3] / "fixtures" / "sites"
INTAKES = Path(__file__).parent / "data" / "intakes"
SLUGS = sorted(path.name for path in SITES.iterdir() if path.is_dir())

FIX = "Correct the intake, or change the site to match it."


def _site_data(slug: str = "copperlark-plumbing") -> dict[str, Any]:
    data: dict[str, Any] = json.loads((SITES / slug / "site.json").read_text())
    return data


def _passing_data() -> dict[str, Any]:
    """Copperlark Plumbing without its quote form: nothing here stops publishing."""
    data = _site_data()
    contact = data["pages"][2]
    contact["sections"] = [s for s in contact["sections"] if s["type"] != "quote_form"]
    return data


def _intake_data() -> dict[str, Any]:
    data: dict[str, Any] = json.loads((INTAKES / "copperlark-plumbing.json").read_text())
    return data


def _intake(data: dict[str, Any] | None = None) -> Intake:
    return Intake.model_validate(data if data is not None else _intake_data())


def _parse(data: dict[str, Any]) -> SiteFile:
    return parse_site_file(copy.deepcopy(data))


def _codes(reasons: list[BuildReason]) -> list[tuple[str, str | None]]:
    return [(reason.code, reason.location) for reason in reasons]


def test_the_passing_site_has_no_problem() -> None:
    assert publish_problems(_parse(_passing_data()), _intake()) == []


@pytest.mark.parametrize("slug", SLUGS)
def test_no_fixture_site_holds_filler_or_poor_alt_text(slug: str) -> None:
    site = _parse(_site_data(slug))

    assert find_filler(site) + find_poor_alt_text(site) == []


# Filler text

FILLER_CASES = [
    ("lorem ipsum", "Lorem ipsum dolor sit amet", "Loremark Ipsumville repairs"),
    ("TBD", "Prices TBD", "Ritbdale Road callouts"),
    ("TBA", "Weekend hours: tba", "Batbath fittings"),
    ("TODO", "TODO: write the intro", "Toddler-safe taps"),
    ("TODO", "todo", "Mastodon fossil tours"),
    ("FIXME", "fixme later", "Fixmesh drain guards"),
    ("XXX", "Call xxx-xxxx", "XXXL work boots"),
    ("[insert…]", "[Insert phone here]", "Insert a new washer"),
    ("coming soon", "Gallery coming soon", "Spring is coming. Soon after, the pipes thaw"),
    ("sample text", "Sample text goes here", "Sample textures of tile"),
    ("your business name", "Welcome to Your Business Name", "Your business named in the deed"),
]


def test_every_filler_pattern_has_a_case() -> None:
    assert {name for name, _, _ in FILLER_CASES} == {pattern.name for pattern in FILLER_PATTERNS}


@pytest.mark.parametrize(("name", "hit", "miss"), FILLER_CASES)
def test_a_filler_pattern_is_refused_in_a_heading(name: str, hit: str, miss: str) -> None:
    data = _passing_data()
    data["pages"][0]["sections"][0]["heading"] = hit

    reasons = find_filler(_parse(data))

    assert _codes(reasons) == [("content.filler", "pages[0].sections[0].heading")]
    assert "reads as filler text. Write the real text, or reword it" in reasons[0].message


@pytest.mark.parametrize(("name", "hit", "miss"), FILLER_CASES)
def test_a_word_that_only_contains_a_filler_pattern_is_not_filler(
    name: str, hit: str, miss: str
) -> None:
    data = _passing_data()
    data["pages"][0]["sections"][0]["heading"] = miss

    assert find_filler(_parse(data)) == []


def test_a_filler_reason_quotes_the_first_filler_as_written() -> None:
    data = _passing_data()
    data["pages"][0]["sections"][0]["heading"] = "Coming Soon: prices TBD"

    reasons = find_filler(_parse(data))

    assert len(reasons) == 1
    assert '"Coming Soon"' in reasons[0].message


@pytest.mark.parametrize(
    ("path", "location"),
    [
        (("business", "name"), "business.name"),
        (("business", "trade"), "business.trade"),
        (("business", "service_areas", 1), "business.service_areas[1]"),
        (("business", "hours", "note"), "business.hours.note"),
        (("pages", 1, "nav_label"), "pages[1].nav_label"),
        (("pages", 1, "seo", "title"), "pages[1].seo.title"),
        (("pages", 1, "seo", "description"), "pages[1].seo.description"),
        (("pages", 0, "sections", 2, "items", 0, "name"), "pages[0].sections[2].items[0].name"),
        (("media", 1, "alt"), "media[1].alt"),
    ],
)
def test_filler_is_found_in_every_kind_of_text(path: tuple[str | int, ...], location: str) -> None:
    data = _passing_data()
    target: Any = data
    for part in path[:-1]:
        target = target[part]
    target[path[-1]] = "TBD"

    assert _codes(find_filler(_parse(data))) == [("content.filler", location)]


def test_phone_numbers_addresses_on_the_web_keys_and_ids_are_not_read_as_words() -> None:
    data = _passing_data()
    data["business"]["lead_email"] = "todo@copperlark-plumbing.example"
    data["business"]["social"]["facebook"] = "https://social.example/todo-tbd"
    data["media"][0]["storage_key"] = "todo/tbd.jpg"
    data["pages"][0]["sections"][0]["id"] = "todo"

    assert find_filler(_parse(data)) == []


def test_a_placeholder_is_not_read_as_filler() -> None:
    data = _passing_data()
    data["business"]["tagline"] = {"placeholder": True, "note": "TODO: ask for a tagline"}

    assert find_filler(_parse(data)) == []


# Alt text


@pytest.mark.parametrize(
    ("alt", "problem"),
    [
        ("   ", "blank"),
        ("van.jpg", "only the file's name"),
        ("VAN", "only the file's name"),
        ("IMG_1234", "a camera's file name"),
        ("DSC01234.JPG", "a camera's file name"),
        ("PXL_20260101_123456789", "a camera's file name"),
        ("Screenshot 2026-01-02", "a camera's file name"),
        ("photo", "only a generic word"),
        ("An image.", "only a generic word"),
        ("Logo", "only a generic word"),
        ("pictures", "only a generic word"),
    ],
)
def test_alt_text_that_describes_nothing_is_refused(alt: str, problem: str) -> None:
    data = _passing_data()
    data["media"][0]["alt"] = alt

    reasons = find_poor_alt_text(_parse(data))

    assert _codes(reasons) == [("media.alt", "media[0].alt")]
    assert f"media[0].alt is {problem}" in reasons[0].message
    assert reasons[0].message.endswith("Describe what the image shows.")


def test_alt_text_the_same_as_the_storage_key_with_spaces_is_refused() -> None:
    data = _passing_data()
    data["media"][1]["storage_key"] = "jobs/team-photo_2026.jpg"
    data["media"][1]["alt"] = "Team photo 2026"

    assert _codes(find_poor_alt_text(_parse(data))) == [("media.alt", "media[1].alt")]


@pytest.mark.parametrize(
    "alt",
    ["Copperlark Plumbing logo", "Photo of the van at a job", "Image of a boiler being serviced"],
)
def test_alt_text_that_describes_the_image_passes(alt: str) -> None:
    data = _passing_data()
    data["media"][0]["alt"] = alt

    assert find_poor_alt_text(_parse(data)) == []


def test_a_before_and_after_pairs_own_alt_text_is_checked() -> None:
    data = _site_data("clovermint-lawn-co")
    page, section = next(
        (p, s)
        for p, page in enumerate(data["pages"])
        for s, item in enumerate(page["sections"])
        if item["type"] == "before_after"
    )
    data["pages"][page]["sections"][section]["pairs"][0]["after_alt"] = "lawn-after"

    reasons = find_poor_alt_text(_parse(data))

    assert _codes(reasons) == [
        ("media.alt", f"pages[{page}].sections[{section}].pairs[0].after_alt")
    ]


# Contact facts against the intake


def test_no_intake_is_refused_with_the_case_it_is() -> None:
    reasons = intake_problems(_parse(_passing_data()), MissingIntake("The client has no intake."))

    assert reasons == [BuildReason(code="intake.missing", message="The client has no intake.")]


def test_an_intake_intake_facts_refuses_is_refused_with_its_gaps() -> None:
    data = _intake_data()
    data["business"]["name"] = {"state": "unknown"}

    reasons = intake_problems(_parse(_passing_data()), _intake(data))

    assert _codes(reasons) == [("intake.missing", None)]
    assert "the client's intake lacks facts every site needs" in reasons[0].message
    assert "- The business's name" in reasons[0].message


@pytest.mark.parametrize(
    ("location", "site_value", "words"),
    [
        ("name", "Copperlark Plumbing & Heating", "business name"),
        ("kind", "home_services", "kind of business"),
        ("phone", "+15555550199", "phone number"),
        ("lead_email", "other@copperlark-plumbing.example", "email address for leads"),
        ("service_areas", ["Tinwhistle Hollow"], "service areas"),
        ("booking_url", "https://booking.example/copperlark", "booking link"),
        ("order_url", "https://orders.example/copperlark", "online ordering link"),
    ],
)
def test_a_contact_fact_that_differs_from_the_intake_is_refused(
    location: str, site_value: object, words: str
) -> None:
    data = _passing_data()
    data["business"][location] = site_value

    reasons = intake_problems(_parse(data), _intake())

    assert _codes(reasons) == [("intake.mismatch", f"business.{location}")]
    assert words in reasons[0].message
    assert reasons[0].message.endswith(FIX)


def test_a_mismatch_quotes_both_values() -> None:
    data = _passing_data()
    data["business"]["phone"] = "+15555550199"

    (reason,) = intake_problems(_parse(data), _intake())

    assert reason.message == (
        "Cannot publish: the site's phone number is \"+15555550199\", but the intake's is "
        f'"+15555550111". {FIX}'
    )


def test_opening_hours_that_differ_are_refused() -> None:
    data = _passing_data()
    data["business"]["hours"]["periods"][5]["closes"] = "14:00"

    reasons = intake_problems(_parse(data), _intake())

    assert _codes(reasons) == [("intake.mismatch", "business.hours")]
    assert "sat 08:00 to 14:00" in reasons[0].message


def test_a_changed_way_of_serving_customers_is_refused() -> None:
    data = _passing_data()
    data["business"]["serves"] = "both"
    data["business"]["address"] = _intake_data()["business"]["address"]["value"]

    reasons = intake_problems(_parse(data), _intake())

    assert _codes(reasons) == [
        ("intake.mismatch", "business.serves"),
        ("intake.mismatch", "business.address"),
    ]


def test_an_address_on_a_business_that_only_travels_is_refused_however_known() -> None:
    data = _passing_data()
    data["business"]["address"] = _intake_data()["business"]["address"]["value"]

    reasons = intake_problems(_parse(data), _intake())

    assert _codes(reasons) == [("intake.mismatch", "business.address")]
    assert reasons[0].message == (
        'Cannot publish: the site shows the address "21 Bellows Court, Tinwhistle Hollow, '
        'Example State 00000, US", but the business only travels to its customers, so the '
        "site must not show one. Remove the address from the site."
    )


def test_a_missing_social_link_and_an_extra_one_are_each_refused() -> None:
    data = _passing_data()
    data["business"]["social"] = {"yelp": "https://listings.example/copperlark-plumbing"}

    reasons = intake_problems(_parse(data), _intake())

    assert _codes(reasons) == [
        ("intake.mismatch", "business.social.facebook"),
        ("intake.mismatch", "business.social.yelp"),
    ]
    assert reasons[0].message.startswith("Cannot publish: the site has no Facebook link, but")
    assert "but the intake has none." in reasons[1].message


def test_a_fact_the_intake_does_not_know_is_refused_when_the_site_states_one() -> None:
    intake = _intake_data()
    intake["contact"]["phone"] = {"state": "unknown"}

    reasons = intake_problems(_parse(_passing_data()), _intake(intake))

    assert _codes(reasons) == [("intake.mismatch", "business.phone")]
    assert "but the intake doesn't know it yet." in reasons[0].message


def test_a_placeholder_on_the_site_is_left_to_the_placeholder_check() -> None:
    data = _passing_data()
    data["business"]["phone"] = {"placeholder": True, "note": "Ask for the phone"}

    assert intake_problems(_parse(data), _intake()) == []


# Quote forms


def test_a_quote_form_is_refused_where_it_is() -> None:
    reasons = find_unsendable_forms(_parse(_site_data()))

    assert _codes(reasons) == [("form.no_submission", "pages[2].sections[1]")]
    assert "can't deliver form submissions yet" in reasons[0].message


def test_a_hidden_quote_form_is_not_refused() -> None:
    data = _site_data()
    data["pages"][2]["sections"][1]["hidden"] = True

    assert find_unsendable_forms(_parse(data)) == []


# Every check together


def test_every_problem_is_listed_in_the_checks_order() -> None:
    data = _site_data()
    data["business"]["phone"] = {"placeholder": True, "note": "Ask for the phone"}
    data["pages"][0]["sections"][0]["heading"] = "TBD"
    data["media"][0]["alt"] = "photo"
    data["business"]["lead_email"] = "other@copperlark-plumbing.example"

    reasons = publish_problems(_parse(data), _intake())

    assert _codes(reasons) == [
        ("placeholder", "business.phone"),
        ("content.filler", "pages[0].sections[0].heading"),
        ("media.alt", "media[0].alt"),
        ("intake.mismatch", "business.lead_email"),
        ("form.no_submission", "pages[2].sections[1]"),
    ]
    assert reasons[0].message == (
        "Cannot publish: business.phone is a placeholder (Ask for the phone)."
    )
