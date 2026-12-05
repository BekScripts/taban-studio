"""Media assets: photos and videos the site refers to by id."""

from typing import Annotated, Literal

from pydantic import Field, StrictInt

from solise_domain.site_file._base import SiteModel
from solise_domain.site_file._types import AltText, Slug, StorageKey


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


MediaAsset = Annotated[ImageAsset | VideoAsset, Field(discriminator="kind")]
"""Any media asset, told apart by its `kind`."""

MediaKind = Literal["image", "video"]
