"""Publishes: make a site version live, go back to an earlier one, and see how each went.

A publish runs in the background, one at a time: starting one answers 202 at
once with its record, and the caller reads the site's list until its first
entry is no longer `pending`. One that failed or ended unknown is not an HTTP
error: the route did what was asked, and the record says how it ended.

With no host to publish to, every route here answers 503 before any record is
read. Logs carry ids only, never an address or anything the host said.
"""

from __future__ import annotations

from contextlib import contextmanager
from http import HTTPStatus
from typing import TYPE_CHECKING, Annotated, Final
from uuid import UUID  # noqa: TC003 — FastAPI reads the annotation at runtime

import structlog
from fastapi import APIRouter, Depends, Query

from taban_domain import (
    ClientArchivedError,
    CursorError,
    PublishRecordNotFoundError,
    SiteNotFoundError,
    SiteVersionNotFoundError,
)
from taban_services import (
    BuildNeededError,
    CannotRestoreError,
    HostingClaimUnclearError,
    HostingSitePendingError,
    HostingSiteUnclearError,
    HostUnavailableError,
    OtherSiteError,
    PublishesBusyError,
    PublishInProgressError,
    PublishService,
    PublishUnresolvedError,
    StillWorkingError,
)
from taban_studio.auth import CurrentMember  # noqa: TC001 — FastAPI reads it at runtime
from taban_studio.errors import ApiError, ErrorCode, FieldError, problem_responses
from taban_studio.publishes.models import PublishOut, PublishPage, ReconcileIn
from taban_studio.state import publish_service

if TYPE_CHECKING:
    from collections.abc import Iterator

router = APIRouter(tags=["publishes"])
log = structlog.get_logger(__name__)

RETRY_SECONDS: Final = 30
"""How long a caller should wait when the queue is full or the host can't be asked."""

HOSTING_REFUSALS: Final[dict[type[Exception], tuple[ErrorCode, HTTPStatus, str]]] = {
    OtherSiteError: (
        ErrorCode.PUBLISH_OTHER_SITE,
        HTTPStatus.CONFLICT,
        "This client's hosting already serves another of their sites.",
    ),
    HostingSitePendingError: (
        ErrorCode.HOSTING_SITE_IN_PROGRESS,
        HTTPStatus.CONFLICT,
        "This client's hosting is being set up by another publish or preview. Wait for it to end.",
    ),
    HostingClaimUnclearError: (
        ErrorCode.HOSTING_SITE_UNCLEAR,
        HTTPStatus.CONFLICT,
        "It isn't known whether this client's hosting was set up, and trying again could set up "
        "a second one.",
    ),
}
"""What a client's shared hosting site refuses, for publishes and previews alike."""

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
    PublishRecordNotFoundError: (
        ErrorCode.PUBLISH_NOT_FOUND,
        HTTPStatus.NOT_FOUND,
        "That site has no such publish.",
    ),
    ClientArchivedError: (
        ErrorCode.CLIENT_ARCHIVED,
        HTTPStatus.CONFLICT,
        "This client is archived, so its site can't be published.",
    ),
    PublishInProgressError: (
        ErrorCode.PUBLISH_IN_PROGRESS,
        HTTPStatus.CONFLICT,
        "A publish for this client is still under way. Wait for it to end.",
    ),
    PublishUnresolvedError: (
        ErrorCode.PUBLISH_UNRESOLVED,
        HTTPStatus.CONFLICT,
        "It isn't known how this client's last publish ended. Reconcile it first.",
    ),
    BuildNeededError: (
        ErrorCode.PUBLISH_BUILD_NEEDED,
        HTTPStatus.CONFLICT,
        "This version has no finished publish build to deploy. Build it in publish mode first.",
    ),
    **HOSTING_REFUSALS,
    CannotRestoreError: (
        ErrorCode.PUBLISH_CANNOT_RESTORE,
        HTTPStatus.CONFLICT,
        "Only an earlier publish that went live can be gone back to.",
    ),
    StillWorkingError: (
        ErrorCode.PUBLISH_STILL_WORKING,
        HTTPStatus.CONFLICT,
        "The host is still working on this publish, so it may yet go live. Reconcile it later.",
    ),
    HostingSiteUnclearError: (
        ErrorCode.PUBLISH_HOSTING_SITE_UNCLEAR,
        HTTPStatus.CONFLICT,
        "It isn't known whether this client's hosting site was created, so accepting this "
        "could create a second one.",
    ),
    PublishesBusyError: (
        ErrorCode.PUBLISH_BUSY,
        HTTPStatus.SERVICE_UNAVAILABLE,
        "Too many publishes are waiting. Try again shortly.",
    ),
    HostUnavailableError: (
        ErrorCode.PUBLISH_HOST_UNAVAILABLE,
        HTTPStatus.SERVICE_UNAVAILABLE,
        "The host can't be asked right now, so nothing changed. Try again shortly.",
    ),
}


