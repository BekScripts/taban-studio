"""One error shape for every failure the API reports.

Every error is an RFC 9457 problem details object, served as
`application/problem+json`. `type` is left out, which RFC 9457 reads as
`about:blank`, so `title` is the HTTP reason phrase. `code` is the stable,
machine-readable name of the error; `detail` is a plain message for a person;
`request_id` matches the response's `X-Request-ID` header; `errors` lists the
fields at fault and appears only on validation errors.

A route reports a failure by raising an `ApiError`. Unknown routes, wrong
methods and invalid input are turned into problems by the handlers installed
with `install_error_handlers`. An unexpected exception becomes a generic 500 in
`RequestContextMiddleware`, which also sets the request id.
"""

from __future__ import annotations

from enum import StrEnum
from http import HTTPStatus
from typing import TYPE_CHECKING, Literal

import structlog
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field
from starlette.exceptions import HTTPException as StarletteHTTPException

from taban_domain import StoreUnavailableError
from taban_studio.request_context import current_request_id

if TYPE_CHECKING:
    from collections.abc import Mapping, Sequence

    from fastapi import FastAPI, Request

PROBLEM_MEDIA_TYPE = "application/problem+json"

log = structlog.get_logger(__name__)

LogLevel = Literal["debug", "info", "warning", "error"]

_LOG_LEVELS: dict[LogLevel, int] = {"debug": 10, "info": 20, "warning": 30, "error": 40}

# RFC 9110's reason phrases where Python's differ between versions (3.12 still says
# "Unprocessable Entity"), so a problem's title is the same on every Python.
_TITLES = {413: "Content Too Large", 416: "Range Not Satisfiable", 422: "Unprocessable Content"}


class ErrorCode(StrEnum):
    """Every `code` the API can return. A new kind of failure adds a member here."""

    REQUEST_INVALID = "request.invalid"
    REQUEST_NOT_FOUND = "request.not_found"
    REQUEST_METHOD_NOT_ALLOWED = "request.method_not_allowed"
    REQUEST_REJECTED = "request.rejected"
    AUTH_TOKEN_MISSING = "auth.token_missing"  # noqa: S105 — a code, not a secret
    AUTH_TOKEN_INVALID = "auth.token_invalid"  # noqa: S105 — a code, not a secret
    AUTH_TOKEN_EXPIRED = "auth.token_expired"  # noqa: S105 — a code, not a secret
    AUTH_NOT_TEAM_MEMBER = "auth.not_team_member"
    AUTH_UNAVAILABLE = "auth.unavailable"
    DATABASE_UNAVAILABLE = "database.unavailable"
    REQUEST_TOO_LARGE = "request.too_large"
    CLIENT_NOT_FOUND = "client.not_found"
    CLIENT_ARCHIVED = "client.archived"
    SITE_NOT_FOUND = "site.not_found"
    SITE_VERSION_NOT_FOUND = "site_version.not_found"
    SITE_VERSION_CONFLICT = "site_version.conflict"
    SITE_VERSION_UNREADABLE = "site_version.unreadable"
    SITE_FILE_INVALID = "site_file.invalid"
    BUILD_NOT_FOUND = "build.not_found"
    BUILD_BUSY = "build.busy"
    BUILD_UNAVAILABLE = "build.unavailable"
    PUBLISH_NOT_CONFIGURED = "publish.not_configured"
    PUBLISH_NOT_FOUND = "publish.not_found"
    PUBLISH_BUSY = "publish.busy"
    PUBLISH_IN_PROGRESS = "publish.in_progress"
    PUBLISH_UNRESOLVED = "publish.unresolved"
    PUBLISH_BUILD_NEEDED = "publish.build_needed"
    PUBLISH_OTHER_SITE = "publish.other_site"
    PUBLISH_CANNOT_RESTORE = "publish.cannot_restore"
    PUBLISH_STILL_WORKING = "publish.still_working"
    PUBLISH_HOSTING_SITE_UNCLEAR = "publish.hosting_site_unclear"
    PUBLISH_HOST_UNAVAILABLE = "publish.host_unavailable"
    HOSTING_SITE_IN_PROGRESS = "hosting_site.in_progress"
    HOSTING_SITE_UNCLEAR = "hosting_site.unclear"
    PREVIEW_NOT_CONFIGURED = "preview.not_configured"
    PREVIEW_NOT_FOUND = "preview.not_found"
    PREVIEW_BUSY = "preview.busy"
    PREVIEW_IN_PROGRESS = "preview.in_progress"
    PREVIEW_TOO_MANY_UNKNOWN = "preview.too_many_unknown"
    PREVIEW_REMOVAL_IN_PROGRESS = "preview.removal_in_progress"
    PREVIEW_CANNOT_REMOVE = "preview.cannot_remove"
    PREVIEW_HOST_UNAVAILABLE = "preview.host_unavailable"
    INTAKE_CONFLICT = "intake.conflict"
    INTERNAL = "internal"


