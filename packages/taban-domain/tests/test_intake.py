"""The intake: three states for every fact, and what makes one complete."""

import copy
from typing import Any
from uuid import uuid4

import pytest
from pydantic import ValidationError

from taban_domain import (
    Intake,
    KnownPhone,
    NotApplicable,
    Unknown,
    intake_gaps,
    intake_saved,
)

pytestmark = pytest.mark.unit


def known(value: object) -> dict[str, object]:
    return {"state": "known", "value": value}


NA: dict[str, object] = {"state": "not_applicable"}

ADDRESS = {
    "street": "12 Example Lane",
    "city": "Springfield",
    "region": "IL",
    "postal_code": "62701",
}

COMPLETE: dict[str, Any] = {
    "business": {
        "name": known("Fernbrook Gutters"),
        "trade": known("gutter cleaner"),
        "kind": known("home_services"),
        "serves": known("on_site"),
        "address": NA,
        "service_areas": ["Springfield", "Chatham"],
    },
    "contact": {
        "phone": known("+15555550123"),
        "lead_email": known("leads@fernbrook.example"),
        "booking_url": NA,
        "order_url": NA,
    },
    "services": [{"name": "Gutter cleaning", "price": known("from $90")}],
    "hours": known({"periods": [{"day": "mon", "opens": "08:00", "closes": "17:00"}]}),
    "presence": {
        "website": known("http://fernbrook.example"),
        "facebook": NA,
        "google_business_profile": NA,
        "instagram": NA,
    },
    "package": known("business_site"),
}


def _with(path: str, value: object) -> Intake:
    """The complete intake, with one field replaced."""
    data = copy.deepcopy(COMPLETE)
    *parents, last = path.split(".")
    target = data
    for part in parents:
        target = target[part]
    target[last] = value
    return Intake.model_validate(data)


def _missing(intake: Intake) -> set[str]:
    return {gap.field for gap in intake_gaps(intake).missing}


# The three states


def test_a_fact_left_out_is_unknown() -> None:
    intake = Intake.model_validate({})

    assert intake.contact.phone == Unknown()
    assert intake.model_dump(mode="json")["contact"]["phone"] == {"state": "unknown"}


def test_each_state_reads_back_as_written() -> None:
    intake = Intake.model_validate(COMPLETE)

    assert intake.contact.phone == KnownPhone(value="+15555550123")
    assert intake.contact.booking_url == NotApplicable()
    assert Intake.model_validate(intake.model_dump(mode="json")) == intake


@pytest.mark.parametrize("field", ["phone", "lead_email"])
def test_a_fact_every_business_has_cannot_be_not_applicable(field: str) -> None:
    with pytest.raises(ValidationError, match="does not match any of the expected tags"):
        Intake.model_validate({"contact": {field: NA}})


def test_known_needs_a_value() -> None:
    with pytest.raises(ValidationError, match="value"):
        Intake.model_validate({"contact": {"phone": {"state": "known"}}})


@pytest.mark.parametrize(
    ("section", "field", "value"),
    [
        ("contact", "phone", "555-0123"),
        ("contact", "lead_email", "not an email"),
        ("contact", "booking_url", "http://book.example"),
        ("presence", "facebook", "http://facebook.example/fernbrook"),
        ("presence", "website", "fernbrook.example"),
    ],
)
def test_a_malformed_value_is_refused(section: str, field: str, value: str) -> None:
    with pytest.raises(ValidationError):
        Intake.model_validate({section: {field: known(value)}})


def test_the_website_and_other_links_may_be_plain_http() -> None:
    intake = Intake.model_validate(
        {
            "presence": {
                "website": known("http://fernbrook.example"),
                "other_links": [{"label": "Yelp", "url": "http://yelp.example/fernbrook"}],
            }
        }
    )

    assert intake.presence.other_links[0].url == "http://yelp.example/fernbrook"


