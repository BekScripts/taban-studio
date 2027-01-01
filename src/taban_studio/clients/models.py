"""The request and response bodies of the client routes.

Each response is built from the domain model by `from_domain`, so a change to
`taban-domain` never silently changes the API.
"""

from __future__ import annotations

from datetime import datetime  # noqa: TC003 — pydantic resolves the annotation at runtime
from typing import TYPE_CHECKING, Self
from uuid import UUID  # noqa: TC003 — pydantic resolves the annotation at runtime

from pydantic import BaseModel, ConfigDict, Field

from taban_domain import (
    ActivityKind,
    BusinessKind,
    ClientName,
    ClientStatus,
    ContactEmail,
    ContactPhone,
    NewClient,
    NewClientStatus,
    Notes,
)
from taban_studio.sites.models import SiteOut

if TYPE_CHECKING:
    from taban_domain import ActivityEntry, Client, ResultPage
    from taban_services import ClientWithSites


class NewClientIn(BaseModel):
    """A client as the team enters it."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    name: ClientName = Field(description="The business's name.")
    business_kind: BusinessKind = Field(
        description="What kind of business it is, from the site file's list."
    )
    contact_name: ClientName | None = Field(
        default=None, description="The person the team deals with."
    )
    email: ContactEmail | None = Field(default=None, description="The contact's email address.")
    phone: ContactPhone | None = Field(
        default=None, description="The contact's phone number, in international format."
    )
    notes: Notes | None = Field(default=None, description="Anything else the team wants to keep.")
    status: NewClientStatus = Field(
        default="lead", description="lead until the client signs, then active."
    )

    def to_domain(self) -> NewClient:
        """Build the domain model."""
        return NewClient.model_validate(self.model_dump())


class ClientOut(BaseModel):
    """A client."""

    model_config = ConfigDict(frozen=True)

    id: UUID = Field(description="The client's id.")
    name: str = Field(description="The business's name.")
    business_kind: BusinessKind = Field(description="What kind of business it is.")
    contact_name: str | None = Field(description="The person the team deals with.")
    email: str | None = Field(description="The contact's email address.")
    phone: str | None = Field(description="The contact's phone number.")
    notes: str | None = Field(description="Anything else the team keeps.")
    status: ClientStatus = Field(
        description="lead, active or archived. An archived client is read-only."
    )
    current_intake_version_id: UUID | None = Field(
        description="The client's current intake version; null until the intake is first saved."
    )
    created_at: datetime = Field(description="When the client was added.")
    updated_at: datetime = Field(description="When the client last changed.")

    @classmethod
    def from_domain(cls, client: Client) -> Self:
        """Build the response from the domain model."""
        return cls.model_validate(client.model_dump())


class ClientDetail(ClientOut):
    """A client with its sites."""

    sites: list[SiteOut] = Field(description="The client's sites, oldest first.")

    @classmethod
    def from_found(cls, found: ClientWithSites) -> Self:
        """Build the response from a client and its sites."""
        return cls.model_validate(
            {
                **found.client.model_dump(),
                "sites": [SiteOut.from_domain(site) for site in found.sites],
            }
        )


class ClientList(BaseModel):
    """Clients, newest first."""

    model_config = ConfigDict(frozen=True)

    items: list[ClientOut] = Field(description="The clients.")


class ActivityOut(BaseModel):
    """One change, as the activity log recorded it."""

    model_config = ConfigDict(frozen=True)

    id: UUID = Field(description="The entry's id.")
    occurred_at: datetime = Field(description="When the change was made.")
    actor_id: UUID | None = Field(
        description="The team member who made it; null for a team change from the command line."
    )
    kind: ActivityKind = Field(description="What changed.")
    client_id: UUID | None = Field(description="The client changed, or the site's client.")
    site_id: UUID | None = Field(description="The site changed, or the version's site.")
    version_id: UUID | None = Field(
        description="The site version saved, built, published or previewed."
    )
    build_id: UUID | None = Field(description="The build started.")
    publish_id: UUID | None = Field(
        description="The publish or rollback started, or the one accepted as unknown."
    )
    preview_id: UUID | None = Field(description="The preview link made, or being taken down.")
    intake_version_id: UUID | None = Field(description="The intake version saved.")
    member_id: UUID | None = Field(description="The team member added or removed.")

    @classmethod
    def from_domain(cls, entry: ActivityEntry) -> Self:
        """Build the response from the domain model."""
        return cls.model_validate(entry.model_dump())


class ActivityPage(BaseModel):
    """One page of a client's activity, newest first."""

    model_config = ConfigDict(frozen=True)

    items: list[ActivityOut] = Field(description="The entries on this page.")
    has_more: bool = Field(
        description="Whether older entries follow: ask again with before set to the last item's id."
    )

    @classmethod
    def from_domain(cls, page: ResultPage[ActivityEntry]) -> Self:
        """Build the response from a page of entries."""
        return cls(
            items=[ActivityOut.from_domain(entry) for entry in page.items], has_more=page.has_more
        )
