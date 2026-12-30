"""Builds: start a build of a saved site version, and read how it went.

A build runs in the background, one at a time on this machine: starting one
answers 202 at once with its record, and the caller reads
`GET /v1/builds/{build_id}` until its status is no longer queued or running.
A refused or failed build is not an HTTP error: the route did what was asked,
and the record says how the build ended.

Logs carry ids only, never a build's reasons, log or address: they may quote
the site file.
"""

from __future__ import annotations

from http import HTTPStatus
from typing import Annotated
from uuid import UUID  # noqa: TC003 — FastAPI reads the annotation at runtime

import structlog
from fastapi import APIRouter, Depends, Response

from taban_domain import (
    BuildNotFoundError,
    SiteNotFoundError,
    SiteVersionNotFoundError,
    UnreadableSiteVersionError,
)
from taban_services import BaseUrlError, BuildsBusyError, BuildService
from taban_studio.auth import CurrentMember  # noqa: TC001 — FastAPI reads it at runtime
from taban_studio.builds.models import BuildOut, NewBuildIn
from taban_studio.errors import ApiError, ErrorCode, FieldError, problem_responses
from taban_studio.sites.routes import unreadable_version
from taban_studio.state import build_service

router = APIRouter(tags=["builds"])
log = structlog.get_logger(__name__)

RETRY_BUSY_SECONDS = 30
"""How long a caller should wait before starting a build again when the queue is full."""


def _builds(service: Annotated[BuildService | None, Depends(build_service)]) -> BuildService:
    if service is None:
        raise ApiError(
            ErrorCode.BUILD_UNAVAILABLE,
            HTTPStatus.SERVICE_UNAVAILABLE,
            "This API is not set up to build sites.",
            reason="BUILD_DIR, the database or Node is missing",
        )
    return service


Builds = Annotated[BuildService, Depends(_builds)]


@router.post(
    "/sites/{site_id}/versions/{version_id}/builds",
    status_code=HTTPStatus.ACCEPTED,
    summary="Start a build of a version",
    description=(
        "Records a build of the site's version in publish or preview mode and queues it. "
        "Builds run one at a time; read the build until its status is no longer queued "
        "or running. A publish build needs an https base_url."
    ),
    responses=problem_responses(HTTPStatus.NOT_FOUND, HTTPStatus.UNPROCESSABLE_ENTITY),
)
async def start_site_build(
    site_id: UUID,
    version_id: UUID,
    body: NewBuildIn,
    builds: Builds,
    member: CurrentMember,
    response: Response,
) -> BuildOut:
    """Start a build of one of a site's versions."""
    try:
        view = await builds.start(
            site_id, version_id, mode=body.mode, base_url=body.base_url, by=member.user_id
        )
    except SiteNotFoundError:
        raise ApiError(
            ErrorCode.SITE_NOT_FOUND, HTTPStatus.NOT_FOUND, "That site does not exist."
        ) from None
    except SiteVersionNotFoundError:
        raise ApiError(
            ErrorCode.SITE_VERSION_NOT_FOUND, HTTPStatus.NOT_FOUND, "That site has no such version."
        ) from None
    except UnreadableSiteVersionError:
        raise unreadable_version() from None
    except BaseUrlError as error:
        raise ApiError(
            ErrorCode.REQUEST_INVALID,
            HTTPStatus.UNPROCESSABLE_ENTITY,
            "The request has 1 problem.",
            errors=[FieldError(location="body.base_url", code="base_url", message=str(error))],
        ) from None
    except BuildsBusyError:
        raise ApiError(
            ErrorCode.BUILD_BUSY,
            HTTPStatus.SERVICE_UNAVAILABLE,
            "Too many builds are waiting. Try again shortly.",
            headers={"Retry-After": str(RETRY_BUSY_SECONDS)},
        ) from None
    build = view.record.build
    log.info(
        "build queued", build_id=build.id, site_id=site_id, version_id=version_id, mode=build.mode
    )
    response.headers["Location"] = f"/v1/builds/{build.id}"
    return BuildOut.from_view(view)


@router.get(
    "/builds/{build_id}",
    summary="Read a build",
    description=(
        "Where a build is (queued, running) or how it ended (succeeded, refused, failed), "
        "with its reasons, the builder's log, and its output's hash."
    ),
    responses=problem_responses(HTTPStatus.NOT_FOUND),
)
async def get_build(build_id: UUID, builds: Builds) -> BuildOut:
    """Read a build."""
    try:
        view = await builds.get(build_id)
    except BuildNotFoundError:
        raise ApiError(
            ErrorCode.BUILD_NOT_FOUND, HTTPStatus.NOT_FOUND, "That build does not exist."
        ) from None
    return BuildOut.from_view(view)
