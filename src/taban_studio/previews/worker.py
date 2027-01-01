"""The preview worker: builds and deploys queued previews one after another.

`create_app`'s lifespan starts it once, after `PreviewService.recover`, and
cancels it at shutdown; a preview cut short then is recorded by the next start.
Its log lines carry our own ids, states, reason codes and error types only:
never an address, a deploy's id (on some hosts, the secret part of the address),
a hosting site's name, or anything a host said.
"""

from __future__ import annotations

import time
from typing import TYPE_CHECKING

import structlog

from taban_services import PreviewNotRecordedError
from taban_studio.builds.worker import prune_outputs

if TYPE_CHECKING:
    from taban_services import BuildService, PreviewService

log = structlog.get_logger(__name__)


async def run_previews(previews: PreviewService, builds: BuildService) -> None:
    """Run each queued preview in turn, until cancelled.

    A preview whose result can't be recorded is logged and left `pending`,
    never run again, so the queue goes on for other clients.

    Args:
        previews: The preview service whose queue to work through.
        builds: The build service, whose old outputs are removed after each.
    """
    while True:
        queued = await previews.next()
        preview = queued.preview
        context = {
            "preview_id": preview.id,
            "build_id": preview.build_id,
            "site_id": preview.site_id,
            "version_id": preview.version_id,
        }
        began = time.monotonic()
        try:
            went = await previews.run(queued)
        except PreviewNotRecordedError:
            log.error("preview result could not be recorded", **context)
            continue
        # A bug in one preview must not stop the queue. The type only: the
        # message may say what the host did.
        except Exception as error:
            log.error("preview failed unexpectedly", error=type(error).__name__, **context)
            continue
        result = went.result
        # The one unclear answer that could mean a draft isn't a draft.
        write = log.error if result.reason == "wrong_answer" else log.info
        write(
            "preview finished",
            state=result.state,
            reason=result.reason,
            error=went.error,
            duration_ms=round((time.monotonic() - began) * 1000),
            **context,
        )
        await prune_outputs(builds)
