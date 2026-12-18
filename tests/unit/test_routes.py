"""Every route but /health requires sign-in, and the spec stays tidy."""

import re
from collections.abc import Iterator
from dataclasses import dataclass

import pytest
from fastapi import APIRouter, FastAPI, WebSocket
from fastapi.dependencies.models import Dependant
from fastapi.routing import APIRoute, iter_route_contexts
from fastapi.testclient import TestClient
from starlette.routing import Host

from auth_kit import FakeKeySource, Issuer, auth_app, auth_settings
from solise_digitals.app import PUBLIC_PATHS, create_app
from solise_digitals.auth import current_member
from solise_digitals.config import Settings

ISSUER = Issuer()


@dataclass(frozen=True)
class Route:
    path: str
    methods: frozenset[str]
    dependant: Dependant


def api_routes(app: FastAPI) -> Iterator[Route]:
    """Yield every route as it is served, failing on any kind this check cannot inspect.

    Since FastAPI 0.165, an included router stays one lazy entry in `app.routes`;
    `iter_route_contexts` expands it the way FastAPI itself does, with the
    router's dependencies merged into each route's dependant.

    `iter_route_contexts` is FastAPI internals: it is not in `fastapi.routing`'s
    `__all__` and has no docstring. If an upgrade removes or changes it, rewrite
    this walk against whatever FastAPI then offers. Never delete the guard.
    """
    for context in iter_route_contexts(app.routes):
        route = context.original_route
        if not isinstance(route, APIRoute):
            pytest.fail(f"unrecognised route object, add a check for it: {route!r}")
        path, methods, dependant = context.path, context.methods, context.dependant
        if path is None or methods is None or dependant is None:
            pytest.fail(f"route without a path, methods or dependant: {route!r}")
        yield Route(path, frozenset(methods), dependant)


def requires_sign_in(dependant: Dependant) -> bool:
    return any(
        sub.call is current_member or requires_sign_in(sub) for sub in dependant.dependencies
    )


@pytest.fixture
def app() -> FastAPI:
    return auth_app(FakeKeySource(ISSUER.key_set()))


@pytest.mark.unit
def test_only_health_is_public() -> None:
    assert frozenset({"/health"}) == PUBLIC_PATHS


@pytest.mark.unit
def test_every_route_but_the_public_ones_depends_on_sign_in(app: FastAPI) -> None:
    public = {route.path for route in api_routes(app) if not requires_sign_in(route.dependant)}

    assert public == PUBLIC_PATHS


@pytest.mark.unit
def test_the_check_notices_a_router_mounted_outside_v1(app: FastAPI) -> None:
    stray = APIRouter()

    @stray.get("/v1/stray")
    async def stray_route() -> dict[str, str]:
        return {}

    app.include_router(stray)

    public = {route.path for route in api_routes(app) if not requires_sign_in(route.dependant)}

    assert public == {"/health", "/v1/stray"}


@pytest.mark.unit
def test_every_protected_route_and_method_refuses_a_request_without_a_token(
    app: FastAPI,
) -> None:
    refused: dict[str, tuple[int, str]] = {}
    with TestClient(app) as client:
        for route in api_routes(app):
            if route.path in PUBLIC_PATHS:
                continue
            path = re.sub(r"{[^}]+}", "x", route.path)
            for method in sorted(route.methods):
                response = client.request(method, path)
                refused[f"{method} {route.path}"] = (
                    response.status_code,
                    response.json()["code"],
                )

    assert refused
    assert set(refused.values()) == {(401, "auth.token_missing")}


@pytest.mark.unit
@pytest.mark.parametrize("path", ["/docs", "/redoc", "/openapi.json", "/docs/oauth2-redirect"])
def test_fastapis_own_pages_are_not_served(app: FastAPI, path: str) -> None:
    with TestClient(app) as client:
        response = client.get(path)

    assert response.status_code == 404


@pytest.mark.unit
def test_the_route_check_fails_on_a_mount(app: FastAPI) -> None:
    app.mount("/files", FastAPI())

    with pytest.raises(pytest.fail.Exception, match="unrecognised route object"):
        list(api_routes(app))


@pytest.mark.unit
def test_the_route_check_fails_on_a_websocket_route(app: FastAPI) -> None:
    async def socket(websocket: WebSocket) -> None:
        await websocket.close()

    app.add_api_websocket_route("/v1/live", socket)

    with pytest.raises(pytest.fail.Exception, match="unrecognised route object"):
        list(api_routes(app))


@pytest.mark.unit
def test_the_route_check_fails_on_a_host(app: FastAPI) -> None:
    app.router.routes.append(Host("admin.example", app=FastAPI()))

    with pytest.raises(pytest.fail.Exception, match="unrecognised route object"):
        list(api_routes(app))


@pytest.mark.unit
def test_operation_ids_are_unique(app: FastAPI) -> None:
    ids = [
        operation["operationId"]
        for path in app.openapi()["paths"].values()
        for operation in path.values()
    ]

    assert len(ids) == len(set(ids))


@pytest.mark.unit
def test_every_protected_operation_declares_the_bearer_scheme(app: FastAPI) -> None:
    spec = app.openapi()

    for path, operations in spec["paths"].items():
        for operation in operations.values():
            expected: list[dict[str, list[str]]] = (
                [] if path in PUBLIC_PATHS else [{"bearerAuth": []}]
            )
            assert operation.get("security", []) == expected, path


@pytest.mark.unit
def test_every_error_response_in_the_spec_is_a_problem(app: FastAPI) -> None:
    spec = app.openapi()
    problem = {"application/problem+json": {"schema": {"$ref": "#/components/schemas/Problem"}}}

    errors = [
        response
        for operations in spec["paths"].values()
        for operation in operations.values()
        for status, response in operation["responses"].items()
        if int(status) >= 400
    ]

    assert errors
    assert all(response["content"] == problem for response in errors)
    assert "HTTPValidationError" not in spec["components"]["schemas"]


@pytest.mark.unit
def test_the_spec_does_not_depend_on_settings() -> None:
    unconfigured = create_app(Settings(environment="test")).openapi()
    configured = create_app(auth_settings(), jwks=FakeKeySource()).openapi()

    assert unconfigured == configured


@pytest.mark.unit
@pytest.mark.parametrize(
    ("method", "path", "headers"),
    [
        ("GET", "/health", {}),
        ("GET", "/v1/me", {}),
        (
            "OPTIONS",
            "/v1/me",
            {
                "Access-Control-Request-Method": "GET",
                "Access-Control-Request-Headers": "authorization",
            },
        ),
    ],
)
def test_sends_no_cors_headers_to_another_origin(
    app: FastAPI, method: str, path: str, headers: dict[str, str]
) -> None:
    # Only the team app's Next.js server calls the API (ADR 0020); browsers never
    # do, so no origin is ever allowed to read an answer.
    with TestClient(app) as client:
        response = client.request(
            method, path, headers={"Origin": "https://studio.solise.example", **headers}
        )

    assert not [name for name in response.headers if name.lower().startswith("access-control-")]
