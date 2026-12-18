"""The fixture sites in `fixtures/sites/`: complete, fictional, and publishable."""

import json
import re
from pathlib import Path

import pytest

from solise_domain import (
    SiteFile,
    VideoLink,
    VideoSection,
    find_placeholders,
    parse_site_file,
)

pytestmark = pytest.mark.integration

FIXTURES = Path(__file__).resolve().parents[2] / "fixtures" / "sites"
SLUGS = sorted(path.parent.name for path in FIXTURES.glob("*/site.json"))
MAX_MEDIA_BYTES = 150_000
# The one address off a reserved example domain a fixture may hold: a video
# section's YouTube link, in the documented form, with an obviously fictional
# id. The page never fetches it (make check-reflow checks every request).
FICTIONAL_VIDEO_LINK = "https://www.youtube.com/watch?v=FICTIONAL01"

EXPECTED = {
    "copperlark-plumbing": ("Copperlark Plumbing", "plumber", "bold", "call"),
    "fern-and-fade-studio": ("Fern & Fade Studio", "hair salon", "warm", "booking"),
    "clovermint-lawn-co": ("Clovermint Lawn Co.", "lawn care", "clean", "quote"),
    "quillfeather-kitchen": ("Quillfeather Kitchen", "neighbourhood restaurant", "rich", "order"),
    "lumenpetal-nail-studio": ("Lumenpetal Nail Studio", "nail salon", "soft", "booking"),
    "ironquill-barbers": ("Ironquill Barbers", "barber", "editorial", "booking"),
}

KIND_AND_SERVES = {
    "copperlark-plumbing": ("trade", "on_site"),
    "fern-and-fade-studio": ("beauty", "at_location"),
    "clovermint-lawn-co": ("home_services", "on_site"),
    "quillfeather-kitchen": ("food", "at_location"),
    "lumenpetal-nail-studio": ("beauty", "at_location"),
    "ironquill-barbers": ("beauty", "at_location"),
}


def _raw(slug: str) -> str:
    return (FIXTURES / slug / "site.json").read_text(encoding="utf-8")


def _site(slug: str) -> SiteFile:
    return parse_site_file(json.loads(_raw(slug)))


def test_the_six_fixtures_are_present() -> None:
    assert sorted(EXPECTED) == SLUGS == sorted(KIND_AND_SERVES)


@pytest.mark.parametrize("slug", SLUGS)
def test_fixture_states_its_kind_and_where_it_serves(slug: str) -> None:
    business = _site(slug).business

    assert (business.kind, business.serves) == KIND_AND_SERVES[slug]
    if business.serves == "at_location":
        # Customers come to it: an address, and no service areas to show.
        assert business.address is not None
        assert business.service_areas == []
    else:
        assert business.service_areas


@pytest.mark.parametrize("slug", SLUGS)
def test_fixture_parses_and_holds_no_placeholder(slug: str) -> None:
    site = _site(slug)

    assert find_placeholders(site) == []


@pytest.mark.parametrize("slug", SLUGS)
def test_fixture_is_the_business_the_brief_names(slug: str) -> None:
    site = _site(slug)

    assert (
        site.business.name,
        site.business.trade,
        site.theme.id,
        site.primary_action,
    ) == EXPECTED[slug]
    assert 2 <= len(site.pages) <= 3


@pytest.mark.parametrize("slug", SLUGS)
def test_fixture_is_obviously_fictional(slug: str) -> None:
    raw = _raw(slug)
    site = _site(slug)

    # Every phone number is in the reserved 555-01XX range.
    assert re.fullmatch(r"\+155555501\d\d", str(site.business.phone))
    # Every address, email and link is on a reserved example domain.
    video_links = [
        section.source.url
        for page in site.pages
        for section in page.sections
        if isinstance(section, VideoSection) and isinstance(section.source, VideoLink)
    ]
    assert set(video_links) <= {FICTIONAL_VIDEO_LINK}
    hosts = re.findall(r"https?://([^/\"\s]+)", raw.replace(FICTIONAL_VIDEO_LINK, ""))
    hosts += re.findall(r"@([a-z0-9.-]+\.[a-z]+)", raw)
    assert hosts
    assert all(host.endswith(".example") for host in hosts)
    # No fixture claims a review from a real review site.
    sources = re.findall(r'"source": "([a-z_]+)"', raw)
    assert sources
    assert set(sources) == {"client_provided"}
    assert "fictional" in str(site.business.about)


@pytest.mark.parametrize("slug", SLUGS)
def test_fixture_media_is_committed_and_small(slug: str) -> None:
    site = _site(slug)

    assert site.media
    for asset in site.media:
        file = FIXTURES / slug / "media" / asset.storage_key
        assert file.is_file(), f"{asset.id}: run `make fixtures-media`"
        assert 0 < file.stat().st_size <= MAX_MEDIA_BYTES, asset.id


def test_fixture_media_has_a_portrait_a_square_and_a_video() -> None:
    assets = [asset for slug in SLUGS for asset in _site(slug).media]

    assert any(asset.kind == "image" and asset.height > asset.width for asset in assets)
    assert any(asset.kind == "image" and asset.height == asset.width for asset in assets)
    assert any(asset.kind == "video" for asset in assets)


def test_a_palette_is_used_by_two_fixtures_or_more() -> None:
    palettes = [_site(slug).theme.palette for slug in SLUGS]

    assert len([palette for palette in palettes if palette is not None]) >= 2
