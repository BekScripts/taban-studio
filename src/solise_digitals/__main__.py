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

    uvicorn.run(create_app(), host=settings.api_host, port=settings.api_port)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
