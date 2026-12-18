"""Sections: the ordered building blocks of a page.

Each section type declares its allowed layouts as a `Literal` of names. The
section library builds exactly these, and nothing else is valid.
Header and footer are not sections: every page renders them from the business
and the page list.
"""

from collections.abc import Iterator
from typing import Annotated, Literal, NamedTuple, get_args

from pydantic import Field

from solise_domain.site_file._base import SiteModel
from solise_domain.site_file._types import (
    AltText,
    Duration,
    Heading,
    HttpsUrl,
    LongText,
    Price,
    ShortText,
    Slug,
    Title,
    VideoLinkUrl,
)
from solise_domain.site_file.icons import IconName
from solise_domain.site_file.media import MediaKind
from solise_domain.site_file.placeholders import Fillable
from solise_domain.site_file.reviews import Review

IMAGE_ONLY: tuple[MediaKind, ...] = ("image",)
ANY_MEDIA: tuple[MediaKind, ...] = ("image", "video")
VIDEO_ONLY: tuple[MediaKind, ...] = ("video",)


class MediaReference(NamedTuple):
    """A media id used somewhere in a section.

    Attributes:
        location: Where the id appears, relative to the section, e.g. `image_id`.
        media_id: The id it refers to.
        kinds: The media kinds allowed at that spot.
    """

    location: str
    media_id: str
    kinds: tuple[MediaKind, ...]


class _Section(SiteModel):
    """Fields every section has."""

    id: Slug = Field(description="Unique across the whole site file.")
    hidden: bool = Field(default=False, description="Kept in the file but not rendered.")

    def media_references(self) -> Iterator[MediaReference]:
        """Yield every media id this section refers to. None by default."""
        yield from ()


class HeroSection(_Section):
    """The opening banner of a page."""

    type: Literal["hero"]
    layout: Literal["centered", "split", "cover"] = Field(
        description="How the hero is arranged. cover: the image fills the section, with the "
        "text over it; without an image it is drawn as centered."
    )
    heading: Fillable[Heading] = Field(description="The main headline.")
    subheading: Fillable[ShortText] | None = Field(default=None, description="A supporting line.")
    media_id: Slug | None = Field(default=None, description="A background image or video.")

    def media_references(self) -> Iterator[MediaReference]:
        """Yield the hero image or video, if any."""
        if self.media_id is not None:
            yield MediaReference("media_id", self.media_id, ANY_MEDIA)


class ServiceItem(SiteModel):
    """One service the business offers."""

    name: Fillable[Heading] = Field(description="The service's name.")
    description: Fillable[ShortText] | None = Field(
        default=None, description="A sentence or two on what it covers."
    )
    image_id: Slug | None = Field(default=None, description="An image of the service.")
    icon: IconName | None = Field(
        default=None,
        description="An icon for the service. Shown only when every service in the section "
        "has one and none has an image.",
    )


class ServicesSection(_Section):
    """The services the business offers."""

    type: Literal["services"]
    layout: Literal["grid", "list", "tiles"] = Field(
        description="How the services are arranged. tiles: compact icon-led tiles, for many "
        "short services."
    )
    heading: Fillable[Heading] = Field(description="The section heading.")
    intro: Fillable[ShortText] | None = Field(default=None, description="A line under the heading.")
    items: list[ServiceItem] = Field(min_length=1, description="The services, in display order.")

    def media_references(self) -> Iterator[MediaReference]:
        """Yield each service's image."""
        for index, item in enumerate(self.items):
            if item.image_id is not None:
                yield MediaReference(f"items[{index}].image_id", item.image_id, IMAGE_ONLY)


class HighlightItem(SiteModel):
    """One reason to choose the business: a fact the business supplied.

    Never a licence, an award, a statistic, a guarantee or a years-in-business
    claim unless the intake states it. A fact that is missing is a
    placeholder, never a plausible guess.
    """

    label: Fillable[Title] = Field(description="A few words, e.g. 'Same-day visits'.")
    detail: Fillable[ShortText] | None = Field(
        default=None, description="One sentence more. Shown in the cards layout only."
    )
    icon: IconName | None = Field(default=None, description="An icon for the item.")


class HighlightsSection(_Section):
    """Three to six short reasons to choose the business.

    Every item is a fact supplied by the business. An item must never be a
    licence, an award, a statistic, a guarantee or a years-in-business claim
    unless the intake states it.
    """

    type: Literal["highlights"]
    layout: Literal["strip", "cards"] = Field(
        description="strip: one compact row of icons and labels. cards: a card per item, "
        "with its detail."
    )
    heading: Fillable[Heading] | None = Field(default=None, description="The section heading.")
    items: list[HighlightItem] = Field(
        min_length=3, max_length=6, description="The highlights, in display order: three to six."
    )


