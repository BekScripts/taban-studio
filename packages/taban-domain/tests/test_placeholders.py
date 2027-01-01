from typing import Any

import pytest

from taban_domain import (
    PREVIEW_LINK_NOTE,
    PlaceholderLocation,
    SiteFileError,
    find_placeholders,
    hide_placeholder_notes,
    parse_site_file,
)

pytestmark = pytest.mark.unit


def _placeholder(note: str) -> dict[str, object]:
    return {"placeholder": True, "note": note}


def test_finds_nothing_when_every_fact_is_filled(site_data: dict[str, Any]) -> None:
    site = parse_site_file(site_data)

    assert find_placeholders(site) == []


def test_finds_a_top_level_business_placeholder(site_data: dict[str, Any]) -> None:
    site_data["business"]["tagline"] = _placeholder("Owner to supply a tagline")

    site = parse_site_file(site_data)

    assert find_placeholders(site) == [
        PlaceholderLocation("business.tagline", "Owner to supply a tagline")
    ]


def test_finds_placeholders_in_nested_fields_and_lists(site_data: dict[str, Any]) -> None:
    site_data["business"]["service_areas"] = ["Fictional Falls", _placeholder("Second area")]
    site_data["business"]["hours"]["note"] = _placeholder("Confirm emergency hours")
    site_data["pages"][0]["sections"].append(
        {
            "id": "faq",
            "type": "faq",
            "layout": "accordion",
            "heading": "Questions",
            "items": [
                {"question": "Insured?", "answer": "Yes."},
                {"question": "How long in business?", "answer": _placeholder("Years trading")},
            ],
        }
    )

    site = parse_site_file(site_data)

    assert find_placeholders(site) == [
        PlaceholderLocation("business.service_areas[1]", "Second area"),
        PlaceholderLocation("business.hours.note", "Confirm emergency hours"),
        PlaceholderLocation("pages[0].sections[1].items[1].answer", "Years trading"),
    ]


def test_finds_a_placeholder_standing_in_for_a_whole_object(site_data: dict[str, Any]) -> None:
    site_data["business"]["hours"] = _placeholder("Owner to confirm opening hours")
    site_data["business"]["address"] = _placeholder("Owner to confirm address")

    site = parse_site_file(site_data)

    assert [found.path for found in find_placeholders(site)] == [
        "business.address",
        "business.hours",
    ]


def test_accepts_an_address_object_where_a_placeholder_is_allowed(
    site_data: dict[str, Any],
) -> None:
    site_data["business"]["address"] = {
        "street": "1 Example Lane",
        "city": "Fictional Falls",
        "region": "Example State",
        "postal_code": "00000",
    }

    site = parse_site_file(site_data)

    assert find_placeholders(site) == []


@pytest.mark.parametrize(
    ("path", "field"),
    [(("business",), "name"), (("business",), "trade"), (("pages", 0), "slug")],
)
def test_rejects_a_placeholder_where_a_real_value_is_required(
    site_data: dict[str, Any], path: tuple[str | int, ...], field: str
) -> None:
    target: Any = site_data
    for step in path:
        target = target[step]
    target[field] = _placeholder("Unknown")

    with pytest.raises(SiteFileError, match=rf"\.{field}: "):
        parse_site_file(site_data)


def test_rejects_a_placeholder_in_a_review(site_data: dict[str, Any]) -> None:
    site_data["pages"][0]["sections"].append(
        {
            "id": "reviews",
            "type": "reviews",
            "layout": "grid",
            "heading": "Reviews",
            "items": [{"reviewer_name": "A", "text": _placeholder("A review"), "source": "google"}],
        }
    )

    with pytest.raises(SiteFileError, match=r"items\[0\]\.text"):
        parse_site_file(site_data)


def test_rejects_a_placeholder_without_a_note(site_data: dict[str, Any]) -> None:
    site_data["business"]["tagline"] = {"placeholder": True}

    with pytest.raises(SiteFileError, match=r"business\.tagline\.note: This field is required"):
        parse_site_file(site_data)


def test_rejects_a_placeholder_marked_false(site_data: dict[str, Any]) -> None:
    site_data["business"]["tagline"] = {"placeholder": False, "note": "x"}

    with pytest.raises(SiteFileError, match=r"business\.tagline\.placeholder: "):
        parse_site_file(site_data)


def test_hiding_notes_keeps_every_placeholder_and_changes_nothing_else(
    site_data: dict[str, Any],
) -> None:
    site_data["business"]["tagline"] = _placeholder("Ask Rowan about the unpaid invoice")
    site_data["business"]["service_areas"] = ["Fictional Falls", _placeholder("Second area?")]
    site_data["business"]["address"] = _placeholder("They moved out of the old shop")
    site = parse_site_file(site_data)
    before = site.model_dump(mode="json")

    hidden = hide_placeholder_notes(site)

    assert [found.path for found in find_placeholders(hidden)] == [
        found.path for found in find_placeholders(site)
    ]
    assert {found.note for found in find_placeholders(hidden)} == {PREVIEW_LINK_NOTE}
    assert site.model_dump(mode="json") == before
    # Put the notes back, and it is the same file.
    data = hidden.model_dump(mode="json")
    data["business"]["tagline"] = before["business"]["tagline"]
    data["business"]["service_areas"][1] = before["business"]["service_areas"][1]
    data["business"]["address"] = before["business"]["address"]
    assert data == before


def test_hiding_notes_leaves_a_file_with_no_placeholder_as_it_is(
    site_data: dict[str, Any],
) -> None:
    site = parse_site_file(site_data)

    assert hide_placeholder_notes(site) == site