class FieldError(BaseModel):
    """One field at fault in an invalid request."""

    model_config = ConfigDict(frozen=True)

    location: str = Field(
        description=(
            "Where the value is: its source (body, query, path or header), then field "
            "names joined by dots, with list positions in brackets: body.pages[0].heading."
        )
    )
    code: str = Field(
        description=(
            "What kind of fault: pydantic's error type, such as missing or string_type; "
            "site_file for a broken site file rule; cursor or json_too_deep."
        )
    )
    message: str = Field(description="What is wrong, for a person. Never repeats the value.")


class Problem(BaseModel):
    """The body of every error response (RFC 9457 problem details)."""

    model_config = ConfigDict(frozen=True)

    title: str = Field(description="The HTTP reason phrase.")
    status: int = Field(description="The HTTP status code.")
    code: ErrorCode = Field(description="What went wrong, as a stable machine-readable name.")
    detail: str = Field(description="What went wrong, for a person.")
    request_id: str = Field(description="The same id as the X-Request-ID response header.")
    errors: list[FieldError] | None = Field(
        default=None,
        description="The fields at fault. Only on request.invalid and site_file.invalid.",
    )


class ApiError(Exception):
    """A failure a route reports to the caller.

    Args:
        code: The error's stable name.
        status: The HTTP status to answer with.
        detail: A plain message for a person. Never include a credential, a
            submitted value or anything internal.
        headers: Extra response headers.
        reason: A finer reason, written to the log only.
        log_level: The level the refusal is logged at.
        errors: The fields at fault, for a 422 that names them.
    """

    def __init__(
        self,
        code: ErrorCode,
        status: HTTPStatus,
        detail: str,
        *,
        headers: Mapping[str, str] | None = None,
        reason: str | None = None,
        log_level: LogLevel = "info",
        errors: Sequence[FieldError] | None = None,
    ) -> None:
        super().__init__(detail)
        self.code = code
        self.status = status
        self.detail = detail
        self.headers = dict(headers or {})
        self.reason = reason
        self.log_level: LogLevel = log_level
        self.errors = list(errors) if errors is not None else None


def problem_response(
    code: ErrorCode,
    status: int,
    detail: str,
    *,
    errors: Sequence[FieldError] | None = None,
    headers: Mapping[str, str] | None = None,
) -> JSONResponse:
    """Build an error response in the problem details shape.

    Args:
        code: The error's stable name.
        status: The HTTP status.
        detail: A plain message for a person.
        errors: The fields at fault, for validation errors only.
        headers: Extra response headers.

    Returns:
        A JSON response with the `application/problem+json` media type.
    """
    problem = Problem(
        title=_TITLES.get(status) or HTTPStatus(status).phrase,
        status=status,
        code=code,
        detail=detail,
        request_id=current_request_id(),
        errors=list(errors) if errors is not None else None,
    )
    return JSONResponse(
        problem.model_dump(mode="json", exclude_none=True),
        status_code=status,
        headers=dict(headers or {}),
        media_type=PROBLEM_MEDIA_TYPE,
    )


def problem_responses(*statuses: int) -> dict[int | str, dict[str, object]]:
    """Document error statuses for a route's `responses=`, each as a problem.

    Args:
        *statuses: The statuses the route can answer with.

    Returns:
        The `responses` mapping FastAPI expects.
    """
    return {
        status: {"model": Problem, "description": _TITLES.get(status) or HTTPStatus(status).phrase}
        for status in statuses
    }


