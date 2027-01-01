"""Preview links: a version built for a client to look at, put on the host as a draft deploy.

A link is not private: anyone who has its address can open it. Nothing here
or in the build is access control.

A preview is up to three records, each written once and never changed: what
was asked for, how it ended, and, only when it ended `unknown`, what the host
later proved. Each time a team member asks for a link to be taken down is a
record of its own, with how that ended.

As with publishes, `failed` and `removed` are recorded only with proof, and
nothing is ever sent to the host again on its own. On some hosts a deploy's id
is the secret part of its address, so neither is ever logged.
"""

from datetime import datetime
from typing import Annotated, Final, Literal, Self
from urllib.parse import urlsplit
from uuid import UUID

from pydantic import StringConstraints, model_validator

from taban_domain.publishing import SiteDeploy
from taban_domain.records._base import RecordModel
from taban_domain.records.publishes import HostId, HostingName, TargetName

PreviewState = Literal["pending", "ready", "failed", "unknown"]
"""Where a preview stands.

- `pending`: asked for, and being built or deployed. No result yet.
- `ready`: the host serves it as a draft, at its own address. Final.
- `failed`: proven not to be served. Final.
- `unknown`: nobody can say. A reconcile may still settle it.
"""

PreviewResultState = Literal["ready", "failed", "unknown"]
"""How a preview ended."""

PreviewOutcome = Literal["ready", "failed"]
"""What the host proved about an `unknown` preview."""

PreviewReason = Literal[
    "build_failed",
    "output_missing",
    "output_changed",
    "nothing_changed",
    "host_failed",
    "hosting_site_unclear",
    "unclear",
    "still_working",
    "wrong_answer",
    "timed_out",
    "interrupted",
    "internal",
]
"""Why a preview did not end `ready`.

A `failed` one:

- `build_failed`: the build was refused, failed or never finished. The host
  was never asked for anything.
- `output_missing`, `output_changed`: the build's output folder is gone, or
  can't be read as what the build recorded. The host was never asked to deploy.
- `nothing_changed`: the host refused it, and the target is certain that
  nothing was changed.
- `host_failed`: the host gave up on the deploy.

An `unknown` one:

- `hosting_site_unclear`: creating the client's hosting site may or may not
  have worked. Nothing was deployed.
- `unclear`: the host failed or refused the request, which may have been
  carried out.
- `still_working`: the host had not finished when the target stopped waiting.
- `wrong_answer`: the host's answer was about something else, was not a draft,
  said it is live, or gave no address of its own.
- `timed_out`: the host took longer than a deploy may.
- `interrupted`: the API stopped after the build, before the preview ended.
- `internal`: the preview service itself failed: a bug.
"""

PREVIEW_FAILED_REASONS: Final[frozenset[PreviewReason]] = frozenset(
    {"build_failed", "output_missing", "output_changed", "nothing_changed", "host_failed"}
)
"""The reasons that prove a preview is not served. Every other one is `unknown`."""

RemovalState = Literal["pending", "removed", "failed", "unknown"]
"""Where taking a link down stands: `removed` only when the host has no such deploy."""

RemovalResultState = Literal["removed", "failed", "unknown"]
"""How taking a link down ended."""

RemovalReason = Literal[
    "not_removable",
    "nothing_changed",
    "host_unavailable",
    "not_seen",
    "still_there",
    "not_confirmed",
    "unclear",
    "interrupted",
    "internal",
]
"""Why a link was not proven to be taken down.

A `failed` one, where the deploy is certainly untouched:

- `not_removable`: the deploy is not this hosting site's draft, is live, or was
  published. The host was never asked to delete it.
- `nothing_changed`: the host refused, and the target is certain that nothing
  was changed.

An `unknown` one:

- `host_unavailable`: the host couldn't be asked about the deploy first, so it
  was not asked to delete it.
- `not_seen`: the host has no such deploy, but never showed it either, so it
  may still appear.
- `still_there`: the host was asked to delete it and still has it.
- `not_confirmed`: the host deleted it, but couldn't be asked whether it is gone.
- `unclear`: the delete failed in a way that may have worked, and the host
  couldn't be asked whether the deploy is gone.
- `interrupted`: the API stopped before it ended.
- `internal`: the preview service itself failed: a bug.
"""

