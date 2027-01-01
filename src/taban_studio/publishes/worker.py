"""The publish worker: runs queued publishes and rollbacks one after another.

`create_app`'s lifespan starts it once, after `PublishService.recover`, and
cancels it at shutdown; a publish cut short then is recorded as interrupted,
and so unknown, by the next start. Its log lines carry ids, states, reason
codes and error types only: never an address, or anything a host said.
"""

from __future__ import annotations

import time
from typing import TYPE_CHECKING

import structlog

from taban_services import PublishNotRecordedError

if TYPE_CHECKING:
    from taban_services import PublishService

log = structlog.get_logger(__name__)


async def run_publishes(publishes: PublishService) -> None:
    """Run each queued publish in turn, until cancelled.

    A publish whose result can't be recorded is logged and left `pending`,
    never run again, so the queue goes on for other clients.

    Args:
        publishes: The publish service whose queue to work through.
    """
    while True:
        queued = await publishes.next()
        publish = queued.publish
        context = {
            "publish_id": publish.id,
            "site_id": publish.site_id,
            "version_id": publish.version_id,
            "rollback": publish.restores_id is not None,
        }
        began = time.monotonic()
        try:
            went = await publishes.run(queued)
        except PublishNotRecordedError as error:
            log.error("publish result could not be recorded", deploy_id=error.deploy_id, **context)
            continue
        # A bug in one publish must not stop the queue. The type only: the
        # message may say what the host did.
        except Exception as error:
            log.error("publish failed unexpectedly", error=type(error).__name__, **context)
            continue
        log.info(
            "publish finished",
            state=went.result.state,
            reason=went.result.reason,
            error=went.error,
            duration_ms=round((time.monotonic() - began) * 1000),
            **context,
        )
