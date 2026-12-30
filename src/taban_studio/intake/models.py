"""The request and response bodies of the intake routes.

The intake itself travels as the domain's `Intake`, the way a site file
travels as the site file: its format belongs to `taban-domain`, versioned by
`format_version`, and generation reads exactly what the team saved. A change
to it is a format change, and it can't be silent: it changes
`contracts/openapi.json`, which `make check` holds. Everything around the
intake is an API model built from the domain by `from_domain`.
"""

from __future__ import annotations

from datetime import datetime  # noqa: TC003 — pydantic resolves the annotation at runtime
from typing import TYPE_CHECKING, Self
from uuid import UUID  # noqa: TC003 — pydantic resolves the annotation at runtime

from pydantic import BaseModel, ConfigDict, Field

from taban_domain import Intake  # noqa: TC001 — pydantic reads it

if TYPE_CHECKING:
    from taban_domain import IntakeGap, IntakeVersion
    from taban_services import ClientIntake


class IntakeGapOut(BaseModel):
    """A fact the intake still lacks."""

    model_config = ConfigDict(frozen=True)

    field: str = Field(
        description="Where it is in the intake, dotted: contact.phone, services.2.price."
    )
    label: str = Field(description="What it is, in words for the team.")

    @classmethod
    def from_domain(cls, gap: IntakeGap) -> Self:
        """Build the response from the domain's gap."""
        return cls(field=gap.field, label=gap.label)


class IntakeVersionOut(BaseModel):
    """A saved version of a client's intake."""

    model_config = ConfigDict(frozen=True)

    id: UUID = Field(description="The version's id: the base of the next save.")
    number: int = Field(description="1, 2, 3… within the client, in the order they were saved.")
    format_version: int = Field(description="The intake's format_version as stored.")
    saved_by: UUID = Field(description="The team member who saved it.")
    saved_at: datetime = Field(description="When it was saved.")
    intake: Intake = Field(description="The intake, with every fact's state written out.")

    @classmethod
    def from_domain(cls, version: IntakeVersion) -> Self:
        """Build the response from the domain model."""
        return cls.model_validate(version.model_dump())


class IntakeDetail(BaseModel):
    """A client's current intake and what it still lacks."""

    model_config = ConfigDict(frozen=True)

    client_id: UUID = Field(description="The client.")
    current: IntakeVersionOut | None = Field(
        description="The current version; null until the intake is first saved."
    )
    complete: bool = Field(description="Whether the intake has every fact it needs.")
    missing: list[IntakeGapOut] = Field(
        description="The facts it needs before it counts as complete, in the form's order."
    )
    still_to_ask: list[IntakeGapOut] = Field(
        description="Other facts nobody has supplied yet. They don't stop it being complete."
    )

    @classmethod
    def from_domain(cls, found: ClientIntake) -> Self:
        """Build the response from a client's intake."""
        return cls(
            client_id=found.client_id,
            current=None if found.current is None else IntakeVersionOut.from_domain(found.current),
            complete=found.gaps.complete,
            missing=[IntakeGapOut.from_domain(gap) for gap in found.gaps.missing],
            still_to_ask=[IntakeGapOut.from_domain(gap) for gap in found.gaps.still_to_ask],
        )


class SaveIntakeIn(BaseModel):
    """An intake to save as the client's new current version."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    base_version_id: UUID | None = Field(
        description="The version this intake was based on: the client's current one when it "
        "was read. Required; null only for the first save. If the intake has moved on since, "
        "the save is refused with 409 intake.conflict."
    )
    intake: Intake = Field(
        description="The intake. A fact left out is unknown; a draft is saved like any other."
    )
