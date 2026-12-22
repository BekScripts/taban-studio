"""The rules on stored records that need no database."""

from uuid import uuid4

import pytest
from pydantic import TypeAdapter, ValidationError

from taban_domain import (
    MemberEmail,
    NewActivity,
    NewAsset,
    NewClient,
    client_created,
    member_added,
    site_version_saved,
)

ACTOR = uuid4()
CLIENT = uuid4()


@pytest.mark.unit
def test_new_client_trims_its_name_and_starts_as_a_lead() -> None:
    client = NewClient(name="  Fernbrook Gutters  ", business_kind="trade")

    assert client.name == "Fernbrook Gutters"
    assert client.status == "lead"


@pytest.mark.unit
@pytest.mark.parametrize(
    ("field", "value"),
    [
        ("name", "   "),
        ("name", "x" * 201),
        ("business_kind", "bakery"),
        ("email", "not-an-address"),
        ("phone", "555 0123"),
        ("notes", "x" * 10_001),
        ("status", "archived"),
    ],
)
def test_new_client_refuses_a_bad_value(field: str, value: str) -> None:
    data = {"name": "Fernbrook Gutters", "business_kind": "trade", field: value}

    with pytest.raises(ValidationError, match=field):
        NewClient.model_validate(data)


@pytest.mark.unit
def test_new_client_accepts_the_site_files_email_and_phone_formats() -> None:
    client = NewClient(
        name="Fernbrook Gutters",
        business_kind="home_services",
        email="hello@fernbrook.example",
        phone="+15555550123",
    )

    assert client.phone == "+15555550123"


def _asset(**overrides: object) -> NewAsset:
    data: dict[str, object] = {
        "client_id": CLIENT,
        "storage_key": "clients/fernbrook/van.jpg",
        "kind": "image",
        "content_type": "image/jpeg",
        "size_bytes": 1024,
        "width": 800,
        "height": 600,
    }
    data.update(overrides)
    return NewAsset.model_validate(data)


@pytest.mark.unit
def test_asset_accepts_a_consistent_record() -> None:
    assert _asset().kind == "image"


@pytest.mark.unit
@pytest.mark.parametrize(
    ("overrides", "message"),
    [
        ({"content_type": "video/mp4"}, "content_type must start with image/"),
        ({"width": None}, "both width and height"),
        ({"storage_key": "/etc/passwd"}, "storage_key"),
        ({"storage_key": "clients/../secret.jpg"}, "storage_key"),
        ({"size_bytes": 0}, "size_bytes"),
    ],
)
def test_asset_refuses_an_inconsistent_record(overrides: dict[str, object], message: str) -> None:
    with pytest.raises(ValidationError, match=message):
        _asset(**overrides)


@pytest.mark.unit
def test_each_activity_constructor_gives_its_kind_exactly_its_ids() -> None:
    site, version = uuid4(), uuid4()

    entry = site_version_saved(actor_id=ACTOR, client_id=CLIENT, site_id=site, version_id=version)

    assert (entry.kind, entry.client_id, entry.site_id, entry.version_id, entry.member_id) == (
        "site_version.saved",
        CLIENT,
        site,
        version,
        None,
    )


@pytest.mark.unit
def test_activity_refuses_ids_its_kind_does_not_take() -> None:
    with pytest.raises(ValidationError, match=r"client\.created needs exactly client_id"):
        NewActivity(kind="client.created", actor_id=ACTOR, client_id=CLIENT, site_id=uuid4())


@pytest.mark.unit
def test_activity_needs_an_actor_except_for_team_changes() -> None:
    with pytest.raises(ValidationError, match="needs the team member who made the change"):
        NewActivity(kind="client.created", actor_id=None, client_id=CLIENT)

    assert member_added(actor_id=None, member_id=uuid4()).actor_id is None


@pytest.mark.unit
def test_activity_entries_are_immutable() -> None:
    entry = client_created(actor_id=ACTOR, client_id=CLIENT)

    with pytest.raises(ValidationError, match="frozen"):
        entry.client_id = uuid4()  # type: ignore[misc]  # assignment is what is under test


@pytest.mark.unit
def test_member_email_is_kept_in_lower_case() -> None:
    assert TypeAdapter(MemberEmail).validate_python("Ops@Taban.Example") == "ops@taban.example"
