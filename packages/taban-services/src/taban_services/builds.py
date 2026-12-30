"""Builds: a saved site version made into a static site, recorded, one at a time.

A team member starts a build of one version, in publish or preview mode. The
request is recorded with its activity entry and queued; the app's worker
takes builds from the queue one after another and runs each through `run`,
which holds the machine-wide build lock while it works. Every way a build can
end becomes its result record: nothing a build does raises out of `run`
except a bug, which the worker records with `fail`.

Python stays the authority on the site file: the version is read through
`read_version` (so `parse_site_file`) before it is queued, and a publish
build with a placeholder is refused here, with every placeholder listed,
before the builder is ever started.

The queue lives in this process. Builds still queued or running when the
process stops are recorded as interrupted by `recover` when it starts again,
which assumes one API process per database (ADR 0027).
"""

from __future__ import annotations

import asyncio
import json
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import TYPE_CHECKING

from taban_domain import (
    KEEP_LATEST_OUTPUTS,
    KEEP_OUTPUTS_DAYS,
    MESSAGE_LIMIT,
    REASON_LIMIT,
    BuilderRun,
    BuildNotFoundError,
    BuildReason,
    BuildRecord,
    NewBuild,
    NewBuildResult,
    OutputExistsError,
    SiteNotFoundError,
    SiteVersionNotFoundError,
    VideoAsset,
    base_url_problem,
    find_placeholders,
    outputs_to_remove,
    site_version_build_started,
)
from taban_services.sites import read_version

if TYPE_CHECKING:
    from collections.abc import Awaitable, Callable
    from pathlib import Path
    from uuid import UUID

    from taban_domain import (
        Build,
        BuilderResult,
        BuildFailure,
        BuildLock,
        BuildMode,
        BuildOutputs,
        BuildStatus,
        MediaFiles,
        SiteBuilder,
        SiteFile,
        Store,
    )

QUEUE_LIMIT = 20
"""The most builds that may wait their turn at once."""


class BuildsBusyError(Exception):
    """The build queue is full. Retrying later may help."""


class BaseUrlError(ValueError):
    """A build's address does not fit its mode. The message says which rule, never the address."""


@dataclass(frozen=True)
class BuildView:
    """A build as the team sees it.

    Attributes:
        record: The build and its result, once it has one.
        status: Queued, running, or how it ended.
        output_kept: Whether its output folder is still kept.
    """

    record: BuildRecord
    status: BuildStatus
    output_kept: bool


@dataclass(frozen=True)
class QueuedBuild:
    """A build waiting its turn, with the site file it builds, already read.

    Attributes:
        build: The build as recorded.
        site_file: The version's site file, read by `parse_site_file`.
    """

    build: Build
    site_file: SiteFile


def _now() -> datetime:
    return datetime.now(UTC)