REMOVAL_FAILED_REASONS: Final[frozenset[RemovalReason]] = frozenset(
    {"not_removable", "nothing_changed"}
)
"""The reasons that prove a deploy was left alone. Every other one is `unknown`."""

UNKNOWN_PREVIEW_LIMIT: Final = 3
"""How many of a client's previews may be `unknown` and not removed before a new
one is refused. Each may be a draft nobody can see, so they mustn't pile up."""

ADDRESS_LIMIT: Final = 2000
"""The longest address kept."""

PreviewAddress = Annotated[
    str, StringConstraints(pattern=r"^https://", min_length=9, max_length=ADDRESS_LIMIT)
]
"""The https address that serves a preview. Whoever has it can open the preview."""


class NewPreview(RecordModel):
    """A preview to record, as a team member asked for it.

    Attributes:
        site_id: The site.
        version_id: The version to show.
        build_id: The version's preview-link build, recorded with it.
        target: The host.
        hosting_name: The name chosen for the client's hosting site, when this
            preview is to create it. Recorded before the host is asked.
        requested_by: The team member who asked for it.
    """

    site_id: UUID
    version_id: UUID
    build_id: UUID
    target: TargetName
    hosting_name: HostingName | None = None
    requested_by: UUID


class Preview(NewPreview):
    """A stored preview.

    Attributes:
        id: The preview's id.
        requested_at: When it was asked for.
    """

    id: UUID
    requested_at: datetime


class NewPreviewResult(RecordModel):
    """How a preview ended, to record once.

    Attributes:
        preview_id: The preview.
        state: Ready, failed or unknown.
        reason: Why it isn't ready; None exactly when it is.
        deploy_id: The host's id for the deploy, if it is known.
        address: Where the host serves it; set exactly when it is ready.
    """

    preview_id: UUID
    state: PreviewResultState
    reason: PreviewReason | None = None
    deploy_id: HostId | None = None
    address: PreviewAddress | None = None

    @model_validator(mode="after")
    def _consistent(self) -> Self:
        if (self.state == "ready") != (self.reason is None):
            raise ValueError("give a reason exactly when the preview is not ready")
        if (self.state == "ready") != (self.address is not None):
            raise ValueError("give the address exactly when the preview is ready")
        if self.state == "ready" and self.deploy_id is None:
            raise ValueError("a ready preview needs its deploy's id")
        if (self.state == "failed") != (self.reason in PREVIEW_FAILED_REASONS):
            raise ValueError("a preview failed exactly when its reason proves it is not served")
        return self


class PreviewResult(NewPreviewResult):
    """A stored result.

    Attributes:
        recorded_at: When the preview ended.
    """

    recorded_at: datetime


class NewPreviewSettlement(RecordModel):
    """What the host proved about an `unknown` preview, to record once.

    Attributes:
        preview_id: The preview.
        outcome: Ready or failed.
        address: Where the host serves it; set exactly when it is ready.
        settled_by: The team member who reconciled it.
    """

    preview_id: UUID
    outcome: PreviewOutcome
    address: PreviewAddress | None = None
    settled_by: UUID

    @model_validator(mode="after")
    def _consistent(self) -> Self:
        if (self.outcome == "ready") != (self.address is not None):
            raise ValueError("give the address exactly when the preview is ready")
        return self


class PreviewSettlement(NewPreviewSettlement):
    """A stored settlement.

    Attributes:
        settled_at: When it was settled.
    """

    settled_at: datetime


class NewPreviewRemoval(RecordModel):
    """A request to take a link down, to record before the host is asked.

    Attributes:
        preview_id: The preview.
        requested_by: The team member who asked for it.
    """

    preview_id: UUID
    requested_by: UUID


class PreviewRemoval(NewPreviewRemoval):
    """A stored request to take a link down.

    Attributes:
        id: The removal's id.
        requested_at: When it was asked for.
    """

    id: UUID
    requested_at: datetime


