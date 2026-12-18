"""The `current_member` dependency: who is making this request.

Every route under `/v1` depends on it through its router, so a new route is
protected unless it is deliberately mounted outside `/v1`. A handler that
needs the member declares a `CurrentMember` parameter; FastAPI runs the
dependency once per request either way.
"""

from __future__ import annotations

from typing import Annotated

import structlog
from fastapi import Request, Security
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from solise_digitals.auth.bearer import bearer_token
from solise_digitals.auth.errors import not_team_member, unavailable
from solise_digitals.state import app_state
from solise_domain import Teammate

bearer_scheme = HTTPBearer(
    auto_error=False,
    scheme_name="bearerAuth",
    description="A Supabase access token for a member of the Solise team.",
)
"""Declares the bearer scheme in the OpenAPI spec. The header is read by `bearer_token`."""


async def current_member(
    request: Request,
    _declared: Annotated[HTTPAuthorizationCredentials | None, Security(bearer_scheme)],
) -> Teammate:
    """Return the team member making the request, or refuse it.

    The checks, in order: auth is configured; there is one `Authorization:
    Bearer <token>` header; the token verifies (`TokenVerifier.verify`); its
    user is on the team. The team is asked on every request and the answer is
    never cached.

    Args:
        request: The request being handled.
        _declared: Unused; present so the spec declares the bearer scheme.

    Returns:
        The signed-in team member.

    Raises:
        AuthError: The request is refused. See `auth.errors` for the codes.
    """
    state = app_state(request)
    if state.verifier is None:
        raise unavailable("not_configured")
    token = bearer_token(request.headers.getlist("authorization"))
    claims = await state.verifier.verify(token)
    structlog.contextvars.bind_contextvars(user_id=str(claims.sub))
    role = await state.team.role_of(claims.sub)
    if role is None:
        raise not_team_member()
    return Teammate(user_id=claims.sub, email=claims.email, role=role)


CurrentMember = Annotated[Teammate, Security(current_member)]
"""Declare a handler parameter with this type to receive the signed-in member."""
