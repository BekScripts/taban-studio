"""Preview links: a version built for a client to look at, and put on the host as a draft.

**A link is not private.** Whoever has its address can open it. The robots
tag, the headers and `robots.txt` ask search engines to stay out, which is not
access control, and taking a link down can't recall what was already copied.

A team member asks for a link to one version. The preview and its build are
recorded together, with one activity entry, and queued; the app's worker runs
each through `run`, which builds the version, asks the host **once** for a
draft deploy, and records how it ended. The live site is never touched: every
deploy is a draft, nothing is ever restored, and only a draft is deleted.

The rules are publishing's (ADR 0030). `failed` needs proof that nothing is
served. Everything else is `unknown`, settled only by what the host says when
it is read again. An `unknown` draft can't change the live site, so it holds up
neither a publish nor the next preview; but a client may have at most
`UNKNOWN_PREVIEW_LIMIT` of them, so that drafts nobody can see don't pile up.

A link is `removed` only once the host says it has no such deploy. That trusts
a target's `PublishNotFoundError` to mean gone, and not that the target lost
access to it, which nothing has proven for a real host yet (#48).

On some hosts a deploy's id is the secret part of its address. So no error
here carries an address, a deploy's id or a hosting site's name.
"""

from __future__ import annotations

import asyncio
import contextlib
import secrets
from dataclasses import dataclass
from typing import TYPE_CHECKING, Final

from taban_domain import (
    UNKNOWN_PREVIEW_LIMIT,
    ClientArchivedError,
    NewPreview,
    NewPreviewRemoval,
    NewPreviewRemovalResult,
    NewPreviewResult,
    NewPreviewSettlement,
    PreviewNotFoundError,
    PreviewRecord,
    PublishNotFoundError,
    PublishTargetError,
    SiteNotFoundError,
    StoreError,
    judge_draft,
    site_version_preview_removal_started,
    site_version_preview_started,
)
from taban_services.hosting import (
    ClientHosting,
    HostingTarget,
    HostingUnclearError,
    host_id,
    locked,
)
from taban_services.publishes import HostUnavailableError

if TYPE_CHECKING:
    from collections.abc import Awaitable, Callable
    from uuid import UUID

    from taban_domain import (
        BuildOutput,
        BuildOutputs,
        HostingRecord,
        Preview,
        PreviewReason,
        RemovalReason,
        RemovalResultState,
        ResultPage,
        SiteDeploy,
        Store,
        Transaction,
    )
    from taban_services.builds import BuildService, QueuedBuild

PREVIEW_QUEUE_LIMIT: Final = 20
"""The most previews that may wait their turn at once."""

DEFAULT_HOST_SECONDS: Final = 900.0
"""The most the host may take to create a hosting site, or to deploy a draft."""

DEFAULT_READ_SECONDS: Final = 20.0
"""The most one read of a deploy may take while a team member waits."""

DEFAULT_DELETE_SECONDS: Final = 60.0
"""The most deleting a draft may take while a team member waits."""


class PreviewsBusyError(Exception):
    """The preview queue is full. Retrying later may help."""


class PreviewInProgressError(Exception):
    """A preview of the client's is still waiting, building or being deployed."""


class TooManyUnknownPreviewsError(Exception):
    """The client has too many previews that ended `unknown` and weren't settled or removed."""


class RemovalInProgressError(Exception):
    """The preview is already being taken down."""


class CannotRemovePreviewError(Exception):
    """There is nothing to take down: the preview failed, or its deploy isn't known."""


class PreviewNotRecordedError(Exception):
    """How a preview ended could not be written down. It stays `pending`."""


@dataclass(frozen=True)
class QueuedPreview:
    """A preview waiting its turn, with what it needs from the records.

    Attributes:
        preview: The preview as recorded.
        client_id: The client.
        build: Its build, recorded with it and not in the build queue.
        hosting: The client's hosting site; None when this preview creates it.
    """

    preview: Preview
    client_id: UUID
    build: QueuedBuild
    hosting: HostingRecord | None


@dataclass(frozen=True)
class PreviewRun:
    """How a preview went.

    Attributes:
        result: The result recorded. Never log its address or deploy id.
        error: The type of the error raised, if one was, for the log. Never
            its message, which may describe the host.
    """

    result: NewPreviewResult
    error: str | None = None


def _suffix() -> str:
    return secrets.token_hex(4)