class AboutSection(_Section):
    """The business's story."""

    type: Literal["about"]
    layout: Literal["split", "stacked", "overlap"] = Field(
        description="How text and image are arranged. overlap: a large image with the text "
        "on a card overlapping its edge."
    )
    heading: Fillable[Heading] = Field(description="The section heading.")
    body: Fillable[LongText] = Field(description="The about text.")
    image_id: Slug | None = Field(default=None, description="An image beside the text.")

    def media_references(self) -> Iterator[MediaReference]:
        """Yield the about image, if any."""
        if self.image_id is not None:
            yield MediaReference("image_id", self.image_id, IMAGE_ONLY)


class ReviewsSection(_Section):
    """Real reviews the business received. Leave the section out if there are none."""

    type: Literal["reviews"]
    layout: Literal["carousel", "grid", "featured"] = Field(
        description="How the reviews are arranged. featured: the first review, in the order "
        "written here, shown large, and the rest below it. Never chosen by rating."
    )
    heading: Fillable[Heading] = Field(description="The section heading.")
    items: list[Review] = Field(min_length=1, description="The reviews, in display order.")


class GallerySection(_Section):
    """Photos and videos of the business's work."""

    type: Literal["gallery"]
    layout: Literal["grid", "masonry"] = Field(description="How the media are arranged.")
    heading: Fillable[Heading] | None = Field(default=None, description="The section heading.")
    media_ids: list[Slug] = Field(min_length=1, description="The media shown, in display order.")

    def media_references(self) -> Iterator[MediaReference]:
        """Yield every media id in the gallery."""
        for index, media_id in enumerate(self.media_ids):
            yield MediaReference(f"media_ids[{index}]", media_id, ANY_MEDIA)


class ServiceAreaHoursSection(_Section):
    """Where the business works and when. Content comes from `business`."""

    type: Literal["service_area_hours"]
    layout: Literal["side_by_side", "stacked"] = Field(
        description="Whether areas and hours sit side by side or one above the other."
    )
    heading: Fillable[Heading] = Field(description="The section heading.")


class CtaBandSection(_Section):
    """A strip prompting the visitor to take the site's primary action."""

    type: Literal["cta_band"]
    layout: Literal["full_width", "inset", "split"] = Field(
        description="How the band is arranged. split: the text on one side and the action "
        "on the other."
    )
    heading: Fillable[Heading] = Field(description="The prompt.")
    text: Fillable[ShortText] | None = Field(default=None, description="A supporting line.")
    background_image_id: Slug | None = Field(default=None, description="A background image.")

    def media_references(self) -> Iterator[MediaReference]:
        """Yield the background image, if any."""
        if self.background_image_id is not None:
            yield MediaReference("background_image_id", self.background_image_id, IMAGE_ONLY)


class QuoteFormSection(_Section):
    """A form for requesting a quote. Submissions go to `business.lead_email`."""

    type: Literal["quote_form"]
    layout: Literal["split", "centered"] = Field(description="How the form is arranged.")
    heading: Fillable[Heading] = Field(description="The section heading.")
    intro: Fillable[ShortText] | None = Field(default=None, description="A line above the form.")


class BookingSection(_Section):
    """Online booking through `business.booking_url`, which must be set."""

    type: Literal["booking"]
    layout: Literal["embed", "button"] = Field(
        description="Embed the booking page, or link to it with a button."
    )
    heading: Fillable[Heading] = Field(description="The section heading.")
    intro: Fillable[ShortText] | None = Field(default=None, description="A line above the booking.")


class LocationSection(_Section):
    """Where the business is and how to get there, for a business customers visit.

    The address, phone, opening hours and directions link come from `business`,
    which must have an address.
    """

    type: Literal["location"]
    layout: Literal["split", "card"] = Field(
        description="split: the details beside the image (stacked on phones). card: the "
        "details on one centred card, with no image."
    )
    heading: Fillable[Heading] | None = Field(default=None, description="The section heading.")
    intro: Fillable[ShortText] | None = Field(default=None, description="A line under the heading.")
    notes: Fillable[ShortText] | None = Field(
        default=None,
        description="One or two sentences on parking, transit or access, as the business "
        "states them.",
    )
    image_id: Slug | None = Field(
        default=None, description="A photo of the storefront. Shown in the split layout."
    )

    def media_references(self) -> Iterator[MediaReference]:
        """Yield the storefront image, if any."""
        if self.image_id is not None:
            yield MediaReference("image_id", self.image_id, IMAGE_ONLY)


