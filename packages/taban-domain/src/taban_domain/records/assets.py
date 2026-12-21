"""Asset records: what is known about an uploaded image or video. No file bytes."""

from datetime import datetime
from typing import Annotated, Literal, Self
from uuid import UUID

from pydantic import PositiveInt, StringConstraints, model_validator

from taban_domain.records._base import RecordModel
from taban_domain.site_file._types import StorageKey

AssetKind = Literal["image", "video"]
"""What an asset is."""

ContentType = Annotated[
    str, StringConstraints(pattern=r"^(image|video)/[a-z0-9][a-z0-9.+-]*$", max_length=100)
]
"""A media type such as image/jpeg or video/mp4."""


class NewAsset(RecordModel):
    """An asset to record.

    Attributes:
        client_id: The client it belongs to.
        site_id: The client's site it belongs to, if it belongs to one.
        storage_key: Where the file is in file storage, in the site file's
            safe key format. Unique.
        kind: Image or video.
        content_type: The file's media type; its top-level type is the kind.
        size_bytes: The file's size.
        width: The width in pixels, when known; given with the height.
        height: The height in pixels, when known; given with the width.
    """

    client_id: UUID
    site_id: UUID | None = None
    storage_key: StorageKey
    kind: AssetKind
    content_type: ContentType
    size_bytes: PositiveInt
    width: PositiveInt | None = None
    height: PositiveInt | None = None

    @model_validator(mode="after")
    def _consistent(self) -> Self:
        if not self.content_type.startswith(f"{self.kind}/"):
            raise ValueError(f"content_type must start with {self.kind}/ for this kind")
        if (self.width is None) != (self.height is None):
            raise ValueError("give both width and height, or neither")
        return self


class AssetRecord(NewAsset):
    """A stored asset record.

    Attributes:
        id: The asset's id.
        created_by: The team member who added it.
        created_at: When it was added.
    """

    id: UUID
    created_by: UUID
    created_at: datetime