class PreviewService:
    """Makes preview links and takes them down, and records how each went.

    Args:
        store: Where previews are recorded.
        builds: Records and runs each preview's build.
        hosting: The host.
        outputs: Where builds' outputs are kept.
        queue_limit: The most previews that may wait at once.
        suffix: Makes the random end of a new hosting site's name: lowercase
            letters and digits, at most 16.
        host_seconds: The most the host may take over creating a hosting site
            or deploying.
        read_seconds: The most one read of a deploy may take.
        delete_seconds: The most deleting a draft may take.
        pause: Waits before writing a result again; replaced in tests.
    """

    def __init__(
        self,
        store: Store,
        *,
        builds: BuildService,
        hosting: HostingTarget,
        outputs: BuildOutputs,
        queue_limit: int = PREVIEW_QUEUE_LIMIT,
        suffix: Callable[[], str] = _suffix,
        host_seconds: float = DEFAULT_HOST_SECONDS,
        read_seconds: float = DEFAULT_READ_SECONDS,
        delete_seconds: float = DEFAULT_DELETE_SECONDS,
        pause: Callable[[float], Awaitable[None]] = asyncio.sleep,
    ) -> None:
        self._store = store
        self._builds = builds
        self._name = hosting.name
        self._target = hosting.target
        self._outputs = outputs
        self._limit = queue_limit
        self._host_seconds = host_seconds
        self._read_seconds = read_seconds
        self._delete_seconds = delete_seconds
        self._hosting = ClientHosting(
            store, hosting=hosting, suffix=suffix, host_seconds=host_seconds, pause=pause
        )
        self._queue: asyncio.Queue[QueuedPreview] = asyncio.Queue()
        self._waiting = 0

    # --- making a link ----------------------------------------------------------------

    async def start(self, site_id: UUID, version_id: UUID, *, by: UUID) -> PreviewRecord:
        """Record a preview of a site's version, with its build, and queue it.

        Args:
            site_id: The site.
            version_id: The site's version to show: any, not only the current one.
            by: The team member asking for it.

        Returns:
            The preview, `pending`.

        Raises:
            PreviewsBusyError: The queue is full. Nothing is recorded.
            SiteNotFoundError: There is no such site.
            SiteVersionNotFoundError: The site has no such version.
            UnreadableSiteVersionError: The stored version can't be read.
            ClientArchivedError: The site's client is archived.
            PreviewInProgressError: The client has a preview under way.
            TooManyUnknownPreviewsError: Too many of the client's previews are
                `unknown`: reconcile or remove one first.
            OtherSiteError: The client's hosting site serves another site.
            HostingSitePendingError: A publish may be making the client's
                hosting site.
            HostingClaimUnclearError: A publish or preview may have made it.
        """
        if self._waiting >= self._limit:
            raise PreviewsBusyError("the preview queue is full")
        # Counted before the first await, so two starts can't both take the last place.
        self._waiting += 1
        try:
            async with self._store.transaction() as tx:
                queued = await self._recorded(tx, site_id, version_id, by=by)
        except BaseException:
            self._waiting -= 1
            raise
        self._queue.put_nowait(queued)
        return PreviewRecord(preview=queued.preview)

    async def _recorded(
        self, tx: Transaction, site_id: UUID, version_id: UUID, *, by: UUID
    ) -> QueuedPreview:
        site, client = await locked(tx, site_id)
        if client.archived:
            raise ClientArchivedError(f"client {client.id} is archived")
        # First, so that a version that isn't there is said to be missing.
        build = await self._builds.record(
            tx, site, version_id, mode="preview", base_url=None, by=by, preview_link=True
        )
        pending = await tx.previews.pending_for_client(client.id)
        if pending is not None:
            raise PreviewInProgressError(f"preview {pending.preview.id} has not ended yet")
        if await tx.previews.count_unknown(client.id) >= UNKNOWN_PREVIEW_LIMIT:
            raise TooManyUnknownPreviewsError(f"client {client.id} has too many unknown previews")
        hosting, hosting_name = await self._hosting.find_or_name(tx, site, client)
        preview = await tx.previews.add(
            NewPreview(
                site_id=site_id,
                version_id=version_id,
                build_id=build.build.id,
                target=self._name,
                hosting_name=hosting_name,
                requested_by=by,
            )
        )
        await tx.activity.record(
            site_version_preview_started(
                actor_id=by,
                client_id=client.id,
                site_id=site_id,
                version_id=version_id,
                build_id=build.build.id,
                preview_id=preview.id,
            )
        )
        return QueuedPreview(preview, client.id, build, hosting)

    async def next(self) -> QueuedPreview:
        """Wait for the next queued preview and take it off the queue."""
        queued = await self._queue.get()
        self._waiting -= 1
        return queued

    async def run(self, queued: QueuedPreview) -> PreviewRun:
        """Build a queued preview, ask the host for a draft once, and record how it ended.

        Args:
            queued: The preview, as `next` gave it.

        Returns:
            The result recorded.

        Raises:
            PreviewNotRecordedError: The result could not be written, after
                every try. The preview stays `pending` until `recover`.
        """
        went = await self._attempt(queued)

        async def write(tx: Transaction) -> None:
            stored = await tx.previews.get(queued.preview.site_id, queued.preview.id)
            # An earlier try may have committed before its answer was lost.
            if stored is None or stored.result is None:
                await tx.previews.finish(went.result)

        try:
            await self._hosting.written(write)
        except StoreError:
            raise PreviewNotRecordedError("the preview's result could not be recorded") from None
        return went

    async def _attempt(self, queued: QueuedPreview) -> PreviewRun:
        """Build, then ask the host, and say how it ended; never raises for either."""
        preview = queued.preview

        def failed(
            reason: PreviewReason, error: Exception | None = None, deploy_id: str | None = None
        ) -> PreviewRun:
            return PreviewRun(
                NewPreviewResult(
                    preview_id=preview.id,
                    state="failed",
                    reason=reason,
                    deploy_id=host_id(deploy_id),
                ),
                None if error is None else type(error).__name__,
            )

        def unknown(
            reason: PreviewReason, error: Exception | None = None, deploy_id: str | None = None
        ) -> PreviewRun:
            return PreviewRun(
                NewPreviewResult(
                    preview_id=preview.id,
                    state="unknown",
                    reason=reason,
                    deploy_id=host_id(deploy_id),
                ),
                None if error is None else type(error).__name__,
            )

        # Until the build succeeds and its output is checked, the host is never asked.
        try:
            output = await self._built(queued.build)
        except Exception as error:
            return failed("build_failed", error)
        if output is None:
            return failed("build_failed")
        problem = await self._output_problem(preview.build_id, output)
        if problem is not None:
            return failed(problem)
        try:
            hosting = queued.hosting or await self._hosting.create(
                client_id=queued.client_id, site_id=preview.site_id, name=preview.hosting_name
            )
            folder = await self._outputs.path(preview.build_id)
            if folder is None:
                return failed("output_missing")
            async with asyncio.timeout(self._host_seconds):
                deploy = await self._target.deploy(hosting.host_site_id, folder, draft=True)
            return PreviewRun(_result(preview, hosting, deploy))
        except TimeoutError as error:
            return unknown("timed_out", error)
        except HostingUnclearError as error:
            return PreviewRun(unknown("hosting_site_unclear").result, str(error))
        except PublishTargetError as error:
            # Only an explicit True is proof: see `PublishService`.
            if error.nothing_changed is True:
                return failed("nothing_changed", error, error.deploy_id)
            return unknown("unclear", error, error.deploy_id)
        # A bug, here or in the target. The host may have been asked.
        except Exception as error:
            return unknown("internal", error)

    async def _built(self, build: QueuedBuild) -> BuildOutput | None:
        """Run the preview's build, and return its output, or None if it did not succeed."""
        try:
            return (await self._builds.run(build)).output
        except Exception as error:
            # Whatever can't be recorded now, `BuildService.recover` records at the next start.
            with contextlib.suppress(StoreError):
                await self._builds.fail(build.build.id, error)
            raise

    async def _output_problem(self, build_id: UUID, built: BuildOutput) -> PreviewReason | None:
        """Check that the output to deploy is still what the build recorded."""
        try:
            output = await self._outputs.describe(build_id)
        except OSError:
            return "output_changed"
        if output is None:
            return "output_missing"
        return None if output.hash == built.hash else "output_changed"

    async def recover(self) -> int:
        """Record every preview and removal that a stopped process left unfinished.

        Run at start-up, after `BuildService.recover` and before any preview.
        A preview whose build never succeeded is `failed`, since the host is
        asked for nothing until then. Whether any other was deployed, and
        whether any removal went through, can't be told.

        Returns:
            How many previews and removals were recorded as interrupted.
        """
        async with self._store.transaction() as tx:
            pending = await tx.previews.pending()
            for preview in pending:
                build = await tx.builds.get(preview.build_id)
                built = build is not None and build.result is not None and build.result.output
                await tx.previews.finish(
                    NewPreviewResult(preview_id=preview.id, state="unknown", reason="interrupted")
                    if built
                    else NewPreviewResult(
                        preview_id=preview.id, state="failed", reason="build_failed"
                    )
                )
            removals = await tx.previews.pending_removals()
            for removal in removals:
                await tx.previews.finish_removal(
                    NewPreviewRemovalResult(
                        removal_id=removal.id, state="unknown", reason="interrupted"
                    )
                )
        return len(pending) + len(removals)

    # --- reading and reconciling ------------------------------------------------------

    async def list_for_site(
        self, site_id: UUID, *, limit: int, before: UUID | None = None
    ) -> ResultPage[PreviewRecord]:
        """List a site's previews, newest first.

        Raises:
            SiteNotFoundError: There is no such site.
            CursorError: `before` names no preview of this site's.
        """
        async with self._store.transaction() as tx:
            if await tx.sites.get(site_id) is None:
                raise SiteNotFoundError(f"no site {site_id}")
            return await tx.previews.list_for_site(site_id, limit=limit, before=before)

    async def reconcile(self, site_id: UUID, preview_id: UUID, *, by: UUID) -> PreviewRecord:
        """Ask the host how an `unknown` preview ended, and settle it if the answer proves it.

        This only reads. A preview that is `ready`, `failed` or removed is
        returned as it is, without asking, and so is one whose deploy's id
        isn't known, since there is nothing to ask about.

        Args:
            site_id: The site.
            preview_id: The site's preview.
            by: The team member reconciling it.

        Returns:
            The preview as it stands now: still `unknown` when the host's
            answer proves nothing.

        Raises:
            SiteNotFoundError: There is no such site.
            PreviewNotFoundError: The site has no such preview.
            PreviewInProgressError: The preview has not ended yet.
            HostUnavailableError: The host couldn't be asked. Nothing changed.
        """
        async with self._store.transaction() as tx:
            site = await tx.sites.get(site_id)
            if site is None:
                raise SiteNotFoundError(f"no site {site_id}")
            record = await _preview(tx, site_id, preview_id)
            hosting = await tx.publishes.hosting(site.client_id, record.preview.target)
        if record.result is None:
            raise PreviewInProgressError(f"preview {preview_id} has not ended yet")
        deploy_id = record.deploy_id
        if (
            record.state != "unknown"
            or record.removed
            or hosting is None
            or deploy_id is None
            or record.preview.target != self._name
        ):
            return record
        try:
            deploy = await self._read(hosting.host_site_id, deploy_id)
        except PublishNotFoundError:
            return record
        # Whatever went wrong, nothing was learned. Its message may describe the host.
        except Exception as error:
            raise HostUnavailableError(type(error).__name__) from None
        state, _, address = judge_draft(
            deploy,
            host_site_id=hosting.host_site_id,
            live_address=hosting.address,
            deploy_id=deploy_id,
        )
        if state == "unknown":
            return record
        async with self._store.transaction() as tx:
            await locked(tx, site_id)
            now = await _preview(tx, site_id, preview_id)
            # Somebody else settled it, or took it down, while the host was being asked.
            if now.state != "unknown" or now.removed:
                return now
            await tx.previews.settle(
                NewPreviewSettlement(
                    preview_id=preview_id, outcome=state, address=address, settled_by=by
                )
            )
            return await _preview(tx, site_id, preview_id)

    async def _read(self, host_site_id: str, deploy_id: str) -> SiteDeploy:
        async with asyncio.timeout(self._read_seconds):
            return await self._target.get_deploy(host_site_id, deploy_id)

    # --- taking a link down -----------------------------------------------------------

    async def remove(self, site_id: UUID, preview_id: UUID, *, by: UUID) -> PreviewRecord:
        """Take a preview's link down: delete its draft, and prove that it is gone.

        The deploy is read first, and deleted only if it is this hosting site's
        own draft. It is asked for once; asking again is a new request by a
        person, which reads first too. It runs at once, never behind builds, so
        a link sent by mistake can be withdrawn while others are being made.

        Args:
            site_id: The site.
            preview_id: The site's preview.
            by: The team member asking for it.

        Returns:
            The preview as it stands now, with how the removal ended. One
            already removed is returned as it is, without asking the host.

        Raises:
            SiteNotFoundError: There is no such site.
            PreviewNotFoundError: The site has no such preview.
            PreviewInProgressError: The preview has not ended yet.
            RemovalInProgressError: It is already being taken down.
            CannotRemovePreviewError: It failed, or its deploy isn't known.
        """
        async with self._store.transaction() as tx:
            site, client = await locked(tx, site_id)
            record = await _preview(tx, site_id, preview_id)
            if record.result is None:
                raise PreviewInProgressError(f"preview {preview_id} has not ended yet")
            if record.removed:
                return record
            if record.removal is not None and record.removal.state == "pending":
                raise RemovalInProgressError(f"preview {preview_id} is being taken down")
            target = record.preview.target
            hosting = await tx.publishes.hosting(site.client_id, target)
            deploy_id = record.deploy_id
            if (
                record.state == "failed"
                or deploy_id is None
                or hosting is None
                or target != self._name
            ):
                raise CannotRemovePreviewError(f"preview {preview_id} has nothing to take down")
            published = await tx.previews.was_published(target, deploy_id)
            removal = await tx.previews.add_removal(
                NewPreviewRemoval(preview_id=preview_id, requested_by=by)
            )
            await tx.activity.record(
                site_version_preview_removal_started(
                    actor_id=by,
                    client_id=client.id,
                    site_id=site_id,
                    version_id=record.preview.version_id,
                    preview_id=preview_id,
                )
            )

        state: RemovalResultState
        reason: RemovalReason | None
        if published:
            state, reason = "failed", "not_removable"
        else:
            try:
                state, reason = await self._take_down(
                    hosting, deploy_id, seen=record.state == "ready"
                )
            # A bug. The host may have been asked.
            except Exception:
                state, reason = "unknown", "internal"
        result = NewPreviewRemovalResult(removal_id=removal.id, state=state, reason=reason)

        async def write(tx: Transaction) -> PreviewRecord:
            now = await _preview(tx, site_id, preview_id)
            # An earlier try may have committed before its answer was lost.
            if now.removal is not None and now.removal.result is None:
                await tx.previews.finish_removal(result)
            return await _preview(tx, site_id, preview_id)

        return await self._hosting.written(write)

    async def _take_down(
        self, hosting: HostingRecord, deploy_id: str, *, seen: bool
    ) -> tuple[RemovalResultState, RemovalReason | None]:
        """Read the deploy, delete it if it is a draft of ours, and read it again.

        Only the host saying that it has no such deploy proves it is gone. A
        delete that succeeded does not, and one that failed may have worked.

        Args:
            hosting: The client's hosting site.
            deploy_id: The preview's deploy.
            seen: Whether the host ever said that the deploy is ready. One it
                never showed may still appear, so its absence proves nothing.
        """
        host_site_id = hosting.host_site_id
        try:
            deploy = await self._read(host_site_id, deploy_id)
        except PublishNotFoundError:
            return ("removed", None) if seen else ("unknown", "not_seen")
        except Exception:
            return "unknown", "host_unavailable"
        ours = deploy.site_id == host_site_id and deploy.deploy_id == deploy_id
        if not ours or deploy.draft is not True or deploy.live:
            return "failed", "not_removable"

        answered = False
        try:
            async with asyncio.timeout(self._delete_seconds):
                await self._target.delete_draft_deploy(host_site_id, deploy_id)
            answered = True
        except PublishTargetError as error:
            # "Not found" is not a refusal: it may be gone already.
            gone = isinstance(error, PublishNotFoundError)
            if error.nothing_changed is True and not gone:
                return "failed", "nothing_changed"
        except Exception:
            # A time-out, or a bug in the target. Whether it worked is read next.
            answered = False

        try:
            await self._read(host_site_id, deploy_id)
        except PublishNotFoundError:
            return "removed", None
        except Exception:
            return "unknown", "not_confirmed" if answered else "unclear"
        return "unknown", "still_there"


async def _preview(tx: Transaction, site_id: UUID, preview_id: UUID) -> PreviewRecord:
    record = await tx.previews.get(site_id, preview_id)
    if record is None:
        raise PreviewNotFoundError(f"site {site_id} has no preview {preview_id}")
    return record


def _result(preview: Preview, hosting: HostingRecord, deploy: SiteDeploy) -> NewPreviewResult:
    """Turn the host's answer into the preview's result."""
    state, reason, address = judge_draft(
        deploy, host_site_id=hosting.host_site_id, live_address=hosting.address, deploy_id=None
    )
    # A deploy of another hosting site is not this preview's: don't record its id.
    made = host_id(deploy.deploy_id) if deploy.site_id == hosting.host_site_id else None
    return NewPreviewResult(
        preview_id=preview.id, state=state, reason=reason, deploy_id=made, address=address
    )
