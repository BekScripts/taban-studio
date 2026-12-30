"""Reading a stored intake version."""

from datetime import UTC, datetime
from uuid import uuid4

import pytest

from taban_domain import StoredIntakeVersion, UnreadableIntakeVersionError
from taban_services import read_intake_version


@pytest.mark.unit
def test_an_unreadable_stored_intake_names_ids_only() -> None:
    stored = StoredIntakeVersion(
        id=uuid4(),
        client_id=uuid4(),
        number=1,
        format_version=1,
        saved_by=uuid4(),
        saved_at=datetime.now(UTC),
        intake={"format_version": 1, "contact": {"phone": {"state": "maybe", "value": "secret"}}},
    )

    with pytest.raises(UnreadableIntakeVersionError) as caught:
        read_intake_version(stored)

    assert "secret" not in str(caught.value)
    assert str(stored.id) in str(caught.value)