class PriceItem(SiteModel):
    """One thing on a menu or price list, with its price.

    Prices are facts supplied by the business: never invented, estimated or
    rounded. A price the intake does not give is a placeholder, never a guess.
    """

    name: Fillable[Heading] = Field(description="The item's name.")
    description: Fillable[ShortText] | None = Field(
        default=None, description="A sentence on what it is."
    )
    price: Fillable[Price] = Field(
        description="The price as the business writes it, up to 24 characters: '$14', "
        "'from $45', 'Market price'. A fact from the business, never a guess: a placeholder "
        "until it is supplied."
    )
    duration: Fillable[Duration] | None = Field(
        default=None, description="How long it takes, e.g. '45 min', for services."
    )


class PriceGroup(SiteModel):
    """A group of items on a price list: 'Starters', 'Gel manicures'."""

    name: Fillable[Title] = Field(description="The group's name.")
    note: Fillable[ShortText] | None = Field(default=None, description="A line under the name.")
    items: list[PriceItem] = Field(
        min_length=1, max_length=40, description="The items, in display order: one to forty."
    )


class PriceListSection(_Section):
    """A menu or price list.

    Every price is a fact supplied by the business: never invented, and a
    missing price is a placeholder, never a guess.
    """

    type: Literal["price_list"]
    layout: Literal["columns", "cards"] = Field(
        description="columns: items in columns, each name joined to its price by a dotted "
        "leader. cards: a card per group."
    )
    heading: Fillable[Heading] | None = Field(default=None, description="The section heading.")
    intro: Fillable[ShortText] | None = Field(default=None, description="A line under the heading.")
    groups: list[PriceGroup] = Field(
        min_length=1, max_length=12, description="The groups, in display order: one to twelve."
    )


class TeamMember(SiteModel):
    """One person on the team, as the business names them.

    Every member is a real person the business named, with the role it gave.
    Never invent a person, a role, a qualification or a years-of-experience
    claim. A name or role the intake does not give is a placeholder.
    """

    name: Fillable[Title] = Field(description="The person's name, as the business gives it.")
    role: Fillable[Title] = Field(
        description="Their role, as the business states it: 'Senior stylist', 'Head chef'."
    )
    bio: Fillable[ShortText] | None = Field(
        default=None,
        description="A few sentences about them, from the business or the person. No invented "
        "qualifications or years of experience.",
    )
    photo_id: Slug | None = Field(
        default=None,
        description="A photo of them, cropped square. Shown only when every member in the "
        "section has one.",
    )
    booking_url: HttpsUrl | None = Field(
        default=None,
        description="Their own booking page, where customers book with them. Shown as a "
        "button only when every member in the section has one.",
    )


class TeamSection(_Section):
    """The people customers meet: stylists, therapists, chefs, coaches.

    Members are real people named by the business. Never invent a person, a
    role, a qualification or a years-of-experience claim; a missing name or
    role is a placeholder, never a guess.
    """

    type: Literal["team"]
    layout: Literal["grid", "list"] = Field(
        description="grid: a card per person, photo on top. list: compact rows, a small round "
        "photo beside the name and role."
    )
    heading: Fillable[Heading] | None = Field(default=None, description="The section heading.")
    intro: Fillable[ShortText] | None = Field(default=None, description="A line under the heading.")
    members: list[TeamMember] = Field(
        min_length=1, max_length=24, description="The people, in display order: one to 24."
    )

    def media_references(self) -> Iterator[MediaReference]:
        """Yield each member's photo."""
        for index, member in enumerate(self.members):
            if member.photo_id is not None:
                yield MediaReference(f"members[{index}].photo_id", member.photo_id, IMAGE_ONLY)


class VideoFile(SiteModel):
    """A video from the site's own media, played in the page."""

    kind: Literal["file"] = Field(description="Always 'file'.")
    media_id: Slug = Field(
        description="The id of a video in media. It must have a poster: nothing loads before "
        "the visitor presses play, so the poster is what the section shows."
    )


class VideoLink(SiteModel):
    """A video on YouTube, Vimeo, Instagram or TikTok, opened on the provider's site.

    The page holds only the local poster and a plain link: nothing from the
    provider loads until the visitor follows it, in a new tab.
    """

    kind: Literal["link"] = Field(description="Always 'link'.")
    url: VideoLinkUrl = Field(
        description="The video's address, as the provider's share button gives it: YouTube "
        "(youtube.com/watch?v=<id>, youtu.be/<id> or youtube.com/shorts/<id>, with its si "
        "or t parameter), Vimeo (vimeo.com/<number>, or vimeo.com/<number>/<hash> when "
        "unlisted), Instagram (instagram.com/p/<code> or /reel/<code>) or TikTok "
        "(tiktok.com/@<account>/video/<number> or vm.tiktok.com/<code>)."
    )
    poster_id: Slug = Field(
        description="An image from media shown with a play button. The provider's own "
        "thumbnail is never fetched."
    )


