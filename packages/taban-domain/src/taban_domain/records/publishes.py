"""Publishes: a built site version made live on a host, or an earlier one made live again.

A publish is up to three records, each written once and never changed: what
was asked for, how it ended, and, only when it ended `unknown`, how that was
settled. A rollback is a publish that names the earlier publish it restores.

`failed` is recorded only with proof that the publish is not live. Anything
the host left unclear is `unknown`, which holds up the client's next publish
until a team member reconciles it. Nothing is ever sent to the host again on
its own.
"""

from datetime import datetime
from typing import Annotated, Final, Literal, Self
from uuid import UUID

from pydantic import StringConstraints, model_validator

from taban_domain.publishing import HOSTING_SITE_NAME_LIMIT, SiteDeploy
from taban_domain.records._base import RecordModel

PublishState = Literal["pending", "ready", "failed", "unknown"]
"""Where a publish stands.

- `pending`: asked for, with no result yet.
- `ready`: the host said it is live. Final.
- `failed`: proven not to be live. Final.
- `unknown`: nobody can say. A reconcile may still settle it.
"""

PublishResultState = Literal["ready", "failed", "unknown"]
"""How a publish ended."""

PublishOutcome = Literal["ready", "failed", "accepted"]
"""How an `unknown` publish was settled: by what the host said (`ready`,
`failed`), or by a team member who accepted that it stays unknown."""

PublishReason = Literal[
    "nothing_changed",
    "host_failed",
    "output_missing",
    "output_changed",
    "hosting_site_unclear",
    "unclear",
    "still_working",
    "not_confirmed",
    "wrong_answer",
    "timed_out",
    "interrupted",
    "internal",
]
"""Why a publish did not end `ready`.

A `failed` one:

- `nothing_changed`: the host refused it, and the target is certain that
  nothing was changed.
- `host_failed`: the host gave up on the deploy.
- `output_missing`, `output_changed`: the build's output folder is gone, or
  can't be read as what the build recorded. The host was never asked to deploy.

An `unknown` one:

- `hosting_site_unclear`: creating the client's hosting site may or may not
  have worked. Nothing was deployed.
- `unclear`: the host failed or refused the request, which may have been
  carried out.
- `still_working`: the host had not finished when the target stopped waiting.
- `not_confirmed`: the deploy is ready, but the host didn't say it is live.
- `wrong_answer`: the host's answer was about something else.
- `timed_out`: the host took longer than a publish may.
- `interrupted`: the API stopped before the publish ended.
- `internal`: the publish service itself failed: a bug.
"""

FAILED_REASONS: Final[frozenset[PublishReason]] = frozenset(
    {"nothing_changed", "host_failed", "output_missing", "output_changed"}
)
"""The reasons that prove a publish is not live. Every other one is `unknown`."""

TargetName = Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9-]{0,31}$")]
"""Which host a publish went to, such as `netlify`."""

HostId = Annotated[str, StringConstraints(min_length=1, max_length=200)]
"""The host's own id for a site or a deploy."""

HostingName = Annotated[str, StringConstraints(min_length=1, max_length=HOSTING_SITE_NAME_LIMIT)]
"""A hosting site's name, from `hosting_site_name`."""


class NewHostingRecord(RecordModel):
    """A client's hosting site to record, as the host created it.

    Attributes:
        client_id: The client. A client has one hosting site per target.
        site_id: The client's site it serves: the first one published.
        target: The host.
        host_site_id: The host's id for the hosting site.
        address: The hosting site's own https address on the host.
    """

    client_id: UUID
    site_id: UUID
    target: TargetName
    host_site_id: HostId
    address: Annotated[str, StringConstraints(pattern=r"^https://", max_length=2000)]


class HostingRecord(NewHostingRecord):
    """A stored hosting site.

    Attributes:
        id: The record's id.
        created_at: When it was recorded.
    """

    id: UUID
    created_at: datetime


class NewPublish(RecordModel):
    """A publish or a rollback to record, as a team member asked for it.

    Attributes:
        site_id: The site.
        version_id: The version made live.
        build_id: The version's publish build whose output is deployed. For a
            rollback, the restored publish's.
        target: The host.
        restores_id: The earlier publish of the same site to go back to; None
            unless this is a rollback.
        hosting_name: The name chosen for the client's hosting site, when this
            publish is to create it. Recorded before the host is asked, so a
            hosting site nobody knows the id of can still be found.
        requested_by: The team member who asked for it.
    """

    site_id: UUID
    version_id: UUID
    build_id: UUID
    target: TargetName
    restores_id: UUID | None = None
    hosting_name: HostingName | None = None
    requested_by: UUID

    @model_validator(mode="after")
    def _a_rollback_creates_no_hosting_site(self) -> Self:
        if self.restores_id is not None and self.hosting_name is not None:
            raise ValueError("a rollback never creates a hosting site")
        return self


