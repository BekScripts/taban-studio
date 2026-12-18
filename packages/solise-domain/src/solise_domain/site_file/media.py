"""Media assets: photos and videos the site refers to by id."""

from typing import Annotated, Literal

from pydantic import Field, StrictInt

from solise_domain.site_file._base import SiteModel
from solise_domain.site_file._types import (
    AltText,
    CaptionsKey,
    Label,
    LanguageTag,
    Slug,
    StorageKey,
)


class ImageAsset(SiteModel):
    """A photo. Alt text is required."""

    id: Slug = Field(description="Unique among the site's media; sections refer to it.")
    kind: Literal["image"] = Field(description="Always 'image'.")
    storage_key: StorageKey = Field(
        description="Relative key in file storage, such as clients/acme/van.jpg."
    )
    alt: AltText = Field(description="What the image shows, for people who cannot see it.")
    width: StrictInt = Field(gt=0, description="Width in pixels, a whole number.")
    height: StrictInt = Field(gt=0, description="Height in pixels, a whole number.")


class Captions(SiteModel):
    """A captions file for a video, in WebVTT."""

    storage_key: CaptionsKey = Field(
        description="Relative key of the .vtt file in file storage, such as "
        "clients/acme/tour.en.vtt."
    )
    language: LanguageTag = Field(description="The captions' language, such as en or en-US.")
    label: Label = Field(
        description="The name the player's captions menu shows, such as 'English'."
    )


class VideoAsset(SiteModel):
    """A video, optionally with a poster image shown before it plays."""

    id: Slug = Field(description="Unique among the site's media; sections refer to it.")
    kind: Literal["video"] = Field(description="Always 'video'.")
    storage_key: StorageKey = Field(
        description="Relative key in file storage, such as clients/acme/van.jpg."
    )
    alt: AltText | None = Field(default=None, description="A short description of the video.")
    width: StrictInt = Field(gt=0, description="Width in pixels, a whole number.")
    height: StrictInt = Field(gt=0, description="Height in pixels, a whole number.")
    poster_id: Slug | None = Field(
        default=None, description="The id of an image asset shown before the video plays."
    )
    captions: Captions | None = Field(
        default=None,
        description="Captions for the video. Offered wherever it plays, off until the viewer "
        "turns them on.",
    )


MediaAsset = Annotated[ImageAsset | VideoAsset, Field(discriminator="kind")]
"""Any media asset, told apart by its `kind`."""

MediaKind = Literal["image", "video"]