def _publishes(
    service: Annotated[PublishService | None, Depends(publish_service)],
) -> PublishService:
    if service is None:
        raise ApiError(
            ErrorCode.PUBLISH_NOT_CONFIGURED,
            HTTPStatus.SERVICE_UNAVAILABLE,
            "Publishing isn't set up.",
        )
    return service


Publishes = Annotated[PublishService, Depends(_publishes)]


@contextmanager
def _refusals() -> Iterator[None]:
    """Answer each way the service can refuse with its problem."""
    try:
        yield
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
    "/sites/{site_id}/versions/{version_id}/publishes",
    status_code=HTTPStatus.ACCEPTED,
    summary="Publish a version",
    description=(
        "Makes a version live: records the publish and queues it. It deploys the version's newest "
        "finished publish build; nothing is built. One publish or rollback per client at a time. "
        "Read the site's publishes until this one is no longer pending."
    ),
    responses=problem_responses(
        HTTPStatus.NOT_FOUND, HTTPStatus.CONFLICT, HTTPStatus.UNPROCESSABLE_ENTITY
    ),
)
async def publish_site_version(
    site_id: UUID, version_id: UUID, publishes: Publishes, member: CurrentMember
) -> PublishOut:
    """Publish one of a site's versions in the signed-in member's name."""
    with _refusals():
        record = await publishes.publish(site_id, version_id, by=member.user_id)
    log.info("publish queued", publish_id=record.publish.id, site_id=site_id, version_id=version_id)
    return PublishOut.from_record(record)


@router.post(
    "/sites/{site_id}/publishes/{publish_id}/rollback",
    status_code=HTTPStatus.ACCEPTED,
    summary="Go back to an earlier publish",
    description=(
        "Makes an earlier publish of the site live again: records a rollback, as a publish of its "
        "own, and queues it. The earlier publish must have gone live, and not be the newest. "
        "Nothing is deleted."
    ),
    responses=problem_responses(
        HTTPStatus.NOT_FOUND, HTTPStatus.CONFLICT, HTTPStatus.UNPROCESSABLE_ENTITY
    ),
)
async def roll_back_site(
    site_id: UUID, publish_id: UUID, publishes: Publishes, member: CurrentMember
) -> PublishOut:
    """Go back to one of a site's earlier publishes in the signed-in member's name."""
    with _refusals():
        record = await publishes.roll_back(site_id, publish_id, by=member.user_id)
    log.info(
        "rollback queued", publish_id=record.publish.id, site_id=site_id, restores_id=publish_id
    )
    return PublishOut.from_record(record)


@router.get(
    "/sites/{site_id}/publishes",
    summary="List a site's publishes",
    description=(
        "The site's publishes and rollbacks, newest first, a page at a time. For the next page, "
        "pass the last one's id as before."
    ),
    responses=problem_responses(HTTPStatus.NOT_FOUND, HTTPStatus.UNPROCESSABLE_ENTITY),
)
async def list_site_publishes(
    site_id: UUID,
    publishes: Publishes,
    limit: Annotated[int, Query(ge=1, le=200, description="The most publishes to return.")] = 50,
    before: Annotated[
        UUID | None,
        Query(description="Return publishes older than this one, which must be this site's."),
    ] = None,
) -> PublishPage:
    """List a site's publishes."""
    try:
        with _refusals():
            page = await publishes.list_for_site(site_id, limit=limit, before=before)
    except CursorError:
        raise ApiError(
            ErrorCode.REQUEST_INVALID,
            HTTPStatus.UNPROCESSABLE_ENTITY,
            "The request has 1 problem.",
            errors=[
                FieldError(
                    location="query.before",
                    code="cursor",
                    message="This is not one of this site's publishes.",
                )
            ],
        ) from None
    return PublishPage.from_domain(page)


@router.post(
    "/sites/{site_id}/publishes/{publish_id}/reconcile",
    summary="Reconcile an unknown publish",
    description=(
        "Asks the host how an unknown publish ended, and settles it if the answer proves it. "
        "Nothing is deployed. It answers 200 with the publish as it now stands, which is still "
        "unknown when the answer proves nothing: accept_unknown then lets the client publish "
        "again. A publish already settled is returned as it is."
    ),
    responses=problem_responses(
        HTTPStatus.NOT_FOUND, HTTPStatus.CONFLICT, HTTPStatus.UNPROCESSABLE_ENTITY
    ),
)
async def reconcile_publish(
    site_id: UUID,
    publish_id: UUID,
    body: ReconcileIn,
    publishes: Publishes,
    member: CurrentMember,
) -> PublishOut:
    """Reconcile one of a site's publishes in the signed-in member's name."""
    with _refusals():
        record = await publishes.reconcile(
            site_id, publish_id, accept_unknown=body.accept_unknown, by=member.user_id
        )
    log.info(
        "publish reconciled",
        publish_id=publish_id,
        site_id=site_id,
        state=record.state,
        outcome=None if record.settlement is None else record.settlement.outcome,
    )
    return PublishOut.from_record(record)
