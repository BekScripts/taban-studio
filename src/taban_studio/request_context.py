"""The id of the request being handled.

`RequestContextMiddleware` sets it once per request; anything that runs while
the request is handled reads it with `current_request_id()`.
"""

from __future__ import annotations

from contextvars import ContextVar

REQUEST_ID_HEADER = "X-Request-ID"

request_id_var: ContextVar[str] = ContextVar("request_id", default="")
"""The current request's id, or an empty string outside a request."""


def current_request_id() -> str:
    """Return the id of the request being handled.

    Returns:
        The id `RequestContextMiddleware` gave the request, or an empty string
        outside a request.
    """
    return request_id_var.get()
