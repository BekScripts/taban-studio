from typing import Any

import pytest

from solise_domain import SiteFileError, parse_site_file

pytestmark = pytest.mark.unit


def _image(asset_id: str, **extra: object) -> dict[str, object]:
    return {
        "id": asset_id,
        "kind": "image",
        "storage_key": f"test/{asset_id}.jpg",
        "alt": "A cleared drain",
        "width": 800,
        "height": 600,
        **extra,
    }


def _video(asset_id: str, **extra: object) -> dict[str, object]:
    return {
        "id": asset_id,
        "kind": "video",
        "storage_key": f"test/{asset_id}.mp4",
        "width": 1920,
        "height": 1080,
        **extra,
    }


def _hero(site: dict[str, Any]) -> dict[str, Any]:
    section: dict[str, Any] = site["pages"][0]["sections"][0]
    return section


def _second_page(slug: str, section_id: str) -> dict[str, object]:
    return {
        "slug": slug,
        "nav_label": "Second",
        "seo": {"title": "Second", "description": "A second page."},
        "sections": [
            {"id": section_id, "type": "quote_form", "layout": "centered", "heading": "Quote"}
        ],
    }


def test_accepts_the_minimal_site(site_data: dict[str, Any]) -> None:
    site = parse_site_file(site_data)

    assert site.business.name == "Fictional Falls Plumbing Co."


def test_rejects_duplicate_page_slugs(site_data: dict[str, Any]) -> None:
    site_data["pages"] += [_second_page("services", "a"), _second_page("services", "b")]

    with pytest.raises(SiteFileError, match=r"pages\[2\]\.slug: Page slug 'services'"):
        parse_site_file(site_data)


def test_rejects_a_second_home_page(site_data: dict[str, Any]) -> None:
    site_data["pages"].append(_second_page("", "quote"))

    with pytest.raises(SiteFileError, match=r"'' \(the home page\) is already used"):
        parse_site_file(site_data)


def test_rejects_a_site_with_no_home_page(site_data: dict[str, Any]) -> None:
    site_data["pages"][0]["slug"] = "home"

    with pytest.raises(SiteFileError, match="There is no home page"):
        parse_site_file(site_data)


def test_rejects_duplicate_section_ids_on_one_page(site_data: dict[str, Any]) -> None:
    site_data["pages"][0]["sections"].append(
        {"id": "hero", "type": "cta_band", "layout": "inset", "heading": "Call"}
    )

    with pytest.raises(SiteFileError, match=r"sections\[1\]\.id: Section id 'hero'"):
        parse_site_file(site_data)


def test_rejects_duplicate_section_ids_across_pages(site_data: dict[str, Any]) -> None:
    site_data["pages"].append(_second_page("contact", "hero"))

    with pytest.raises(SiteFileError, match=r"pages\[1\]\.sections\[0\]\.id"):
        parse_site_file(site_data)


def test_rejects_duplicate_media_ids(site_data: dict[str, Any]) -> None:
    site_data["media"] = [_image("drain"), _image("drain")]

    with pytest.raises(SiteFileError, match=r"media\[1\]\.id: Media id 'drain'"):
        parse_site_file(site_data)


@pytest.mark.parametrize(
    ("place", "location"),
    [
        ("hero", r"pages\[0\]\.sections\[0\]\.media_id"),
        ("seo", r"pages\[0\]\.seo\.image_id"),
        ("poster", r"media\[0\]\.poster_id"),
        ("gallery", r"pages\[0\]\.sections\[1\]\.media_ids\[1\]"),
        ("service", r"pages\[0\]\.sections\[1\]\.items\[0\]\.image_id"),
    ],
)
def test_rejects_a_reference_to_media_that_does_not_exist(
    site_data: dict[str, Any], place: str, location: str
) -> None:
    sections = site_data["pages"][0]["sections"]
    if place == "hero":
        _hero(site_data)["media_id"] = "missing"
    elif place == "seo":
        site_data["pages"][0]["seo"]["image_id"] = "missing"
    elif place == "poster":
        site_data["media"] = [_video("tour", poster_id="missing")]
    elif place == "gallery":
        site_data["media"] = [_image("drain")]
        sections.append(
            {"id": "g", "type": "gallery", "layout": "grid", "media_ids": ["drain", "missing"]}
        )
    else:
        sections.append(
            {
                "id": "s",
                "type": "services",
                "layout": "list",
                "heading": "Services",
                "items": [{"name": "Drains", "image_id": "missing"}],
            }
        )

    with pytest.raises(SiteFileError, match=rf"{location}: Media id 'missing' is not in media"):
        parse_site_file(site_data)


