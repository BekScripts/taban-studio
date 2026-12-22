"""The team list, changed from the command line: add, remove, list.

There is no API route for any of this: who may use Taban Studio is decided by
someone with access to the database.
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from taban_domain import member_added, member_email, member_removed

if TYPE_CHECKING:
    from uuid import UUID

    from taban_domain import Store, TeamMembership, TeamRole


class TeamService:
    """Who is on the team. Every change writes one activity entry with it.

    Args:
        store: Where the team list is kept.
    """

    def __init__(self, store: Store) -> None:
        self._store = store

    async def add_member(
        self, user_id: UUID, email: str, role: TeamRole, *, by: UUID | None
    ) -> TeamMembership:
        """Put someone on the team, or change their email or role.

        Adding someone exactly as they are already changes nothing and
        records nothing.

        Args:
            user_id: Their Supabase user id.
            email: The address they sign in with.
            role: Their role.
            by: The team member making the change; None from the command line.

        Returns:
            Their row.

        Raises:
            pydantic.ValidationError: The email address is not valid.
        """
        address = member_email(email)
        async with self._store.transaction() as tx:
            before = await tx.team.get(user_id)
            member = await tx.team.add(user_id, address, role)
            unchanged = (
                before is not None
                and before.active
                and (before.email, before.role) == (address, role)
            )
            if not unchanged:
                await tx.activity.record(member_added(actor_id=by, member_id=user_id))
        return member

    async def remove_member(self, user_id: UUID, *, by: UUID | None) -> TeamMembership | None:
        """Take someone off the team. Their next request is refused.

        Args:
            user_id: Their Supabase user id.
            by: The team member making the change; None from the command line.

        Returns:
            Their row, or None if they were not on the team.
        """
        async with self._store.transaction() as tx:
            removed = await tx.team.remove(user_id)
            if removed is not None:
                await tx.activity.record(member_removed(actor_id=by, member_id=user_id))
        return removed

    async def members(self) -> list[TeamMembership]:
        """List everyone on the team now, oldest first."""
        async with self._store.transaction() as tx:
            return await tx.team.members()
