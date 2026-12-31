"""The request and response bodies of the build routes.

Each response is built from the service's view by `from_view`, so a change to
`taban-domain` never silently changes the API.
"""

from __future__ import annotations

from datetime import datetime  # noqa: TC003 — pydantic resolves the annotation at runtime
from typing import TYPE_CHECKING, Self
from uuid import UUID  # noqa: TC003 — pydantic resolves the annotation at runtime

from pydantic import BaseModel, ConfigDict, Field, model_validator

from taban_domain import (
    BuildFailure,
    BuildMode,
    BuildStatus,
    base_url_problem,
)

if TYPE_CHECKING:
    from taban_services import BuildView


class NewBuildIn(BaseModel):
    """A build to start."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    mode: BuildMode = Field(
        description=(
            "publish refuses a placeholder or a missing media file; preview shows each "
            "placeholder as a badge, draws a stand-in for each missing media file, and "
            "tells search engines to stay out."
        )
    )
    base_url: str | None = Field(
        default=None,
        min_length=1,
        max_length=2000,
        description=(
            "The site's address, such as https://example.com. Needed to publish, and then "
            "exactly https:// and the host, with or without one closing slash: no path, query, "
            "fragment or credentials, in lower case, and in punycode if the host is not ASCII. "
            "A port other than 443 is allowed. Optional in a preview, and then http or https "
            "with no credentials, query or fragment."
        ),
    )

    @model_validator(mode="after")
    def _base_url_fits_mode(self) -> Self:
        problem = base_url_problem(self.mode, self.base_url)
        if problem is not None:
            raise ValueError(problem)
        return self


class BuildReasonOut(BaseModel):
    """Why a build was refused or failed, or a media file it stood in for."""

    model_config = ConfigDict(frozen=True)

    code: str = Field(
        description=(
            "What kind of reason: placeholder, media.missing, media.invalid, "
            "media.unsafe_key, media.stand_in, site_file.invalid, interrupted, internal…"
        )
    )
    message: str = Field(description="What happened, for a person.")
    location: str | None = Field(
        description="Where in the site file, such as business.service_areas[2]."
    )
    media: str | None = Field(description="The media id it is about.")


class BuildOutputOut(BaseModel):
    """What a succeeded build wrote."""

    model_config = ConfigDict(frozen=True)

    hash: str = Field(
        description=(
            "The SHA-256 of the output's sorted list of paths and file hashes: two builds "
            "with the same hash wrote byte-identical files."
        )
    )
    file_count: int = Field(description="How many files.")
    bytes: int = Field(description="Their total size.")
    kept: bool = Field(description="Whether the output folder is still kept.")


class BuildOut(BaseModel):
    """A build: what was asked for, where it is, and how it ended."""

    model_config = ConfigDict(frozen=True)

    id: UUID = Field(description="The build's id.")
    site_id: UUID = Field(description="The site.")
    version_id: UUID = Field(description="The version built.")
    mode: BuildMode = Field(description="Publish or preview.")
    base_url: str | None = Field(description="The site's address it was built for.")
    year: int = Field(description="The footer's copyright year it was built with.")
    requested_by: UUID = Field(description="The team member who started it.")
    requested_at: datetime = Field(description="When it was started.")
    status: BuildStatus = Field(
        description="queued or running until it ends; then succeeded, refused or failed."
    )
    failure: BuildFailure | None = Field(description="Why it failed, when it did.")
    reasons: list[BuildReasonOut] = Field(
        description="Why it was refused or failed, or each media file it stood in for."
    )
    log: str = Field(
        description=(
            "What the builder printed, at most 65,536 characters, its work folder shown as <work>."
        )
    )
    exit_code: int | None = Field(description="The builder's exit code; null if it never ran.")
    started_at: datetime | None = Field(description="When the builder started.")
    finished_at: datetime | None = Field(description="When the build ended.")
    output: BuildOutputOut | None = Field(description="What it wrote, when it succeeded.")

    @classmethod
    def from_view(cls, view: BuildView) -> Self:
        """Build the response from the service's view of a build."""
        build, result = view.record.build, view.record.result
        return cls(
            id=build.id,
            site_id=build.site_id,
            version_id=build.version_id,
            mode=build.mode,
            base_url=build.base_url,
            year=build.year,
            requested_by=build.requested_by,
            requested_at=build.requested_at,
            status=view.status,
            failure=None if result is None else result.failure,
            reasons=[]
            if result is None
            else [BuildReasonOut.model_validate(reason.model_dump()) for reason in result.reasons],
            log="" if result is None else result.log,
            exit_code=None if result is None else result.exit_code,
            started_at=None if result is None else result.started_at,
            finished_at=None if result is None else result.finished_at,
            output=None
            if result is None or result.output is None
            else BuildOutputOut(
                hash=result.output.hash,
                file_count=result.output.file_count,
                bytes=result.output.bytes,
                kept=view.output_kept,
            ),
        )
