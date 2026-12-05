"""The Solise Digitals site file format and business rules, with no I/O.

This module is the package's public API. Consumers import from the package root
only::

    from solise_domain import parse_site_file

    site = parse_site_file(json.loads(text))

Everything re-exported here is a supported contract. Anything not listed in
`__all__` is internal and may change without a version bump.
"""

from solise_domain.site_file.business import (
    Business,
    OpeningHours,
    OpeningPeriod,
    PostalAddress,
    SocialLinks,
    Weekday,
)
from solise_domain.site_file.errors import SiteFileError, SiteFileIssue
from solise_domain.site_file.find import PlaceholderLocation, find_placeholders
from solise_domain.site_file.json_schema import site_file_json_schema
from solise_domain.site_file.media import ImageAsset, MediaAsset, MediaKind, VideoAsset
from solise_domain.site_file.migrations import CURRENT_SCHEMA_VERSION
from solise_domain.site_file.pages import Page, Seo
from solise_domain.site_file.parsing import parse_site_file
from solise_domain.site_file.placeholders import Fillable, Placeholder
from solise_domain.site_file.reviews import Review, ReviewSource
from solise_domain.site_file.sections import (
    SECTION_LAYOUTS,
    AboutSection,
    BookingSection,
    CtaBandSection,
    FaqItem,
    FaqSection,
    GallerySection,
    HeroSection,
    QuoteFormSection,
    ReviewsSection,
    Section,
    ServiceAreaHoursSection,
    ServiceItem,
    ServicesSection,
)
from solise_domain.site_file.site import PrimaryAction, SiteFile, Theme

__all__ = [
    "CURRENT_SCHEMA_VERSION",
    "SECTION_LAYOUTS",
    "AboutSection",
    "BookingSection",
    "Business",
    "CtaBandSection",
    "FaqItem",
    "FaqSection",
    "Fillable",
    "GallerySection",
    "HeroSection",
    "ImageAsset",
    "MediaAsset",
    "MediaKind",
    "OpeningHours",
    "OpeningPeriod",
    "Page",
    "Placeholder",
    "PlaceholderLocation",
    "PostalAddress",
    "PrimaryAction",
    "QuoteFormSection",
    "Review",
    "ReviewSource",
    "ReviewsSection",
    "Section",
    "Seo",
    "ServiceAreaHoursSection",
    "ServiceItem",
    "ServicesSection",
    "SiteFile",
    "SiteFileError",
    "SiteFileIssue",
    "SocialLinks",
    "Theme",
    "VideoAsset",
    "Weekday",
    "find_placeholders",
    "parse_site_file",
    "site_file_json_schema",
]

__version__ = "0.1.0"
