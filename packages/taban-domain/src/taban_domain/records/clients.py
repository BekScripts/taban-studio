"""Clients: the businesses the team builds sites for."""

from datetime import datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import StringConstraints

from taban_domain.records._base import Name, RecordModel
from taban_domain.site_file._types import Email, Phone
from taban_domain.site_file.business import BusinessKind

ClientStatus = Literal["lead", "active", "archived"]
"""Where a client stands. `archived` is final through the API, and an archived
client is read-only: no new sites, no new versions."""

NewClientStatus = Literal["lead", "active"]
"""The statuses a client can be created with."""

Notes = Annotated[str, StringConstraints(max_length=10_000)]
"""Free-text notes about a client, up to 10,000 characters."""

ClientName = Name
"""A client's or contact's name: trimmed, 1 to 200 characters."""

ContactEmail = Email
"""A contact's email address, in the site file's format."""

ContactPhone = Phone
"""A contact's phone number, in international format, as in the site file."""


class NewClient(RecordModel):
    """A client as the team enters it.

    Attributes:
        name: The business's name.
        business_kind: What kind of business it is, from the site file's list.
        contact_name: The person the team deals with.
        email: The contact's email address.
        phone: The contact's phone number, in international format.
        notes: Anything else the team wants to keep.
        status: `lead` until the client signs, then `active`.
    """

    name: Name
    business_kind: BusinessKind
    contact_name: Name | None = None
    email: Email | None = None
    phone: Phone | None = None
    notes: Notes | None = None
    status: NewClientStatus = "lead"


class Client(RecordModel):
    """A stored client.

    Attributes:
        id: The client's id.
        name: The business's name.
        business_kind: What kind of business it is.
        contact_name: The person the team deals with.
        email: The contact's email address.
        phone: The contact's phone number.
        notes: Anything else the team keeps.
        status: Where the client stands.
        current_intake_version_id: The intake version the client has now;
            None until the intake is first saved.
        created_at: When the client was added.
        updated_at: When the client last changed.
    """

    id: UUID
    name: str
    business_kind: BusinessKind
    contact_name: str | None
    email: str | None
    phone: str | None
    notes: str | None
    status: ClientStatus
    current_intake_version_id: UUID | None
    created_at: datetime
    updated_at: datetime

    @property
    def archived(self) -> bool:
        """Whether the client is archived, and so read-only."""
        return self.status == "archived"
