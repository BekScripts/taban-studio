"""Preview links: make one for a site version, list them, reconcile one, take one down.

Making one runs in the background: it answers 202 at once with its record, and
the caller reads the site's list until its first entry is no longer `pending`.
One that failed or ended unknown is not an HTTP error: the route did what was
asked, and the record says how it ended. The same goes for taking one down,
which answers when it has ended.

With no host, every route here answers 503 before any record is read. Anyone
who has an address can open it, so an address is only ever in a member's answer,
which no cache may keep, and is never logged. Neither is a deploy's id.
"""

from __future__ import annotations

from contextlib import contextmanager
from http import HTTPStatus
from typing import TYPE_CHECKING, Annotated, Final
from uuid import UUID  # noqa: TC003 — FastAPI reads the annotation at runtime

import structlog
from fastapi import APIRouter, Depends, Query, Response

from taban_domain import (
    UNKNOWN_PREVIEW_LIMIT,
    ClientArchivedError,
    CursorError,
    PreviewNotFoundError,
    SiteNotFoundError,
    SiteVersionNotFoundError,
    UnreadableSiteVersionError,
)
from taban_services import (
    CannotRemovePreviewError,
    HostingClaimUnclearError,
    HostingSitePendingError,
    HostUnavailableError,
    OtherSiteError,
    PreviewInProgressError,
    PreviewsBusyError,
    PreviewService,
    RemovalInProgressError,
    TooManyUnknownPreviewsError,
)
from taban_studio.auth import CurrentMember  # noqa: TC001 — FastAPI reads it at runtime
from taban_studio.errors import ApiError, ErrorCode, FieldError, problem_responses
from taban_studio.previews.models import PreviewOut, PreviewPage
from taban_studio.publishes.routes import HOSTING_REFUSALS, RETRY_SECONDS
from taban_studio.sites.routes import unreadable_version
from taban_studio.state import preview_service

if TYPE_CHECKING:
    from collections.abc import Iterator

router = APIRouter(tags=["previews"])
log = structlog.get_logger(__name__)

_REFUSALS: Final[dict[type[Exception], tuple[ErrorCode, HTTPStatus, str]]] = {
    SiteNotFoundError: (
        ErrorCode.SITE_NOT_FOUND,
        HTTPStatus.NOT_FOUND,
        "That site does not exist.",
    ),
    SiteVersionNotFoundError: (
        ErrorCode.SITE_VERSION_NOT_FOUND,
        HTTPStatus.NOT_FOUND,
        "That site has no such version.",
    ),
    PreviewNotFoundError: (
        ErrorCode.PREVIEW_NOT_FOUND,
        HTTPStatus.NOT_FOUND,
        "That site has no such preview.",
    ),
    ClientArchivedError: (
        ErrorCode.CLIENT_ARCHIVED,
        HTTPStatus.CONFLICT,
        "This client is archived, so no new preview link can be made.",
    ),
    PreviewInProgressError: (
        ErrorCode.PREVIEW_IN_PROGRESS,
        HTTPStatus.CONFLICT,
        "A preview for this client is still being made. Wait for it to end.",
    ),
    TooManyUnknownPreviewsError: (
        ErrorCode.PREVIEW_TOO_MANY_UNKNOWN,
        HTTPStatus.CONFLICT,
        f"It isn't known how {UNKNOWN_PREVIEW_LIMIT} of this client's previews ended. "
        "Reconcile or remove one first.",
    ),
    RemovalInProgressError: (
        ErrorCode.PREVIEW_REMOVAL_IN_PROGRESS,
        HTTPStatus.CONFLICT,
        "This preview is already being removed.",
    ),
    CannotRemovePreviewError: (
        ErrorCode.PREVIEW_CANNOT_REMOVE,
        HTTPStatus.CONFLICT,
        "There is nothing to remove: the preview failed, or the host never said where it is.",
    ),
    PreviewsBusyError: (
        ErrorCode.PREVIEW_BUSY,
        HTTPStatus.SERVICE_UNAVAILABLE,
        "Too many previews are waiting. Try again shortly.",
    ),
    HostUnavailableError: (
        ErrorCode.PREVIEW_HOST_UNAVAILABLE,
        HTTPStatus.SERVICE_UNAVAILABLE,
        "The host can't be asked right now, so nothing changed. Try again shortly.",
    ),
    OtherSiteError: HOSTING_REFUSALS[OtherSiteError],
    HostingSitePendingError: HOSTING_REFUSALS[HostingSitePendingError],
    HostingClaimUnclearError: HOSTING_REFUSALS[HostingClaimUnclearError],
}


def _previews(
    service: Annotated[PreviewService | None, Depends(preview_service)],
) -> PreviewService:
    if service is None:
        raise ApiError(
            ErrorCode.PREVIEW_NOT_CONFIGURED,
            HTTPStatus.SERVICE_UNAVAILABLE,
            "Preview links aren't set up.",
        )
    return service


Previews = Annotated[PreviewService, Depends(_previews)]


def _never_cached(response: Response) -> None:
    """Keep an address out of every cache on the way."""
    response.headers["Cache-Control"] = "no-store"


NEVER_CACHED: Final = [Depends(_never_cached)]


