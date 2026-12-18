"""The shared samples in contracts/examples/, read from disk.

These are the same files the TypeScript tests check against the exported JSON
Schema, so both sides agree on what is valid.
"""

import json
from pathlib import Path
from typing import Any

import pytest

from solise_domain import PlaceholderLocation, SiteFileError, find_placeholders, parse_site_file

pytestmark = pytest.mark.integration

EXAMPLES = Path(__file__).resolve().parents[3] / "contracts" / "examples"
VALID = sorted((EXAMPLES / "valid").glob("*.json"))
INVALID = sorted((EXAMPLES / "invalid").glob("*.json"))

# Every invalid sample, and the text its error must contain: the location of
# the field that breaks the rule, plus a word or two from the message.
EXPECTED_ERRORS: dict[str, tuple[str, ...]] = {
    "bad-colour": ("theme.primary_colour", "#rrggbb"),
    "booking-section-without-url": ("business.booking_url", "booking section"),
    "booking-url-not-https": ("business.booking_url", "https:// URL"),
    "booking-without-url": ("business.booking_url", "primary action is 'booking'"),
    "address-missing-at-location": ("business.address", "serves 'at_location'"),
    "location-on-site": ("pages[0].sections[1]", "serves 'on_site'"),
    "location-without-address": ("pages[0].sections[1]", "location section"),
    "missing-serves": ("business.serves", "required"),
    "order-url-not-https": ("business.order_url", "https:// URL"),
    "order-without-url": ("business.order_url", "primary action is 'order'"),
    "price-group-too-many-items": ("pages[0].sections[1].groups[0].items", "at most 40 items"),
    "price-list-too-many-groups": ("pages[0].sections[1].groups", "at most 12 items"),
    "price-too-long": ("pages[0].sections[1].groups[0].items[0].price", "at most 24 characters"),
    "captions-bad-language": ("media[1].captions.language", "a language code"),
    "captions-not-vtt": ("media[1].captions.storage_key", "ending in .vtt"),
    "unknown-motion": ("theme.motion", "'wild' is not allowed here"),
    "video-file-without-poster": ("pages[0].sections[1].source.media_id", "has no poster"),
    "video-link-not-a-provider": ("pages[0].sections[1].source.url", "one video on YouTube"),
    "video-link-instagram-story": (
        "pages[0].sections[1].source.url",
        "Instagram (a post or a reel)",
    ),
    "video-link-shorts-bad-id": ("pages[0].sections[1].source.url", "Shorts"),
    "video-link-tiktok-profile": ("pages[0].sections[1].source.url", "tiktok.com/@<account>/video"),
    "video-link-vimeo-bad-hash": ("pages[0].sections[1].source.url", "when unlisted"),
    "video-link-youtube-playlist": ("pages[0].sections[1].source.url", "with si or t"),
    "team-booking-url-not-https": (
        "pages[0].sections[1].members[0].booking_url",
        "an absolute https:// URL",
    ),
    "video-section-image-media": ("pages[0].sections[1].source.media_id", "needs video"),
    "unknown-palette": ("theme.palette", "'neon' is not allowed here"),
    "palette-not-allowed": ("theme.palette", "is not made for the 'rich' theme"),
    "before-after-too-many-pairs": ("pages[0].sections[1].pairs", "at most 6 items"),
    "before-after-same-image": ("pages[0].sections[1].pairs[0].after_id", "the same image"),
    "before-after-video": ("pages[0].sections[1].pairs[0].after_id", "needs image"),
    "team-bio-too-long": ("pages[0].sections[1].members[0].bio", "at most 300 characters"),
    "team-no-members": ("pages[0].sections[1].members", "at least 1 item"),
    "team-too-many-members": ("pages[0].sections[1].members", "at most 24 items"),
    "service-areas-missing-on-site": ("business.service_areas", "serves 'on_site'"),
    "unknown-kind": ("business.kind", "'plumbing' is not allowed here"),
    "duplicate-media-id": ("media[1].id", "more than one asset"),
    "duplicate-page-slug": ("pages[2].slug", "already used"),
    "duplicate-section-id": ("pages[0].sections[1].id", "unique across the whole site"),
    "highlights-too-few": ("pages[0].sections[1].items", "at least 3 items"),
    "highlights-too-many": ("pages[0].sections[1].items", "at most 6 items"),
    "image-without-alt": ("media[0].alt", "required"),
    "media-key-absolute-url": ("media[0].storage_key", "relative storage key"),
    "media-key-traversal": ("media[0].storage_key", "no '.' or '..' segment"),
    "layout-not-allowed": ("pages[0].sections[0].layout", "'grid' is not allowed"),
    "no-home-page": ("pages", "no home page"),
    "override-low-contrast": ("theme.primary_colour", "1.51:1 against its background (#ffffff)"),
    "rating-not-integer": ("pages[0].sections[1].items[0].rating", "true is not a whole number"),
    "rating-out-of-range": ("pages[0].sections[1].items[0].rating", "less than or equal to 5"),
    "unknown-field": ("business.fax", "Unknown field"),
    "unknown-icon": ("pages[0].sections[1].items[0].icon", "'unicorn' is not allowed here"),
    "unknown-media-in-page": ("pages[0].seo.image_id", "not in media"),
    "unknown-media-in-section": ("pages[0].sections[0].media_id", "not in media"),
    "unknown-poster-in-video": ("media[0].poster_id", "not in media"),
    "unknown-theme": ("theme.id", "'classic' is not allowed here"),
    "unknown-schema-version": ("schema_version", "newer than"),
}


