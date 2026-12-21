"""Who is on the Taban Digital team, and the interface that answers it.

Only team members may use Taban Studio. Signing in is Supabase's job; this
module says what a team member is and declares `TeamDirectory`, the question
the API asks after a sign-in token has been verified: is this user on the
team, and in what role? Implementations live in `taban-data-access`.
"""

from datetime import datetime
from typing import Annotated, Literal, Protocol
from uuid import UUID

from pydantic import AfterValidator, BaseModel, ConfigDict, TypeAdapter

from taban_domain.site_file._types import Email

TeamRole = Literal["admin", "member"]
"""A team member's role. Nothing branches on it yet."""

MemberEmail = Annotated[Email, AfterValidator(str.lower)]
"""A team member's email address, kept in lower case."""

_MEMBER_EMAIL: TypeAdapter[str] = TypeAdapter(MemberEmail)


def member_email(value: str) -> str:
    """Check a team member's email address and put it in lower case.

    Args:
        value: The address as typed.

    Returns:
        The address in lower case.

    Raises:
        pydantic.ValidationError: It is not an email address.
    """
    return _MEMBER_EMAIL.validate_python(value)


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


class TeamMembership(BaseModel):
    """A row of the team list: who is, or was, on the team.

    Attributes:
        user_id: The member's Supabase user id.
        email: The address they sign in with, for showing to the team. Never
            logged.
        role: Their role.
        added_at: When they were last added.
        removed_at: When they were removed; None while they are on the team.
    """

    model_config = ConfigDict(frozen=True, extra="forbid")

    user_id: UUID
    email: str
    role: TeamRole
    added_at: datetime
    removed_at: datetime | None

    @property
    def active(self) -> bool:
        """Whether they are on the team now."""
        return self.removed_at is None


class TeamRoster(TeamDirectory, Protocol):
    """The team list, read and changed inside one transaction.

    Removing someone keeps their row, because saved versions and the activity
    log still name them; `role_of` stops answering for them at once.
    """

    async def get(self, user_id: UUID) -> TeamMembership | None:
        """Return the user's row, on the team or removed, or None if never added."""
        ...

    async def add(self, user_id: UUID, email: str, role: TeamRole) -> TeamMembership:
        """Put the user on the team with this email and role.

        Adding someone who was removed brings them back; adding someone on the
        team sets their email and role.

        Args:
            user_id: The Supabase user id.
            email: The address they sign in with, in lower case.
            role: Their role.

        Returns:
            Their row.
        """
        ...

    async def remove(self, user_id: UUID) -> TeamMembership | None:
        """Take the user off the team.

        Args:
            user_id: The Supabase user id.

        Returns:
            Their row, or None if they were not on the team.
        """
        ...

    async def members(self) -> list[TeamMembership]:
        """Return everyone on the team now, oldest first."""
        ...
