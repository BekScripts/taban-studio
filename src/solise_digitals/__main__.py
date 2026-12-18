"""Console entry point.

Wired to the `solise-digitals` script in pyproject.toml. Keep this thin: parse input,
build dependencies, delegate. Business logic belongs in modules, not here.
"""

from __future__ import annotations

import structlog
import uvicorn

from solise_digitals.app import create_app
from solise_digitals.config import get_settings
from solise_digitals.logging import configure_logging


def main() -> int:
    """Start the API server and block until it stops.

    Host and port come from `Settings` (`API_HOST`, `API_PORT`).

    Returns:
        A process exit code: 0 once the server shuts down cleanly.
    """
    settings = get_settings()
    configure_logging(settings)

    log = structlog.get_logger(__name__)
    log.info(
        "starting api",
        environment=settings.environment,
        host=settings.api_host,
        port=settings.api_port,
    )

    # Uvicorn's access log is off: it records the query string. The app logs one
    # "request handled" line per request instead, with the path only.
    uvicorn.run(
        create_app(settings), host=settings.api_host, port=settings.api_port, access_log=False
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