class Publish(NewPublish):
    """A stored publish.

    Attributes:
        id: The publish's id.
        requested_at: When it was asked for.
    """

    id: UUID
    requested_at: datetime


class NewPublishResult(RecordModel):
    """How a publish ended, to record once.

    Attributes:
        publish_id: The publish.
        state: Ready, failed or unknown.
        reason: Why it isn't ready; None exactly when it is.
        deploy_id: The host's id for the deploy, if it is known.
    """

    publish_id: UUID
    state: PublishResultState
    reason: PublishReason | None = None
    deploy_id: HostId | None = None

    @model_validator(mode="after")
    def _consistent(self) -> Self:
        if (self.state == "ready") != (self.reason is None):
            raise ValueError("give a reason exactly when the publish is not ready")
        if self.state == "ready" and self.deploy_id is None:
            raise ValueError("a ready publish needs its deploy's id")
        if (self.state == "failed") != (self.reason in FAILED_REASONS):
            raise ValueError("a publish failed exactly when its reason proves it is not live")
        return self


class PublishResult(NewPublishResult):
    """A stored result.

    Attributes:
        recorded_at: When the publish ended.
    """

    recorded_at: datetime


class NewPublishSettlement(RecordModel):
    """How an `unknown` publish was settled, to record once.

    Attributes:
        publish_id: The publish.
        outcome: What the host said, or `accepted`.
        settled_by: The team member who reconciled it.
    """

    publish_id: UUID
    outcome: PublishOutcome
    settled_by: UUID


class PublishSettlement(NewPublishSettlement):
    """A stored settlement.

    Attributes:
        settled_at: When it was settled.
    """

    settled_at: datetime


class PublishRecord(RecordModel):
    """A publish with how it ended and was settled, once it has been.

    Attributes:
        publish: The publish as asked for.
        result: How it ended; None while it waits or runs.
        settlement: How an `unknown` ending was settled.
    """

    publish: Publish
    result: PublishResult | None = None
    settlement: PublishSettlement | None = None

    @property
    def state(self) -> PublishState:
        """Where it stands now. One accepted as unknown is still `unknown`."""
        if self.result is None:
            return "pending"
        if self.settlement is not None and self.settlement.outcome != "accepted":
            return self.settlement.outcome
        return self.result.state

    @property
    def unsettled(self) -> bool:
        """Whether it still holds up the client's next publish."""
        if self.result is None:
            return True
        return self.result.state == "unknown" and self.settlement is None

    @property
    def deploy_id(self) -> str | None:
        """The host's id for its deploy, if it is known."""
        return None if self.result is None else self.result.deploy_id


def judge_deploy(
    deploy: SiteDeploy, *, host_site_id: str, deploy_id: str | None, rollback: bool
) -> tuple[PublishResultState, PublishReason | None]:
    """Say what a host's answer proves about a publish or a rollback.

    One rule, for the answer to the request itself and for a later read.
    A publish makes a new deploy, so `ready` is enough unless the host says it
    is not live. A rollback names a deploy that was `ready` long before, so
    only the host saying that it is live proves anything.

    Args:
        deploy: The host's answer.
        host_site_id: The hosting site asked about.
        deploy_id: The deploy asked about; None for one just made.
        rollback: Whether an earlier deploy was to be made live again.

    Returns:
        The state it proves, and why it isn't `ready`.
    """
    about_this = deploy.site_id == host_site_id and deploy_id in (None, deploy.deploy_id)
    if not about_this or deploy.draft is not False:
        return "unknown", "wrong_answer"
    if deploy.state == "pending":
        return "unknown", "still_working"
    if deploy.state == "failed":
        # A deploy the host calls both failed and live proves nothing.
        return ("unknown", "wrong_answer") if deploy.live else ("failed", "host_failed")
    confirmed = deploy.live is True if rollback else deploy.live is not False
    return ("ready", None) if confirmed else ("unknown", "not_confirmed")
