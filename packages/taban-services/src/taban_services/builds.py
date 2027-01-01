"""Builds: a saved site version made into a static site, recorded, one at a time.

A team member starts a build of one version, in publish or preview mode. The
request is recorded with its activity entry and queued; the app's worker
takes builds from the queue one after another and runs each through `run`,
which holds the machine-wide build lock while it works. Every way a build can
end becomes its result record: nothing a build does raises out of `run`
except a bug, which the worker records with `fail`.

Python stays the authority on the site file: the version is read through
`read_version` (so `parse_site_file`) before it is queued. When its turn
comes, the site file is checked against the client's current intake with
`publish_problems`, and a publish build with any problem is refused here,
with every problem listed, before the builder is ever started; the builder
then refuses one whose output has a broken link. A preview is never refused
by these checks: it lists the same problems as notes, each code prefixed
`check.`. The notes quote the site file and the intake, so they are stored
with the result and never logged.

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
    LOG_LIMIT,
    MESSAGE_LIMIT,
    REASON_LIMIT,
    BuilderRun,
    BuildNotFoundError,
    BuildReason,
    BuildRecord,
    ClientNotFoundError,
    MissingIntake,
    NewBuild,
    NewBuildResult,
    OutputExistsError,
    SiteNotFoundError,
    SiteVersionNotFoundError,
    UnreadableIntakeVersionError,
    VideoAsset,
    base_url_problem,
    hide_placeholder_notes,
    outputs_to_remove,
    publish_problems,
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
        Intake,
        MediaFiles,
        Site,
        SiteBuilder,
        SiteFile,
        Store,
        Transaction,
    )
    from taban_services.intake import IntakeService

QUEUE_LIMIT = 20
"""The most builds that may wait their turn at once."""

CHECK_PREFIX = "check."
"""Put in front of a pre-publish problem's code when a preview lists it as a note."""

