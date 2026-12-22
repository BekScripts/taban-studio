"""Sites and their saved versions.

A client can have more than one site. Every save of a site file is a new,
immutable version; the site points at its current one.
"""

from datetime import datetime
from typing import Annotated
from uuid import UUID

from pydantic import JsonValue, PositiveInt, StringConstraints

from taban_domain.records._base import Name, RecordModel
from taban_domain.site_file.site import SiteFile

SiteName = Name
"""A site's name, for the team: trimmed, 1 to 200 characters."""

VersionNote = Annotated[str, StringConstraints(strip_whitespace=True, max_length=500)]
"""An optional note saved with a version, up to 500 characters."""


class Site(RecordModel):
    """A stored site.

    Attributes:
        id: The site's id.
        client_id: The client it belongs to.
        name: The site's name, for the team.
        current_version_id: The version the site shows now; None until the
            first save.
        created_at: When the site was added.
        updated_at: When the site last changed, including its last save.
    """

    id: UUID
    client_id: UUID
    name: str
    current_version_id: UUID | None
    created_at: datetime
    updated_at: datetime


class SiteVersionSummary(RecordModel):
    """One saved version of a site file, without the file.

    Attributes:
        id: The version's id.
        site_id: The site it belongs to.
        number: 1, 2, 3… within its site, in the order they were saved.
        schema_version: The site file's `schema_version` as stored.
        note: The note saved with it.
        saved_by: The team member who saved it.
        saved_at: When it was saved.
    """

    id: UUID
    site_id: UUID
    number: PositiveInt
    schema_version: PositiveInt
    note: str | None
    saved_by: UUID
    saved_at: datetime


class StoredSiteVersion(SiteVersionSummary):
    """A saved version with its site file exactly as stored, not yet read.

    Attributes:
        site_file: The stored JSON. Read it with `parse_site_file`, which
            brings an older `schema_version` up to date.
    """

    site_file: dict[str, JsonValue]


class SiteVersion(SiteVersionSummary):
    """A saved version with its site file read and at the current schema version.

    Attributes:
        site_file: The site file. `schema_version` still says what is stored.
    """

    site_file: SiteFile
