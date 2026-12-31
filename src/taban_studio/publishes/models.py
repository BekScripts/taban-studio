"""The request and response bodies of the publish routes.

Each response is built from the domain record by `from_record`, so a change to
`taban-domain` never silently changes the API.
"""

from __future__ import annotations

from datetime import datetime  # noqa: TC003 — pydantic resolves the annotation at runtime
from typing import TYPE_CHECKING, Self
from uuid import UUID  # noqa: TC003 — pydantic resolves the annotation at runtime

from pydantic import BaseModel, ConfigDict, Field, StrictBool

from taban_domain import (  # noqa: TC001 — pydantic resolves the annotations at runtime
    PublishOutcome,
    PublishReason,
    PublishState,
)

if TYPE_CHECKING:
    from taban_domain import PublishRecord, ResultPage


class ReconcileIn(BaseModel):
    """How to reconcile an unknown publish."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    accept_unknown: StrictBool = Field(
        default=False,
        description=(
            "Send true only after checking the host yourself: if the host still can't say how "
            "the publish ended, accept that it stays unknown, so the client can publish again. "
            "It is recorded in your name."
        ),
    )


class SettlementOut(BaseModel):
    """How an unknown publish was settled."""

    model_config = ConfigDict(frozen=True)

    outcome: PublishOutcome = Field(
        description="ready or failed, as the host said; or accepted, by the team member."
    )
    settled_by: UUID = Field(description="The team member who reconciled it.")
    settled_at: datetime = Field(description="When it was settled.")


class PublishOut(BaseModel):
    """A publish or a rollback: what was asked for, and how it ended."""

    model_config = ConfigDict(frozen=True)

    id: UUID = Field(description="The publish's id.")
    site_id: UUID = Field(description="The site.")
    version_id: UUID = Field(description="The version made live.")
    build_id: UUID = Field(description="The build whose output was deployed.")
    restores_id: UUID | None = Field(
        description="The earlier publish this one goes back to; null unless it is a rollback."
    )
    requested_by: UUID = Field(description="The team member who asked for it.")
    requested_at: datetime = Field(description="When it was asked for.")
    state: PublishState = Field(
        description=(
            "pending until it ends; then ready (the host said it is live), failed (proven not "
            "to be live) or unknown (nobody can say, so it holds up the client's next publish "
            "until it is reconciled)."
        )
    )
    reason: PublishReason | None = Field(
        description="Why it did not end ready. Kept when it is settled."
    )
    deploy_id: str | None = Field(description="The host's id for the deploy, if it is known.")
    hosting_name: str | None = Field(
        description="The name chosen for the client's hosting site, when this publish creates it."
    )
    finished_at: datetime | None = Field(description="When it ended.")
    settlement: SettlementOut | None = Field(
        description="How an unknown one was settled; null while it holds up the next publish."
    )

    @classmethod
    def from_record(cls, record: PublishRecord) -> Self:
        """Build the response from the stored records."""
        publish, result, settlement = record.publish, record.result, record.settlement
        return cls(
            id=publish.id,
            site_id=publish.site_id,
            version_id=publish.version_id,
            build_id=publish.build_id,
            restores_id=publish.restores_id,
            requested_by=publish.requested_by,
            requested_at=publish.requested_at,
            state=record.state,
            reason=None if result is None else result.reason,
            deploy_id=record.deploy_id,
            hosting_name=publish.hosting_name,
            finished_at=None if result is None else result.recorded_at,
            settlement=None
            if settlement is None
            else SettlementOut(
                outcome=settlement.outcome,
                settled_by=settlement.settled_by,
                settled_at=settlement.settled_at,
            ),
        )


class PublishPage(BaseModel):
    """One page of a site's publishes, newest first."""

    model_config = ConfigDict(frozen=True)

    items: list[PublishOut] = Field(description="The publishes and rollbacks on this page.")
    has_more: bool = Field(
        description="Whether older ones follow: ask again with before set to the last item's id."
    )

    @classmethod
    def from_domain(cls, page: ResultPage[PublishRecord]) -> Self:
        """Build the response from a page of records."""
        return cls(
            items=[PublishOut.from_record(record) for record in page.items],
            has_more=page.has_more,
        )
