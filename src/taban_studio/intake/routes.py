"""`/v1/clients/{client_id}/intake`: read a client's intake and save a new version.

Every save is kept. A save names the version it was based on; if the intake
has moved on, it is refused with 409 `intake.conflict`. A draft saves like any
other: the response says what is still missing. Logs carry ids only, never a
fact from the intake.
"""

from __future__ import annotations

from http import HTTPStatus
from typing import Annotated
from uuid import UUID  # noqa: TC003 — FastAPI reads the annotation at runtime

import structlog
from fastapi import APIRouter, Depends

from taban_domain import ClientArchivedError, ClientNotFoundError, VersionConflictError
from taban_services import IntakeService
from taban_studio.auth import CurrentMember  # noqa: TC001 — FastAPI reads it at runtime
from taban_studio.clients.routes import client_not_found
from taban_studio.errors import ApiError, ErrorCode, problem_responses
from taban_studio.intake.models import IntakeDetail, SaveIntakeIn
from taban_studio.state import intake_service

router = APIRouter(tags=["intake"])
log = structlog.get_logger(__name__)

Intakes = Annotated[IntakeService, Depends(intake_service)]


@router.get(
    "/clients/{client_id}/intake",
    summary="Read a client's intake",
    description="The client's current intake, with what it still lacks. current is null "
    "until the intake is first saved.",
    responses=problem_responses(HTTPStatus.NOT_FOUND, HTTPStatus.UNPROCESSABLE_ENTITY),
)
async def get_intake(client_id: UUID, intakes: Intakes) -> IntakeDetail:
    """Read a client's current intake."""
    try:
        found = await intakes.get_current(client_id)
    except ClientNotFoundError:
        raise client_not_found() from None
    return IntakeDetail.from_domain(found)


@router.post(
    "/clients/{client_id}/intake/versions",
    status_code=HTTPStatus.CREATED,
    summary="Save a client's intake",
    description="Saves the intake as the client's new current version, complete or not. "
    "base_version_id must be the client's current version (null for the first save), or "
    "the save is refused with 409 intake.conflict: read the intake again. Refused for an "
    "archived client.",
    responses=problem_responses(
        HTTPStatus.NOT_FOUND, HTTPStatus.CONFLICT, HTTPStatus.UNPROCESSABLE_ENTITY
    ),
)
async def save_intake(
    client_id: UUID, body: SaveIntakeIn, intakes: Intakes, member: CurrentMember
) -> IntakeDetail:
    """Save a client's intake in the signed-in member's name."""
    try:
        saved = await intakes.save(
            client_id,
            base_version_id=body.base_version_id,
            intake=body.intake,
            by=member.user_id,
        )
    except ClientNotFoundError:
        raise client_not_found() from None
    except ClientArchivedError:
        raise ApiError(
            ErrorCode.CLIENT_ARCHIVED,
            HTTPStatus.CONFLICT,
            "That client is archived, so its intake can't change.",
        ) from None
    except VersionConflictError:
        raise ApiError(
            ErrorCode.INTAKE_CONFLICT,
            HTTPStatus.CONFLICT,
            "The intake has been saved since the version this change was based on. "
            "Read it again, then redo the change.",
        ) from None
    if saved.current is not None:
        log.info(
            "intake saved",
            client_id=str(client_id),
            version_id=str(saved.current.id),
            number=saved.current.number,
        )
    return IntakeDetail.from_domain(saved)
