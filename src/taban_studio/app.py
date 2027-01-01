"""FastAPI application factory: the composition root.

Build the app with `create_app()` rather than importing a module-level
instance, so tests and the entry point each construct their own and nothing
runs at import time.

This is the only module that imports `taban_data_access` or
`taban_api_clients`; import-linter enforces it. Everything a route needs is
built here and stored in `AppState`. The command line (`admin.py`) reaches
the database through `open_team_service` and `migrate_database`, also here.

Before serving anything, the app checks its database: the schema must be at
the newest migration, and its role must be the limited app role (no
superuser, no owner, no way to change history). Either failure stops startup.

Every route is protected unless it is in `PUBLIC_PATHS`: feature routers mount
under the `/v1` router, whose dependency is `current_member`. Tests fail if any
other route is reachable without a token.
"""

from __future__ import annotations

import asyncio
import contextlib
import shutil
from contextlib import AbstractAsyncContextManager, asynccontextmanager
from functools import partial
from http import HTTPStatus
from pathlib import Path
from typing import TYPE_CHECKING, Final

import httpx2
import structlog
from fastapi import APIRouter, FastAPI, Security
from fastapi.openapi.utils import get_openapi

from taban_api_clients import AuthServiceUnavailableError, NodeSiteBuilder, SupabaseAuthClient
from taban_data_access import (
    DatabaseConfig,
    FileBuildLock,
    LocalBuildOutputs,
    LocalMediaFiles,
    PostgresStore,
    PostgresTeamDirectory,
    app_role_problems,
    create_database_engine,
    schema_is_current,
    upgrade_to_head,
)
from taban_domain import StoreUnavailableError
from taban_services import (
    BuildService,
    ClientService,
    IntakeService,
    PreviewService,
    PublishService,
    SiteService,
    TeamService,
    published_builds,
)
from taban_studio import __version__, health, me, themes
from taban_studio.auth import KeySourceError, KeyStore, TokenVerifier, current_member
from taban_studio.builds import routes as builds_routes
from taban_studio.builds.worker import prune_outputs, run_builds
from taban_studio.clients import routes as clients
from taban_studio.config import Settings, get_settings
from taban_studio.errors import PROBLEM_MEDIA_TYPE, install_error_handlers, problem_responses
from taban_studio.intake import routes as intake
from taban_studio.limits import RequestLimitsMiddleware
from taban_studio.middleware import RequestContextMiddleware
from taban_studio.previews import routes as previews_routes
from taban_studio.previews.worker import run_previews
from taban_studio.publishes import routes as publishes_routes
from taban_studio.publishes.worker import run_publishes
from taban_studio.sites import routes as sites
from taban_studio.state import AppState

if TYPE_CHECKING:
    from collections.abc import AsyncIterator, Mapping
    from uuid import UUID

    from fastapi.routing import APIRoute
    from sqlalchemy.ext.asyncio import AsyncEngine

    from taban_domain import SiteBuilder, Store, TeamDirectory, TeamRole, Transaction
    from taban_services import HostingTarget
    from taban_studio.auth import JwksSource
    from taban_studio.config import OwnerSettings

API_TITLE: Final = "Taban Studio API"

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


class DatabaseRoleError(RuntimeError):
    """The API's database role may do more than the API's role may."""


class SchemaNotCurrentError(RuntimeError):
    """The database is missing migrations."""


class _NoDatabase:
    """The store and team when no database is configured: every use is refused."""

    def transaction(self) -> AbstractAsyncContextManager[Transaction]:
        raise StoreUnavailableError("no database is configured")

    async def role_of(self, user_id: UUID) -> TeamRole | None:
        raise StoreUnavailableError("no database is configured")


def database_config(settings: Settings) -> DatabaseConfig:
    """Say how the API reaches its database: as the app role."""
    return DatabaseConfig(
        host=settings.database_host,
        port=settings.database_port,
        name=settings.database_name,
        user=settings.database_user,
        password=settings.database_password.get_secret_value(),
    )


async def check_database(engine: AsyncEngine) -> None:
    """Refuse to go on unless the database is migrated and the role is the app role.

    Args:
        engine: The engine the API will use.

    Raises:
        DatabaseRoleError: The role may do more than the API's role may.
        SchemaNotCurrentError: Migrations are missing.
        StoreUnavailableError: The database can't be reached.
    """
    problems = await app_role_problems(engine)
    if problems:
        raise DatabaseRoleError(
            "the API's database role may do more than it should, so the API will not start: "
            + "; ".join(problems)
            + ". Set DATABASE_USER to the app role, never the owner or a superuser."
        )
    if not await schema_is_current(engine):
        raise SchemaNotCurrentError(
            "the database is missing migrations, so the API will not start: run make db-migrate"
        )


def node_site_builder(settings: Settings) -> NodeSiteBuilder | None:
    """The static site builder as this machine can run it, or None without Node or uv.

    The builder sees only the folders Node and uv are in: nothing else from
    this process's environment.
    """
    node, uv = shutil.which("node"), shutil.which("uv")
    if node is None or uv is None:
        return None
    return NodeSiteBuilder(
        builder_dir=settings.builder_dir,
        node=Path(node),
        search_path=sorted({Path(node).parent, Path(uv).parent}),
        home=Path.home(),
        timeout_seconds=settings.build_timeout_seconds,
        heap_mb=settings.build_node_heap_mb,
    )


