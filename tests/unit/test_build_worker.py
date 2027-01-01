"""Pruning old build outputs, when the app shuts down or the pruning fails."""

from __future__ import annotations

import asyncio
from typing import TYPE_CHECKING, cast

import pytest
from structlog.testing import capture_logs

from taban_studio.builds.worker import prune_outputs

if TYPE_CHECKING:
    from taban_services import BuildService

pytestmark = pytest.mark.unit


class UnfinishedPrune:
    """A build service whose pruning starts, and never ends by itself."""

    def __init__(self) -> None:
        self.started = asyncio.Event()
        self._never = asyncio.Event()

    async def prune(self) -> int:
        self.started.set()
        await self._never.wait()
        return 0


class FailedPrune:
    """A build service that can't prune."""

    async def prune(self) -> int:
        raise OSError("/private/path: permission denied")


async def test_a_shutdown_while_pruning_is_passed_on_and_not_logged() -> None:
    builds = UnfinishedPrune()

    with capture_logs() as logs:
        pruning = asyncio.create_task(prune_outputs(cast("BuildService", builds)))
        # Only a limit: without it, a worker that never prunes would hang the test.
        async with asyncio.timeout(5):
            await builds.started.wait()
            pruning.cancel()
            with pytest.raises(asyncio.CancelledError):
                await pruning

    assert pruning.cancelled()
    assert logs == []


async def test_a_failed_prune_is_logged_by_its_type_and_not_raised() -> None:
    with capture_logs() as logs:
        await prune_outputs(cast("BuildService", FailedPrune()))

    assert logs == [
        {
            "event": "build outputs could not be pruned",
            "error": "OSError",
            "log_level": "warning",
        }
    ]
