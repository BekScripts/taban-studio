"""Sites and their versions: add a site, save a site file, read them back.

Every site file goes through `parse_site_file` before it is stored, every
time, in `SiteService`. A save names the version it was based on; if the site
has moved on, it is refused with 409 `site_version.conflict`. Logs carry ids
only, never a site file's content.
"""

from __future__ import annotations

from http import HTTPStatus
from typing import Annotated
from uuid import UUID  # noqa: TC003 — FastAPI reads the annotation at runtime

import structlog
from fastapi import APIRouter, Depends, Query

from taban_domain import (
    ClientArchivedError,
    ClientNotFoundError,
    SiteFileError,
    SiteNotFoundError,
    SiteVersionNotFoundError,
    UnreadableSiteVersionError,
    VersionConflictError,
)
from taban_services import SiteService
from taban_studio.auth import CurrentMember  # noqa: TC001 — FastAPI reads it at runtime
from taban_studio.clients.routes import client_not_found
from taban_studio.errors import ApiError, ErrorCode, FieldError, problem_responses
from taban_studio.sites.models import (
    NewSiteIn,
    NewVersionIn,
    SiteDetail,
    SiteOut,
    SiteVersionOut,
    VersionPage,
)
from taban_studio.state import site_service

router = APIRouter(tags=["sites"])
log = structlog.get_logger(__name__)

Sites = Annotated[SiteService, Depends(site_service)]


def _site_not_found() -> ApiError:
    return ApiError(ErrorCode.SITE_NOT_FOUND, HTTPStatus.NOT_FOUND, "That site does not exist.")


def _client_archived() -> ApiError:
    return ApiError(
        ErrorCode.CLIENT_ARCHIVED,
        HTTPStatus.CONFLICT,
        "That client is archived, so nothing can be added to it.",
    )


def unreadable_version() -> ApiError:
    """The error for a stored version that can no longer be read: a bug, logged as one."""
    return ApiError(
        ErrorCode.SITE_VERSION_UNREADABLE,
        HTTPStatus.INTERNAL_SERVER_ERROR,
        "That version could not be read. This is a bug: tell the team.",
        reason="the stored site file failed parse_site_file",
        log_level="error",
    )


def _site_file_invalid(error: SiteFileError) -> ApiError:
    errors = [
        FieldError(
            location="body.site_file" + (f".{issue.location}" if issue.location else ""),
            code="site_file",
            message=issue.message,
        )
        for issue in error.issues
    ]
    count = len(errors)
    return ApiError(
        ErrorCode.SITE_FILE_INVALID,
        HTTPStatus.UNPROCESSABLE_ENTITY,
        f"The site file has {count} problem{'' if count == 1 else 's'}.",
        errors=errors,
    )


@router.post(
    "/clients/{client_id}/sites",
    status_code=HTTPStatus.CREATED,
    summary="Add a site to a client",
    description="Adds a site, with no version yet. Refused for an archived client.",
    responses=problem_responses(
        HTTPStatus.NOT_FOUND, HTTPStatus.CONFLICT, HTTPStatus.UNPROCESSABLE_ENTITY
    ),
)
async def create_site(
    client_id: UUID, body: NewSiteIn, sites: Sites, member: CurrentMember
) -> SiteOut:
    """Add a site in the signed-in member's name."""
    try:
        site = await sites.create(client_id, body.name, by=member.user_id)
    except ClientNotFoundError:
        raise client_not_found() from None
    except ClientArchivedError:
        raise _client_archived() from None
    log.info("site created", client_id=str(client_id), site_id=str(site.id))
    return SiteOut.from_domain(site)


@router.get(
    "/sites/{site_id}",
    summary="Read a site",
    description="The site and its current version, with the site file at the current "
    "schema_version.",
    responses=problem_responses(HTTPStatus.NOT_FOUND, HTTPStatus.UNPROCESSABLE_ENTITY),
)
async def get_site(site_id: UUID, sites: Sites) -> SiteDetail:
    """Read a site with its current version."""
    try:
        found = await sites.get(site_id)
    except SiteNotFoundError:
        raise _site_not_found() from None
    current = None if found.current is None else SiteVersionOut.from_version(found.current)
    return SiteDetail.model_validate({**found.site.model_dump(), "current_version": current})


@router.post(
    "/sites/{site_id}/versions",
    status_code=HTTPStatus.CREATED,
    summary="Save a site file",
    description="Saves a site file as the site's new current version. The file is checked "
    "first, and an older schema_version is migrated. base_version_id must be the site's "
    "current version (null for the first save), or the save is refused with 409 "
    "site_version.conflict: read the site again and redo the change.",
    responses=problem_responses(
        HTTPStatus.NOT_FOUND, HTTPStatus.CONFLICT, HTTPStatus.UNPROCESSABLE_ENTITY
    ),
)
async def save_site_version(
    site_id: UUID, body: NewVersionIn, sites: Sites, member: CurrentMember
) -> SiteVersionOut:
    """Save a site file in the signed-in member's name."""
    try:
        version = await sites.save_version(
            site_id,
            base_version_id=body.base_version_id,
            site_file=body.site_file,
            note=body.note or None,
            by=member.user_id,
        )
    except SiteFileError as error:
        raise _site_file_invalid(error) from None
    except SiteNotFoundError:
        raise _site_not_found() from None
    except ClientArchivedError:
        raise _client_archived() from None
    except VersionConflictError:
        raise ApiError(
            ErrorCode.SITE_VERSION_CONFLICT,
            HTTPStatus.CONFLICT,
            "The site has been saved since the version this change was based on. "
            "Read it again, then redo the change.",
        ) from None
    log.info(
        "site version saved",
        site_id=str(site_id),
        version_id=str(version.id),
        number=version.number,
    )
    return SiteVersionOut.from_version(version)


@router.get(
    "/sites/{site_id}/versions",
    summary="List a site's versions",
    description="The site's saved versions without their files, newest first, a page at a "
    "time. For the next page, pass the last version's number as before.",
    responses=problem_responses(HTTPStatus.NOT_FOUND, HTTPStatus.UNPROCESSABLE_ENTITY),
)
async def list_site_versions(
    site_id: UUID,
    sites: Sites,
    limit: Annotated[int, Query(ge=1, le=200, description="The most versions to return.")] = 50,
    before: Annotated[
        int | None, Query(ge=1, description="Return versions numbered below this one.")
    ] = None,
) -> VersionPage:
    """List a site's versions."""
    try:
        page = await sites.list_versions(site_id, limit=limit, before=before)
    except SiteNotFoundError:
        raise _site_not_found() from None
    return VersionPage.from_domain(page)


@router.get(
    "/sites/{site_id}/versions/{version_id}",
    summary="Read one version",
    description="One of the site's versions, with its site file at the current schema_version.",
    responses=problem_responses(HTTPStatus.NOT_FOUND, HTTPStatus.UNPROCESSABLE_ENTITY),
)
async def get_site_version(site_id: UUID, version_id: UUID, sites: Sites) -> SiteVersionOut:
    """Read one of a site's versions."""
    try:
        version = await sites.get_version(site_id, version_id)
    except SiteNotFoundError:
        raise _site_not_found() from None
    except SiteVersionNotFoundError:
        raise ApiError(
            ErrorCode.SITE_VERSION_NOT_FOUND,
            HTTPStatus.NOT_FOUND,
            "That site has no such version.",
        ) from None
    except UnreadableSiteVersionError:
        raise unreadable_version() from None
    return SiteVersionOut.from_version(version)
