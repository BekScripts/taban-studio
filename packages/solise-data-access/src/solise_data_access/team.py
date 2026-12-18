"""A team directory held in memory.

Until the data model exists (task 2.3), the team is a fixed list of user ids
from the app's settings. Task 2.3 adds a database-backed directory beside this
one, behind the same `TeamDirectory` protocol.
"""

from collections.abc import Mapping
from uuid import UUID

from solise_domain import TeamRole


class StaticTeamDirectory:
    """A `TeamDirectory` over a fixed mapping of user ids to roles.

    The mapping is copied, so a change to the caller's dict after construction
    has no effect: a change to the team takes effect when the app restarts.
    """

    def __init__(self, members: Mapping[UUID, TeamRole]) -> None:
        self._members = dict(members)

    async def role_of(self, user_id: UUID) -> TeamRole | None:
        """Return the user's role, or None if the user is not on the team.

        Args:
            user_id: The Supabase user id from a verified sign-in token.

        Returns:
            The user's role, or None.
        """
        return self._members.get(user_id)
