from uuid import UUID

import pytest

from solise_data_access import StaticTeamDirectory
from solise_domain import TeamDirectory, TeamRole

ADMIN = UUID("6f1c2a4e-0b7d-4c1a-9e3f-2d5b8a7c9e10")
MEMBER = UUID("0d9e8f7a-6b5c-4d3e-8f2a-1b0c9d8e7f6a")
STRANGER = UUID("11111111-2222-4333-8444-555555555555")


@pytest.fixture
def directory() -> TeamDirectory:
    return StaticTeamDirectory({ADMIN: "admin", MEMBER: "member"})


@pytest.mark.unit
@pytest.mark.parametrize(("user_id", "role"), [(ADMIN, "admin"), (MEMBER, "member")])
async def test_returns_the_role_of_a_team_member(
    directory: TeamDirectory, user_id: UUID, role: TeamRole
) -> None:
    assert await directory.role_of(user_id) == role


@pytest.mark.unit
async def test_returns_none_for_someone_not_on_the_team(directory: TeamDirectory) -> None:
    assert await directory.role_of(STRANGER) is None


@pytest.mark.unit
async def test_ignores_changes_to_the_mapping_after_construction() -> None:
    members: dict[UUID, TeamRole] = {ADMIN: "admin"}
    directory = StaticTeamDirectory(members)

    del members[ADMIN]

    assert await directory.role_of(ADMIN) == "admin"
