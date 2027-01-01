"""Publishing: a version's finished build made live on a host, and earlier ones made live again.

A team member asks for a publish or a rollback. It is recorded with its
activity entry and queued; the app's worker takes them one after another and
runs each through `run`, which asks the host **once** and records how it ended.

The lock is the record itself. A publish holds up the next one for the same
client from the moment it is recorded until it is settled, so it holds across a
crash, and no transaction is open while the host works. Starting one locks the
site's row and then the client's, in the order saving a version does, so two
starts at once can't both find the client free.

`failed` is recorded only with proof: the host said the deploy failed, the
target is certain nothing changed, or the host was never asked. Everything
else is `unknown`, and stays in the way until a team member reconciles it.
Nothing here ever sends a publish again. Only writing its result is retried.

The queue lives in this process. Publishes with no result when the process
stops are recorded as interrupted by `recover` when it starts again, which
assumes one API process per database (ADR 0027).
"""

from __future__ import annotations

import asyncio
import secrets
from dataclasses import dataclass
from typing import TYPE_CHECKING, Final

from taban_domain import (
    HOSTING_SITE_NAME_LIMIT,
    ClientArchivedError,
    ClientNotFoundError,
    NewHostingRecord,
    NewPublish,
    NewPublishResult,
    NewPublishSettlement,
    PublishNotFoundError,
    PublishRecord,
    PublishRecordNotFoundError,
    PublishTargetError,
    SiteNotFoundError,
    SiteVersionNotFoundError,
    StoreError,
    StoreUnavailableError,
    hosting_site_name,
    hosting_slug,
    judge_deploy,
    site_version_publish_accepted,
    site_version_publish_started,
    site_version_rollback_started,
)

if TYPE_CHECKING:
    from collections.abc import Awaitable, Callable
    from uuid import UUID

    from taban_domain import (
        BuildOutputs,
        Client,
        HostingRecord,
        Publish,
        PublishOutcome,
        PublishReason,
        PublishTarget,
        ResultPage,
        Site,
        SiteDeploy,
        Store,
        Transaction,
    )

PUBLISH_QUEUE_LIMIT: Final = 20
"""The most publishes that may wait their turn at once."""

DEFAULT_HOST_SECONDS: Final = 900.0
"""The most the host may take over one request. Longer than a target's own limit,
so it stops only a target that never answers."""

DEFAULT_READ_SECONDS: Final = 20.0
"""The most reading a deploy may take while a team member waits for a reconcile."""

RECORD_PAUSES: Final = (0.5, 2.0, 5.0)
"""The pauses before each new try at writing what the host did."""


class PublishesBusyError(Exception):
    """The publish queue is full. Retrying later may help."""


class PublishInProgressError(Exception):
    """A publish or rollback of the client's is still waiting or running."""


class PublishUnresolvedError(Exception):
    """The client's last publish ended `unknown`, and nobody has reconciled it."""


class BuildNeededError(Exception):
    """The version has no succeeded publish build whose output is still kept."""


class OtherSiteError(Exception):
    """The client's hosting site serves another of the client's sites."""


class CannotRestoreError(Exception):
    """That publish can't be gone back to: it isn't `ready`, or it is the newest."""


class StillWorkingError(Exception):
    """The host is still working on the publish, so its ending can't be accepted as unknown."""


class HostingSiteUnclearError(Exception):
    """Whether the client's hosting site was created is unknown.

    Accepting it would let the next publish create a second one, so it stays
    in the way until a target can look a hosting site up by its name (#48).
    """


class HostUnavailableError(Exception):
    """The host couldn't be asked about the deploy. Retrying later may help."""


class PublishNotRecordedError(Exception):
    """How a publish ended could not be written down. It stays `pending`.

    Args:
        deploy_id: The host's id for the deploy, if it is known.
    """

    def __init__(self, deploy_id: str | None) -> None:
        super().__init__("the publish's result could not be recorded")
        self.deploy_id = deploy_id


@dataclass(frozen=True)
class HostingTarget:
    """A host to publish to.

    Attributes:
        name: Its short name, recorded with every publish, such as `netlify`.
        target: What talks to it.
    """

    name: str
    target: PublishTarget