def create_app(
    settings: Settings | None = None,
    *,
    jwks: JwksSource | None = None,
    team: TeamDirectory | None = None,
    store: Store | None = None,
    builder: SiteBuilder | None = None,
    hosting: HostingTarget | None = None,
) -> FastAPI:
    """Build the Taban Studio API.

    The key source, the team, the store and the host to publish to can be
    given only through these arguments, never through a setting, so no
    configuration can swap in a test key, a fake team or a fake host.

    Args:
        settings: The settings to build from; `get_settings()` when omitted.
        jwks: Where the signing keys come from; Supabase's published set when
            omitted.
        team: Who is on the team; the database's team list when omitted.
        store: Where records are kept; the database when omitted.
        builder: Runs the static site builder; Node, with `web/apps/builder`,
            when omitted. Used only when `BUILD_DIR` and the database are set.
        hosting: Where sites are published. When omitted, as it always is
            until a real host is wired in (#48), the publish and preview routes
            answer 503. Used only when `BUILD_DIR` and the database are set.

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

    engine: AsyncEngine | None = None
    if settings.database_configured and (store is None or team is None):
        engine = create_database_engine(database_config(settings))
        store = store if store is not None else PostgresStore(engine)
        team = team if team is not None else PostgresTeamDirectory(engine)
    store = store if store is not None else _NoDatabase()
    team = team if team is not None else _NoDatabase()

    intakes = IntakeService(store)
    builds: BuildService | None = None
    publishes: PublishService | None = None
    previews: PreviewService | None = None
    if settings.builds_configured and settings.build_dir is not None:
        outputs = LocalBuildOutputs(settings.build_dir)
        if hosting is not None:
            publishes = PublishService(store, hosting=hosting, outputs=outputs)
        builder = builder if builder is not None else node_site_builder(settings)
        if builder is not None:
            builds = BuildService(
                store,
                builder=builder,
                media=LocalMediaFiles(settings.media_dir),
                outputs=outputs,
                lock=FileBuildLock(settings.build_lock_path),
                intakes=intakes,
                published=partial(published_builds, store),
            )
            if hosting is not None:
                previews = PreviewService(store, builds=builds, hosting=hosting, outputs=outputs)

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        if verifier is None:
            log.warning("auth not configured; every route but /health will refuse")
        if not settings.database_configured:
            log.warning("database not configured; every route but /health will refuse")
        if builds is None:
            log.warning("builds not available: BUILD_DIR, the database, Node or uv is missing")
        if publishes is None:
            log.info("publishing not set up: every publish route will refuse")
        if previews is None:
            log.info("preview links not set up: every preview route will refuse")
        workers: list[asyncio.Task[None]] = []
        try:
            if engine is not None:
                await check_database(engine)
            if builds is not None:
                # One API process per database (ADR 0027): any build still
                # unfinished was this process's before it stopped.
                interrupted = await builds.recover()
                if interrupted:
                    log.warning("builds interrupted by a restart", count=interrupted)
                await prune_outputs(builds)
                workers.append(asyncio.create_task(run_builds(builds), name="builds"))
            if publishes is not None:
                # The same assumption: a publish with no result was cut short.
                interrupted = await publishes.recover()
                if interrupted:
                    log.warning("publishes interrupted by a restart", count=interrupted)
                workers.append(asyncio.create_task(run_publishes(publishes), name="publishes"))
            if previews is not None and builds is not None:
                # After the builds: a preview whose build never succeeded has failed.
                interrupted = await previews.recover()
                if interrupted:
                    log.warning("previews interrupted by a restart", count=interrupted)
                workers.append(asyncio.create_task(run_previews(previews, builds), name="previews"))
            yield
        finally:
            for worker in workers:
                worker.cancel()
                with contextlib.suppress(asyncio.CancelledError):
                    await worker
            if http is not None:
                await http.aclose()
            if engine is not None:
                await engine.dispose()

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
    app.state.taban = AppState(
        verifier=verifier,
        team=team,
        clients=ClientService(store),
        sites=SiteService(store),
        intakes=intakes,
        builds=builds,
        publishes=publishes,
        previews=previews,
    )
    install_error_handlers(app)
    # The last added runs first: the request id is set before any limit refuses.
    app.add_middleware(RequestLimitsMiddleware)
    app.add_middleware(RequestContextMiddleware)

    app.include_router(health.router)
    v1 = APIRouter(
        prefix="/v1",
        dependencies=[Security(current_member)],
        responses=problem_responses(*PROTECTED_ERRORS),
    )
    v1.include_router(me.router)
    v1.include_router(clients.router)
    v1.include_router(sites.router)
    v1.include_router(intake.router)
    v1.include_router(builds_routes.router)
    v1.include_router(publishes_routes.router)
    v1.include_router(previews_routes.router)
    v1.include_router(themes.router)
    app.include_router(v1)

    app.openapi = lambda: _openapi(app)  # type: ignore[method-assign]  # FastAPI's documented override
    return app


@asynccontextmanager
async def open_team_service(settings: Settings) -> AsyncIterator[TeamService]:
    """Open the team list for the command line, as the app role.

    Args:
        settings: The settings, with the database configured.

    Yields:
        The team service, on its own engine, disposed of afterwards.
    """
    engine = create_database_engine(database_config(settings))
    try:
        await check_database(engine)
        yield TeamService(PostgresStore(engine))
    finally:
        await engine.dispose()


async def migrate_database(settings: Settings, owner: OwnerSettings) -> None:
    """Run every migration not yet applied, as the owner role.

    Args:
        settings: Where the database is, and the app role's name to grant to.
        owner: The owner role's credentials, from `.env.owner`.
    """
    config = DatabaseConfig(
        host=settings.database_host,
        port=settings.database_port,
        name=settings.database_name,
        user=owner.user,
        password=owner.password.get_secret_value(),
    )
    engine = create_database_engine(config)
    try:
        await upgrade_to_head(engine, app_role=settings.database_user)
    finally:
        await engine.dispose()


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
            description="The back end of the Taban Digital team app.",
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
