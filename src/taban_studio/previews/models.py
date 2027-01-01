"""The response bodies of the preview routes.

Each is built from the domain record by `from_record`, so a change to
`taban-domain` never silently changes the API. The address is in an answer only
while the preview can be opened there. The host's id for the deploy never is:
on some hosts it is the secret part of the address.
"""

from __future__ import annotations

from datetime import datetime  # noqa: TC003 — pydantic resolves the annotation at runtime
from typing import TYPE_CHECKING, Self
from uuid import UUID  # noqa: TC003 — pydantic resolves the annotation at runtime

from pydantic import BaseModel, ConfigDict, Field

from taban_domain import (  # noqa: TC001 — pydantic resolves the annotations at runtime
    PreviewOutcome,
    PreviewReason,
    PreviewState,
    RemovalReason,
    RemovalState,
)

if TYPE_CHECKING:
    from taban_domain import PreviewRecord, ResultPage


class PreviewSettlementOut(BaseModel):
    """What the host proved about an unknown preview."""

    model_config = ConfigDict(frozen=True)

    outcome: PreviewOutcome = Field(description="ready or failed, as the host said.")
    settled_by: UUID = Field(description="The team member who reconciled it.")
    settled_at: datetime = Field(description="When it was settled.")


class PreviewRemovalOut(BaseModel):
    """A request to take a link down, and how it ended."""

    model_config = ConfigDict(frozen=True)

    state: RemovalState = Field(
        description=(
            "pending until it ends; then removed (the host says it has no such deploy), failed "
            "(the deploy was certainly left alone) or unknown (nobody can say: remove it again)."
        )
    )
    reason: RemovalReason | None = Field(description="Why it was not proven to be removed.")
    requested_by: UUID = Field(description="The team member who asked for it.")
    requested_at: datetime = Field(description="When it was asked for.")
    finished_at: datetime | None = Field(description="When it ended.")


class PreviewOut(BaseModel):
    """A preview link: what was asked for, how it ended, and whether it was taken down."""

    model_config = ConfigDict(frozen=True)

    id: UUID = Field(description="The preview's id.")
    site_id: UUID = Field(description="The site.")
    version_id: UUID = Field(description="The version it shows.")
    build_id: UUID = Field(description="The build made for it.")
    requested_by: UUID = Field(description="The team member who asked for it.")
    requested_at: datetime = Field(description="When it was asked for.")
    state: PreviewState = Field(
        description=(
            "pending while it is built and deployed; then ready (the host serves it), failed "
            "(proven not to be served) or unknown (nobody can say: reconcile it)."
        )
    )
    reason: PreviewReason | None = Field(
        description="Why it did not end ready. Kept when it is settled."
    )
    address: str | None = Field(
        description=(
            "Where it can be opened, by anyone who has the address: it is not private. Only "
            "while the preview is ready and not removed."
        )
    )
    finished_at: datetime | None = Field(description="When it ended.")
    settlement: PreviewSettlementOut | None = Field(
        description="What the host proved about an unknown one; null until then."
    )
    removal: PreviewRemovalOut | None = Field(
        description=(
            "The removal that took the link down; otherwise the last one asked for. Null when "
            "nobody asked."
        )
    )

    @classmethod
    def from_record(cls, record: PreviewRecord) -> Self:
        """Build the response from the stored records."""
        preview, result, settlement = record.preview, record.result, record.settlement
        removal = record.removal
        return cls(
            id=preview.id,
            site_id=preview.site_id,
            version_id=preview.version_id,
            build_id=preview.build_id,
            requested_by=preview.requested_by,
            requested_at=preview.requested_at,
            state=record.state,
            reason=None if result is None else result.reason,
            address=record.address,
            finished_at=None if result is None else result.recorded_at,
            settlement=None
            if settlement is None
            else PreviewSettlementOut(
                outcome=settlement.outcome,
                settled_by=settlement.settled_by,
                settled_at=settlement.settled_at,
            ),
            removal=None
            if removal is None
            else PreviewRemovalOut(
                state=removal.state,
                reason=None if removal.result is None else removal.result.reason,
                requested_by=removal.removal.requested_by,
                requested_at=removal.removal.requested_at,
                finished_at=None if removal.result is None else removal.result.recorded_at,
            ),
        )


class PreviewPage(BaseModel):
    """One page of a site's previews, newest first."""

    model_config = ConfigDict(frozen=True)

    items: list[PreviewOut] = Field(description="The previews on this page.")
    has_more: bool = Field(
        description="Whether older ones follow: ask again with before set to the last item's id."
    )

    @classmethod
    def from_domain(cls, page: ResultPage[PreviewRecord]) -> Self:
        """Build the response from a page of records."""
        return cls(
            items=[PreviewOut.from_record(record) for record in page.items],
            has_more=page.has_more,
        )
