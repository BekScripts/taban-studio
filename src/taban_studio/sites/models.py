"""The request and response bodies of the site routes.

Each response is built from the domain model by `from_domain`, so a change to
`taban-domain` never silently changes the API.
"""

from __future__ import annotations

from datetime import datetime  # noqa: TC003 — pydantic resolves the annotation at runtime
from typing import TYPE_CHECKING, Self
from uuid import UUID  # noqa: TC003 — pydantic resolves the annotation at runtime

from pydantic import BaseModel, ConfigDict, Field, JsonValue

from taban_domain import SiteName, VersionNote  # noqa: TC001 — pydantic reads them

if TYPE_CHECKING:
    from taban_domain import ResultPage, Site, SiteVersion, SiteVersionSummary

SITE_FILE_DESCRIPTION = (
    "A site file, as described by contracts/site-file.schema.json. Checked by the API, "
    "never by this schema: an older schema_version is accepted and migrated."
)


class NewSiteIn(BaseModel):
    """A site to add to a client."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    name: SiteName = Field(description="The site's name, for the team.")


class SiteOut(BaseModel):
    """A site."""

    model_config = ConfigDict(frozen=True)

    id: UUID = Field(description="The site's id.")
    client_id: UUID = Field(description="The client it belongs to.")
    name: str = Field(description="The site's name, for the team.")
    current_version_id: UUID | None = Field(
        description="The version the site shows now; null until the first save."
    )
    created_at: datetime = Field(description="When the site was added.")
    updated_at: datetime = Field(description="When the site last changed or was saved.")

    @classmethod
    def from_domain(cls, site: Site) -> Self:
        """Build the response from the domain model."""
        return cls.model_validate(site.model_dump())


class SiteVersionSummaryOut(BaseModel):
    """One saved version of a site file, without the file."""

    model_config = ConfigDict(frozen=True)

    id: UUID = Field(description="The version's id.")
    site_id: UUID = Field(description="The site it belongs to.")
    number: int = Field(description="1, 2, 3… within its site, in the order they were saved.")
    schema_version: int = Field(
        description="The site file's schema_version as stored, which may be older than current."
    )
    note: str | None = Field(description="The note saved with it.")
    saved_by: UUID = Field(description="The Supabase user id of the team member who saved it.")
    saved_at: datetime = Field(description="When it was saved.")

    @classmethod
    def from_domain(cls, version: SiteVersionSummary) -> Self:
        """Build the response from the domain model."""
        return cls.model_validate(version.model_dump(exclude={"site_file"}))


class SiteVersionOut(SiteVersionSummaryOut):
    """One saved version of a site file, with the file."""

    site_file: dict[str, JsonValue] = Field(
        description="The site file, always at the current schema_version: an older stored "
        "file is migrated when it is read. See contracts/site-file.schema.json."
    )

    @classmethod
    def from_version(cls, version: SiteVersion) -> Self:
        """Build the response from a read version."""
        summary = version.model_dump(exclude={"site_file"})
        return cls.model_validate(
            {**summary, "site_file": version.site_file.model_dump(mode="json")}
        )


class SiteDetail(SiteOut):
    """A site with its current version."""

    current_version: SiteVersionOut | None = Field(
        description="The version the site shows now, with its file; null until the first save."
    )


class VersionPage(BaseModel):
    """One page of a site's versions, newest first."""

    model_config = ConfigDict(frozen=True)

    items: list[SiteVersionSummaryOut] = Field(description="The versions on this page.")
    has_more: bool = Field(
        description="Whether older versions follow: ask again with before set to the last "
        "item's number."
    )

    @classmethod
    def from_domain(cls, page: ResultPage[SiteVersionSummary]) -> Self:
        """Build the response from a page of versions."""
        return cls(
            items=[SiteVersionSummaryOut.from_domain(item) for item in page.items],
            has_more=page.has_more,
        )


class NewVersionIn(BaseModel):
    """A site file to save as the site's new current version."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    base_version_id: UUID | None = Field(
        description="The version this file was based on: the site's current version when it "
        "was read. Required; null only for a site's first save. If the site has moved on "
        "since, the save is refused with 409 site_version.conflict."
    )
    site_file: dict[str, JsonValue] = Field(description=SITE_FILE_DESCRIPTION)
    note: VersionNote | None = Field(
        default=None, description="An optional note about this version, up to 500 characters."
    )