def test_rejects_a_video_where_an_image_is_needed(site_data: dict[str, Any]) -> None:
    site_data["media"] = [_video("tour")]
    site_data["pages"][0]["seo"]["image_id"] = "tour"

    with pytest.raises(SiteFileError, match="'tour' is a video, but this spot needs image"):
        parse_site_file(site_data)


def test_accepts_a_video_in_the_hero(site_data: dict[str, Any]) -> None:
    site_data["media"] = [_video("tour")]
    _hero(site_data)["media_id"] = "tour"

    site = parse_site_file(site_data)

    assert site.media[0].kind == "video"


def test_rejects_an_image_without_alt_text(site_data: dict[str, Any]) -> None:
    asset = _image("drain")
    del asset["alt"]
    site_data["media"] = [asset]

    with pytest.raises(SiteFileError, match=r"media\[0\]\.alt: This field is required"):
        parse_site_file(site_data)


@pytest.mark.parametrize("colour", ["blue", "#12345", "#1234567", "1a6fb5", "#ggg000"])
def test_rejects_a_colour_that_is_not_rrggbb(site_data: dict[str, Any], colour: str) -> None:
    site_data["theme"]["accent_colour"] = colour

    with pytest.raises(SiteFileError, match=r"theme\.accent_colour: .* #rrggbb"):
        parse_site_file(site_data)


@pytest.mark.parametrize("rating", [0, 6])
def test_rejects_a_rating_outside_one_to_five(site_data: dict[str, Any], rating: int) -> None:
    site_data["pages"][0]["sections"].append(
        {
            "id": "reviews",
            "type": "reviews",
            "layout": "grid",
            "heading": "Reviews",
            "items": [
                {"reviewer_name": "A", "text": "Fine.", "rating": rating, "source": "google"}
            ],
        }
    )

    with pytest.raises(SiteFileError, match=r"items\[0\]\.rating"):
        parse_site_file(site_data)


@pytest.mark.parametrize(
    "key",
    [
        "clients/fictional-falls/van.jpg",
        "van.jpg",
        "a/b_c-d.e/f",
        "clients/.hidden/van.jpg",
        "clients/..v2/van.jpg",
    ],
)
def test_accepts_a_safe_relative_storage_key(site_data: dict[str, Any], key: str) -> None:
    site_data["media"] = [_image("drain", storage_key=key)]

    site = parse_site_file(site_data)

    assert site.media[0].storage_key == key


@pytest.mark.parametrize(
    "key",
    [
        "../../etc/passwd",
        "clients/../secrets.jpg",
        "clients/./van.jpg",
        ".",
        "..",
        "clients/..",
        "/clients/van.jpg",
        "clients/van.jpg/",
        "clients//van.jpg",
        "https://cdn.example.com/van.jpg",
        "s3://bucket/van.jpg",
        "Clients/Van.jpg",
        "clients/my van.jpg",
        "clients\\van.jpg",
        "",
    ],
)
def test_rejects_an_unsafe_storage_key(site_data: dict[str, Any], key: str) -> None:
    site_data["media"] = [_image("drain", storage_key=key)]

    with pytest.raises(SiteFileError, match=r"media\[0\]\.storage_key: .*clients/acme/van\.jpg"):
        parse_site_file(site_data)


def test_rejects_a_storage_key_longer_than_300_characters(site_data: dict[str, Any]) -> None:
    site_data["media"] = [_image("drain", storage_key="a/" * 150 + "b.jpg")]

    with pytest.raises(SiteFileError, match=r"media\[0\]\.storage_key: .*at most 300"):
        parse_site_file(site_data)


@pytest.mark.parametrize("field", ["width", "height"])
@pytest.mark.parametrize("value", [True, 800.0, 800.5, "800"])
def test_rejects_a_media_size_that_is_not_a_whole_number(
    site_data: dict[str, Any], field: str, value: object
) -> None:
    site_data["media"] = [_image("drain", **{field: value})]

    with pytest.raises(SiteFileError, match=rf"media\[0\]\.{field}: .* is not a whole number"):
        parse_site_file(site_data)


