"""Update the home server to another version of this repository, and go back.

The checkout is the version: an update backs up, checks out the new commit, and
hands over to that commit's own `stack.py`. Going back does the same with the
commit before. Migrations only go forward, so going back over one also needs
the backup the update took.
"""

from __future__ import annotations

import json
import subprocess
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, Final

from backups import Backups
from common import StackError, capture

if TYPE_CHECKING:
    from stack import Stack

INSTALLED_AT: Final = Path("/opt/taban-studio")
"""Where the checklist puts the checkout: the systemd units name it."""

SYSTEMD: Final = Path("/etc/systemd/system")

KEY_SET_CHECK: Final = (
    "import json, urllib.request as r; "
    "u = 'http://auth-gateway.taban.internal:8080/auth/v1/.well-known/jwks.json'; "
    "keys = json.load(r.urlopen(u, timeout=5))['keys']; "
    "assert [k['alg'] for k in keys] == ['ES256']"
)
"""Run in the API's container: the health checks don't cover this step of a sign-in."""


@dataclass(frozen=True)
class Releases:
    """The versions of a stack.

    Attributes:
        stack: The stack.
        root: The checkout.
    """

    stack: Stack
    root: Path

    @property
    def record(self) -> Path:
        """What to go back to."""
        return self.stack.config / "previous-version.json"

    def _git(self, *arguments: str) -> str:
        return capture(["git", "-C", str(self.root), *arguments])

    def _hand_over(self, command: str) -> None:
        """Run a command of the checkout's stack.py, which is no longer this one."""
        subprocess.run(  # noqa: S603 — this Python and this repository, no shell
            [
                *(sys.executable, str(self.root / "deploy" / "stack.py")),
                *("--config", str(self.stack.config), "--project", self.stack.project),
                *("--locked", command),
            ],
            check=True,
        )

    def _require_clean(self) -> None:
        if self._git("status", "--porcelain"):
            raise StackError(f"{self.root} has changes of its own; undo them first")

    def _resolve(self, ref: str) -> str:
        for name in (f"refs/tags/{ref}", f"refs/remotes/origin/{ref}", ref):
            try:
                return self._git("rev-parse", "--verify", "--quiet", f"{name}^{{commit}}")
            except subprocess.CalledProcessError:
                continue
        raise StackError(f"there is no tag, branch or commit called {ref}")

    def update(self, ref: str) -> None:
        """Back up, then switch to another version and start it.

        Args:
            ref: A tag, a branch on GitHub, or a commit.
        """
        if ref.startswith("-"):
            raise StackError("that is not a version")
        self._require_clean()
        self._git("fetch", "--quiet", "--tags", "--prune", "origin")
        current, target = self._git("rev-parse", "HEAD"), self._resolve(ref)
        if current == target:
            print(f"Already at {ref} ({target[:12]}).")
            return
        snapshot = Backups(self.stack).backup()
        self.record.write_text(
            json.dumps({"commit": current, "backup": snapshot.id}), encoding="utf-8"
        )
        print(f"Updating from {current[:12]} to {ref} ({target[:12]}).")
        self._git("checkout", "--quiet", "--detach", target)
        try:
            self._hand_over("apply")
        except subprocess.CalledProcessError:
            raise StackError(
                "the update failed. To go back to the version before: sudo make server-rollback"
            ) from None

    def apply(self) -> None:
        """Bring the stack to this checkout: secrets, images, migrations, services."""
        self.stack.create_secrets()
        self.stack.migrate()
        self.stack.up()
        self.stack.compose("exec", "--no-TTY", "api", "python", "-c", KEY_SET_CHECK, stdin="")
        if self._units_installed():
            self.install_timers()
        print("Every service is healthy.")

    def rollback(self) -> None:
        """Go back to the version before the last update. The data stays as it is."""
        try:
            before = json.loads(self.record.read_text(encoding="utf-8"))
        except FileNotFoundError:
            raise StackError("no update has been made, so there is nothing to go back to") from None
        self._require_clean()
        if self._git("rev-parse", "HEAD") == before["commit"]:
            print(f"Already at {before['commit'][:12]}, the version before the last update.")
        self._git("checkout", "--quiet", "--detach", before["commit"])
        try:
            self._hand_over("up")
        except subprocess.CalledProcessError:
            raise StackError(
                "the version before doesn't start. If the API's log says the database is not at "
                "its newest migration, the update changed the database: put back the backup taken "
                f"just before it, with: sudo make server-restore SNAPSHOT={before['backup'][:12]}"
            ) from None
        print(f"Back at {before['commit'][:12]}.")

    # --- timers ----------------------------------------------------------------------

    def _units(self) -> list[Path]:
        return sorted((self.root / "deploy" / "systemd").glob("taban-studio-*"))

    def _units_installed(self) -> bool:
        return any((SYSTEMD / unit.name).exists() for unit in self._units())

    def install_timers(self) -> None:
        """Install the systemd units, and start the timers."""
        if self.root != INSTALLED_AT:
            raise StackError(f"the timers run the checkout in {INSTALLED_AT}, not {self.root}")
        for unit in self._units():
            installed = SYSTEMD / unit.name
            installed.write_bytes(unit.read_bytes())
            installed.chmod(0o644)
        timers = [unit.name for unit in self._units() if unit.suffix == ".timer"]
        capture(["systemctl", "daemon-reload"])
        capture(["systemctl", "enable", "--now", *timers])
        print(f"Installed and started: {', '.join(timers)}.")