def internal_error_response() -> JSONResponse:
    """Build the generic response for an unexpected exception.

    Returns:
        A 500 problem that says nothing about the cause.
    """
    return problem_response(
        ErrorCode.INTERNAL,
        HTTPStatus.INTERNAL_SERVER_ERROR,
        "Something went wrong on our side. Quote the request id if you report it.",
    )


def field_location(loc: Sequence[int | str]) -> str:
    """Write a pydantic error location in the site file's location form.

    Args:
        loc: pydantic's location: the source first, then field names and list
            positions.

    Returns:
        Names joined by dots, list positions in brackets: `body.pages[0].heading`.
    """
    text = ""
    for part in loc:
        if isinstance(part, int):
            text += f"[{part}]"
        else:
            text += f".{part}" if text else part
    return text


def _field_errors(error: RequestValidationError) -> list[FieldError]:
    found: list[FieldError] = []
    for issue in error.errors():
        kind = str(issue.get("type", "invalid"))
        loc = tuple(issue.get("loc", ()))
        # A JSON syntax error is located by character offset, which reads as a list
        # position; the source alone says more.
        location = field_location(loc[:1] if kind == "json_invalid" else loc)
        found.append(FieldError(location=location, code=kind, message=str(issue.get("msg", ""))))
    return found


async def _on_api_error(request: Request, error: Exception) -> JSONResponse:
    if not isinstance(error, ApiError):  # registered for ApiError only
        raise error
    log.log(
        _LOG_LEVELS[error.log_level],
        "request refused",
        code=error.code.value,
        status=int(error.status),
        reason=error.reason,
        problems=None if error.errors is None else len(error.errors),
    )
    return problem_response(
        error.code, error.status, error.detail, headers=error.headers, errors=error.errors
    )


async def _on_validation_error(request: Request, error: Exception) -> JSONResponse:
    if not isinstance(error, RequestValidationError):  # registered for it only
        raise error
    errors = _field_errors(error)
    count = len(errors)
    detail = f"The request has {count} problem{'' if count == 1 else 's'}."
    log.info("request refused", code=ErrorCode.REQUEST_INVALID.value, status=422, problems=count)
    return problem_response(
        ErrorCode.REQUEST_INVALID, HTTPStatus.UNPROCESSABLE_ENTITY, detail, errors=errors
    )


async def _on_http_exception(request: Request, error: Exception) -> JSONResponse:
    if not isinstance(error, StarletteHTTPException):  # registered for it only
        raise error
    status = error.status_code
    headers = dict(error.headers or {})
    if status == HTTPStatus.NOT_FOUND:
        code, detail = ErrorCode.REQUEST_NOT_FOUND, "There is nothing at this address."
    elif status == HTTPStatus.METHOD_NOT_ALLOWED:
        code = ErrorCode.REQUEST_METHOD_NOT_ALLOWED
        detail = f"This address does not accept {request.method}."
    else:
        # Starlette's own detail text is not shown: it may describe internals.
        code, detail = ErrorCode.REQUEST_REJECTED, "The request was rejected."
    log.info("request refused", code=code.value, status=status)
    return problem_response(code, status, detail, headers=headers)


DATABASE_RETRY_AFTER_SECONDS = 5


async def _on_store_unavailable(request: Request, error: Exception) -> JSONResponse:
    if not isinstance(error, StoreUnavailableError):  # registered for it only
        raise error
    # The message names no value, but the reason is for the log only.
    log.warning(
        "request refused",
        code=ErrorCode.DATABASE_UNAVAILABLE.value,
        status=503,
        reason=str(error),
    )
    return problem_response(
        ErrorCode.DATABASE_UNAVAILABLE,
        HTTPStatus.SERVICE_UNAVAILABLE,
        "The database can't be reached right now. Try again shortly.",
        headers={"Retry-After": str(DATABASE_RETRY_AFTER_SECONDS)},
    )


def install_error_handlers(app: FastAPI) -> None:
    """Make every handled failure answer in the problem details shape.

    Args:
        app: The application to install the handlers on.
    """
    app.add_exception_handler(ApiError, _on_api_error)
    app.add_exception_handler(RequestValidationError, _on_validation_error)
    app.add_exception_handler(StarletteHTTPException, _on_http_exception)
    app.add_exception_handler(StoreUnavailableError, _on_store_unavailable)
