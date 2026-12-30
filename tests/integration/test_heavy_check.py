"""`scripts/heavy_check.py`: one heavy check at a time, whatever happens to the one before."""

from __future__ import annotations

import os
import signal
import subprocess
import sys
import time
from pathlib import Path

import pytest
from heavy_check import HELD

pytestmark = pytest.mark.integration

SCRIPT = Path(__file__).resolve().parents[2] / "scripts/heavy_check.py"

# Notes when it starts and ends. Takes half a second.
STEP = "echo start $0 >> log; sleep 0.5; echo end $0 >> log"
# Notes its process, then runs for longer than any test waits.
LONG = "echo $$ > pid; echo start $0 >> log; exec sleep 300"


def _start(
    folder: Path, name: str, script: str, *, held: bool = False, cwd: Path | None = None
) -> subprocess.Popen[str]:
    # `make check` runs these tests holding the real lock: start clean, on another.
    env = {key: value for key, value in os.environ.items() if key != HELD}
    return subprocess.Popen(  # noqa: S603 — this interpreter, the repo's own script
        [sys.executable, str(SCRIPT), "--name", name, "--lock", str(folder / "lock"),
         "--", "sh", "-c", f"cd '{folder}'; {script}", name],
        cwd=cwd or folder,
        env={**env, HELD: "1"} if held else env,
        stdout=subprocess.PIPE,
        text=True,
        start_new_session=True,
    )  # fmt: skip


def _log(folder: Path) -> list[str]:
    path = folder / "log"
    return path.read_text().splitlines() if path.exists() else []


def _wait_for_line(folder: Path, line: str) -> None:
    deadline = time.monotonic() + 20
    while line not in _log(folder):
        assert time.monotonic() < deadline, f"{line!r} never came: {_log(folder)}"
        time.sleep(0.05)


def _alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    return True


def test_two_started_together_both_pass_one_after_the_other(tmp_path: Path) -> None:
    runs = [_start(tmp_path, name, STEP) for name in ("one", "two")]
    for run in runs:
        run.communicate(timeout=30)

    assert [run.returncode for run in runs] == [0, 0]
    first, second = (line.split()[1] for line in _log(tmp_path)[::2])
    assert {first, second} == {"one", "two"}
    assert _log(tmp_path) == [f"start {first}", f"end {first}", f"start {second}", f"end {second}"]


def test_a_waiting_check_names_the_worktree_it_waits_for(tmp_path: Path) -> None:
    worktree = tmp_path / "taban-studio-41"
    worktree.mkdir()
    first = _start(tmp_path, "make check", LONG, cwd=worktree)
    _wait_for_line(tmp_path, "start make check")
    second = _start(tmp_path, "make signoff", STEP)
    assert second.stdout is not None

    said = second.stdout.readline()

    first.terminate()
    first.communicate(timeout=30)
    second.communicate(timeout=30)
    assert f"make signoff is waiting for make check in {worktree}" in said


def test_a_killed_holder_frees_the_lock_and_its_check_is_stopped(tmp_path: Path) -> None:
    first = _start(tmp_path, "one", LONG)
    _wait_for_line(tmp_path, "start one")
    left_running = int((tmp_path / "pid").read_text())
    second = _start(tmp_path, "two", STEP)

    os.kill(first.pid, signal.SIGKILL)

    second.communicate(timeout=30)
    first.communicate(timeout=30)
    assert second.returncode == 0
    assert _log(tmp_path) == ["start one", "start two", "end two"]
    assert not _alive(left_running)


def test_the_lock_is_free_when_every_process_of_the_holder_is_killed(tmp_path: Path) -> None:
    first = _start(tmp_path, "one", LONG)
    _wait_for_line(tmp_path, "start one")
    children = subprocess.run(  # noqa: S603 — fixed arguments
        ["pgrep", "-P", str(first.pid)],  # noqa: S607 — pgrep from PATH
        capture_output=True,
        text=True,
        check=True,
    ).stdout.split()

    for pid in (first.pid, *map(int, children)):
        os.kill(pid, signal.SIGKILL)

    second = _start(tmp_path, "two", STEP)
    second.communicate(timeout=30)
    first.communicate(timeout=30)
    assert second.returncode == 0


def test_stopping_the_holder_stops_its_check(tmp_path: Path) -> None:
    run = _start(tmp_path, "one", LONG)
    _wait_for_line(tmp_path, "start one")

    run.send_signal(signal.SIGINT)

    run.communicate(timeout=30)
    assert run.returncode == 128 + signal.SIGINT
    assert not _alive(int((tmp_path / "pid").read_text()))


def test_a_check_inside_a_check_does_not_wait_for_it(tmp_path: Path) -> None:
    outer = _start(tmp_path, "outer", LONG)
    _wait_for_line(tmp_path, "start outer")

    inner = _start(tmp_path, "inner", STEP, held=True)
    inner.communicate(timeout=10)

    assert inner.returncode == 0
    outer.terminate()
    outer.communicate(timeout=30)


def test_passes_on_the_checks_exit_code(tmp_path: Path) -> None:
    run = _start(tmp_path, "one", "exit 3")
    run.communicate(timeout=30)

    assert run.returncode == 3
