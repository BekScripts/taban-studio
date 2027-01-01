"""The static site builder (`web/apps/builder`), run as a program of its own.

`NodeSiteBuilder` starts `node src/cli.ts` in a fresh, small environment, gives
it a time limit and a heap limit, and gathers what it printed and the JSON
report it wrote. Every way a run can end comes back as a `BuilderResult`: the
build service records it, so nothing here raises for a build that failed.

What the builder prints can quote the site file (a placeholder's note, a media
id). It goes into the result's log, which is stored for the team, and never
into this process's logs.
"""

from __future__ import annotations

import asyncio
import codecs
import contextlib
import json
import os
import signal
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Final, Literal

from pydantic import BaseModel, ConfigDict, ValidationError

from taban_domain import (
    LOG_LIMIT,
    MESSAGE_LIMIT,
    REASON_LIMIT,
    BuilderResult,
    BuildReason,
    StandIn,
)

if TYPE_CHECKING:
    from collections.abc import Sequence
    from pathlib import Path

    from taban_domain import BuilderRun, BuilderStatus

WORK: Final = "<work>"
"""What the work folder's path is replaced with in the log and the reasons."""

_CHUNK: Final = 8192
_CUT: Final = "\n[… {count} characters cut …]\n"


class _Reason(BaseModel):
    model_config = ConfigDict(extra="ignore")

    code: str
    message: str
    location: str | None = None
    media: str | None = None


class _StandIn(BaseModel):
    model_config = ConfigDict(extra="ignore")

    media: str
    storage_key: str


class _Report(BaseModel):
    """The builder's `--report` file, as `web/apps/builder/src/report.ts` writes it."""

    model_config = ConfigDict(extra="ignore")

    outcome: Literal["built", "refused", "invalid", "error"]
    reasons: list[_Reason]
    stand_ins: list[_StandIn]


class _Log:
    """What the builder printed, one line at a time, kept to `LOG_LIMIT` characters.

    Each line is marked `out` or `err`. Once the log is full, the first half
    is kept as it is and the second half keeps the newest lines; the middle
    is replaced by a note of how much was cut.
    """

    def __init__(self, hide: Sequence[str], limit: int = LOG_LIMIT) -> None:
        self._hide = sorted({path for path in hide if path}, key=len, reverse=True)
        cut = len(_CUT.format(count=10**12))
        self._head_limit = (limit - cut) // 2
        self._tail_limit = limit - cut - self._head_limit
        self._head: list[str] = []
        self._head_size = 0
        self._tail = ""
        self._cut = 0

    def hide(self, text: str) -> str:
        """Replace the work folder's path, however it is written, with `<work>`."""
        for path in self._hide:
            text = text.replace(path, WORK)
        return text

    def add(self, stream: str, line: str) -> None:
        """Add one line the builder printed on `stream` (`out` or `err`)."""
        entry = f"{stream} {self.hide(line)}\n"
        if not self._tail and self._head_size + len(entry) <= self._head_limit:
            self._head.append(entry)
            self._head_size += len(entry)
            return
        self._tail += entry
        if len(self._tail) > 2 * self._tail_limit:
            self._trim()

    def _trim(self) -> None:
        excess = len(self._tail) - self._tail_limit
        if excess > 0:
            self._cut += excess
            self._tail = self._tail[excess:]

    def text(self) -> str:
        """The log, at most `LOG_LIMIT` characters."""
        self._trim()
        head = "".join(self._head)
        if not self._cut:
            return head + self._tail
        return head + _CUT.format(count=self._cut) + self._tail


async def _read(stream: asyncio.StreamReader | None, name: str, log: _Log) -> None:
    """Read a stream to its end, adding each line to the log."""
    if stream is None:
        return
    decoder = codecs.getincrementaldecoder("utf-8")(errors="replace")
    pending = ""
    while chunk := await stream.read(_CHUNK):
        pending += decoder.decode(chunk)
        *lines, pending = pending.split("\n")
        for line in lines:
            log.add(name, line)
    pending += decoder.decode(b"", final=True)
    if pending:
        log.add(name, pending)