class BuildService:
    """Starts builds, runs them one at a time, and records how each ended.

    Args:
        store: Where builds are recorded.
        builder: Runs the static site builder.
        media: Where the files the site files' storage keys name are.
        outputs: Where builds work and their outputs are kept.
        lock: Lets one build at a time run on this machine.
        queue_limit: The most builds that may wait at once.
        clock: The current time; the build's copyright year comes from it.
        published: The builds whose output is published, which are never
            pruned. Nothing is published until publishing exists (#48).
    """

    def __init__(
        self,
        store: Store,
        *,
        builder: SiteBuilder,
        media: MediaFiles,
        outputs: BuildOutputs,
        lock: BuildLock,
        queue_limit: int = QUEUE_LIMIT,
        clock: Callable[[], datetime] = _now,
        published: Callable[[], Awaitable[frozenset[UUID]]] | None = None,
    ) -> None:
        self._store = store
        self._builder = builder
        self._media = media
        self._outputs = outputs
        self._lock = lock
        self._limit = queue_limit
        self._clock = clock
        self._published = published
        self._queue: asyncio.Queue[QueuedBuild] = asyncio.Queue()
        self._waiting = 0
        self._running: UUID | None = None

    async def start(
        self,
        site_id: UUID,
        version_id: UUID,
        *,
        mode: BuildMode,
        base_url: str | None,
        by: UUID,
    ) -> BuildView:
        """Record a build of a site's version and queue it.

        The version is read (and so checked by `parse_site_file`) first; the
        build, and its activity entry, are recorded in one transaction.

        Args:
            site_id: The site.
            version_id: The site's version to build.
            mode: Publish or preview.
            base_url: The site's address: https, needed to publish; optional
                in a preview.
            by: The team member starting it.

        Returns:
            The build, queued.

        Raises:
            BaseUrlError: The address does not fit the mode.
            BuildsBusyError: The queue is full. Nothing is recorded.
            SiteNotFoundError: There is no such site.
            SiteVersionNotFoundError: The site has no such version.
            UnreadableSiteVersionError: The stored version can't be read.
        """
        problem = base_url_problem(mode, base_url)
        if problem is not None:
            raise BaseUrlError(problem)
        if self._waiting >= self._limit:
            raise BuildsBusyError("the build queue is full")
        # Counted before the first await, so two starts can't both take the last place.
        self._waiting += 1
        try:
            async with self._store.transaction() as tx:
                site = await tx.sites.get(site_id)
                if site is None:
                    raise SiteNotFoundError(f"no site {site_id}")
                stored = await tx.versions.get(site_id, version_id)
                if stored is None:
                    raise SiteVersionNotFoundError(f"site {site_id} has no version {version_id}")
                version = read_version(stored)
                build = await tx.builds.add(
                    NewBuild(
                        site_id=site_id,
                        version_id=version_id,
                        mode=mode,
                        base_url=base_url,
                        year=self._clock().year,
                        requested_by=by,
                    )
                )
                await tx.activity.record(
                    site_version_build_started(
                        actor_id=by,
                        client_id=site.client_id,
                        site_id=site_id,
                        version_id=version_id,
                        build_id=build.id,
                    )
                )
        except BaseException:
            self._waiting -= 1
            raise
        self._queue.put_nowait(QueuedBuild(build=build, site_file=version.site_file))
        return BuildView(BuildRecord(build=build, result=None), "queued", output_kept=False)

    async def get(self, build_id: UUID) -> BuildView:
        """Read a build, where it is, and whether its output is kept.

        Raises:
            BuildNotFoundError: There is no such build.
        """
        async with self._store.transaction() as tx:
            record = await tx.builds.get(build_id)
        if record is None:
            raise BuildNotFoundError(f"no build {build_id}")
        result = record.result
        status: BuildStatus
        if result is not None:
            status = result.outcome
        elif self._running == build_id:
            status = "running"
        else:
            status = "queued"
        kept = (
            result is not None
            and result.outcome == "succeeded"
            and await self._outputs.path(build_id) is not None
        )
        return BuildView(record, status, output_kept=kept)

    async def next(self) -> QueuedBuild:
        """Wait for the next queued build and take it off the queue."""
        queued = await self._queue.get()
        self._waiting -= 1
        return queued

    async def run(self, queued: QueuedBuild) -> NewBuildResult:
        """Build a queued build, holding the machine-wide lock, and record how it ended.

        Args:
            queued: The build, as `next` gave it.

        Returns:
            The result recorded.

        Raises:
            Exception: Only a bug, or the database failing as the result is
                recorded. The build is left unfinished; record it with `fail`.
        """
        build = queued.build
        async with self._lock.hold():
            self._running = build.id
            try:
                async with self._outputs.workspace(build.id) as work:
                    result = await self._build(work, queued)
                async with self._store.transaction() as tx:
                    await tx.builds.finish(result)
            finally:
                self._running = None
        return result

    async def fail(self, build_id: UUID, error: BaseException | None = None) -> None:
        """Record that a build failed because the build service did: a bug.

        Args:
            build_id: The build.
            error: What was raised. Its type and message go into the record,
                which only the team reads, and never into a log.

        Raises:
            BuildAlreadyFinishedError: The build had already ended.
        """
        message = "The build service failed unexpectedly. Start it again."
        if error is not None:
            message += f" ({type(error).__name__}: {error})"
        reason = BuildReason(code="internal", message=message[:MESSAGE_LIMIT])
        async with self._store.transaction() as tx:
            await tx.builds.finish(
                NewBuildResult(
                    build_id=build_id, outcome="failed", failure="internal", reasons=(reason,)
                )
            )

    async def recover(self) -> int:
        """Record every unfinished build as interrupted, and clear the work folders.

        Run at start-up, before any build. A build is unfinished then only if
        the process stopped while it waited or ran, since the queue is this
        process's own.

        Returns:
            How many builds were recorded as interrupted.
        """
        reason = BuildReason(
            code="interrupted",
            message="The API stopped before this build ended. Start it again.",
        )
        async with self._store.transaction() as tx:
            unfinished = await tx.builds.unfinished()
            for build in unfinished:
                await tx.builds.finish(
                    NewBuildResult(
                        build_id=build.id,
                        outcome="failed",
                        failure="interrupted",
                        reasons=(reason,),
                    )
                )
        await self._outputs.clear_workspaces()
        return len(unfinished)

    async def prune(self) -> int:
        """Delete the outputs no longer kept: see `outputs_to_remove`.

        Returns:
            How many outputs were deleted.
        """
        kept = await self._outputs.kept()
        if not kept:
            return 0
        since = self._clock() - timedelta(days=KEEP_OUTPUTS_DAYS)
        async with self._store.transaction() as tx:
            latest = await tx.builds.latest_succeeded(per_site_and_mode=KEEP_LATEST_OUTPUTS)
            recent = await tx.builds.succeeded_since(since)
        published = await self._published() if self._published is not None else frozenset()
        remove = outputs_to_remove(kept, latest=latest, recent=recent, published=published)
        for build_id in remove:
            await self._outputs.remove(build_id)
        return len(remove)

    async def _build(self, work: Path, queued: QueuedBuild) -> NewBuildResult:
        """Build in the work folder, and say how it ended; never raises for a failed build."""
        build, site_file = queued.build, queued.site_file
        if build.mode == "publish":
            placeholders = find_placeholders(site_file)
            if placeholders:
                return NewBuildResult(
                    build_id=build.id,
                    outcome="refused",
                    reasons=tuple(
                        BuildReason(
                            code="placeholder",
                            location=found.path,
                            message=(
                                f"Cannot publish: {found.path} is a placeholder ({found.note})."
                            ),
                        )
                        for found in placeholders[:REASON_LIMIT]
                    ),
                )

        run = BuilderRun(
            work_dir=work,
            mode=build.mode,
            base_url=build.base_url,
            year=build.year,
            stand_ins=build.mode == "preview",
        )
        text = json.dumps(site_file.model_dump(mode="json"))
        await asyncio.to_thread(run.site_file.write_text, text, "utf-8")
        await asyncio.to_thread(run.media_dir.mkdir)
        owners = _media_keys(site_file)
        copied = await self._media.copy_into(owners, run.media_dir)
        if copied.refused:
            return NewBuildResult(
                build_id=build.id,
                outcome="failed",
                failure="builder_error",
                reasons=tuple(
                    BuildReason(
                        code="media.unsafe_key",
                        media=owners[key],
                        message=(
                            f'Media "{owners[key]}": its storage key does not name a file '
                            "inside the media storage."
                        ),
                    )
                    for key in sorted(copied.refused)[:REASON_LIMIT]
                ),
            )

        ran = await self._builder.build(run)
        return await self._result(build, run, ran)

    async def _result(self, build: Build, run: BuilderRun, ran: BuilderResult) -> NewBuildResult:
        """Turn how the builder ended into the build's result, keeping the output if it built."""
        common: dict[str, object] = {
            "build_id": build.id,
            "log": ran.log,
            "exit_code": ran.exit_code,
            "started_at": ran.started_at,
        }
        failure: BuildFailure
        match ran.status:
            case "built":
                stand_ins = tuple(
                    BuildReason(
                        code="media.stand_in",
                        media=item.media,
                        message=(
                            f'Media "{item.media}": no file at "{item.storage_key}"; '
                            "a stand-in was drawn."
                        ),
                    )
                    for item in ran.stand_ins[:REASON_LIMIT]
                )
                try:
                    output = await self._outputs.keep(build.id, run.out_dir)
                except (OSError, OutputExistsError):
                    reason = BuildReason(
                        code="output",
                        message="The build finished, but its output could not be kept.",
                    )
                    return NewBuildResult.model_validate(
                        common
                        | {"outcome": "failed", "failure": "output_error", "reasons": (reason,)}
                    )
                return NewBuildResult.model_validate(
                    common | {"outcome": "succeeded", "reasons": stand_ins, "output": output}
                )
            case "refused":
                return NewBuildResult.model_validate(
                    common | {"outcome": "refused", "reasons": ran.reasons}
                )
            case "invalid":
                failure = "builder_error"
            case "crashed":
                failure = "builder_crashed"
            case "timed_out":
                failure = "timed_out"
        return NewBuildResult.model_validate(
            common | {"outcome": "failed", "failure": failure, "reasons": ran.reasons}
        )


def _media_keys(site_file: SiteFile) -> dict[str, str]:
    """Every storage key the site file names (files and captions), with its media id."""
    keys: dict[str, str] = {}
    for asset in site_file.media:
        keys[asset.storage_key] = asset.id
        if isinstance(asset, VideoAsset) and asset.captions is not None:
            keys[asset.captions.storage_key] = asset.id
    return keys
