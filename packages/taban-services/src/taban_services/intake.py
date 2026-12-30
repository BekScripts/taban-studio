"""Intakes: read a client's current intake, save a new version, read an older one.

Every save is a new, immutable version. A save names the version it was
based on; if the client's intake has moved on since, it is refused, so two
people never silently overwrite each other. A half-finished intake saves like
any other: `intake_gaps` says what it lacks, and nothing here refuses a draft.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING

from pydantic import ValidationError

from taban_domain import (
    INTAKE_FORMAT_VERSION,
    ClientArchivedError,
    ClientNotFoundError,
    Intake,
    IntakeVersion,
    IntakeVersionNotFoundError,
    UnreadableIntakeVersionError,
    VersionConflictError,
    intake_gaps,
    intake_saved,
)

if TYPE_CHECKING:
    from uuid import UUID

    from taban_domain import Client, IntakeGaps, Store, StoredIntakeVersion, Transaction


@dataclass(frozen=True)
class ClientIntake:
    """A client's current intake and what it still lacks.

    Attributes:
        client_id: The client.
        current: The current version; None before the first save.
        gaps: What the intake lacks. Before the first save, everything.
    """

    client_id: UUID
    current: IntakeVersion | None
    gaps: IntakeGaps


def read_intake_version(stored: StoredIntakeVersion) -> IntakeVersion:
    """Read a stored intake version.

    Args:
        stored: The version as stored.

    Returns:
        The version with its intake read.

    Raises:
        UnreadableIntakeVersionError: The stored intake can't be read: a bug.
            The message names ids only, never the intake's content.
    """
    try:
        intake = Intake.model_validate(stored.intake)
    except ValidationError:
        raise UnreadableIntakeVersionError(
            f"intake version {stored.id} of client {stored.client_id} could not be read"
        ) from None
    summary = stored.model_dump(exclude={"intake"})
    return IntakeVersion.model_validate({**summary, "intake": intake})


class IntakeService:
    """What the team does with intakes. Every save writes one activity entry with it.

    Args:
        store: Where intakes are kept.
    """

    def __init__(self, store: Store) -> None:
        self._store = store

    async def get_current(self, client_id: UUID) -> ClientIntake:
        """Read a client's current intake and what it lacks.

        Raises:
            ClientNotFoundError: There is no such client.
            UnreadableIntakeVersionError: The current version can't be read.
        """
        async with self._store.transaction() as tx:
            client = await _client(tx, client_id)
            stored = (
                None
                if client.current_intake_version_id is None
                else await tx.intakes.get(client_id, client.current_intake_version_id)
            )
        current = None if stored is None else read_intake_version(stored)
        return ClientIntake(
            client_id=client_id,
            current=current,
            gaps=intake_gaps(Intake() if current is None else current.intake),
        )

    async def save(
        self, client_id: UUID, *, base_version_id: UUID | None, intake: Intake, by: UUID
    ) -> ClientIntake:
        """Save an intake as the client's new current version.

        Saves to one client's intake wait for each other: the client's row is
        locked until the save commits.

        Args:
            client_id: The client.
            base_version_id: The version the intake was based on; None for
                the client's first save.
            intake: The intake, complete or not.
            by: The team member saving it.

        Returns:
            The client's intake, now the saved version, and what it lacks.

        Raises:
            ClientNotFoundError: There is no such client.
            ClientArchivedError: The client is archived.
            VersionConflictError: The client's current intake is not the base.
        """
        async with self._store.transaction() as tx:
            client = await _client(tx, client_id, lock=True)
            if client.archived:
                raise ClientArchivedError(f"client {client_id} is archived")
            if client.current_intake_version_id != base_version_id:
                raise VersionConflictError(
                    f"the intake of client {client_id} has moved on since the base version"
                )
            stored = await tx.intakes.add(
                client_id,
                number=await tx.intakes.latest_number(client_id) + 1,
                intake=intake.model_dump(mode="json"),
                format_version=INTAKE_FORMAT_VERSION,
                saved_by=by,
            )
            await tx.clients.set_current_intake(client_id, stored.id)
            await tx.activity.record(
                intake_saved(actor_id=by, client_id=client_id, intake_version_id=stored.id)
            )
        summary = stored.model_dump(exclude={"intake"})
        saved = IntakeVersion.model_validate({**summary, "intake": intake})
        return ClientIntake(client_id=client_id, current=saved, gaps=intake_gaps(intake))

    async def get_version(self, client_id: UUID, version_id: UUID) -> IntakeVersion:
        """Read one of a client's intake versions, such as the one a site was generated from.

        Raises:
            ClientNotFoundError: There is no such client.
            IntakeVersionNotFoundError: The client has no such version.
            UnreadableIntakeVersionError: The stored intake can't be read.
        """
        async with self._store.transaction() as tx:
            await _client(tx, client_id)
            stored = await tx.intakes.get(client_id, version_id)
        if stored is None:
            raise IntakeVersionNotFoundError(f"client {client_id} has no intake {version_id}")
        return read_intake_version(stored)


async def _client(tx: Transaction, client_id: UUID, *, lock: bool = False) -> Client:
    client = await tx.clients.get(client_id, lock="update" if lock else None)
    if client is None:
        raise ClientNotFoundError(f"no client {client_id}")
    return client
