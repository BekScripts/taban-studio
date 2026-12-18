"""Structured logging setup.

Call `configure_logging()` once at process start. Everywhere else, get a logger
with `structlog.get_logger(__name__)` and pass context as keyword arguments
rather than formatting it into the message.
"""

from __future__ import annotations

import logging
import re
from typing import TYPE_CHECKING

import structlog

if TYPE_CHECKING:
    from collections.abc import MutableMapping

    from solise_digitals.config import Settings

JWT_PATTERN = re.compile(r"(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*")
"""Anything shaped like a JSON Web Token: a base64url JSON header, a payload, a signature.

A match may start only where the previous character is not a token character
(after a space, a quote, `=`, `(`, `/` or the start of the text). Without that
anchor the search retries from every `eyJ` inside a long run of token
characters, which is quadratic: a request path of 60,000 characters took
seconds and blocked the event loop. The cost is that a token glued straight
onto other token characters is not redacted; nothing writes one that way.
"""

REDACTED = "[redacted token]"


def redact_tokens(
    logger: object, method_name: str, event_dict: MutableMapping[str, object]
) -> MutableMapping[str, object]:
    """Replace anything shaped like a sign-in token in a log entry.

    Nothing is meant to log a token. This processor is the second line of
    defence: it runs after tracebacks are formatted, so it also covers an
    exception message that happens to quote one.

    Args:
        logger: The wrapped logger (unused).
        method_name: The log method called (unused).
        event_dict: The log entry.

    Returns:
        The entry with every token-shaped string replaced.
    """
    for key, value in event_dict.items():
        event_dict[key] = _redact(value)
    return event_dict


def _redact(value: object) -> object:
    if isinstance(value, str):
        return JWT_PATTERN.sub(REDACTED, value)
    if isinstance(value, dict):
        return {key: _redact(item) for key, item in value.items()}
    if isinstance(value, list | tuple):
        return [_redact(item) for item in value]
    return value


def configure_logging(settings: Settings) -> None:
    """Configure structlog and the stdlib logging bridge.

    Args:
        settings: Application settings providing the log level and output format.
    """
    # force=True replaces any handlers already installed. Without it,
    # basicConfig silently does nothing when something else configured logging
    # first (pytest, gunicorn, a library), and the level here is ignored.
    logging.basicConfig(
        format="%(message)s",
        level=getattr(logging, settings.log_level),
        force=True,
    )

    # Plain tracebacks in both modes, by design: a rich traceback prints each
    # frame's local variables, which can include a token or personal data.
    # format_exc_info below renders the traceback before either renderer sees it.
    renderer: structlog.typing.Processor = (
        structlog.processors.JSONRenderer()
        if settings.log_json
        else structlog.dev.ConsoleRenderer(exception_formatter=structlog.dev.plain_traceback)
    )

    structlog.configure(
        processors=[
            structlog.contextvars.merge_contextvars,
            structlog.processors.add_log_level,
            structlog.processors.StackInfoRenderer(),
            structlog.processors.TimeStamper(fmt="iso", utc=True),
            structlog.processors.format_exc_info,
            redact_tokens,
            renderer,
        ],
        wrapper_class=structlog.make_filtering_bound_logger(getattr(logging, settings.log_level)),
        cache_logger_on_first_use=True,
    )