@pytest.mark.parametrize("rating", [True, 5.0, 4.5, "5"])
def test_rejects_a_rating_that_is_not_a_whole_number(
    site_data: dict[str, Any], rating: object
) -> None:
    site_data["pages"][0]["sections"].append(
        {
            "id": "reviews",
            "type": "reviews",
            "layout": "grid",
            "heading": "Reviews",
            "items": [
                {"reviewer_name": "A", "text": "Fine.", "rating": rating, "source": "google"}
            ],
        }
    )

    with pytest.raises(SiteFileError, match=r"items\[0\]\.rating: .* is not a whole number"):
        parse_site_file(site_data)


def test_rejects_booking_as_primary_action_without_a_booking_url(
    site_data: dict[str, Any],
) -> None:
    site_data["primary_action"] = "booking"

    with pytest.raises(SiteFileError, match="The primary action is 'booking'"):
        parse_site_file(site_data)


def test_rejects_a_booking_section_without_a_booking_url(site_data: dict[str, Any]) -> None:
    site_data["pages"][0]["sections"].append(
        {"id": "book", "type": "booking", "layout": "embed", "heading": "Book"}
    )

    with pytest.raises(SiteFileError, match=r"sections\[1\] is a booking section"):
        parse_site_file(site_data)


def test_accepts_a_placeholder_booking_url_for_booking(site_data: dict[str, Any]) -> None:
    site_data["primary_action"] = "booking"
    site_data["business"]["booking_url"] = {"placeholder": True, "note": "Owner to send link"}

    site = parse_site_file(site_data)

    assert site.primary_action == "booking"


@pytest.mark.parametrize(
    "url", ["http://booking.example/x", "booking.example/x", "https://", "ftp://booking.example"]
)
def test_rejects_a_booking_url_that_is_not_absolute_https(
    site_data: dict[str, Any], url: str
) -> None:
    site_data["business"]["booking_url"] = url

    with pytest.raises(SiteFileError, match=r"business\.booking_url: .* https:// URL"):
        parse_site_file(site_data)


def test_rejects_a_layout_its_section_type_does_not_have(site_data: dict[str, Any]) -> None:
    _hero(site_data)["layout"] = "masonry"

    with pytest.raises(SiteFileError, match=r"sections\[0\]\.layout: 'masonry' is not allowed"):
        parse_site_file(site_data)


def test_rejects_an_unknown_section_type(site_data: dict[str, Any]) -> None:
    _hero(site_data)["type"] = "pricing"

    with pytest.raises(SiteFileError, match=r"pages\[0\]\.sections\[0\]: .*'pricing'"):
        parse_site_file(site_data)


@pytest.mark.parametrize(
    ("path", "field"),
    [
        ((), "colour_scheme"),
        (("business",), "fax"),
        (("theme",), "font"),
        (("pages", 0, "seo"), "keywords"),
        (("pages", 0, "sections", 0), "button_label"),
    ],
)
def test_rejects_an_unknown_field_anywhere(
    site_data: dict[str, Any], path: tuple[str | int, ...], field: str
) -> None:
    target: Any = site_data
    for step in path:
        target = target[step]
    target[field] = "anything"

    with pytest.raises(SiteFileError, match=rf"Unknown field '{field}'"):
        parse_site_file(site_data)


def test_reports_every_problem_at_once(site_data: dict[str, Any]) -> None:
    site_data["theme"]["primary_colour"] = "blue"
    site_data["business"]["fax"] = "+15555550199"

    with pytest.raises(SiteFileError) as caught:
        parse_site_file(site_data)

    locations = {issue.location for issue in caught.value.issues}
    assert locations == {"theme.primary_colour", "business.fax"}


def test_reports_every_cross_field_problem_at_once(site_data: dict[str, Any]) -> None:
    site_data["pages"][0]["slug"] = "home"
    _hero(site_data)["media_id"] = "missing"

    with pytest.raises(SiteFileError) as caught:
        parse_site_file(site_data)

    locations = [issue.location for issue in caught.value.issues]
    assert locations == ["pages", "pages[0].sections[0].media_id"]


def test_rejects_data_that_is_not_an_object() -> None:
    with pytest.raises(SiteFileError, match="must be a JSON object, not list"):
        parse_site_file([])  # type: ignore[arg-type]  # deliberately the wrong type
