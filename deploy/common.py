"""What the home server's tools share: their error, settings files, and a lock."""

from __future__ import annotations

import contextlib
import fcntl
import re
import subprocess
import time
from typing import TYPE_CHECKING, Final

if TYPE_CHECKING:
    from collections.abc import Iterator, Sequence
    from pathlib import Path

LOCK_WAIT_SECONDS: Final = 900


class StackError(Exception):
    """A command could not be carried out. The message is for the person at the terminal."""


def complaint(error: subprocess.CalledProcessError) -> str:
    """Return what a failed program said, without Docker Compose's progress lines."""
    lines = str(error.stderr or "").splitlines()
    said = [line for line in lines if not re.match(r"\s*(Container|Network|Volume|Image)\s", line)]
    return "\n".join(said).strip()[-1500:]


def capture(arguments: Sequence[str]) -> str:
    """Run a program and return what it printed."""
    return subprocess.run(  # noqa: S603 — fixed programs, no shell
        list(arguments), check=True, capture_output=True, text=True, timeout=60
    ).stdout.strip()


def read_env(path: Path, example: str) -> dict[str, str]:
    """Read a settings file: NAME=value lines and comments, nothing cleverer.

    Args:
        path: The file.
        example: The file in the repository to copy, for the error message.

    Returns:
        The settings. Everything after the first `=` is the value.
    """
    try:
        text = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        raise StackError(f"{path} doesn't exist; copy {example} there and fill it in") from None
    settings = {}
    for line in text.splitlines():
        if line.strip() and not line.lstrip().startswith("#"):
            name, _, value = line.partition("=")
            settings[name.strip()] = value.strip()
    return settings


@contextlib.contextmanager
def exclusive(path: Path, *, wait: float = LOCK_WAIT_SECONDS) -> Iterator[None]:
    """Let one command that changes the stack run at a time.

    The lock goes away with the process that holds it, however that ends.

    Args:
        path: The lock file.
        wait: How long to wait for another command to finish, in seconds.
    """
    deadline = time.monotonic() + wait
    with path.open("a") as handle:
        while True:
            try:
                fcntl.flock(handle, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                if time.monotonic() >= deadline:
                    raise StackError(
                        "another server command is still running; try again when it is done"
                    ) from None
                time.sleep(min(2, wait))
        yield