@dataclass(frozen=True)
class QueuedPublish:
    """A publish waiting its turn, with what it needs from the records.

    Attributes:
        publish: The publish as recorded.
        client_id: The client.
        hosting: The client's hosting site; None when this publish creates it.
        output_hash: What the build recorded its output's hash to be; None for
            a rollback, which needs no output.
        deploy_id: The deploy a rollback goes back to; None for a publish.
    """

    publish: Publish
    client_id: UUID
    hosting: HostingRecord | None
    output_hash: str | None = None
    deploy_id: str | None = None


@dataclass(frozen=True)
class PublishRun:
    """How a publish went.

    Attributes:
        result: The result recorded.
        error: The type of the error the target raised, if it raised one, for
            the log. Never its message, which may describe the host.
    """

    result: NewPublishResult
    error: str | None = None


class _OutputMissingError(Exception):
    """The build's output went missing after it was checked, before the host was asked."""


class _HostingUnclearError(Exception):
    """Creating or recording the hosting site failed after the host may have created it."""


async def published_builds(store: Store) -> frozenset[UUID]:
    """Return the builds whose output must be kept: published, or about to be.

    For `BuildService`, so that pruning never deletes one.

    Args:
        store: Where publishes are recorded.

    Returns:
        Every build with a publish that has not been proven to have failed.
    """
    async with store.transaction() as tx:
        return await tx.publishes.published_builds()


def _suffix() -> str:
    return secrets.token_hex(4)


