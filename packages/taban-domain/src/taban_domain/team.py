"""Who is on the Taban Digital team, and the interface that answers it.

Only team members may use Taban Studio. Signing in is Supabase's job; this
module says what a team member is and declares `TeamDirectory`, the question
the API asks after a sign-in token has been verified: is this user on the
team, and in what role? Implementations live in `taban-data-access`.
"""

from typing import Literal, Protocol
from uuid import UUID

from pydantic import BaseModel, ConfigDict

TeamRole = Literal["admin", "member"]
"""A team member's role. Nothing branches on it yet; task 2.2 adds admin-only actions."""


class Teammate(BaseModel):
    """A signed-in member of the Taban Digital team.

    Not to be confused with the site file's `TeamMember`, a person on a client's
    team page.

    Attributes:
        user_id: The member's Supabase user id.
        email: The email address the member signs in with.
        role: The member's role on the team.
    """

    model_config = ConfigDict(frozen=True, extra="forbid")

    user_id: UUID
    email: str
    role: TeamRole


class TeamDirectory(Protocol):
    """Answers whether a user is on the team.

    The API asks on every request and never caches the answer, so removing
    someone takes effect as soon as the directory says so.
    """

    async def role_of(self, user_id: UUID) -> TeamRole | None:
        """Return the user's role on the team.

        Args:
            user_id: The Supabase user id from a verified sign-in token.

        Returns:
            The user's role, or None if the user is not on the team.
        """
        ...