NO_INTAKE = (
    "Cannot publish: the client has no intake yet, so the site's contact details can't be "
    "checked. Fill in the client's intake first."
)
NO_CLIENT = (
    "Cannot publish: the site's client could not be found, so the site's contact details "
    "can't be checked against an intake."
)
UNREADABLE_INTAKE = (
    "Cannot publish: the client's current intake can't be read, so the site's contact "
    "details can't be checked against it. Save the intake again, or ask whoever looks after "
    "Taban Studio."
)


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
        client_id: The client whose site it is: its intake is the one checked.
        site_file: The version's site file, read by `parse_site_file`.
    """

    build: Build
    client_id: UUID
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
        intakes: Reads the client's current intake, which a site's contact
            details are checked against.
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
        intakes: IntakeService,
        queue_limit: int = QUEUE_LIMIT,
        clock: Callable[[], datetime] = _now,
        published: Callable[[], Awaitable[frozenset[UUID]]] | None = None,
    ) -> None:
        self._store = store
        self._builder = builder
        self._media = media
        self._outputs = outputs
        self._lock = lock
        self._intakes = intakes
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
                queued = await self.record(
                    tx, site, version_id, mode=mode, base_url=base_url, by=by
                )
                build = queued.build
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
        self._queue.put_nowait(queued)
        return BuildView(BuildRecord(build=build, result=None), "queued", output_kept=False)

    async def record(
        self,
        tx: Transaction,
        site: Site,
        version_id: UUID,
        *,
        mode: BuildMode,
        base_url: str | None,
        by: UUID,
        preview_link: bool = False,
    ) -> QueuedBuild:
        """Record a build in the caller's transaction, without queueing it.

        `start` queues what this returns. A preview link's build is never
        queued: the caller passes it to `run` itself, which still waits for
        the machine-wide build lock. The caller also writes the activity entry.

        Args:
            tx: The transaction to record it in.
            site: The site.
            version_id: The site's version to build.
            mode: Publish or preview.
            base_url: The site's address, which must fit the mode.
            by: The team member asking for it.
            preview_link: Whether it is for a preview link.

        Returns:
            The build as recorded, with the site file it builds.

        Raises:
            SiteVersionNotFoundError: The site has no such version.
            UnreadableSiteVersionError: The stored version can't be read.
        """
        stored = await tx.versions.get(site.id, version_id)
        if stored is None:
            raise SiteVersionNotFoundError(f"site {site.id} has no version {version_id}")
        version = read_version(stored)
        build = await tx.builds.add(
            NewBuild(
                site_id=site.id,
                version_id=version_id,
                mode=mode,
                base_url=base_url,
                year=self._clock().year,
                requested_by=by,
                preview_link=preview_link,
            )
        )
        return QueuedBuild(build=build, client_id=site.client_id, site_file=version.site_file)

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
        intake, checked = await self._intake(queued.client_id)
        problems = publish_problems(site_file, intake)
        log = "" if checked is None else f"checked against intake version {checked}\n"
        if build.mode == "publish" and problems:
            return NewBuildResult(
                build_id=build.id,
                outcome="refused",
                reasons=tuple(problems[:REASON_LIMIT]),
                log=log,
            )
        notes = tuple(_note(problem) for problem in problems) if build.mode == "preview" else ()

        run = BuilderRun(
            work_dir=work,
            mode=build.mode,
            base_url=build.base_url,
            year=build.year,
            stand_ins=build.mode == "preview",
            preview_link=build.preview_link,
        )
        # A client opens a preview link, and a placeholder's note is written for
        # the team. Hidden here, no note reaches the builder, its log or a page.
        # The notes above still quote them: only the team reads a build's record.
        built = hide_placeholder_notes(site_file) if build.preview_link else site_file
        text = json.dumps(built.model_dump(mode="json"))
        await asyncio.to_thread(run.site_file.write_text, text, "utf-8")
        await asyncio.to_thread(run.media_dir.mkdir)
        owners = _media_keys(site_file)
        copied = await self._media.copy_into(owners, run.media_dir)
        if copied.refused:
            return NewBuildResult(
                build_id=build.id,
                outcome="failed",
                failure="builder_error",
                log=log,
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
        return await self._result(build, run, ran, notes=notes, log=log)

    async def _intake(self, client_id: UUID) -> tuple[Intake | MissingIntake, UUID | None]:
        """The client's current intake and its version's id, or why there is none to check."""
        try:
            current = (await self._intakes.get_current(client_id)).current
        except ClientNotFoundError:
            return MissingIntake(NO_CLIENT), None
        except UnreadableIntakeVersionError:
            return MissingIntake(UNREADABLE_INTAKE), None
        if current is None:
            return MissingIntake(NO_INTAKE), None
        return current.intake, current.id

    async def _result(
        self,
        build: Build,
        run: BuilderRun,
        ran: BuilderResult,
        *,
        notes: tuple[BuildReason, ...],
        log: str,
    ) -> NewBuildResult:
        """Turn how the builder ended into the build's result, keeping the output if it built.

        A finished preview lists, in this order, the site file's pre-publish
        problems (`notes`), the builder's own (its broken links), each as a
        `check.` note, and the media it stood in for.
        """
        common: dict[str, object] = {
            "build_id": build.id,
            "log": _joined(log, ran.log),
            "exit_code": ran.exit_code,
            "started_at": ran.started_at,
        }
        failure: BuildFailure
        match ran.status:
            case "built":
                if build.mode == "preview":
                    notes += tuple(_note(reason) for reason in ran.reasons)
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
                    common
                    | {
                        "outcome": "succeeded",
                        "reasons": (notes + stand_ins)[:REASON_LIMIT],
                        "output": output,
                    }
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


def _note(problem: BuildReason) -> BuildReason:
    """A pre-publish problem as a preview's note: the same, with its code prefixed `check.`."""
    return problem.model_copy(update={"code": f"{CHECK_PREFIX}{problem.code}"})


def _joined(line: str, log: str) -> str:
    """The service's line before the builder's log, cutting the log's start to fit `LOG_LIMIT`."""
    over = len(line) + len(log) - LOG_LIMIT
    return line + (log[over:] if over > 0 else log)


def _media_keys(site_file: SiteFile) -> dict[str, str]:
    """Every storage key the site file names (files and captions), with its media id."""
    keys: dict[str, str] = {}
    for asset in site_file.media:
        keys[asset.storage_key] = asset.id
        if isinstance(asset, VideoAsset) and asset.captions is not None:
            keys[asset.captions.storage_key] = asset.id
    return keys
