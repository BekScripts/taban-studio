"""What `create_app` builds once and every request reads.

`create_app` is the composition root: it constructs the concrete clients,
directories and services and stores them in one typed `AppState` on the app.
A route reaches them through a FastAPI dependency that calls `app_state`; it
never constructs a client or repository itself.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING

from fastapi import Request  # noqa: TC002 — FastAPI reads the getters' annotations at runtime

if TYPE_CHECKING:
    from taban_domain import TeamDirectory
    from taban_services import (
        BuildService,
        ClientService,
        IntakeService,
        PreviewService,
        PublishService,
        SiteService,
    )
    from taban_studio.auth.tokens import TokenVerifier


@dataclass(frozen=True)
class AppState:
    """The parts every request may need.

    Attributes:
        verifier: Checks sign-in tokens; None when auth is not configured, in
            which case every protected route refuses.
        team: Says who is on the team.
        clients: What the team does with clients.
        sites: What the team does with sites and their versions.
        intakes: What the team does with clients' intakes.
        builds: Builds of saved site versions; None when this API may not
            build (no `BUILD_DIR`, no database, or no Node), in which case
            the build routes answer 503.
        publishes: Publishes and rollbacks; None when no host to publish to is
            set up, in which case the publish routes answer 503.
        previews: Preview links; None when there is no host, or this API may
            not build, in which case the preview routes answer 503.
    """

    verifier: TokenVerifier | None
    team: TeamDirectory
    clients: ClientService
    sites: SiteService
    intakes: IntakeService
    builds: BuildService | None = None
    publishes: PublishService | None = None
    previews: PreviewService | None = None


def app_state(request: Request) -> AppState:
    """Return the state `create_app` stored on the request's app.

    Args:
        request: The request being handled.

    Returns:
        The app's state.

    Raises:
        RuntimeError: The app was not built by `create_app`.
    """
    state = getattr(request.app.state, "taban", None)
    if not isinstance(state, AppState):
        raise RuntimeError("the app was not built by create_app")
    return state


def client_service(request: Request) -> ClientService:
    """Return the client service, for a route's `Depends`."""
    return app_state(request).clients


def site_service(request: Request) -> SiteService:
    """Return the site service, for a route's `Depends`."""
    return app_state(request).sites


def intake_service(request: Request) -> IntakeService:
    """Return the intake service, for a route's `Depends`."""
    return app_state(request).intakes


def build_service(request: Request) -> BuildService | None:
    """Return the build service, or None if this API may not build, for a route's `Depends`."""
    return app_state(request).builds


def publish_service(request: Request) -> PublishService | None:
    """Return the publish service, or None if there is no host to publish to."""
    return app_state(request).publishes


def preview_service(request: Request) -> PreviewService | None:
    """Return the preview service, or None if there is no host, or no way to build."""
    return app_state(request).previews