class PublishService:
    """Publishes and rolls back clients' sites, one at a time, and records how each ended.

    Args:
        store: Where publishes are recorded.
        hosting: The host.
        outputs: Where builds' outputs are kept.
        queue_limit: The most publishes that may wait at once.
        suffix: Makes the random end of a new hosting site's name: lowercase
            letters and digits, at most 16.
        host_seconds: The most the host may take over one request: creating a
            hosting site, deploying, or restoring.
        read_seconds: The most a reconcile's read may take.
        pause: Waits before writing a result again; replaced in tests.
    """

    def __init__(
        self,
        store: Store,
        *,
        hosting: HostingTarget,
        outputs: BuildOutputs,
        queue_limit: int = PUBLISH_QUEUE_LIMIT,
        suffix: Callable[[], str] = _suffix,
        host_seconds: float = DEFAULT_HOST_SECONDS,
        read_seconds: float = DEFAULT_READ_SECONDS,
        pause: Callable[[float], Awaitable[None]] = asyncio.sleep,
    ) -> None:
        self._store = store
        self._name = hosting.name
        self._target = hosting.target
        self._outputs = outputs
        self._limit = queue_limit
        self._suffix = suffix
        self._host_seconds = host_seconds
        self._read_seconds = read_seconds
        self._pause = pause
        self._queue: asyncio.Queue[QueuedPublish] = asyncio.Queue()
        self._waiting = 0

    # --- starting ---------------------------------------------------------------------

    async def publish(self, site_id: UUID, version_id: UUID, *, by: UUID) -> PublishRecord:
        """Record a publish of a site's version and queue it.

        It deploys the output of the version's newest succeeded publish build.
        Nothing is built or checked again: a publish build succeeds only when
        the version may be published.

        Args:
            site_id: The site.
            version_id: The site's version to make live.
            by: The team member asking for it.

        Returns:
            The publish, `pending`.

        Raises:
            PublishesBusyError: The queue is full. Nothing is recorded.
            SiteNotFoundError: There is no such site.
            SiteVersionNotFoundError: The site has no such version.
            ClientArchivedError: The site's client is archived.
            PublishInProgressError: The client has a publish under way.
            PublishUnresolvedError: The client has an `unknown` publish.
            OtherSiteError: The client's hosting site serves another site.
            BuildNeededError: There is no publish build to deploy.
        """

        async def record(tx: Transaction) -> QueuedPublish:
            site, client = await _locked(tx, site_id)
            if await tx.versions.get(site_id, version_id) is None:
                raise SiteVersionNotFoundError(f"site {site_id} has no version {version_id}")
            await _require_free(tx, client)
            hosting = await self._hosting(tx, site)
            build = await tx.builds.newest_to_publish(site_id, version_id)
            output = None if build is None or build.result is None else build.result.output
            if build is None or output is None or await self._outputs.path(build.build.id) is None:
                raise BuildNeededError(f"version {version_id} has no publish build to deploy")
            publish = await tx.publishes.add(
                NewPublish(
                    site_id=site_id,
                    version_id=version_id,
                    build_id=build.build.id,
                    target=self._name,
                    hosting_name=self._new_name(client) if hosting is None else None,
                    requested_by=by,
                )
            )
            await tx.activity.record(
                site_version_publish_started(
                    actor_id=by,
                    client_id=client.id,
                    site_id=site_id,
                    version_id=version_id,
                    publish_id=publish.id,
                )
            )
            return QueuedPublish(publish, client.id, hosting, output_hash=output.hash)

        return await self._start(record)

    async def roll_back(self, site_id: UUID, publish_id: UUID, *, by: UUID) -> PublishRecord:
        """Record a rollback to an earlier publish of a site and queue it.

        The earlier deploy is still on the host, so this needs no build output.
        Nothing is deleted: the rollback is a publish of its own.

        Args:
            site_id: The site.
            publish_id: The site's earlier publish, or rollback, to go back to.
            by: The team member asking for it.

        Returns:
            The rollback, `pending`.

        Raises:
            PublishesBusyError: The queue is full. Nothing is recorded.
            SiteNotFoundError: There is no such site.
            PublishRecordNotFoundError: The site has no such publish.
            ClientArchivedError: The site's client is archived.
            PublishInProgressError: The client has a publish under way.
            PublishUnresolvedError: The client has an `unknown` publish.
            CannotRestoreError: That publish is not `ready`, or is the newest.
        """

        async def record(tx: Transaction) -> QueuedPublish:
            site, client = await _locked(tx, site_id)
            earlier = await tx.publishes.get(site_id, publish_id)
            if earlier is None:
                raise PublishRecordNotFoundError(f"site {site_id} has no publish {publish_id}")
            await _require_free(tx, client)
            hosting = await self._hosting(tx, site)
            newest = await tx.publishes.newest(site_id)
            if (
                earlier.state != "ready"
                or earlier.deploy_id is None
                or earlier.publish.target != self._name
                or hosting is None
                or (newest is not None and newest.publish.id == publish_id)
            ):
                raise CannotRestoreError(f"publish {publish_id} can't be restored")
            publish = await tx.publishes.add(
                NewPublish(
                    site_id=site_id,
                    version_id=earlier.publish.version_id,
                    build_id=earlier.publish.build_id,
                    target=self._name,
                    restores_id=publish_id,
                    requested_by=by,
                )
            )
            await tx.activity.record(
                site_version_rollback_started(
                    actor_id=by,
                    client_id=client.id,
                    site_id=site_id,
                    version_id=publish.version_id,
                    publish_id=publish.id,
                )
            )
            return QueuedPublish(publish, client.id, hosting, deploy_id=earlier.deploy_id)

        return await self._start(record)

    async def _start(
        self, record: Callable[[Transaction], Awaitable[QueuedPublish]]
    ) -> PublishRecord:
        if self._waiting >= self._limit:
            raise PublishesBusyError("the publish queue is full")
        # Counted before the first await, so two starts can't both take the last place.
        self._waiting += 1
        try:
            async with self._store.transaction() as tx:
                queued = await record(tx)
        except BaseException:
            self._waiting -= 1
            raise
        self._queue.put_nowait(queued)
        return PublishRecord(publish=queued.publish)

    async def _hosting(self, tx: Transaction, site: Site) -> HostingRecord | None:
        hosting = await tx.publishes.hosting(site.client_id, self._name)
        if hosting is not None and hosting.site_id != site.id:
            raise OtherSiteError(f"the client's hosting site serves site {hosting.site_id}")
        return hosting

    def _new_name(self, client: Client) -> str:
        suffix = self._suffix()
        limit = HOSTING_SITE_NAME_LIMIT - len(suffix) - 1
        return hosting_site_name(hosting_slug(client.name, limit=limit), suffix)

    # --- running ----------------------------------------------------------------------

    async def next(self) -> QueuedPublish:
        """Wait for the next queued publish and take it off the queue."""
        queued = await self._queue.get()
        self._waiting -= 1
        return queued

    async def run(self, queued: QueuedPublish) -> PublishRun:
        """Ask the host for a queued publish, once, and record how it ended.

        Args:
            queued: The publish, as `next` gave it.

        Returns:
            The result recorded.

        Raises:
            PublishNotRecordedError: The result could not be written, after
                every try. The publish stays `pending` until `recover`.
        """
        went = await self._attempt(queued)
        await self._record(queued.publish, went.result)
        return went

    async def _attempt(self, queued: QueuedPublish) -> PublishRun:
        """Ask the host, and say how it ended; never raises for anything the target does."""

        def unknown(
            reason: PublishReason, error: Exception | None = None, deploy_id: str | None = None
        ) -> PublishRun:
            return PublishRun(
                NewPublishResult(
                    publish_id=queued.publish.id,
                    state="unknown",
                    reason=reason,
                    deploy_id=queued.deploy_id or _host_id(deploy_id),
                ),
                None if error is None else type(error).__name__,
            )

        try:
            problem = await self._output_problem(queued)
            if problem is not None:
                return PublishRun(
                    NewPublishResult(publish_id=queued.publish.id, state="failed", reason=problem)
                )
            hosting = queued.hosting or await self._create_hosting(queued)
            async with asyncio.timeout(self._host_seconds):
                deploy = await self._ask(queued, hosting)
            return PublishRun(_result(queued, hosting, deploy))
        except _OutputMissingError:
            # Between the check and the host's turn. The host was never asked.
            return PublishRun(
                NewPublishResult(
                    publish_id=queued.publish.id, state="failed", reason="output_missing"
                )
            )
        except TimeoutError as error:
            return unknown("timed_out", error)
        except _HostingUnclearError as error:
            return PublishRun(unknown("hosting_site_unclear").result, str(error))
        except PublishTargetError as error:
            # Only an explicit True is proof. What the kind of error suggests
            # is not: a rate limit can come after the deploy was made.
            if error.nothing_changed is True:
                return PublishRun(
                    NewPublishResult(
                        publish_id=queued.publish.id,
                        state="failed",
                        reason="nothing_changed",
                        deploy_id=queued.deploy_id or _host_id(error.deploy_id),
                    ),
                    type(error).__name__,
                )
            return unknown("unclear", error, error.deploy_id)
        # A bug, here or in the target. The host may have been asked.
        except Exception as error:
            return unknown("internal", error)

    async def _output_problem(self, queued: QueuedPublish) -> PublishReason | None:
        """Check that the output to deploy is still what the build recorded."""
        if queued.publish.restores_id is not None:
            return None
        try:
            output = await self._outputs.describe(queued.publish.build_id)
        except OSError:
            return "output_changed"
        if output is None:
            return "output_missing"
        return None if output.hash == queued.output_hash else "output_changed"

    async def _create_hosting(self, queued: QueuedPublish) -> HostingRecord:
        """Create the client's hosting site and record it, before anything is deployed to it."""
        publish = queued.publish
        if publish.hosting_name is None:
            raise RuntimeError("a publish with no hosting site has no name for one")
        try:
            async with asyncio.timeout(self._host_seconds):
                created = await self._target.create_site(publish.hosting_name)
            hosting = NewHostingRecord(
                client_id=queued.client_id,
                site_id=publish.site_id,
                target=publish.target,
                host_site_id=created.site_id,
                address=created.address,
            )
            return await self._written(lambda tx: _add_hosting(tx, hosting))
        except PublishTargetError as error:
            if error.nothing_changed is True:
                raise
            raise _HostingUnclearError(type(error).__name__) from None
        # A time-out, an answer that can't be recorded, the database failing: in
        # each, the host may have made a site that nothing here knows the id of.
        except Exception as error:
            raise _HostingUnclearError(type(error).__name__) from None

    async def _ask(self, queued: QueuedPublish, hosting: HostingRecord) -> SiteDeploy:
        """The one request that can change what the site serves."""
        if queued.deploy_id is not None:
            return await self._target.restore_deploy(hosting.host_site_id, queued.deploy_id)
        folder = await self._outputs.path(queued.publish.build_id)
        if folder is None:
            raise _OutputMissingError
        return await self._target.deploy(hosting.host_site_id, folder, draft=False)

    async def _record(self, publish: Publish, result: NewPublishResult) -> None:
        async def write(tx: Transaction) -> None:
            stored = await tx.publishes.get(publish.site_id, publish.id)
            # An earlier try may have committed before its answer was lost.
            if stored is None or stored.result is None:
                await tx.publishes.finish(result)

        try:
            await self._written(write)
        except StoreError:
            raise PublishNotRecordedError(result.deploy_id) from None

    async def _written[T](self, write: Callable[[Transaction], Awaitable[T]]) -> T:
        """Write in a transaction of its own, trying again when the database can't be reached.

        `write` must first look for what an earlier try may have written.
        """
        for pause in RECORD_PAUSES:
            try:
                async with self._store.transaction() as tx:
                    return await write(tx)
            except StoreUnavailableError:
                await self._pause(pause)
        async with self._store.transaction() as tx:
            return await write(tx)

    async def recover(self) -> int:
        """Record every publish with no result as interrupted, and so `unknown`.

        Run at start-up, before any publish. The queue is this process's own,
        so one is without a result then only if the process stopped while it
        waited or ran, and whether the host was asked can't be told.

        Returns:
            How many publishes were recorded as interrupted.
        """
        async with self._store.transaction() as tx:
            pending = await tx.publishes.pending()
            for publish in pending:
                earlier = (
                    None
                    if publish.restores_id is None
                    else await tx.publishes.get(publish.site_id, publish.restores_id)
                )
                await tx.publishes.finish(
                    NewPublishResult(
                        publish_id=publish.id,
                        state="unknown",
                        reason="interrupted",
                        deploy_id=None if earlier is None else earlier.deploy_id,
                    )
                )
        return len(pending)

    # --- reading and reconciling ------------------------------------------------------

    async def list_for_site(
        self, site_id: UUID, *, limit: int, before: UUID | None = None
    ) -> ResultPage[PublishRecord]:
        """List a site's publishes and rollbacks, newest first.

        Raises:
            SiteNotFoundError: There is no such site.
            CursorError: `before` names no publish of this site's.
        """
        async with self._store.transaction() as tx:
            if await tx.sites.get(site_id) is None:
                raise SiteNotFoundError(f"no site {site_id}")
            return await tx.publishes.list_for_site(site_id, limit=limit, before=before)

    async def reconcile(
        self, site_id: UUID, publish_id: UUID, *, accept_unknown: bool, by: UUID
    ) -> PublishRecord:
        """Ask the host how an `unknown` publish ended, and settle it if the answer proves it.

        This only reads: it never deploys or restores anything. A publish that
        is already settled is returned as it is, without asking.

        Args:
            site_id: The site.
            publish_id: The site's publish.
            accept_unknown: True only when the team member has checked the host
                and chooses to go on although it can't be settled. The publish
                stays `unknown`, with who accepted it.
            by: The team member reconciling it.

        Returns:
            The publish as it stands now: still `unknown` when the host's
            answer proves nothing.

        Raises:
            SiteNotFoundError: There is no such site.
            PublishRecordNotFoundError: The site has no such publish.
            PublishInProgressError: The publish has not ended yet.
            HostUnavailableError: The host couldn't be asked. Nothing changed.
            StillWorkingError: `accept_unknown`, but the host is still working
                on it, so it may yet go live.
            HostingSiteUnclearError: `accept_unknown`, but whether the client's
                hosting site exists is unknown.
        """
        async with self._store.transaction() as tx:
            site = await tx.sites.get(site_id)
            if site is None:
                raise SiteNotFoundError(f"no site {site_id}")
            record = await _publish(tx, site_id, publish_id)
            hosting = await tx.publishes.hosting(site.client_id, record.publish.target)
        if record.result is None:
            raise PublishInProgressError(f"publish {publish_id} has not ended yet")
        if not record.unsettled:
            return record

        outcome: PublishOutcome | None = None
        if (
            hosting is not None
            and record.deploy_id is not None
            and record.publish.target == self._name
        ):
            deploy = await self._read(hosting.host_site_id, record.deploy_id)
            if deploy is not None:
                state, reason = judge_deploy(
                    deploy,
                    host_site_id=hosting.host_site_id,
                    deploy_id=record.deploy_id,
                    rollback=record.publish.restores_id is not None,
                )
                if state != "unknown":
                    outcome = state
                elif accept_unknown and reason == "still_working":
                    raise StillWorkingError(f"publish {publish_id} is still being worked on")
        if outcome is None and accept_unknown is True:
            if hosting is None and record.publish.hosting_name is not None:
                raise HostingSiteUnclearError(f"publish {publish_id} may have made a hosting site")
            outcome = "accepted"
        if outcome is None:
            return record
        return await self._settle(record, outcome, by=by)

    async def _read(self, host_site_id: str, deploy_id: str) -> SiteDeploy | None:
        """Read a deploy, or return None when the host has none such."""
        try:
            async with asyncio.timeout(self._read_seconds):
                return await self._target.get_deploy(host_site_id, deploy_id)
        except PublishNotFoundError:
            return None
        # Whatever went wrong, nothing was learned. Its message may describe the host.
        except Exception as error:
            raise HostUnavailableError(type(error).__name__) from None

    async def _settle(
        self, record: PublishRecord, outcome: PublishOutcome, *, by: UUID
    ) -> PublishRecord:
        publish = record.publish
        async with self._store.transaction() as tx:
            _, client = await _locked(tx, publish.site_id)
            now = await _publish(tx, publish.site_id, publish.id)
            # Somebody else reconciled it while the host was being asked.
            if not now.unsettled:
                return now
            await tx.publishes.settle(
                NewPublishSettlement(publish_id=publish.id, outcome=outcome, settled_by=by)
            )
            if outcome == "accepted":
                await tx.activity.record(
                    site_version_publish_accepted(
                        actor_id=by,
                        client_id=client.id,
                        site_id=publish.site_id,
                        version_id=publish.version_id,
                        publish_id=publish.id,
                    )
                )
            return await _publish(tx, publish.site_id, publish.id)