class VideoSection(_Section):
    """One featured video: a promo, a tour of the shop, a chef at work.

    It never plays by itself: a file plays only when the visitor presses
    play, and a link opens the provider's page in a new tab.
    """

    type: Literal["video"]
    layout: Literal["wide", "split"] = Field(
        description="wide: the video across the content width, the heading and text above it. "
        "split: the text beside the video (stacked on phones)."
    )
    heading: Fillable[Heading] | None = Field(default=None, description="The section heading.")
    text: Fillable[ShortText] | None = Field(
        default=None, description="A line or two about the video."
    )
    source: Annotated[VideoFile | VideoLink, Field(discriminator="kind")] = Field(
        description="The video: a file from media, or a YouTube, Vimeo, Instagram or TikTok link."
    )

    def media_references(self) -> Iterator[MediaReference]:
        """Yield the video file, or the link's poster."""
        if isinstance(self.source, VideoFile):
            yield MediaReference("source.media_id", self.source.media_id, VIDEO_ONLY)
        else:
            yield MediaReference("source.poster_id", self.source.poster_id, IMAGE_ONLY)


class BeforeAfterPair(SiteModel):
    """One job, before and after: two photos of the same thing, and what was done.

    The caption is the business's own words about the job. Never invent a
    result, a time or a promise ("transformed in one day"): a caption the
    intake does not give is a placeholder.
    """

    before_id: Slug = Field(description="The id of the image showing it before.")
    after_id: Slug = Field(description="The id of the image showing it after.")
    caption: Fillable[Heading] = Field(
        description="What was done, as the business states it, up to 120 characters."
    )
    before_alt: AltText | None = Field(
        default=None,
        description="Alt text for the before image here, in place of the image's own.",
    )
    after_alt: AltText | None = Field(
        default=None,
        description="Alt text for the after image here, in place of the image's own.",
    )


class BeforeAfterSection(_Section):
    """Before-and-after photos of the business's work: one to six pairs.

    Each image is labelled "Before" or "After" in text, never only by its
    position. Captions are facts from the business, never an invented result.
    """

    type: Literal["before_after"]
    layout: Literal["wipe", "side_by_side"] = Field(
        description="wipe: the after photo sweeps across the before as the pair crosses the "
        "screen (side by side without motion). side_by_side: the two photos next to each "
        "other (stacked on phones)."
    )
    heading: Fillable[Heading] | None = Field(default=None, description="The section heading.")
    intro: Fillable[ShortText] | None = Field(default=None, description="A line under the heading.")
    pairs: list[BeforeAfterPair] = Field(
        min_length=1, max_length=6, description="The pairs, in display order: one to six."
    )

    def media_references(self) -> Iterator[MediaReference]:
        """Yield each pair's two images."""
        for index, pair in enumerate(self.pairs):
            yield MediaReference(f"pairs[{index}].before_id", pair.before_id, IMAGE_ONLY)
            yield MediaReference(f"pairs[{index}].after_id", pair.after_id, IMAGE_ONLY)


class FaqItem(SiteModel):
    """One question and its answer."""

    question: Fillable[Heading] = Field(description="The question.")
    answer: Fillable[LongText] = Field(description="The answer.")


class FaqSection(_Section):
    """Frequently asked questions."""

    type: Literal["faq"]
    layout: Literal["accordion", "two_column"] = Field(description="How the questions are shown.")
    heading: Fillable[Heading] = Field(description="The section heading.")
    items: list[FaqItem] = Field(min_length=1, description="The questions, in display order.")


SECTION_TYPES: tuple[type[_Section], ...] = (
    HeroSection,
    HighlightsSection,
    ServicesSection,
    AboutSection,
    ReviewsSection,
    GallerySection,
    ServiceAreaHoursSection,
    CtaBandSection,
    QuoteFormSection,
    BookingSection,
    FaqSection,
    LocationSection,
    PriceListSection,
    TeamSection,
    VideoSection,
    BeforeAfterSection,
)

Section = Annotated[
    HeroSection
    | HighlightsSection
    | ServicesSection
    | AboutSection
    | ReviewsSection
    | GallerySection
    | ServiceAreaHoursSection
    | CtaBandSection
    | QuoteFormSection
    | BookingSection
    | FaqSection
    | LocationSection
    | PriceListSection
    | TeamSection
    | VideoSection
    | BeforeAfterSection,
    Field(discriminator="type"),
]
"""Any section, told apart by its `type`."""


def _layouts() -> dict[str, tuple[str, ...]]:
    """Read each section type's allowed layouts from its model."""
    layouts: dict[str, tuple[str, ...]] = {}
    for model in SECTION_TYPES:
        (type_name,) = get_args(model.model_fields["type"].annotation)
        layouts[type_name] = get_args(model.model_fields["layout"].annotation)
    return layouts


SECTION_LAYOUTS: dict[str, tuple[str, ...]] = _layouts()
"""Each section type mapped to its allowed layouts, read from the models."""
