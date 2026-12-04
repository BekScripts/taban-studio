"""Media assets: photos and videos the site refers to by id."""

from typing import Annotated, Literal

from pydantic import Field

from solise_domain.site_file._base import SiteModel
from solise_domain.site_file._types import AltText, Slug, StorageKey


class ImageAsset(SiteModel):
    """A photo. Alt text is required."""

    id: Slug = Field(description="Unique among the site's media; sections refer to it.")
    kind: Literal["image"] = Field(description="Always 'image'.")
    storage_key: StorageKey = Field(description="Where the file lives in file storage.")
    alt: AltText = Field(description="What the image shows, for people who cannot see it.")
    width: int = Field(gt=0, description="Width in pixels.")
    height: int = Field(gt=0, description="Height in pixels.")


class VideoAsset(SiteModel):
    """A video, optionally with a poster image shown before it plays."""

    id: Slug = Field(description="Unique among the site's media; sections refer to it.")
    kind: Literal["video"] = Field(description="Always 'video'.")
    storage_key: StorageKey = Field(description="Where the file lives in file storage.")
    alt: AltText | None = Field(default=None, description="A short description of the video.")
    width: int = Field(gt=0, description="Width in pixels.")
    height: int = Field(gt=0, description="Height in pixels.")
    poster_id: Slug | None = Field(
        default=None, description="The id of an image asset shown before the video plays."
    )


MediaAsset = Annotated[ImageAsset | VideoAsset, Field(discriminator="kind")]
"""Any media asset, told apart by its `kind`."""

MediaKind = Literal["image", "video"]
