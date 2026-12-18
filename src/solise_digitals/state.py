"""What `create_app` builds once and every request reads.

`create_app` is the composition root: it constructs the concrete clients,
directories and services and stores them in one typed `AppState` on the app.
A route reaches them through a FastAPI dependency that calls `app_state`; it
never constructs a client or repository itself.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING

if TYPE_CHECKING:
    from fastapi import Request

    from solise_digitals.auth.tokens import TokenVerifier
    from solise_domain import TeamDirectory


@dataclass(frozen=True)
class AppState:
    """The parts every request may need.

    Attributes:
        verifier: Checks sign-in tokens; None when auth is not configured, in
            which case every protected route refuses.
        team: Says who is on the team.
    """

    verifier: TokenVerifier | None
    team: TeamDirectory


def app_state(request: Request) -> AppState:
    """Return the state `create_app` stored on the request's app.

    Args:
        request: The request being handled.

    Returns:
        The app's state.

    Raises:
        RuntimeError: The app was not built by `create_app`.
    """
    state = getattr(request.app.state, "solise", None)
    if not isinstance(state, AppState):
        raise RuntimeError("the app was not built by create_app")
    return state
