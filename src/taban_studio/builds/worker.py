"""The build worker: runs queued builds one after another, for as long as the app runs.

`create_app`'s lifespan starts it once, after `BuildService.recover`, and
cancels it at shutdown; a build cancelled then is recorded as interrupted by
the next start's `recover`. Its log lines carry ids, the outcome and sizes
only: a build's reasons and log may quote the site file, and stay in its
record.
"""

from __future__ import annotations

import asyncio
import time
from typing import TYPE_CHECKING

import structlog

if TYPE_CHECKING:
    from uuid import UUID

    from taban_services import BuildService

log = structlog.get_logger(__name__)


async def run_builds(builds: BuildService) -> None:
    """Build each queued build in turn, until cancelled.

    A build that fails because of a bug is logged with its error's type
    only, and recorded as failed (`internal`) with the error's message, so
    the queue goes on.

    Args:
        builds: The build service whose queue to work through.
    """
    while True:
        queued = await builds.next()
        build = queued.build
        context = {
            "build_id": build.id,
            "site_id": build.site_id,
            "version_id": build.version_id,
            "mode": build.mode,
        }
        began = time.monotonic()
        try:
            result = await builds.run(queued)
        except asyncio.CancelledError:
            raise
        # A bug in one build must not stop the queue.
        except Exception as error:
            log.error("build failed unexpectedly", error=type(error).__name__, **context)
            await _record_failure(builds, build.id, error)
            continue
        output = result.output
        log.info(
            "build finished",
            outcome=result.outcome,
            failure=result.failure,
            exit_code=result.exit_code,
            duration_ms=round((time.monotonic() - began) * 1000),
            file_count=None if output is None else output.file_count,
            output_bytes=None if output is None else output.bytes,
            **context,
        )
        await prune_outputs(builds)


async def prune_outputs(builds: BuildService) -> None:
    """Delete the outputs no longer kept, logging how many; a failure is logged, not raised."""
    try:
        removed = await builds.prune()
    # Pruning is housekeeping: the next build tries again.
    except Exception as error:
        log.warning("build outputs could not be pruned", error=type(error).__name__)
        return
    if removed:
        log.info("build outputs removed", count=removed)


async def _record_failure(builds: BuildService, build_id: UUID, error: Exception) -> None:
    try:
        await builds.fail(build_id, error)
    # Logged; recover() records it as interrupted at the next start.
    except Exception as failure:
        log.error(
            "build failure could not be recorded",
            build_id=build_id,
            error=type(failure).__name__,
        )
