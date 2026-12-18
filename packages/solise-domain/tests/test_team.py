from uuid import UUID

import pytest
from pydantic import ValidationError

from solise_domain import Teammate

USER_ID = UUID("6f1c2a4e-0b7d-4c1a-9e3f-2d5b8a7c9e10")


@pytest.mark.unit
def test_teammate_holds_id_email_and_role() -> None:
    teammate = Teammate(user_id=USER_ID, email="ops@solise.example", role="admin")

    assert teammate.user_id == USER_ID
    assert teammate.role == "admin"


@pytest.mark.unit
def test_teammate_rejects_an_unknown_role() -> None:
    with pytest.raises(ValidationError, match="role"):
        Teammate(user_id=USER_ID, email="ops@solise.example", role="owner")  # type: ignore[arg-type]  # an invalid value under test


@pytest.mark.unit
def test_teammate_is_immutable() -> None:
    teammate = Teammate(user_id=USER_ID, email="ops@solise.example", role="member")

    with pytest.raises(ValidationError, match="frozen"):
        teammate.role = "admin"  # type: ignore[misc]  # assignment is what is under test
