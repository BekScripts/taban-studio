"""`/v1/clients`: add, list, read and archive clients, and read their activity.

Every route is under the protected `/v1` router, and every change is made in
the signed-in member's name. Logs carry ids only, never a client's name,
email, phone or notes.
"""

from __future__ import annotations

from http import HTTPStatus
from typing import Annotated
from uuid import UUID  # noqa: TC003 — FastAPI reads the annotation at runtime

import structlog
from fastapi import APIRouter, Depends, Query

from taban_domain import (
    ClientNotFoundError,
    ClientStatus,
    CursorError,
)
from taban_services import ClientService
from taban_studio.auth import CurrentMember  # noqa: TC001 — FastAPI reads it at runtime
from taban_studio.clients.models import (
    ActivityPage,
    ClientDetail,
    ClientList,
    ClientOut,
    NewClientIn,
)
from taban_studio.errors import ApiError, ErrorCode, FieldError, problem_responses
from taban_studio.state import client_service

router = APIRouter(tags=["clients"])
log = structlog.get_logger(__name__)

Clients = Annotated[ClientService, Depends(client_service)]

OPEN_STATUSES: tuple[ClientStatus, ...] = ("lead", "active")


def client_not_found() -> ApiError:
    """The error for a client id that names no client."""
    return ApiError(ErrorCode.CLIENT_NOT_FOUND, HTTPStatus.NOT_FOUND, "That client does not exist.")


@router.post(
    "/clients",
    status_code=HTTPStatus.CREATED,
    summary="Add a client",
    description="Adds a client as a lead, or as active. Recorded in the client's activity.",
    responses=problem_responses(HTTPStatus.UNPROCESSABLE_ENTITY),
)
async def create_client(body: NewClientIn, clients: Clients, member: CurrentMember) -> ClientOut:
    """Add a client in the signed-in member's name."""
    client = await clients.create(body.to_domain(), by=member.user_id)
    log.info("client created", client_id=str(client.id))
    return ClientOut.from_domain(client)


@router.get(
    "/clients",
    summary="List clients",
    description="Lists the clients with any of the given statuses, newest first. With no "
    "status given, the leads and the active clients: archived ones only when asked for.",
    responses=problem_responses(HTTPStatus.UNPROCESSABLE_ENTITY),
)
async def list_clients(
    clients: Clients,
    status: Annotated[
        list[ClientStatus] | None, Query(description="Statuses to include; repeat for more.")
    ] = None,
) -> ClientList:
    """List the clients with the given statuses."""
    found = await clients.list_by_status(status or OPEN_STATUSES)
    return ClientList(items=[ClientOut.from_domain(client) for client in found])


@router.get(
    "/clients/{client_id}",
    summary="Read a client",
    description="The client and its sites.",
    responses=problem_responses(HTTPStatus.NOT_FOUND, HTTPStatus.UNPROCESSABLE_ENTITY),
)
async def get_client(client_id: UUID, clients: Clients) -> ClientDetail:
    """Read a client with its sites."""
    try:
        found = await clients.get(client_id)
    except ClientNotFoundError:
        raise client_not_found() from None
    return ClientDetail.from_found(found)


@router.post(
    "/clients/{client_id}/archive",
    summary="Archive a client",
    description="Archives the client: it becomes read-only, with no new sites or versions. "
    "Clients are never deleted. Archiving an archived client changes nothing.",
    responses=problem_responses(HTTPStatus.NOT_FOUND, HTTPStatus.UNPROCESSABLE_ENTITY),
)
async def archive_client(client_id: UUID, clients: Clients, member: CurrentMember) -> ClientOut:
    """Archive a client in the signed-in member's name."""
    try:
        client = await clients.archive(client_id, by=member.user_id)
    except ClientNotFoundError:
        raise client_not_found() from None
    log.info("client archived", client_id=str(client_id))
    return ClientOut.from_domain(client)


@router.get(
    "/clients/{client_id}/activity",
    summary="A client's activity",
    description="What happened to the client and its sites, newest first, a page at a time. "
    "For the next page, pass the last entry's id as before.",
    responses=problem_responses(HTTPStatus.NOT_FOUND, HTTPStatus.UNPROCESSABLE_ENTITY),
)
async def list_client_activity(
    client_id: UUID,
    clients: Clients,
    limit: Annotated[int, Query(ge=1, le=200, description="The most entries to return.")] = 50,
    before: Annotated[
        UUID | None,
        Query(description="Return entries older than this one, which must be this client's."),
    ] = None,
) -> ActivityPage:
    """List a client's activity."""
    try:
        page = await clients.activity(client_id, limit=limit, before=before)
    except ClientNotFoundError:
        raise client_not_found() from None
    except CursorError:
        raise ApiError(
            ErrorCode.REQUEST_INVALID,
            HTTPStatus.UNPROCESSABLE_ENTITY,
            "The request has 1 problem.",
            errors=[
                FieldError(
                    location="query.before",
                    code="cursor",
                    message="This is not an entry in this client's activity.",
                )
            ],
        ) from None
    return ActivityPage.from_domain(page)
