"""The activity log: one entry for every change, written with the change.

Build an entry with one of the constructors below, never field by field: each
kind carries exactly the ids it needs, and the model refuses anything else.
"""

from datetime import datetime
from typing import Literal, Self
from uuid import UUID

from pydantic import model_validator

from taban_domain.records._base import RecordModel

ActivityKind = Literal[
    "client.created",
    "client.archived",
    "site.created",
    "site_version.saved",
    "site_version.build_started",
    "site_version.publish_started",
    "site_version.rollback_started",
    "site_version.publish_accepted",
    "site_version.preview_started",
    "site_version.preview_removal_started",
    "intake.saved",
    "team.member_added",
    "team.member_removed",
]
"""What changed. A new kind of change adds a member here and a constructor below."""

_PUBLISH_SUBJECTS = frozenset({"client_id", "site_id", "version_id", "publish_id"})
_SUBJECTS: dict[ActivityKind, frozenset[str]] = {
    "client.created": frozenset({"client_id"}),
    "client.archived": frozenset({"client_id"}),
    "site.created": frozenset({"client_id", "site_id"}),
    "site_version.saved": frozenset({"client_id", "site_id", "version_id"}),
    "site_version.build_started": frozenset({"client_id", "site_id", "version_id", "build_id"}),
    "site_version.publish_started": _PUBLISH_SUBJECTS,
    "site_version.rollback_started": _PUBLISH_SUBJECTS,
    "site_version.publish_accepted": _PUBLISH_SUBJECTS,
    "site_version.preview_started": frozenset(
        {"client_id", "site_id", "version_id", "build_id", "preview_id"}
    ),
    "site_version.preview_removal_started": frozenset(
        {"client_id", "site_id", "version_id", "preview_id"}
    ),
    "intake.saved": frozenset({"client_id", "intake_version_id"}),
    "team.member_added": frozenset({"member_id"}),
    "team.member_removed": frozenset({"member_id"}),
}
_SUBJECT_FIELDS = (
    "client_id",
    "site_id",
    "version_id",
    "build_id",
    "publish_id",
    "preview_id",
    "intake_version_id",
    "member_id",
)


class NewActivity(RecordModel):
    """A change to record.

    Attributes:
        kind: What changed.
        actor_id: The team member who made the change. None only for a team
            change made from the command line, where nobody is signed in.
        client_id: The client changed, or the client of the site changed.
        site_id: The site changed, or the site of the version saved.
        version_id: The site version saved, built, published or shown on a preview link.
        build_id: The build started.
        publish_id: The publish or rollback started, or the one whose unknown
            ending was accepted.
        preview_id: The preview link made, or being taken down.
        intake_version_id: The intake version saved.
        member_id: The team member added or removed.
    """

    kind: ActivityKind
    actor_id: UUID | None
    client_id: UUID | None = None
    site_id: UUID | None = None
    version_id: UUID | None = None
    build_id: UUID | None = None
    publish_id: UUID | None = None
    preview_id: UUID | None = None
    intake_version_id: UUID | None = None
    member_id: UUID | None = None

    @model_validator(mode="after")
    def _subjects_match_kind(self) -> Self:
        wanted = _SUBJECTS[self.kind]
        given = {name for name in _SUBJECT_FIELDS if getattr(self, name) is not None}
        if given != wanted:
            raise ValueError(f"{self.kind} needs exactly {', '.join(sorted(wanted))}")
        if self.actor_id is None and not self.kind.startswith("team."):
            raise ValueError(f"{self.kind} needs the team member who made the change")
        return self


class ActivityEntry(NewActivity):
    """A stored activity entry.

    Attributes:
        id: The entry's id.
        occurred_at: When the change was made: the time of its transaction.
    """

    id: UUID
    occurred_at: datetime


def client_created(*, actor_id: UUID, client_id: UUID) -> NewActivity:
    """Record that a client was added."""
    return NewActivity(kind="client.created", actor_id=actor_id, client_id=client_id)


def client_archived(*, actor_id: UUID, client_id: UUID) -> NewActivity:
    """Record that a client was archived."""
    return NewActivity(kind="client.archived", actor_id=actor_id, client_id=client_id)