def _load(path: Path) -> dict[str, Any]:
    data: dict[str, Any] = json.loads(path.read_text(encoding="utf-8"))
    return data


def test_samples_are_present() -> None:
    assert [path.stem for path in VALID] == ["at-location", "full", "minimal", "video-links"]
    assert INVALID


def test_every_invalid_sample_has_an_expected_error() -> None:
    assert {path.stem for path in INVALID} == set(EXPECTED_ERRORS)


@pytest.mark.parametrize("path", VALID, ids=lambda path: path.stem)
def test_valid_sample_parses(path: Path) -> None:
    parse_site_file(_load(path))


@pytest.mark.parametrize("path", VALID, ids=lambda path: path.stem)
def test_valid_sample_round_trips_losslessly(path: Path) -> None:
    site = parse_site_file(_load(path))

    again = parse_site_file(site.model_dump(mode="json"))

    assert again == site
    assert again.model_dump(mode="json") == site.model_dump(mode="json")


@pytest.mark.parametrize("path", INVALID, ids=lambda path: path.stem)
def test_invalid_sample_fails_naming_its_field(path: Path) -> None:
    with pytest.raises(SiteFileError) as caught:
        parse_site_file(_load(path))

    message = str(caught.value)
    for expected in EXPECTED_ERRORS[path.stem]:
        assert expected in message


@pytest.mark.parametrize("path", INVALID, ids=lambda path: path.stem)
def test_invalid_sample_breaks_exactly_one_rule(path: Path) -> None:
    with pytest.raises(SiteFileError) as caught:
        parse_site_file(_load(path))

    assert len(caught.value.issues) == 1, caught.value.issues


def test_finds_exactly_the_placeholders_in_the_full_sample() -> None:
    site = parse_site_file(_load(EXAMPLES / "valid" / "full.json"))

    assert find_placeholders(site) == [
        PlaceholderLocation("business.service_areas[2]", "Owner to confirm the third service area"),
        PlaceholderLocation(
            "business.hours.note", "Owner to confirm whether emergency call-outs run 24/7"
        ),
        PlaceholderLocation(
            "pages[1].sections[3].items[1].answer", "Owner to confirm years in business"
        ),
        PlaceholderLocation(
            "pages[1].sections[5].groups[0].items[1].price",
            "Owner to confirm the price of a drain survey",
        ),
        PlaceholderLocation(
            "pages[1].sections[6].members[1].bio", "Owner to supply a line about Bo"
        ),
        PlaceholderLocation(
            "pages[1].sections[7].text", "Owner to supply a line about the van tour"
        ),
        PlaceholderLocation(
            "pages[1].sections[8].pairs[1].caption", "Owner to describe the second job"
        ),
    ]


def test_full_sample_uses_every_section_type() -> None:
    data = _load(EXAMPLES / "valid" / "full.json")

    types = {section["type"] for page in data["pages"] for section in page["sections"]}

    assert len(types) == 16