class NewPreviewRemovalResult(RecordModel):
    """How taking a link down ended, to record once.

    Attributes:
        removal_id: The removal.
        state: Removed, failed or unknown.
        reason: Why it isn't removed; None exactly when it is.
    """

    removal_id: UUID
    state: RemovalResultState
    reason: RemovalReason | None = None

    @model_validator(mode="after")
    def _consistent(self) -> Self:
        if (self.state == "removed") != (self.reason is None):
            raise ValueError("give a reason exactly when the link is not removed")
        if (self.state == "failed") != (self.reason in REMOVAL_FAILED_REASONS):
            raise ValueError("a removal failed exactly when its reason proves nothing was deleted")
        return self


class PreviewRemovalResult(NewPreviewRemovalResult):
    """A stored removal result.

    Attributes:
        recorded_at: When the removal ended.
    """

    recorded_at: datetime


class PreviewRemovalRecord(RecordModel):
    """A request to take a link down, with how it ended, once it has.

    Attributes:
        removal: The request.
        result: How it ended; None while it runs.
    """

    removal: PreviewRemoval
    result: PreviewRemovalResult | None = None

    @property
    def state(self) -> RemovalState:
        """Where it stands now."""
        return "pending" if self.result is None else self.result.state


class PreviewRecord(RecordModel):
    """A preview with how it ended, was settled and was taken down.

    Attributes:
        preview: The preview as asked for.
        result: How it ended; None while it waits or runs.
        settlement: What the host later proved about an `unknown` ending.
        removal: The removal that took it down; otherwise the newest asked
            for, if any.
    """

    preview: Preview
    result: PreviewResult | None = None
    settlement: PreviewSettlement | None = None
    removal: PreviewRemovalRecord | None = None

    @property
    def state(self) -> PreviewState:
        """How making it stands now, whether or not it was taken down since."""
        if self.result is None:
            return "pending"
        return self.result.state if self.settlement is None else self.settlement.outcome

    @property
    def removed(self) -> bool:
        """Whether the host was proven to serve it no longer."""
        return self.removal is not None and self.removal.state == "removed"

    @property
    def deploy_id(self) -> str | None:
        """The host's id for its deploy, if it is known. Never log or return it."""
        return None if self.result is None else self.result.deploy_id

    @property
    def address(self) -> str | None:
        """Where it can be opened now: only for a ready preview that isn't removed."""
        if self.state != "ready" or self.removed or self.result is None:
            return None
        return self.result.address if self.settlement is None else self.settlement.address


def _own_address(address: str | None, *, live_address: str) -> str | None:
    """The address if it can serve this preview alone, or None.

    Plain https, and not the host the live site is served from.
    """
    if address is None or len(address) > ADDRESS_LIMIT or not address.isprintable():
        return None
    try:
        parts, live = urlsplit(address), urlsplit(live_address)
        parts.port  # noqa: B018 - reading it checks the port is a number
    except ValueError:
        return None
    plain = parts.username is None and parts.password is None and " " not in address
    if parts.scheme != "https" or not parts.hostname or not plain:
        return None
    return None if parts.hostname == live.hostname else address


def judge_draft(
    deploy: SiteDeploy, *, host_site_id: str, live_address: str, deploy_id: str | None
) -> tuple[PreviewResultState, PreviewReason | None, str | None]:
    """Say what a host's answer proves about a preview.

    One rule, for the answer to the request itself and for a later read. An
    answer that isn't clearly this hosting site's own draft proves nothing.

    Args:
        deploy: The host's answer.
        host_site_id: The hosting site asked about.
        live_address: The hosting site's own address, which a draft never has.
        deploy_id: The deploy asked about; None for one just made.

    Returns:
        The state it proves, why it isn't `ready`, and its address when it is.
    """
    about_this = deploy.site_id == host_site_id and deploy_id in (None, deploy.deploy_id)
    if not about_this or deploy.draft is not True or deploy.live:
        return "unknown", "wrong_answer", None
    if deploy.state == "pending":
        return "unknown", "still_working", None
    if deploy.state == "failed":
        return "failed", "host_failed", None
    address = _own_address(deploy.address, live_address=live_address)
    if address is None:
        return "unknown", "wrong_answer", None
    return "ready", None, address
