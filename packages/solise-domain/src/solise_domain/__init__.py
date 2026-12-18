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
    BusinessKind,
    OpeningHours,
    OpeningPeriod,
    PostalAddress,
    Serves,
    SocialLinks,
    Weekday,
)
from solise_domain.site_file.errors import SiteFileError, SiteFileIssue
from solise_domain.site_file.find import PlaceholderLocation, find_placeholders
from solise_domain.site_file.icons import ICON_NAMES, IconName
from solise_domain.site_file.json_schema import site_file_json_schema
from solise_domain.site_file.media import (
    Captions,
    ImageAsset,
    MediaAsset,
    MediaKind,
    VideoAsset,
)
from solise_domain.site_file.migrations import CURRENT_SCHEMA_VERSION
from solise_domain.site_file.pages import Page, Seo
from solise_domain.site_file.parsing import parse_site_file
from solise_domain.site_file.placeholders import Fillable, Placeholder
from solise_domain.site_file.reviews import Review, ReviewSource
from solise_domain.site_file.sections import (
    SECTION_LAYOUTS,
    AboutSection,
    BeforeAfterPair,
    BeforeAfterSection,
    BookingSection,
    CtaBandSection,
    FaqItem,
    FaqSection,
    GallerySection,
    HeroSection,
    HighlightItem,
    HighlightsSection,
    LocationSection,
    PriceGroup,
    PriceItem,
    PriceListSection,
    QuoteFormSection,
    ReviewsSection,
    Section,
    ServiceAreaHoursSection,
    ServiceItem,
    ServicesSection,
    TeamMember,
    TeamSection,
    VideoFile,
    VideoLink,
    VideoSection,
)
from solise_domain.site_file.site import Motion, PrimaryAction, SiteFile, Theme
from solise_domain.team import TeamDirectory, Teammate, TeamRole
from solise_domain.themes._contrast import best_on_colour, contrast_ratio, floor_ratio
from solise_domain.themes.catalogue import THEMES, ThemeId
from solise_domain.themes.checks import (
    CONTRAST_PAIRS,
    SCRIM_MINIMUM,
    ContrastCheck,
    ContrastPair,
    blend,
    check_theme,
    contrast_checks,
    scrim_contrast,
)
from solise_domain.themes.json_schema import theme_tokens_json_schema
from solise_domain.themes.palettes import (
    PALETTES,
    Palette,
    PaletteId,
    palette_allowed,
    palette_failures,
    palette_tokens,
)
from solise_domain.themes.resolve import (
    apply_overrides,
    base_tokens,
    passing_primary_shade,
    resolve_theme,
)
from solise_domain.themes.tokens import (
    ColourRole,
    FluidSize,
    FontFace,
    ThemeColours,
    ThemeLayout,
    ThemeScrim,
    ThemeShape,
    ThemeTokens,
    ThemeTypography,
    TypeScale,
)

__all__ = [
    "CONTRAST_PAIRS",
    "CURRENT_SCHEMA_VERSION",
    "ICON_NAMES",
    "PALETTES",
    "SCRIM_MINIMUM",
    "SECTION_LAYOUTS",
    "THEMES",
    "AboutSection",
    "BeforeAfterPair",
    "BeforeAfterSection",
    "BookingSection",
    "Business",
    "BusinessKind",
    "Captions",
    "ColourRole",
    "ContrastCheck",
    "ContrastPair",
    "CtaBandSection",
    "FaqItem",
    "FaqSection",
    "Fillable",
    "FluidSize",
    "FontFace",
    "GallerySection",
    "HeroSection",
    "HighlightItem",
    "HighlightsSection",
    "IconName",
    "ImageAsset",
    "LocationSection",
    "MediaAsset",
    "MediaKind",
    "Motion",
    "OpeningHours",
    "OpeningPeriod",
    "Page",
    "Palette",
    "PaletteId",
    "Placeholder",
    "PlaceholderLocation",
    "PostalAddress",
    "PriceGroup",
    "PriceItem",
    "PriceListSection",
    "PrimaryAction",
    "QuoteFormSection",
    "Review",
    "ReviewSource",
    "ReviewsSection",
    "Section",
    "Seo",
    "Serves",
    "ServiceAreaHoursSection",
    "ServiceItem",
    "ServicesSection",
    "SiteFile",
    "SiteFileError",
    "SiteFileIssue",
    "SocialLinks",
    "TeamDirectory",
    "TeamMember",
    "TeamRole",
    "TeamSection",
    "Teammate",
    "Theme",
    "ThemeColours",
    "ThemeId",
    "ThemeLayout",
    "ThemeScrim",
    "ThemeShape",
    "ThemeTokens",
    "ThemeTypography",
    "TypeScale",
    "VideoAsset",
    "VideoFile",
    "VideoLink",
    "VideoSection",
    "Weekday",
    "apply_overrides",
    "base_tokens",
    "best_on_colour",
    "blend",
    "check_theme",
    "contrast_checks",
    "contrast_ratio",
    "find_placeholders",
    "floor_ratio",
    "palette_allowed",
    "palette_failures",
    "palette_tokens",
    "parse_site_file",
    "passing_primary_shade",
    "resolve_theme",
    "scrim_contrast",
    "site_file_json_schema",
    "theme_tokens_json_schema",
]

__version__ = "0.1.0"
