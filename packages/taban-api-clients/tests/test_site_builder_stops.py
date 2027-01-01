"""Every way a build can be stopped ends everything the real builder started.

The builder is the real one, with a stand-in for `uv` that never ends. The
stand-ins hold a named pipe open while they live, and write a line when they
start. So a line says when to act, and the pipe's end says that they have all
ended: nothing here sleeps, or looks for a process.

A dying process closes its descriptors one by one, so the builder's output can
end just before the pipe does. That `build` waited is read from the output, and
that they all ended from the pipe, with a read that waits for it.
"""

from __future__ import annotations

import asyncio
import os
import shutil
import signal
import subprocess
import sys
from pathlib import Path
from typing import TYPE_CHECKING, BinaryIO

import pytest

from taban_api_clients import NodeSiteBuilder
from taban_domain import BuilderRun

if TYPE_CHECKING:
    from collections.abc import Callable, Iterator

pytestmark = pytest.mark.slow

ROOT = Path(__file__).resolve().parents[3]

# Leaves the group, says so, and keeps the builder's stderr until it is let go.
ESCAPE = """
import os
os.setsid()
os.write(5, b"escaped\\n")
os.read(7, 1)
"""


class StandIns:
    """A `uv` that starts a worker and waits for it, and the pipe that watches them."""

    def __init__(self, folder: Path) -> None:
        self.bin = folder / "bin"
        self.bin.mkdir()
        self._alive = folder / "alive"
        self._hold = folder / "hold"
        os.mkfifo(self._alive)
        os.mkfifo(self._hold)
        # While this is open, the stand-ins stay. Closing it ends any that is left.
        self._holding: int | None = os.open(self._hold, os.O_RDWR)
        self._reader: BinaryIO = os.fdopen(
            os.open(self._alive, os.O_RDONLY | os.O_NONBLOCK), "rb", buffering=0
        )
        # Until the first stand-in has opened it, a pipe with no writer reads as ended.
        self._writer: int | None = os.open(self._alive, os.O_WRONLY)
        os.set_blocking(self._reader.fileno(), True)
        self._script("uv", "worker &\nwait")
        self._script("worker", "exec /bin/cat <&7")

    def _script(self, name: str, body: str) -> None:
        path = self.bin / name
        path.write_text(
            f"#!/bin/sh\nexec 7< '{self._hold}' 5> '{self._alive}'\necho {name} >&5\n{body}\n"
        )
        path.chmod(0o755)

    def escape(self) -> None:
        """Have the worker leave the group, as no step of the builder does."""
        escape = self.bin / "escape.py"
        escape.write_text(ESCAPE)
        self._script("worker", f"exec '{sys.executable}' '{escape}'")

    async def _read(self, read: Callable[[], bytes]) -> bytes | None:
        """Read from the pipe, waiting for it. None when nothing comes, not even its end."""
        try:
            return await asyncio.wait_for(asyncio.to_thread(read), 30)
        except TimeoutError:
            self._let_go()  # Or the read would wait for ever.
            return None

    async def started(self, count: int = 2) -> list[str]:
        """Wait for this many lines, and return them in order of name."""
        lines = [await self._read(self._reader.readline) for _ in range(count)]
        self._let_go_of_the_writer()
        return sorted("" if line is None else line.decode().strip() for line in lines)

    async def all_ended(self) -> bool:
        """Wait for the pipe's end: every stand-in has ended. False if it doesn't come."""
        return await self._read(lambda: self._reader.read(1)) == b""

    def any_left(self) -> bool:
        """Whether a stand-in that can't have ended still holds the pipe, without waiting."""
        os.set_blocking(self._reader.fileno(), False)
        # Nothing to read yet is None, and the pipe's end is empty.
        left = self._reader.read(1) is None
        os.set_blocking(self._reader.fileno(), True)
        return left

    def _let_go(self) -> None:
        """End every stand-in that is left, and so the pipe."""
        if self._holding is not None:
            os.close(self._holding)
            self._holding = None
        self._let_go_of_the_writer()

    def _let_go_of_the_writer(self) -> None:
        if self._writer is not None:
            os.close(self._writer)
            self._writer = None

    def release(self) -> None:
        """Let go of any stand-in that is left, and wait until it has ended."""
        if self._reader.closed:
            return
        self._let_go()
        self._reader.read()
        self._reader.close()


