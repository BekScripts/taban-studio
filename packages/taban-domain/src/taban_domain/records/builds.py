"""Builds: a saved site version made into a folder of static files, and what happened.

A build is requested by a team member for one version, in one mode. Its record
is written when it is requested and never changed; its result is a second
record, written once when it ends. Both are kept for good. A build's output
folder is a cache: the record holds every input, so the same build can be
made again, and the hash of its output to prove it.
"""

import re
from datetime import datetime
from typing import Annotated, Literal, Self
from urllib.parse import urlsplit
from uuid import UUID

from pydantic import (
    AnyUrl,
    Field,
    NonNegativeInt,
    PositiveInt,
    StringConstraints,
    model_validator,
)

from taban_domain.records._base import RecordModel

BuildMode = Literal["publish", "preview"]
"""`publish` refuses a placeholder or a missing media file; `preview` shows each
placeholder as a badge, draws a stand-in for each missing media file, and tells
search engines to stay out."""

BuildOutcome = Literal["succeeded", "refused", "failed"]
"""How a build ended: with an output folder; refused because the site is not
ready (a placeholder, a missing media file); or failed for any other reason."""

BuildFailure = Literal[
    "builder_error", "builder_crashed", "timed_out", "interrupted", "output_error", "internal"
]
"""Why a build failed, when it did.

- `builder_error`: the builder stopped on its input: an invalid site file, a
  media file that is not what the site file says, an unsafe storage key.
- `builder_crashed`: the builder failed in a way it did not expect, or left
  no report.
- `timed_out`: the build ran past its time limit and was stopped.
- `interrupted`: the API stopped while the build was waiting or running.
- `output_error`: the build finished but its output could not be kept.
- `internal`: the build service itself failed: a bug.
"""

BuildStatus = Literal["queued", "running", "succeeded", "refused", "failed"]
"""Where a build is: waiting its turn, running, or ended with its outcome."""

KEEP_LATEST_OUTPUTS = 3
"""How many of each site's newest succeeded outputs are kept, per mode."""

KEEP_OUTPUTS_DAYS = 14
"""How long any other succeeded output is kept, in days after it finished."""

BuildYear = Annotated[int, Field(ge=2000, le=9999)]
"""The footer's copyright year, passed to the builder so a rebuild is identical."""

BaseUrl = Annotated[str, StringConstraints(min_length=1, max_length=2000)]
"""A site's address, such as https://example.com."""

ReasonCode = Annotated[
    str, StringConstraints(pattern=r"^[a-z][a-z_]*(\.[a-z][a-z_]*)*$", max_length=50)
]
"""What kind of reason: the builder's codes (`placeholder`, `media.missing`,
`media.invalid`, …) and the build service's own (`media.stand_in`)."""

LOG_LIMIT = 65_536
"""The most characters a build's log keeps."""

REASON_LIMIT = 500
"""The most reasons a build result keeps."""

MESSAGE_LIMIT = 10_000
"""The most characters one reason's message keeps."""

_HASH = re.compile(r"^[0-9a-f]{64}$")


def _is_https_origin(address: str) -> bool:
    """Whether the text is exactly an `https://` origin, with or without one closing slash.

    The builder's own rule (`isHttpsOrigin` in `web/apps/builder/src/build.ts`),
    which wins if the two disagree. pydantic's URL parser follows the same
    standard as the builder's `URL`; `urllib.parse` does not. They differ only
    on `xn--` names, all of which the builder refuses: see `known_differences`
    in `fixtures/publish-addresses.json`.
    """
    try:
        url = AnyUrl(address)
    except ValueError:  # Its text repeats the address: never chain or log it.
        return False
    port = "" if url.port in (None, 443) else f":{url.port}"
    origin = f"https://{url.host}{port}"
    return url.scheme == "https" and address in (origin, f"{origin}/")


def base_url_problem(mode: BuildMode, base_url: str | None) -> str | None:
    """Say what is wrong with a build's base URL, or return None when it is fine.

    A publish build needs exactly an `https://` origin, with or without one
    closing slash, as the builder does: no path, query, fragment or
    credentials, and nothing a URL parser would tidy, such as a capital or
    `:443`. Only the form is checked, not whether the domain exists. A preview
    build may have no address, or an `http://` or `https://` one with no
    credentials, query or fragment.

    Args:
        mode: The build's mode.
        base_url: The address, or None.

    Returns:
        A sentence for a person, naming the rule broken; never the address.
    """
    if mode == "publish":
        if base_url is None:
            return "A publish build needs the site's address."
        if not _is_https_origin(base_url):
            return (
                "A site is published at exactly an https:// address and its host, such as "
                "https://example.com: no path, query, fragment, user name or password."
            )
        return None
    if base_url is None:
        return None
    try:
        parts = urlsplit(base_url)
        parts.port  # noqa: B018 - reading it checks the port is a number
    except ValueError:
        return "The site's address is not a URL."
    if parts.scheme not in ("http", "https"):
        return "The site's address must start with http:// or https://."
    if not parts.hostname:
        return "The site's address has no host."
    if parts.username is not None or parts.password is not None:
        return "The site's address may not hold a user name or password."
    if parts.query or base_url.rstrip().endswith("?"):
        return "The site's address may not have a query."
    if parts.fragment or "#" in base_url:
        return "The site's address may not have a fragment."
    if any(character.isspace() for character in base_url):
        return "The site's address may not hold spaces."
    return None