@contextmanager
def _refusals() -> Iterator[None]:
    """Answer each way the service can refuse with its problem."""
    try:
        yield
    except UnreadableSiteVersionError:
        raise unreadable_version() from None
    except tuple(_REFUSALS) as error:
        code, status, detail = _REFUSALS[type(error)]
        busy = status == HTTPStatus.SERVICE_UNAVAILABLE
        # The host's own error, by type: the service puts nothing else in it.
        reason = str(error) if isinstance(error, HostUnavailableError) else None
        raise ApiError(
            code,
            status,
            detail,
            headers={"Retry-After": str(RETRY_SECONDS)} if busy else None,
            reason=reason,
        ) from None


@router.post(
    "/sites/{site_id}/versions/{version_id}/previews",
    status_code=HTTPStatus.ACCEPTED,
    dependencies=NEVER_CACHED,
    summary="Make a preview link",
    description=(
        "Builds a version for a client to look at and puts it on the host as a draft, without "
        "touching the live site. Anyone who has the address can open it: it is not private. One "
        "preview per client at a time. Read the site's previews until this one is no longer "
        "pending."
    ),
    responses=problem_responses(
        HTTPStatus.NOT_FOUND, HTTPStatus.CONFLICT, HTTPStatus.UNPROCESSABLE_ENTITY
    ),
)
async def create_site_preview(
    site_id: UUID, version_id: UUID, previews: Previews, member: CurrentMember
) -> PreviewOut:
    """Make a preview link of one of a site's versions in the signed-in member's name."""
    with _refusals():
        record = await previews.start(site_id, version_id, by=member.user_id)
    log.info(
        "preview queued",
        preview_id=record.preview.id,
        build_id=record.preview.build_id,
        site_id=site_id,
        version_id=version_id,
    )
    return PreviewOut.from_record(record)


@router.get(
    "/sites/{site_id}/previews",
    dependencies=NEVER_CACHED,
    summary="List a site's preview links",
    description=(
        "The site's preview links, newest first, a page at a time, those taken down included. "
        "For the next page, pass the last one's id as before."
    ),
    responses=problem_responses(HTTPStatus.NOT_FOUND, HTTPStatus.UNPROCESSABLE_ENTITY),
)
async def list_site_previews(
    site_id: UUID,
    previews: Previews,
    limit: Annotated[int, Query(ge=1, le=200, description="The most previews to return.")] = 50,
    before: Annotated[
        UUID | None,
        Query(description="Return previews older than this one, which must be this site's."),
    ] = None,
) -> PreviewPage:
    """List a site's preview links."""
    try:
        with _refusals():
            page = await previews.list_for_site(site_id, limit=limit, before=before)
    except CursorError:
        raise ApiError(
            ErrorCode.REQUEST_INVALID,
            HTTPStatus.UNPROCESSABLE_ENTITY,
            "The request has 1 problem.",
            errors=[
                FieldError(
                    location="query.before",
                    code="cursor",
                    message="This is not one of this site's previews.",
                )
            ],
        ) from None
    return PreviewPage.from_domain(page)


@router.post(
    "/sites/{site_id}/previews/{preview_id}/reconcile",
    dependencies=NEVER_CACHED,
    summary="Reconcile an unknown preview",
    description=(
        "Asks the host how an unknown preview ended, and settles it if the answer proves it. "
        "Nothing is deployed or deleted. It answers 200 with the preview as it now stands, which "
        "is still unknown when the answer proves nothing. Any other preview is returned as it is."
    ),
    responses=problem_responses(
        HTTPStatus.NOT_FOUND, HTTPStatus.CONFLICT, HTTPStatus.UNPROCESSABLE_ENTITY
    ),
)
async def reconcile_preview(
    site_id: UUID, preview_id: UUID, previews: Previews, member: CurrentMember
) -> PreviewOut:
    """Reconcile one of a site's previews in the signed-in member's name."""
    with _refusals():
        record = await previews.reconcile(site_id, preview_id, by=member.user_id)
    log.info("preview reconciled", preview_id=preview_id, site_id=site_id, state=record.state)
    return PreviewOut.from_record(record)


@router.post(
    "/sites/{site_id}/previews/{preview_id}/remove",
    dependencies=NEVER_CACHED,
    summary="Take a preview link down",
    description=(
        "Deletes the preview's draft from the host, then checks that it is gone. It answers 200 "
        "with the preview as it now stands: its removal is removed only when the host says it has "
        "no such deploy. If it is unknown, ask again. Copies, screenshots and link cards made "
        "before then can't be recalled."
    ),
    responses=problem_responses(
        HTTPStatus.NOT_FOUND, HTTPStatus.CONFLICT, HTTPStatus.UNPROCESSABLE_ENTITY
    ),
)
async def remove_preview(
    site_id: UUID, preview_id: UUID, previews: Previews, member: CurrentMember
) -> PreviewOut:
    """Take one of a site's preview links down in the signed-in member's name."""
    with _refusals():
        record = await previews.remove(site_id, preview_id, by=member.user_id)
    removal = PreviewOut.from_record(record).removal
    log.info(
        "preview removal finished",
        preview_id=preview_id,
        site_id=site_id,
        state=None if removal is None else removal.state,
        reason=None if removal is None else removal.reason,
    )
    return PreviewOut.from_record(record)