@pytest.fixture
def stand_ins(tmp_path: Path) -> Iterator[StandIns]:
    """Stand-ins for what the builder starts, gone when the test is over."""
    found = StandIns(tmp_path)
    yield found
    found.release()


@pytest.fixture
def run(tmp_path: Path) -> BuilderRun:
    """A preview run of the smallest valid site file."""
    work = tmp_path / "work"
    (work / "media").mkdir(parents=True)
    shutil.copyfile(ROOT / "contracts/examples/valid/minimal.json", work / "site.json")
    return BuilderRun(work_dir=work, mode="preview", base_url=None, year=2026)


@pytest.fixture
def bystander() -> Iterator[subprocess.Popen[bytes]]:
    """A process of our own group that answers each line, to prove that it still runs."""
    with subprocess.Popen(["/bin/cat"], stdin=subprocess.PIPE, stdout=subprocess.PIPE) as other:
        yield other


@pytest.fixture
def processes(monkeypatch: pytest.MonkeyPatch) -> list[asyncio.subprocess.Process]:
    """Each process the builder's client starts, as it starts it."""
    started: list[asyncio.subprocess.Process] = []
    real = asyncio.create_subprocess_exec

    async def start(*args: str, **options: object) -> asyncio.subprocess.Process:
        started.append(await real(*args, **options))  # type: ignore[arg-type]
        return started[-1]

    monkeypatch.setattr(asyncio, "create_subprocess_exec", start)
    return started


def _output_ended(process: asyncio.subprocess.Process) -> bool:
    """Whether the builder's output had ended, and was read to its end, without waiting."""
    assert process.stdout is not None
    assert process.stderr is not None
    return process.stdout.at_eof() and process.stderr.at_eof()


async def _see_it_end(process: asyncio.subprocess.Process) -> None:
    """Read what is left of the output, and have asyncio see that the builder ended."""
    assert process.stderr is not None
    await process.stderr.read()
    await process.wait()


def _answers(other: subprocess.Popen[bytes]) -> bool:
    assert other.stdin is not None
    assert other.stdout is not None
    other.stdin.write(b"still here\n")
    other.stdin.flush()
    return other.stdout.readline() == b"still here\n"


def _builder(stand_ins: StandIns, *, kill_grace_seconds: float = 5) -> NodeSiteBuilder:
    """The real builder, which finds the stand-in `uv` first."""
    node = shutil.which("node")
    assert node is not None, "Node is needed: run make setup"
    return NodeSiteBuilder(
        builder_dir=ROOT / "web/apps/builder",
        node=Path(node),
        search_path=[stand_ins.bin, Path(node).parent],
        home=Path.home(),
        timeout_seconds=300,
        kill_grace_seconds=kill_grace_seconds,
    )


def _pass_the_time_limit(monkeypatch: pytest.MonkeyPatch) -> None:
    """Move the event loop's clock past the builder's 300 seconds."""
    loop = asyncio.get_running_loop()
    real = loop.time
    monkeypatch.setattr(loop, "time", lambda: real() + 301)


