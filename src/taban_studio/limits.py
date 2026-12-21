"""Limits on every request's body: its size, and how deeply its JSON nests.

`RequestLimitsMiddleware` reads the body before anything else does, counting
the bytes as they arrive, so a missing, false or chunked Content-Length makes
no difference: past `MAX_BODY_BYTES` the request is refused with 413
`request.too_large`, and nothing more is read. An honest Content-Length over
the limit is refused before reading at all.

A JSON body nested deeper than `MAX_JSON_DEPTH` is refused with 422
`request.invalid`, located at `body`, before any parser sees it: Python's JSON
parser and pydantic both recurse, and a few kilobytes of brackets would
otherwise exhaust the stack (a 500) or produce an error with an enormous
location. A site file nests about ten levels deep.
"""

from __future__ import annotations

import re
from http import HTTPStatus
from typing import TYPE_CHECKING, Final

import structlog

from taban_studio.errors import ErrorCode, FieldError, problem_response

if TYPE_CHECKING:
    from starlette.types import ASGIApp, Message, Receive, Scope, Send

MAX_BODY_BYTES: Final = 2 * 1024 * 1024
"""The largest body accepted: 2 MiB."""

MAX_JSON_DEPTH: Final = 64
"""The deepest a JSON body may nest arrays and objects."""

# A JSON string (skipped whole, so brackets inside it don't count), or one
# bracket. Matching a string first is what keeps `"[["` from counting.
_TOKENS: Final = re.compile(rb'"(?:[^"\\]|\\.)*"|[\[\]{}]')
_OPEN: Final = frozenset(b"[{")

log = structlog.get_logger(__name__)


def json_depth_exceeds(body: bytes, limit: int = MAX_JSON_DEPTH) -> bool:
    """Say whether JSON text nests deeper than `limit`, without parsing it.

    Stops at the first bracket past the limit, so a hostile body costs no more
    than `limit` brackets' work.

    Args:
        body: The JSON text.
        limit: The deepest nesting allowed.

    Returns:
        Whether any array or object sits deeper than `limit`.
    """
    depth = 0
    for match in _TOKENS.finditer(body):
        token = match.group()
        if len(token) != 1:
            continue
        if token[0] in _OPEN:
            depth += 1
            if depth > limit:
                return True
        else:
            depth -= 1
    return False


def _is_json(scope: Scope) -> bool:
    for name, value in scope.get("headers", []):
        if name == b"content-type":
            media = value.split(b";", 1)[0].strip().lower()
            return bool(media == b"application/json" or media.endswith(b"+json"))
    return False


def _declared_length(scope: Scope) -> int | None:
    for name, value in scope.get("headers", []):
        if name == b"content-length":
            try:
                return int(value)
            except ValueError:
                return None
    return None


class RequestLimitsMiddleware:
    """Refuse a body over `MAX_BODY_BYTES`, or JSON nested over `MAX_JSON_DEPTH`.

    Sits inside `RequestContextMiddleware`, so its refusals carry the request
    id like any other problem.

    Args:
        app: The application to wrap.
    """

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        """Handle one ASGI call.

        Args:
            scope: The connection scope.
            receive: The ASGI receive channel.
            send: The ASGI send channel.
        """
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        declared = _declared_length(scope)
        if declared is not None and declared > MAX_BODY_BYTES:
            await self._too_large(scope, receive, send, read=0)
            return
        body = bytearray()
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            body += message.get("body", b"")
            if len(body) > MAX_BODY_BYTES:
                await self._too_large(scope, receive, send, read=len(body))
                return
            if not message.get("more_body", False):
                break
        if body and _is_json(scope) and json_depth_exceeds(bytes(body)):
            await self._too_deep(scope, receive, send)
            return

        replayed = False

        async def replay() -> Message:
            nonlocal replayed
            if not replayed:
                replayed = True
                return {"type": "http.request", "body": bytes(body), "more_body": False}
            return await receive()

        await self.app(scope, replay, send)

    @staticmethod
    async def _too_large(scope: Scope, receive: Receive, send: Send, *, read: int) -> None:
        log.info(
            "request refused",
            code=ErrorCode.REQUEST_TOO_LARGE.value,
            status=HTTPStatus.REQUEST_ENTITY_TOO_LARGE.value,
            bytes_read=read,
        )
        response = problem_response(
            ErrorCode.REQUEST_TOO_LARGE,
            HTTPStatus.REQUEST_ENTITY_TOO_LARGE,
            f"The request body is larger than the {MAX_BODY_BYTES // (1024 * 1024)} MiB allowed.",
            headers={"Connection": "close"},
        )
        await response(scope, receive, send)

    @staticmethod
    async def _too_deep(scope: Scope, receive: Receive, send: Send) -> None:
        log.info(
            "request refused",
            code=ErrorCode.REQUEST_INVALID.value,
            status=HTTPStatus.UNPROCESSABLE_ENTITY.value,
            problems=1,
        )
        response = problem_response(
            ErrorCode.REQUEST_INVALID,
            HTTPStatus.UNPROCESSABLE_ENTITY,
            "The request has 1 problem.",
            errors=[
                FieldError(
                    location="body",
                    code="json_too_deep",
                    message=f"JSON nested more than {MAX_JSON_DEPTH} levels deep is not accepted.",
                )
            ],
        )
        await response(scope, receive, send)