def _signal_group(process: asyncio.subprocess.Process, sig: signal.Signals) -> None:
    """Send a signal to the builder and everything it started (its process group)."""
    with contextlib.suppress(ProcessLookupError, PermissionError):
        os.killpg(process.pid, sig)


class NodeSiteBuilder:
    """Runs the static site builder with Node, one run at a time per call.

    It does not stop two runs at once: the build service queues them.

    Args:
        builder_dir: The builder's folder, `web/apps/builder`, so that
            `@taban/sections/jsx-loader` resolves.
        node: The Node executable.
        search_path: The folders the builder may find programs in: Node's,
            and `uv`'s for its Python validation step. Nothing else from this
            process's environment reaches the builder.
        home: The home folder `uv` keeps its cache under.
        timeout_seconds: How long a run may take before it is stopped.
        heap_mb: The largest JavaScript heap Node may use, in megabytes.
        kill_grace_seconds: How long a stopped run has between SIGTERM and SIGKILL,
            and how long to wait for its output to end after SIGKILL.
        program: The command to run in place of Node and the builder, with
            the builder's options added after it. For tests.
    """

    def __init__(
        self,
        *,
        builder_dir: Path,
        node: Path,
        search_path: Sequence[Path],
        home: Path,
        timeout_seconds: float = 300,
        heap_mb: int = 1024,
        kill_grace_seconds: float = 5,
        program: Sequence[str] | None = None,
    ) -> None:
        self._builder_dir = builder_dir
        self._program = (
            list(program)
            if program is not None
            else [
                str(node),
                f"--max-old-space-size={heap_mb}",
                "--import",
                "@taban/sections/jsx-loader",
                "src/cli.ts",
            ]
        )
        self._environment = {
            "PATH": os.pathsep.join(str(folder) for folder in search_path),
            "HOME": str(home),
            "LANG": "C.UTF-8",
            "TZ": "UTC",
            "NO_COLOR": "1",
            # Threads for libvips (sharp's image work) and Node's own pool:
            # fewer threads, less memory at once.
            "VIPS_CONCURRENCY": "2",
            "UV_THREADPOOL_SIZE": "2",
        }
        self._timeout = timeout_seconds
        self._grace = kill_grace_seconds

    def command(self, run: BuilderRun) -> list[str]:
        """The whole command for a run: Node, its limits, the builder, and its options."""
        return [*self._program, *self.arguments(run)]

    def arguments(self, run: BuilderRun) -> list[str]:
        """The builder's options for a run."""
        arguments = [
            *("--site", str(run.site_file)),
            *("--media", str(run.media_dir)),
            *("--out", str(run.out_dir)),
            *("--year", str(run.year)),
            *("--report", str(run.report_file)),
        ]
        if run.base_url is not None:
            arguments += ["--base-url", run.base_url]
        if run.mode == "preview":
            arguments.append("--preview")
        if run.stand_ins:
            arguments.append("--stand-ins")
        if run.preview_link:
            arguments.append("--preview-link")
        return arguments

    async def build(self, run: BuilderRun) -> BuilderResult:
        """Run the builder once, and say how it ended.

        A run that passes the time limit is sent SIGTERM, then SIGKILL, as a
        whole process group. A run whose caller is cancelled is sent SIGKILL
        before the cancellation goes on. The Python step has a group of its
        own, which kills itself when the builder ends. Everything the builder
        starts holds its stderr, so this waits for the output to end: then
        they have all stopped. It waits at most the grace period after each
        signal, in case something left the group or can't be killed.

        Args:
            run: What to build, and where.

        Returns:
            How the run ended, never raising for a failed build.
        """
        log = _Log(hide=[str(run.work_dir), os.path.realpath(run.work_dir)])
        started_at = datetime.now(UTC)
        try:
            process = await asyncio.create_subprocess_exec(
                *self.command(run),
                cwd=self._builder_dir,
                env=self._environment,
                stdin=asyncio.subprocess.DEVNULL,
                stdout=asyncio.subprocess.PIPE,
                stderr=asyncio.subprocess.PIPE,
                start_new_session=True,
            )
        except OSError as error:
            log.add("err", f"The builder could not be started: {error.strerror}.")
            return self._result("crashed", log, None, started_at)

        readers = asyncio.gather(
            _read(process.stdout, "out", log), _read(process.stderr, "err", log)
        )
        try:
            async with asyncio.timeout(self._timeout):
                await process.wait()
                await asyncio.shield(readers)
        except TimeoutError:
            await self._stop(process, readers, signal.SIGTERM, signal.SIGKILL)
            log.add("err", f"Stopped: the build ran past its {self._timeout:g}-second limit.")
            return self._result("timed_out", log, None, started_at)
        except asyncio.CancelledError:
            await self._stop(process, readers, signal.SIGKILL)
            raise
        # A negative return code is the signal that ended it: there is no exit code.
        exit_code = process.returncode
        if exit_code is not None and exit_code < 0:
            exit_code = None
        return self._finish(run, log, exit_code, started_at)

    async def _stop(
        self,
        process: asyncio.subprocess.Process,
        readers: asyncio.Future[tuple[None, None]],
        *signals: signal.Signals,
    ) -> None:
        """Send each signal to the builder's group, and wait for its output to end.

        However this ends, a second cancel included, nothing is left reading.
        """
        try:
            for sig in signals:
                _signal_group(process, sig)
                await self._output_ended(process, readers)
        except asyncio.CancelledError:
            # Cancelled while a late build is being stopped. That is the first
            # cancel, so it still stops everything before it goes on.
            if signal.SIGTERM in signals:
                _signal_group(process, signal.SIGKILL)
                await self._output_ended(process, readers)
            raise
        finally:
            readers.cancel()
            await asyncio.gather(readers, return_exceptions=True)

    async def _output_ended(
        self, process: asyncio.subprocess.Process, readers: asyncio.Future[tuple[None, None]]
    ) -> None:
        """Wait until the builder has ended and its output too, for at most the grace period."""
        with contextlib.suppress(TimeoutError):
            async with asyncio.timeout(self._grace):
                await process.wait()
                await asyncio.shield(readers)

    def _finish(
        self, run: BuilderRun, log: _Log, exit_code: int | None, started_at: datetime
    ) -> BuilderResult:
        """Read the report of a run that ended by itself."""
        try:
            report = _Report.model_validate(json.loads(run.report_file.read_text("utf-8")))
        except (OSError, ValueError, ValidationError):
            log.add("err", "The builder left no readable report.")
            return self._result("crashed", log, exit_code, started_at)

        status: BuilderStatus
        match report.outcome:
            case "built" if exit_code == 0 and run.out_dir.is_dir():
                status = "built"
            case "refused" if exit_code != 0:
                status = "refused"
            case "invalid" if exit_code != 0:
                status = "invalid"
            case _:
                status = "crashed"
        reasons = tuple(self._reason(reason, log) for reason in report.reasons[:REASON_LIMIT])
        stand_ins = tuple(
            StandIn(media=item.media, storage_key=item.storage_key) for item in report.stand_ins
        )
        return self._result(status, log, exit_code, started_at, reasons, stand_ins)

    @staticmethod
    def _reason(reason: _Reason, log: _Log) -> BuildReason:
        """A reason from the report, with paths hidden and lengths kept within the record's."""
        try:
            return BuildReason(
                code=reason.code,
                message=log.hide(reason.message)[:MESSAGE_LIMIT],
                location=None if reason.location is None else reason.location[:500],
                media=None if reason.media is None else reason.media[:200],
            )
        except ValidationError:
            return BuildReason(code="build", message=log.hide(reason.message)[:MESSAGE_LIMIT])

    @staticmethod
    def _result(
        status: BuilderStatus,
        log: _Log,
        exit_code: int | None,
        started_at: datetime,
        reasons: tuple[BuildReason, ...] = (),
        stand_ins: tuple[StandIn, ...] = (),
    ) -> BuilderResult:
        return BuilderResult(
            status=status,
            reasons=reasons,
            stand_ins=stand_ins,
            exit_code=exit_code,
            log=log.text(),
            started_at=started_at,
        )