def site_created(*, actor_id: UUID, client_id: UUID, site_id: UUID) -> NewActivity:
    """Record that a site was added to a client."""
    return NewActivity(kind="site.created", actor_id=actor_id, client_id=client_id, site_id=site_id)


def site_version_saved(
    *, actor_id: UUID, client_id: UUID, site_id: UUID, version_id: UUID
) -> NewActivity:
    """Record that a version of a site file was saved."""
    return NewActivity(
        kind="site_version.saved",
        actor_id=actor_id,
        client_id=client_id,
        site_id=site_id,
        version_id=version_id,
    )


def site_version_build_started(
    *, actor_id: UUID, client_id: UUID, site_id: UUID, version_id: UUID, build_id: UUID
) -> NewActivity:
    """Record that a team member asked for a build of a site version.

    The build's result is the system finishing that request, so it gets no
    entry of its own: the build's record says how it ended.
    """
    return NewActivity(
        kind="site_version.build_started",
        actor_id=actor_id,
        client_id=client_id,
        site_id=site_id,
        version_id=version_id,
        build_id=build_id,
    )


def site_version_publish_started(
    *, actor_id: UUID, client_id: UUID, site_id: UUID, version_id: UUID, publish_id: UUID
) -> NewActivity:
    """Record that a team member asked to publish a site version.

    How it ended is the system finishing that request, so it gets no entry of
    its own: the publish's record says it.
    """
    return NewActivity(
        kind="site_version.publish_started",
        actor_id=actor_id,
        client_id=client_id,
        site_id=site_id,
        version_id=version_id,
        publish_id=publish_id,
    )


def site_version_rollback_started(
    *, actor_id: UUID, client_id: UUID, site_id: UUID, version_id: UUID, publish_id: UUID
) -> NewActivity:
    """Record that a team member asked to go back to an earlier publish.

    `version_id` is the version the earlier publish deployed, and `publish_id`
    the rollback itself.
    """
    return NewActivity(
        kind="site_version.rollback_started",
        actor_id=actor_id,
        client_id=client_id,
        site_id=site_id,
        version_id=version_id,
        publish_id=publish_id,
    )


def site_version_publish_accepted(
    *, actor_id: UUID, client_id: UUID, site_id: UUID, version_id: UUID, publish_id: UUID
) -> NewActivity:
    """Record that a team member accepted that a publish's ending stays unknown."""
    return NewActivity(
        kind="site_version.publish_accepted",
        actor_id=actor_id,
        client_id=client_id,
        site_id=site_id,
        version_id=version_id,
        publish_id=publish_id,
    )


def site_version_preview_started(
    *,
    actor_id: UUID,
    client_id: UUID,
    site_id: UUID,
    version_id: UUID,
    build_id: UUID,
    preview_id: UUID,
) -> NewActivity:
    """Record that a team member asked for a preview link of a site version.

    The build it starts is part of the same request, so it gets no entry of
    its own. Neither does how the preview ended: its record says it.
    """
    return NewActivity(
        kind="site_version.preview_started",
        actor_id=actor_id,
        client_id=client_id,
        site_id=site_id,
        version_id=version_id,
        build_id=build_id,
        preview_id=preview_id,
    )


def site_version_preview_removal_started(
    *, actor_id: UUID, client_id: UUID, site_id: UUID, version_id: UUID, preview_id: UUID
) -> NewActivity:
    """Record that a team member asked for a preview link to be taken down."""
    return NewActivity(
        kind="site_version.preview_removal_started",
        actor_id=actor_id,
        client_id=client_id,
        site_id=site_id,
        version_id=version_id,
        preview_id=preview_id,
    )


def intake_saved(*, actor_id: UUID, client_id: UUID, intake_version_id: UUID) -> NewActivity:
    """Record that a version of a client's intake was saved."""
    return NewActivity(
        kind="intake.saved",
        actor_id=actor_id,
        client_id=client_id,
        intake_version_id=intake_version_id,
    )


def member_added(*, actor_id: UUID | None, member_id: UUID) -> NewActivity:
    """Record that someone was added to the team, or their role changed."""
    return NewActivity(kind="team.member_added", actor_id=actor_id, member_id=member_id)


def member_removed(*, actor_id: UUID | None, member_id: UUID) -> NewActivity:
    """Record that someone was removed from the team."""
    return NewActivity(kind="team.member_removed", actor_id=actor_id, member_id=member_id)
