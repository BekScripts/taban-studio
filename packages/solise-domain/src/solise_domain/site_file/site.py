"""The site file itself, and the rules that span more than one field."""

from collections.abc import Iterator
from typing import Literal, Self

from pydantic import Field, model_validator
from pydantic_core import PydanticCustomError

from solise_domain.site_file._base import SiteModel
from solise_domain.site_file._types import Colour
from solise_domain.site_file.business import Business
from solise_domain.site_file.errors import SiteFileIssue
from solise_domain.site_file.media import MediaAsset, MediaKind, VideoAsset
from solise_domain.site_file.pages import Page
from solise_domain.site_file.sections import (
    IMAGE_ONLY,
    BeforeAfterSection,
    BookingSection,
    LocationSection,
    MediaReference,
    VideoFile,
    VideoSection,
)
from solise_domain.themes._contrast import format_ratio
from solise_domain.themes.catalogue import ThemeId
from solise_domain.themes.checks import check_theme
from solise_domain.themes.palettes import PALETTES, PaletteId, palette_allowed
from solise_domain.themes.resolve import base_tokens, passing_primary_shade, resolve_theme

SITE_RULES_ERROR = "site_rules"
"""The Pydantic error type raised when cross-field rules fail. Its context
carries the individual issues under `issues`."""

PrimaryAction = Literal["call", "quote", "booking", "order"]

Motion = Literal["none", "subtle", "lively"]


class Theme(SiteModel):
    """The theme the site is rendered with, and optional colour overrides."""

    id: ThemeId = Field(description="The theme's id: one of the themes in the catalogue.")
    primary_colour: Colour | None = Field(
        default=None,
        description="Overrides the theme's primary colour, as #rrggbb. It is also used for "
        "text, so it must reach 4.5:1 against the theme's background and surface.",
    )
    accent_colour: Colour | None = Field(
        default=None,
        description="Overrides the theme's accent colour, as #rrggbb. The accent is only ever "
        "a fill, so any colour is accepted.",
    )
    palette: PaletteId | None = Field(
        default=None,
        description="A palette from the catalogue to draw the theme in: its colours and "
        "scrim come from the palette; its fonts, shapes and spacing stay. Each palette is "
        "made for some themes only. Left out, the theme's own colours. A primary or accent "
        "override applies on top.",
    )
    motion: Motion = Field(
        default="none",
        description="How sections move as the visitor scrolls. none: nothing moves. subtle: "
        "blocks and cards fade up a little as they come into view. lively: further, with a "
        "stagger across cards and a slow parallax on a cover hero's picture. Never for "
        "visitors who ask for reduced motion. Left out, it is none, so existing files do not "
        "change; a new site is written with subtle.",
    )


