import re
from collections.abc import Iterator
from typing import Any

import pytest

from solise_domain import ICON_NAMES, SECTION_LAYOUTS, SiteFileIssue, site_file_json_schema
from solise_domain.site_file.parsing import format_location

pytestmark = pytest.mark.unit


def _objects(node: object) -> Iterator[dict[str, Any]]:
    """Yield every object schema in the tree."""
    if isinstance(node, dict):
        if node.get("type") == "object":
            yield node
        for child in node.values():
            yield from _objects(child)
    elif isinstance(node, list):
        for child in node:
            yield from _objects(child)


def test_schema_names_the_2020_12_dialect() -> None:
    schema = site_file_json_schema()

    assert schema["$schema"] == "https://json-schema.org/draft/2020-12/schema"
    assert schema["title"] == "SiteFile"


def test_schema_forbids_unknown_fields_on_every_object() -> None:
    objects = list(_objects(site_file_json_schema()))

    assert objects
    assert all(obj.get("additionalProperties") is False for obj in objects)


def test_schema_has_no_field_titles() -> None:
    for obj in _objects(site_file_json_schema()):
        for name, prop in obj.get("properties", {}).items():
            assert "title" not in prop, name


def test_schema_pins_the_schema_version() -> None:
    properties: Any = site_file_json_schema()["properties"]

    assert properties["schema_version"]["const"] == 2


def test_every_section_type_has_at_least_two_layouts() -> None:
    assert len(SECTION_LAYOUTS) == 16
    assert all(len(set(layouts)) == len(layouts) >= 2 for layouts in SECTION_LAYOUTS.values())
    assert SECTION_LAYOUTS["hero"] == ("centered", "split", "cover")
    assert SECTION_LAYOUTS["highlights"] == ("strip", "cards")


def test_icon_names_are_plain_unique_words_for_every_kind_of_local_business() -> None:
    assert 60 <= len(ICON_NAMES) <= 80
    # A few from each kind of business the tool serves.
    assert {
        "wrench",
        "scissors",
        "leaf",
        "utensils",
        "coffee",
        "store",
        "palette",
        "paw-print",
        "stethoscope",
        "graduation-cap",
        "credit-card",
        "accessibility",
        "parking-circle",
    } <= set(ICON_NAMES)
    assert len(set(ICON_NAMES)) == len(ICON_NAMES)
    assert all(re.fullmatch(r"[a-z]+(-[a-z]+)*", name) for name in ICON_NAMES)


def test_the_schema_lists_the_icon_names_for_services_and_highlights() -> None:
    defs: Any = site_file_json_schema()["$defs"]

    for model in ("ServiceItem", "HighlightItem"):
        icon = defs[model]["properties"]["icon"]
        names = next(option["enum"] for option in icon["anyOf"] if "enum" in option)
        assert tuple(names) == ICON_NAMES


def test_section_layouts_name_the_brief_section_types() -> None:
    assert set(SECTION_LAYOUTS) == {
        "hero",
        "highlights",
        "location",
        "price_list",
        "services",
        "about",
        "reviews",
        "gallery",
        "service_area_hours",
        "cta_band",
        "quote_form",
        "booking",
        "faq",
        "team",
        "video",
        "before_after",
    }


@pytest.mark.parametrize(
    ("loc", "expected"),
    [
        ((), ""),
        (("business", "about"), "business.about"),
        (("business", "tagline", "value"), "business.tagline"),
        (("business", "tagline", "is_placeholder", "note"), "business.tagline.note"),
        (("business", "service_areas", 1, "value"), "business.service_areas[1]"),
        (("pages", 0, "sections", 2, "hero", "heading"), "pages[0].sections[2].heading"),
        (("pages", 0, "sections", 1, "about", "body"), "pages[0].sections[1].body"),
        (("media", 3, "image", "alt"), "media[3].alt"),
    ],
)
def test_formats_error_locations_as_site_file_paths(
    loc: tuple[int | str, ...], expected: str
) -> None:
    assert format_location(loc) == expected


def test_an_issue_without_a_location_renders_as_its_message() -> None:
    assert str(SiteFileIssue("", "Broken.")) == "Broken."
    assert str(SiteFileIssue("theme.id", "Bad.")) == "theme.id: Bad."


# The pattern as the schema publishes it, so both sides check the same one.
VIDEO_LINK_PATTERN: str = site_file_json_schema()["$defs"]["VideoLink"]["properties"]["url"][
    "pattern"
]

ACCEPTED_VIDEO_LINKS = [
    "https://www.youtube.com/watch?v=FICTIONAL01",
    "https://youtube.com/watch?v=FICTIONAL01&t=42s",
    "https://www.youtube.com/watch?v=FICTIONAL01&si=AbC_d-1&t=1m30s",
    "https://youtu.be/FICTIONAL01",
    "https://youtu.be/FICTIONAL01?si=FiCtIoNal1&t=90",
    "https://www.youtube.com/shorts/FICTIONAL01",
    "https://youtube.com/shorts/FICTIONAL01?si=FiCtIoNal1",
    "https://vimeo.com/100000001",
    "https://vimeo.com/100000001/abc123def4",
    "https://www.instagram.com/p/FiCtIoNaL1/",
    "https://instagram.com/reel/FiCtIoNaL1",
    "https://www.instagram.com/reel/FiCtIoNaL1/?igsh=ZmljdGlvbmFs",
    "https://www.tiktok.com/@fictional.falls/video/7000000000000000001",
    "https://vm.tiktok.com/ZMFiCtIoN/",
]

REFUSED_VIDEO_LINKS = [
    "http://youtu.be/FICTIONAL01",
    "https://www.youtube.com/watch?v=SHORT",
    "https://www.youtube.com/watch?v=FICTIONAL01&list=PLfictional",
    "https://www.youtube.com/shorts/FICTIONAL01?t=3",
    'https://youtu.be/FICTIONAL01?si=a"b',
    "https://vimeo.com/100000001/NOT-A-HASH",
    "https://www.instagram.com/stories/fictional.falls/3000000000000000001/",
    "https://www.instagram.com/fictional.falls/",
    "https://www.tiktok.com/@fictional.falls",
    "https://www.tiktok.com/@fictional.falls/photo/7000000000000000001",
    "https://videos.example/watch?v=FICTIONAL01",
]


@pytest.mark.parametrize("url", ACCEPTED_VIDEO_LINKS)
def test_a_video_link_accepts_each_providers_documented_form(url: str) -> None:
    assert re.fullmatch(VIDEO_LINK_PATTERN, url)


@pytest.mark.parametrize("url", REFUSED_VIDEO_LINKS)
def test_a_video_link_refuses_anything_else(url: str) -> None:
    assert re.fullmatch(VIDEO_LINK_PATTERN, url) is None
