#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.13"
# dependencies = []
# ///
"""Run a heavy check when no other one is running on this computer.

Agents work in parallel, one git worktree each, but two full checks at once can
use up the computer's memory. Every heavy `make` target runs through this: it
takes one lock for the whole computer, says which worktree it is waiting for if
another check has it, and starts when that one finishes.

The lock is the operating system's (`flock`) on a file in
`~/.cache/taban-studio/`, so it goes when the processes holding it do, however
they end. The file stays, and means nothing on its own: it only names the last
holder. A small guard process holds the lock too. If this process is killed,
the guard stops the check it left running, and only then lets the next one start.

A heavy check that runs another (`make signoff` runs `make check`) holds the
lock for both.

Usage:
    uv run scripts/heavy_check.py --name "make check" -- make check-now
"""

import argparse
import contextlib
import fcntl
import json
import os
import signal
import subprocess
import sys
import time
from datetime import datetime
from pathlib import Path
from typing import IO

DEFAULT_LOCK = Path.home() / ".cache" / "taban-studio" / "heavy-check.lock"
HELD = "TABAN_HEAVY_CHECK_HELD"
"""Set for the check itself, so a heavy check it runs doesn't wait for it."""
POLL_SECONDS = 0.5
REMIND_SECONDS = 60

# Reads until the process that started it is gone, then stops its check.
GUARD = """
import os, signal, sys, time
group = int(sys.argv[1])
sys.stdin.buffer.read()
try:
    os.killpg(group, signal.SIGTERM)
    for _ in range(100):
        time.sleep(0.1)
        os.killpg(group, 0)
    os.killpg(group, signal.SIGKILL)
except (ProcessLookupError, PermissionError):
    pass
"""


def _say(text: str) -> None:
    print(text, flush=True)
    if not sys.stdout.isatty():
        # The push hook keeps its output until it ends: say it on the terminal
        # too, if there is one.
        with contextlib.suppress(OSError), Path("/dev/tty").open("w") as terminal:
            terminal.write(f"{text}\n")


def _take(lock: IO[str]) -> bool:
    try:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        return False
    return True


def _holder(lock: IO[str]) -> str:
    """Describe who has the lock, from what they wrote in the file."""
    lock.seek(0)
    try:
        found = json.loads(lock.read())
        return f"{found['name']} in {found['worktree']}, running since {found['since']}"
    except (ValueError, KeyError, TypeError):
        # It has only just taken the lock.
        return "another heavy check"


def _wait_for(lock: IO[str], name: str) -> None:
    """Take the lock, saying who it waits for: at first, each minute, and at a change."""
    if _take(lock):
        return
    began = said_at = time.monotonic()
    time.sleep(POLL_SECONDS)
    said = ""
    while not _take(lock):
        holder, now = _holder(lock), time.monotonic()
        if holder != said or now - said_at >= REMIND_SECONDS:
            _say(f"queue: {name} is waiting for {holder}")
            said, said_at = holder, now
        time.sleep(POLL_SECONDS)
    _say(f"queue: {name} starts now, after waiting {time.monotonic() - began:.0f}s")


def _run(command: list[str], lock: IO[str]) -> int:
    """Run the check in a process group of its own, with a guard in case we are killed."""
    check = subprocess.Popen(  # noqa: S603 — the command given to us, no shell
        command, stdin=subprocess.DEVNULL, env={**os.environ, HELD: "1"}, process_group=0
    )

    def forward(number: int, _: object) -> None:
        with contextlib.suppress(ProcessLookupError):
            os.killpg(check.pid, number)

    # Ctrl-C and the like reach only us: the check is in another group.
    for number in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(number, forward)
    guard = subprocess.Popen(  # noqa: S603 — this interpreter, a fixed script
        [sys.executable, "-c", GUARD, str(check.pid)],
        stdin=subprocess.PIPE,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        pass_fds=(lock.fileno(),),
        start_new_session=True,
    )
    code = check.wait()
    # Before its stdin closes, or it would take this for us being killed.
    guard.kill()
    guard.wait()
    return code if code >= 0 else 128 - code


def main(argv: list[str] | None = None) -> int:
    """Wait for the lock, then run the command.

    Args:
        argv: Command-line arguments, without the program name.

    Returns:
        The command's exit code; 128 plus the signal's number if one ended it.
    """
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0] if __doc__ else None)
    parser.add_argument("--name", help="what to call this check (default: the command)")
    parser.add_argument("--lock", type=Path, default=DEFAULT_LOCK, help="the lock file")
    parser.add_argument("command", nargs="+", help="the check to run, after --")
    args = parser.parse_args(argv)
    if os.environ.get(HELD):
        return subprocess.run(args.command, check=False).returncode  # noqa: S603

    name = args.name or " ".join(args.command)
    args.lock.parent.mkdir(parents=True, exist_ok=True)
    # Append mode: opening it must not empty what the holder wrote.
    with args.lock.open("a+") as lock:
        try:
            _wait_for(lock, name)
        except KeyboardInterrupt:
            return 130
        since = datetime.now().astimezone().strftime("%H:%M:%S")
        lock.truncate(0)
        lock.write(json.dumps({"name": name, "worktree": str(Path.cwd()), "since": since}))
        lock.flush()
        return _run(args.command, lock)


if __name__ == "__main__":
    raise SystemExit(main())
