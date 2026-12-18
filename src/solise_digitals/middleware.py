"""Per-request context: the request id, log context, and the last-resort 500.

`RequestContextMiddleware` is a plain ASGI middleware rather than Starlette's
`BaseHTTPMiddleware`, so the route runs in the same task and sees the context
it sets.

It is also where an unexpected exception becomes the generic 500 problem.
Starlette runs `Exception` handlers in `ServerErrorMiddleware`, which sits
outside every user middleware, so a 500 produced there would miss the
`X-Request-ID` header. Catching here keeps the header on every response.
"""

from __future__ import annotations

import time
import uuid
from typing import TYPE_CHECKING

import structlog
from starlette.datastructures import MutableHeaders

from solise_digitals.errors import internal_error_response
from solise_digitals.request_context import REQUEST_ID_HEADER, request_id_var

if TYPE_CHECKING:
    from starlette.types import ASGIApp, Message, Receive, Scope, Send

log = structlog.get_logger(__name__)

MAX_LOGGED_PATH = 200
"""The most characters of a request path written to the log."""


class RequestContextMiddleware:
    """Give each request an id, log it, and answer unexpected exceptions.

    For every HTTP request:

    - a new id (a UUID4 in hex) is made. An incoming `X-Request-ID` is ignored,
      so a caller cannot put its own values into the logs;
    - the id is set as the `X-Request-ID` header on the response;
    - `request_id`, `method` and `path` are bound to the log context, and one
      `request handled` line is logged with the status and duration. The query
      string is never logged, and a path longer than `MAX_LOGGED_PATH` is cut,
      with `path_length` giving its full length;
    - an exception the route did not handle is logged with its traceback and
      answered with the generic 500 problem. If the response had already
      started, it is logged and re-raised: a second response is never started.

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

        request_id = uuid.uuid4().hex
        id_token = request_id_var.set(request_id)
        outer_context = structlog.contextvars.get_contextvars()
        structlog.contextvars.bind_contextvars(
            request_id=request_id, method=scope["method"], **_path_fields(scope["path"])
        )
        started = False
        status = 500
        began = time.perf_counter()

        async def send_with_id(message: Message) -> None:
            nonlocal started, status
            if message["type"] == "http.response.start":
                started = True
                status = int(message["status"])
                MutableHeaders(scope=message)[REQUEST_ID_HEADER] = request_id
            await send(message)

        try:
            await self.app(scope, receive, send_with_id)
        except Exception:
            log.exception("unhandled exception", response_started=started)
            if started:
                raise
            await internal_error_response()(scope, receive, send_with_id)
        finally:
            log.info(
                "request handled",
                status=status,
                duration_ms=round((time.perf_counter() - began) * 1000, 1),
            )
            # Restore exactly what was bound before, dropping anything the request
            # bound (such as user_id), so nothing leaks into the next request.
            structlog.contextvars.clear_contextvars()
            structlog.contextvars.bind_contextvars(**outer_context)
            request_id_var.reset(id_token)


def _path_fields(path: str) -> dict[str, object]:
    """The path as logged: at most `MAX_LOGGED_PATH` characters, and its length if cut."""
    if len(path) <= MAX_LOGGED_PATH:
        return {"path": path}
    return {"path": path[:MAX_LOGGED_PATH], "path_length": len(path)}
