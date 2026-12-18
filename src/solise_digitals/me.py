"""`GET /v1/me`: the signed-in team member.

This is the template the `api-endpoint` skill points to. A route module:

- holds an `APIRouter` that `app.py` mounts under the protected `/v1` router,
  so the route requires sign-in without saying so;
- declares its response as an API model beside the route (`Me`), built from
  the domain model, so a change to the domain never silently changes the API;
- takes the signed-in member as a `CurrentMember` parameter when it needs it;
- reports a failure by raising an `ApiError`, never by building a response.
"""

from __future__ import annotations

from typing import Self
from uuid import UUID  # noqa: TC003 — pydantic resolves the annotation at runtime

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, Field

from solise_digitals.auth import CurrentMember  # noqa: TC001 — FastAPI reads it at runtime
from solise_domain import Teammate, TeamRole  # noqa: TC001 — pydantic and FastAPI read them

router = APIRouter(tags=["team"])


class Me(BaseModel):
    """The signed-in team member."""

    model_config = ConfigDict(frozen=True)

    user_id: UUID = Field(description="The member's Supabase user id.")
    email: str = Field(description="The address the member signs in with.")
    role: TeamRole = Field(description="The member's role on the team.")

    @classmethod
    def from_teammate(cls, teammate: Teammate) -> Self:
        """Build the response from the domain model.

        Args:
            teammate: The signed-in member.

        Returns:
            The response body.
        """
        return cls(user_id=teammate.user_id, email=teammate.email, role=teammate.role)


@router.get(
    "/me",
    summary="The signed-in team member",
    description="The id, email and role of the team member the request's token belongs to.",
)
async def get_me(member: CurrentMember) -> Me:
    """Return the team member the request's token belongs to.

    Args:
        member: The signed-in member.

    Returns:
        The member's id, email and role.
    """
    return Me.from_teammate(member)