def test_unknown_fields_are_refused() -> None:
    with pytest.raises(ValidationError, match="Extra inputs"):
        Intake.model_validate({"contact": {"fax": known("+15555550123")}})


def test_lists_are_bounded() -> None:
    with pytest.raises(ValidationError, match="at most 40"):
        Intake.model_validate({"services": [{"name": f"Service {n}"} for n in range(41)]})


def test_known_hours_need_a_period() -> None:
    with pytest.raises(ValidationError, match="at least 1"):
        Intake.model_validate({"hours": known({"periods": []})})


# Complete or not


def test_a_complete_intake_has_no_gaps() -> None:
    gaps = intake_gaps(Intake.model_validate(COMPLETE))

    assert gaps.complete
    assert gaps.missing == []


def test_an_empty_intake_misses_every_required_fact() -> None:
    assert _missing(Intake()) == {
        "business.name",
        "business.trade",
        "business.kind",
        "business.serves",
        "contact.phone",
        "contact.lead_email",
        "services",
        "hours",
        "package",
    }


@pytest.mark.parametrize(
    "field",
    [
        "business.name",
        "business.trade",
        "business.kind",
        "business.serves",
        "contact.phone",
        "contact.lead_email",
        "hours",
        "package",
    ],
)
def test_each_required_fact_must_be_known(field: str) -> None:
    assert _missing(_with(field, {"state": "unknown"})) == {field}


def test_at_least_one_service_is_needed() -> None:
    assert _missing(_with("services", [])) == {"services"}


@pytest.mark.parametrize(
    ("serves", "address", "areas", "missing"),
    [
        ("at_location", known(ADDRESS), [], set()),
        ("at_location", {"state": "unknown"}, ["Chatham"], {"business.address"}),
        ("at_location", NA, [], {"business.address"}),
        ("on_site", NA, ["Chatham"], set()),
        ("on_site", {"state": "unknown"}, ["Chatham"], set()),
        ("on_site", NA, [], {"business.service_areas"}),
        ("both", known(ADDRESS), ["Chatham"], set()),
        ("both", NA, [], {"business.address", "business.service_areas"}),
    ],
)
def test_where_it_serves_decides_whether_an_address_or_areas_are_needed(
    serves: str, address: dict[str, object], areas: list[str], missing: set[str]
) -> None:
    business = {**COMPLETE["business"], "serves": known(serves), "address": address}
    intake = _with("business", {**business, "service_areas": areas})

    assert _missing(intake) == missing


def test_site_and_booking_needs_a_booking_link() -> None:
    booking = _with("package", known("site_booking"))
    linked = Intake.model_validate(
        {
            **booking.model_dump(mode="json"),
            "contact": {**COMPLETE["contact"], "booking_url": known("https://book.example/f")},
        }
    )

    assert _missing(booking) == {"contact.booking_url"}
    assert _missing(linked) == set()


def test_unknown_facts_that_are_not_required_are_still_to_ask() -> None:
    intake = _with("presence", {"website": {"state": "unknown"}})
    priced = _with("services", [{"name": "Gutter cleaning"}])

    gaps = intake_gaps(intake)
    assert gaps.complete
    assert {gap.field for gap in gaps.still_to_ask} == {
        "presence.website",
        "presence.facebook",
        "presence.google_business_profile",
        "presence.instagram",
    }
    assert [gap.label for gap in intake_gaps(priced).still_to_ask] == [
        "The price of Gutter cleaning"
    ]


def test_a_missing_fact_is_not_also_still_to_ask() -> None:
    gaps = intake_gaps(Intake())

    assert not {gap.field for gap in gaps.missing} & {gap.field for gap in gaps.still_to_ask}


# Saved versions


def test_saving_an_intake_is_recorded_with_its_client() -> None:
    entry = intake_saved(actor_id=uuid4(), client_id=uuid4(), intake_version_id=uuid4())

    assert entry.kind == "intake.saved"
    assert entry.version_id is None