class _BuildRequest(RecordModel):
    """What a build was asked for with: the fields a new and a stored build share.

    Attributes:
        site_id: The site.
        version_id: The site's version to build.
        mode: Publish or preview.
        base_url: The site's address. Needed to publish; optional in a preview.
        year: The footer's copyright year: the year the build was asked for.
        requested_by: The team member who asked for it.
        preview_link: Whether it is for a link a client opens: every page then
            carries the preview banner and the robots meta tag, the output has
            a `_headers` file, and no placeholder shows its own note. Only in
            preview mode.
    """

    site_id: UUID
    version_id: UUID
    mode: BuildMode
    base_url: BaseUrl | None = None
    year: BuildYear
    requested_by: UUID
    preview_link: bool = False


class NewBuild(_BuildRequest):
    """A build to record, as a team member asked for it.

    Its address must fit its mode: see `base_url_problem`.
    """

    @model_validator(mode="after")
    def _base_url_fits_mode(self) -> Self:
        problem = base_url_problem(self.mode, self.base_url)
        if problem is not None:
            raise ValueError(problem)
        if self.preview_link and self.mode != "preview":
            raise ValueError("only a preview build can be for a preview link")
        return self


class Build(_BuildRequest):
    """A stored build request.

    Its address is not checked again: records are kept for good, and one
    stored under an older rule must still load.

    Attributes:
        id: The build's id.
        requested_at: When it was asked for.
    """

    id: UUID
    requested_at: datetime


class BuildReason(RecordModel):
    """One thing a build has to say: why it stopped, or a media file it stood in for.

    Attributes:
        code: What kind of reason.
        message: Written for the team. It may quote the site file (a
            placeholder's note, a media id), so it is stored and shown to the
            team, never logged.
        location: Where in the site file, such as `business.service_areas[2]`.
        media: The media id it is about.
    """

    code: ReasonCode
    message: Annotated[str, StringConstraints(max_length=MESSAGE_LIMIT)]
    location: Annotated[str, StringConstraints(max_length=500)] | None = None
    media: Annotated[str, StringConstraints(max_length=200)] | None = None


class BuildOutput(RecordModel):
    """What a finished build wrote.

    Attributes:
        hash: The SHA-256 of the output's manifest (see `output_hash`): equal
            for two builds exactly when their files are byte for byte equal.
        file_count: How many files.
        bytes: Their total size.
    """

    hash: Annotated[str, StringConstraints(pattern=_HASH.pattern)]
    file_count: PositiveInt
    bytes: NonNegativeInt


class NewBuildResult(RecordModel):
    """How a build ended, to record once.

    Attributes:
        build_id: The build.
        outcome: Succeeded, refused or failed.
        failure: Why it failed; set exactly when it failed.
        reasons: Why it was refused or failed, or what it stood in for.
        log: What the builder printed, cut to `LOG_LIMIT` characters, with
            the work folder's path replaced. Stored and shown to the team,
            never logged: it may quote the site file.
        exit_code: The builder's exit code; None if it never ran or was killed.
        started_at: When the builder started; None if it never did.
        output: What it wrote; set exactly when it succeeded.
    """

    build_id: UUID
    outcome: BuildOutcome
    failure: BuildFailure | None = None
    reasons: tuple[BuildReason, ...] = Field(default=(), max_length=REASON_LIMIT)
    log: Annotated[str, StringConstraints(max_length=LOG_LIMIT)] = ""
    exit_code: int | None = None
    started_at: datetime | None = None
    output: BuildOutput | None = None

    @model_validator(mode="after")
    def _consistent(self) -> Self:
        if (self.outcome == "failed") != (self.failure is not None):
            raise ValueError("give a failure exactly when the build failed")
        if (self.outcome == "succeeded") != (self.output is not None):
            raise ValueError("give the output exactly when the build succeeded")
        return self


class BuildResult(NewBuildResult):
    """A stored build result.

    Attributes:
        finished_at: When the build ended.
    """

    finished_at: datetime


class BuildRecord(RecordModel):
    """A build with its result, once it has one.

    Attributes:
        build: The build as requested.
        result: How it ended; None while it waits or runs.
    """

    build: Build
    result: BuildResult | None


def outputs_to_remove(
    kept: frozenset[UUID],
    *,
    latest: frozenset[UUID],
    recent: frozenset[UUID],
    published: frozenset[UUID],
) -> frozenset[UUID]:
    """Choose which kept build outputs to delete.

    An output stays while it is one of its site's `KEEP_LATEST_OUTPUTS` newest
    succeeded outputs in its mode, or published, or finished within
    `KEEP_OUTPUTS_DAYS`. Everything else, including a folder with no build
    record, is deleted. The build records themselves are never deleted: the
    output can be built again from one.

    Args:
        kept: Every build whose output is kept now.
        latest: The newest succeeded builds of each site and mode.
        recent: The builds that succeeded within the keeping period.
        published: The builds whose output is, or was, published.

    Returns:
        The builds whose output may be deleted.
    """
    return kept - latest - recent - published