async def _locked(tx: Transaction, site_id: UUID) -> tuple[Site, Client]:
    """Lock the site, then its client, until the transaction ends.

    In that order: saving a version locks them so, and the other way round the
    two would wait for each other. The client's lock is what lets only one
    start at a time look for a publish in the way.
    """
    site = await tx.sites.get(site_id, lock="update")
    if site is None:
        raise SiteNotFoundError(f"no site {site_id}")
    client = await tx.clients.get(site.client_id, lock="update")
    if client is None:
        raise ClientNotFoundError(f"no client {site.client_id}")
    return site, client


async def _require_free(tx: Transaction, client: Client) -> None:
    """Refuse to start while the client is archived or has a publish that isn't settled."""
    if client.archived:
        raise ClientArchivedError(f"client {client.id} is archived")
    unsettled = await tx.publishes.unsettled_for_client(client.id)
    if unsettled is None:
        return
    if unsettled.result is None:
        raise PublishInProgressError(f"publish {unsettled.publish.id} has not ended yet")
    raise PublishUnresolvedError(f"publish {unsettled.publish.id} ended unknown")


async def _publish(tx: Transaction, site_id: UUID, publish_id: UUID) -> PublishRecord:
    record = await tx.publishes.get(site_id, publish_id)
    if record is None:
        raise PublishRecordNotFoundError(f"site {site_id} has no publish {publish_id}")
    return record


async def _add_hosting(tx: Transaction, hosting: NewHostingRecord) -> HostingRecord:
    """Record a hosting site, unless an earlier try already did."""
    stored = await tx.publishes.hosting(hosting.client_id, hosting.target)
    if stored is not None and stored.host_site_id == hosting.host_site_id:
        return stored
    return await tx.publishes.add_hosting(hosting)


def _host_id(value: str | None) -> str | None:
    """A deploy id fit to record, or None. One the target got wrong is not worth a failed write."""
    return value if value and len(value) <= 200 else None


def _result(queued: QueuedPublish, hosting: HostingRecord, deploy: SiteDeploy) -> NewPublishResult:
    """Turn the host's answer into the publish's result."""
    state, reason = judge_deploy(
        deploy,
        host_site_id=hosting.host_site_id,
        deploy_id=queued.deploy_id,
        rollback=queued.deploy_id is not None,
    )
    # A deploy of another hosting site is not this publish's: don't record its id.
    made = _host_id(deploy.deploy_id) if deploy.site_id == hosting.host_site_id else None
    return NewPublishResult(
        publish_id=queued.publish.id,
        state=state,
        reason=reason,
        deploy_id=queued.deploy_id or made,
    )