class SiteFile(SiteModel):
    """A complete client website, as structured data. Version 2."""

    schema_version: Literal[2] = Field(description="The site file format version.")
    business: Business = Field(description="The business the site is for.")
    theme: Theme = Field(description="The theme and colour overrides.")
    primary_action: PrimaryAction = Field(
        description="What the site's main buttons ask visitors to do: call, request a quote, "
        "book online, or order online."
    )
    pages: list[Page] = Field(min_length=1, description="The pages, in navigation order.")
    media: list[MediaAsset] = Field(
        default_factory=list, description="Every photo and video the site refers to."
    )

    @model_validator(mode="after")
    def _check_site_rules(self) -> Self:
        """Apply the rules a single field cannot check, reporting all failures at once."""
        issues = [
            *self._page_issues(),
            *self._section_id_issues(),
            *self._media_issues(),
            *self._booking_issues(),
            *self._order_issues(),
            *self._serves_issues(),
            *self._location_issues(),
            *self._video_issues(),
            *self._before_after_issues(),
            *self._theme_issues(),
        ]
        if issues:
            raise PydanticCustomError(
                SITE_RULES_ERROR,
                "{summary}",
                {
                    "summary": "; ".join(str(issue) for issue in issues),
                    "issues": [(issue.location, issue.message) for issue in issues],
                },
            )
        return self

    def _page_issues(self) -> Iterator[SiteFileIssue]:
        seen: dict[str, int] = {}
        for index, page in enumerate(self.pages):
            if page.slug in seen:
                shown = repr(page.slug) if page.slug else "'' (the home page)"
                yield SiteFileIssue(
                    f"pages[{index}].slug",
                    f"Page slug {shown} is already used by pages[{seen[page.slug]}]. "
                    "Each page needs its own slug.",
                )
            else:
                seen[page.slug] = index
        if "" not in seen:
            yield SiteFileIssue(
                "pages",
                "There is no home page. Exactly one page must have the empty slug ''.",
            )

    def _section_id_issues(self) -> Iterator[SiteFileIssue]:
        seen: dict[str, str] = {}
        for page_index, page in enumerate(self.pages):
            for section_index, section in enumerate(page.sections):
                location = f"pages[{page_index}].sections[{section_index}]"
                if section.id in seen:
                    yield SiteFileIssue(
                        f"{location}.id",
                        f"Section id {section.id!r} is already used by {seen[section.id]}. "
                        "Section ids must be unique across the whole site.",
                    )
                else:
                    seen[section.id] = location

    def _media_issues(self) -> Iterator[SiteFileIssue]:
        kinds: dict[str, MediaKind] = {}
        for index, asset in enumerate(self.media):
            if asset.id in kinds:
                yield SiteFileIssue(
                    f"media[{index}].id",
                    f"Media id {asset.id!r} is used by more than one asset. "
                    "Each media asset needs its own id.",
                )
            else:
                kinds[asset.id] = asset.kind
        for location, reference in self._media_references():
            yield from _check_reference(location, reference, kinds)

    def _media_references(self) -> Iterator[tuple[str, MediaReference]]:
        for page_index, page in enumerate(self.pages):
            page_location = f"pages[{page_index}]"
            if page.seo.image_id is not None:
                yield page_location, MediaReference("seo.image_id", page.seo.image_id, IMAGE_ONLY)
            for section_index, section in enumerate(page.sections):
                section_location = f"{page_location}.sections[{section_index}]"
                for reference in section.media_references():
                    yield section_location, reference
        for index, asset in enumerate(self.media):
            if isinstance(asset, VideoAsset) and asset.poster_id is not None:
                yield f"media[{index}]", MediaReference("poster_id", asset.poster_id, IMAGE_ONLY)

    def _booking_issues(self) -> Iterator[SiteFileIssue]:
        if self.business.booking_url is not None:
            return
        if self.primary_action == "booking":
            yield SiteFileIssue(
                "business.booking_url",
                "The primary action is 'booking', so business.booking_url must be set "
                "(an https:// URL, or a placeholder until the owner supplies it).",
            )
        for page_index, page in enumerate(self.pages):
            for section_index, section in enumerate(page.sections):
                if isinstance(section, BookingSection):
                    yield SiteFileIssue(
                        "business.booking_url",
                        f"pages[{page_index}].sections[{section_index}] is a booking section, "
                        "so business.booking_url must be set (an https:// URL, or a "
                        "placeholder until the owner supplies it).",
                    )

    def _order_issues(self) -> Iterator[SiteFileIssue]:
        if self.primary_action == "order" and self.business.order_url is None:
            yield SiteFileIssue(
                "business.order_url",
                "The primary action is 'order', so business.order_url must be set "
                "(an https:// URL, or a placeholder until the owner supplies it).",
            )

    def _serves_issues(self) -> Iterator[SiteFileIssue]:
        business = self.business
        if business.serves in ("at_location", "both") and business.address is None:
            yield SiteFileIssue(
                "business.address",
                f"The business serves '{business.serves}', so customers come to it and "
                "business.address must be set (or a placeholder until the owner confirms it).",
            )
        if business.serves in ("on_site", "both") and not business.service_areas:
            yield SiteFileIssue(
                "business.service_areas",
                f"The business serves '{business.serves}', so it goes to its customers and "
                "business.service_areas must name at least one place (or a placeholder until "
                "the owner confirms them).",
            )

    def _location_issues(self) -> Iterator[SiteFileIssue]:
        business = self.business
        for page_index, page in enumerate(self.pages):
            for section_index, section in enumerate(page.sections):
                if not isinstance(section, LocationSection):
                    continue
                location = f"pages[{page_index}].sections[{section_index}]"
                if business.serves == "on_site":
                    yield SiteFileIssue(
                        location,
                        "A location section shows where customers find the business, but it "
                        "serves 'on_site', so its address is never shown. Remove the section, "
                        "or set business.serves to 'at_location' or 'both'.",
                    )
                elif business.address is None:
                    yield SiteFileIssue(
                        location,
                        "A location section shows the business's address, so "
                        "business.address must be set.",
                    )

    def _video_issues(self) -> Iterator[SiteFileIssue]:
        posters = {
            asset.id: asset.poster_id for asset in self.media if isinstance(asset, VideoAsset)
        }
        for page_index, page in enumerate(self.pages):
            for section_index, section in enumerate(page.sections):
                if not isinstance(section, VideoSection) or not isinstance(
                    section.source, VideoFile
                ):
                    continue
                media_id = section.source.media_id
                # A missing or non-video id is reported by the media check.
                if media_id in posters and posters[media_id] is None:
                    yield SiteFileIssue(
                        f"pages[{page_index}].sections[{section_index}].source.media_id",
                        f"The video {media_id!r} has no poster. A video section shows the "
                        "poster until the visitor presses play: give the video a poster_id.",
                    )

    def _before_after_issues(self) -> Iterator[SiteFileIssue]:
        for page_index, page in enumerate(self.pages):
            for section_index, section in enumerate(page.sections):
                if not isinstance(section, BeforeAfterSection):
                    continue
                for pair_index, pair in enumerate(section.pairs):
                    if pair.before_id == pair.after_id:
                        yield SiteFileIssue(
                            f"pages[{page_index}].sections[{section_index}]"
                            f".pairs[{pair_index}].after_id",
                            f"The before and after are the same image ({pair.after_id!r}). "
                            "Give the pair two photos: one before the job, one after.",
                        )

    def _theme_issues(self) -> Iterator[SiteFileIssue]:
        theme_id = self.theme.id
        palette = self.theme.palette
        if palette is not None and not palette_allowed(palette, theme_id):
            allowed = list(PALETTES[palette].themes)
            names = (
                ", ".join(allowed[:-1]) + f" and {allowed[-1]}" if len(allowed) > 1 else allowed[0]
            )
            yield SiteFileIssue(
                "theme.palette",
                f"Palette {palette!r} is not made for the {theme_id!r} theme. "
                f"It is allowed with {names}. Choose another palette, or another theme.",
            )
            return
        primary = self.theme.primary_colour
        if primary is None:
            return
        colours = base_tokens(theme_id, palette).colours
        failures = [
            check
            for check in check_theme(resolve_theme(self.theme))
            if check.foreground == "primary"
        ]
        if not failures:
            return
        against = " and ".join(
            f"{format_ratio(check.ratio)}:1 against its {check.background} "
            f"({getattr(colours, check.background)})"
            for check in failures
        )
        message = (
            f"{primary!r} does not read well enough to be the primary colour in the "
            f"{theme_id} theme{'' if palette is None else f' with the {palette} palette'}: "
            f"it has {against}. The primary colour is also used for text, "
            f"so it needs at least {failures[0].minimum:g}:1 against each. "
            f"Use it as accent_colour instead (the accent is only ever a fill)"
        )
        shade = passing_primary_shade(theme_id, primary, palette)
        if shade is not None:
            message += f", or try {shade}, the nearest shade of the same hue that passes"
        yield SiteFileIssue("theme.primary_colour", message + ".")


def _check_reference(
    location: str, reference: MediaReference, kinds: dict[str, MediaKind]
) -> Iterator[SiteFileIssue]:
    """Report a reference to a missing media id, or to the wrong kind of media."""
    full_location = f"{location}.{reference.location}"
    kind = kinds.get(reference.media_id)
    if kind is None:
        yield SiteFileIssue(
            full_location,
            f"Media id {reference.media_id!r} is not in media. "
            "Add the asset to media or fix the id.",
        )
    elif kind not in reference.kinds:
        wanted = " or ".join(reference.kinds)
        yield SiteFileIssue(
            full_location,
            f"Media id {reference.media_id!r} is a {kind}, but this spot needs {wanted}.",
        )