async def test_a_build_past_its_limit_has_ended_everything_when_it_returns(
    stand_ins: StandIns,
    run: BuilderRun,
    bystander: subprocess.Popen[bytes],
    processes: list[asyncio.subprocess.Process],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    build = asyncio.create_task(_builder(stand_ins).build(run))
    assert await stand_ins.started() == ["uv", "worker"]

    _pass_the_time_limit(monkeypatch)
    result = await build

    assert _output_ended(processes[0])
    assert await stand_ins.all_ended()
    assert (result.status, result.exit_code) == ("timed_out", None)
    assert result.log.endswith("err Stopped: the build ran past its 300-second limit.\n")
    assert _answers(bystander)


async def test_a_cancelled_build_has_ended_everything_when_it_raises(
    stand_ins: StandIns,
    run: BuilderRun,
    bystander: subprocess.Popen[bytes],
    processes: list[asyncio.subprocess.Process],
) -> None:
    build = asyncio.create_task(_builder(stand_ins).build(run))
    assert await stand_ins.started() == ["uv", "worker"]

    build.cancel()
    with pytest.raises(asyncio.CancelledError):
        await build

    assert _output_ended(processes[0])
    assert await stand_ins.all_ended()
    assert build.cancelled()
    assert _answers(bystander)


async def test_a_cancel_while_a_late_build_is_being_stopped_still_ends_everything(
    stand_ins: StandIns,
    run: BuilderRun,
    processes: list[asyncio.subprocess.Process],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    stopping = asyncio.Event()
    real = os.killpg

    def killpg(group: int, sig: signal.Signals) -> None:
        if sig == signal.SIGTERM:
            stopping.set()  # Not sent on, like a builder that ignores it.
        else:
            real(group, sig)

    monkeypatch.setattr(os, "killpg", killpg)
    build = asyncio.create_task(_builder(stand_ins).build(run))
    assert await stand_ins.started() == ["uv", "worker"]
    _pass_the_time_limit(monkeypatch)
    await asyncio.wait_for(stopping.wait(), 20)

    build.cancel()
    with pytest.raises(asyncio.CancelledError):
        await build

    assert _output_ended(processes[0])
    assert await stand_ins.all_ended()


async def test_a_builder_killed_by_itself_has_crashed_and_ended_everything(
    stand_ins: StandIns,
    run: BuilderRun,
    bystander: subprocess.Popen[bytes],
    processes: list[asyncio.subprocess.Process],
) -> None:
    build = asyncio.create_task(_builder(stand_ins).build(run))
    assert await stand_ins.started() == ["uv", "worker"]

    # Only the builder, not its group.
    processes[0].send_signal(signal.SIGKILL)
    result = await build

    assert _output_ended(processes[0])
    assert await stand_ins.all_ended()
    assert (result.status, result.exit_code) == ("crashed", None)
    assert _answers(bystander)


@pytest.mark.parametrize("ending", ["limit", "cancel"])
async def test_something_that_left_the_group_cannot_hold_a_stopped_build_up(
    stand_ins: StandIns,
    run: BuilderRun,
    processes: list[asyncio.subprocess.Process],
    monkeypatch: pytest.MonkeyPatch,
    ending: str,
) -> None:
    # A known limit: it keeps the builder's stderr, and no signal reaches it.
    stand_ins.escape()
    build = asyncio.create_task(_builder(stand_ins, kill_grace_seconds=0.5).build(run))
    assert await stand_ins.started(3) == ["escaped", "uv", "worker"]

    if ending == "cancel":
        build.cancel()
    else:
        _pass_the_time_limit(monkeypatch)
    # Far more than the grace, and far less than for ever.
    done, _ = await asyncio.wait([build], timeout=20)

    assert done == {build}
    assert stand_ins.any_left()
    if ending == "cancel":
        assert build.cancelled()
    else:
        assert build.result().status == "timed_out"

    # Let go, it ends, and then so does the output that it held.
    stand_ins.release()
    await _see_it_end(processes[0])


@pytest.mark.parametrize("late", [False, True], ids=["cancelled", "late, then cancelled"])
async def test_a_second_cancel_goes_on_at_once_and_leaves_nothing_reading(
    stand_ins: StandIns,
    run: BuilderRun,
    processes: list[asyncio.subprocess.Process],
    monkeypatch: pytest.MonkeyPatch,
    late: bool,
) -> None:
    sent = {signal.SIGTERM: asyncio.Event(), signal.SIGKILL: asyncio.Event()}
    real = os.killpg

    def killpg(group: int, sig: signal.Signals) -> None:
        sent[sig].set()  # First: a group that has ended already raises.
        real(group, sig)

    monkeypatch.setattr(os, "killpg", killpg)
    # Something outside the group holds the output, so each stop has to wait.
    stand_ins.escape()
    before = asyncio.all_tasks()
    left: list[asyncio.Task[object]] = []

    async def build_and_look() -> None:
        try:
            # The grace is longer than the test waits: only the second cancel ends it.
            await _builder(stand_ins, kill_grace_seconds=300).build(run)
        finally:
            # At once: a moment later, a reader that nobody waited for is gone too.
            left.extend(asyncio.all_tasks() - before - {build})

    build = asyncio.create_task(build_and_look())
    assert await stand_ins.started(3) == ["escaped", "uv", "worker"]

    if late:
        _pass_the_time_limit(monkeypatch)
        await asyncio.wait_for(sent[signal.SIGTERM].wait(), 20)
    build.cancel()
    await asyncio.wait_for(sent[signal.SIGKILL].wait(), 20)
    build.cancel()
    done, _ = await asyncio.wait([build], timeout=20)

    assert done == {build}
    assert build.cancelled()
    assert left == []
    # Nothing else is reading, or this would raise.
    stand_ins.release()
    await _see_it_end(processes[0])
