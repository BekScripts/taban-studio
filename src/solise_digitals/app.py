"""FastAPI application factory: the composition root.

Build the app with `create_app()` rather than importing a module-level
instance, so tests and the entry point each construct their own and nothing
runs at import time.

This is the only module that imports `solise_data_access` or
`solise_api_clients`; import-linter enforces it. Everything a route needs is
built here and stored in `AppState`.

Every route is protected unless it is in `PUBLIC_PATHS`: feature routers mount
under the `/v1` router, whose dependency is `current_member`. Tests fail if any
other route is reachable without a token.
"""

from __future__ import annotations

from contextlib import asynccontextmanager
from http import HTTPStatus
from typing import TYPE_CHECKING, Final

import httpx2
import structlog
from fastapi import APIRouter, FastAPI, Security
from fastapi.openapi.utils import get_openapi

from solise_api_clients import AuthServiceUnavailableError, SupabaseAuthClient
from solise_data_access import StaticTeamDirectory
from solise_digitals import __version__, health, me
from solise_digitals.auth import KeySourceError, KeyStore, TokenVerifier, current_member
from solise_digitals.config import Settings, get_settings
from solise_digitals.errors import PROBLEM_MEDIA_TYPE, Problem, install_error_handlers
from solise_digitals.middleware import RequestContextMiddleware
from solise_digitals.state import AppState

if TYPE_CHECKING:
    from collections.abc import AsyncIterator, Mapping

    from fastapi.routing import APIRoute

    from solise_digitals.auth import JwksSource
    from solise_domain import TeamDirectory

API_TITLE: Final = "Solise Digitals API"

PUBLIC_PATHS: Final = frozenset({"/health"})
"""The only routes reachable without signing in."""

PROTECTED_ERRORS: Final = (
    HTTPStatus.UNAUTHORIZED,
    HTTPStatus.FORBIDDEN,
    HTTPStatus.INTERNAL_SERVER_ERROR,
    HTTPStatus.SERVICE_UNAVAILABLE,
)
"""The error statuses every protected route can answer with."""

log = structlog.get_logger(__name__)


def create_app(
    settings: Settings | None = None,
    *,
    jwks: JwksSource | None = None,
    team: TeamDirectory | None = None,
) -> FastAPI:
    """Build the Solise Digitals API.

    The key source and the team can be replaced only through these arguments,
    never through a setting, so no configuration can swap in a test key.

    Args:
        settings: The settings to build from; `get_settings()` when omitted.
        jwks: Where the signing keys come from; Supabase's published set when
            omitted.
        team: Who is on the team; `TEAM_MEMBERS` from the settings when omitted.

    Returns:
        A FastAPI application with every router mounted.
    """
    settings = settings if settings is not None else get_settings()
    http: httpx2.AsyncClient | None = None
    verifier: TokenVerifier | None = None
    if settings.auth_configured:
        if jwks is None:
            http = httpx2.AsyncClient()
            jwks = SupabaseKeySource(SupabaseAuthClient(http, str(settings.supabase_url)))
        verifier = TokenVerifier(
            KeyStore(jwks), issuer=settings.auth_issuer, audience=settings.auth_audience
        )

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        if verifier is None:
            log.warning("auth not configured; every route but /health will refuse")
        try:
            yield
        finally:
            if http is not None:
                await http.aclose()

    app = FastAPI(
        title=API_TITLE,
        version=__version__,
        # Off: each would be a public route. The spec is exported to contracts/.
        docs_url=None,
        redoc_url=None,
        openapi_url=None,
        lifespan=lifespan,
        generate_unique_id_function=_operation_id,
    )
    app.state.solise = AppState(
        verifier=verifier,
        team=team if team is not None else StaticTeamDirectory(settings.team_members),
    )
    install_error_handlers(app)
    app.add_middleware(RequestContextMiddleware)

    app.include_router(health.router)
    v1 = APIRouter(
        prefix="/v1",
        dependencies=[Security(current_member)],
        responses=_problem_responses(*PROTECTED_ERRORS),
    )
    v1.include_router(me.router)
    app.include_router(v1)

    app.openapi = lambda: _openapi(app)  # type: ignore[method-assign]  # FastAPI's documented override
    return app


class SupabaseKeySource:
    """Supabase's published keys, as the `KeyStore` expects them.

    Args:
        client: The Supabase Auth client to fetch with.
    """

    def __init__(self, client: SupabaseAuthClient) -> None:
        self._client = client

    async def fetch_jwks(self) -> Mapping[str, object]:
        """Fetch the key set.

        Returns:
            The JSON Web Key Set.

        Raises:
            KeySourceError: The keys could not be fetched.
        """
        try:
            return await self._client.fetch_jwks()
        except AuthServiceUnavailableError as error:
            raise KeySourceError(str(error)) from error


def _operation_id(route: APIRoute) -> str:
    """Name each operation after its handler, so the spec reads plainly."""
    return route.name


def _problem_responses(*statuses: int) -> dict[int | str, dict[str, object]]:
    return {
        status: {"model": Problem, "description": HTTPStatus(status).phrase} for status in statuses
    }


def _openapi(app: FastAPI) -> dict[str, object]:
    """Build the spec once, with every error response as a problem.

    FastAPI files a response model under `application/json`, and documents
    validation errors with its own schema. Both are rewritten here: every 4xx
    and 5xx response is `application/problem+json` with the `Problem` schema.
    """
    if app.openapi_schema is None:
        spec = get_openapi(
            title=app.title,
            version=app.version,
            routes=app.routes,
            description="The back end of the Solise team app.",
        )
        problem_ref = {"$ref": "#/components/schemas/Problem"}
        for path in _dict(spec.get("paths")).values():
            for operation in _dict(path).values():
                for status, response in _dict(_dict(operation).get("responses")).items():
                    if int(status) >= HTTPStatus.BAD_REQUEST:
                        body = _dict(response)
                        body["content"] = {PROBLEM_MEDIA_TYPE: {"schema": problem_ref}}
                        if int(status) == HTTPStatus.UNPROCESSABLE_ENTITY:
                            body["description"] = "Unprocessable Content"
        schemas = _dict(_dict(spec.get("components")).get("schemas"))
        schemas.pop("HTTPValidationError", None)
        schemas.pop("ValidationError", None)
        app.openapi_schema = spec
    return app.openapi_schema


def _dict(value: object) -> dict[str, object]:
    return value if isinstance(value, dict) else {}
