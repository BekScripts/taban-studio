"""FastAPI application factory.

Build the app with `create_app()` rather than importing a module-level instance,
so tests and the entry point each construct their own and nothing runs at
import time.
"""

from __future__ import annotations

from fastapi import FastAPI

from solise_digitals import health


def create_app() -> FastAPI:
    """Build the Solise Digitals API.

    Returns:
        A FastAPI application with every router mounted.
    """
    app = FastAPI(title="Solise Digitals")
    app.include_router(health.router)
    return app
