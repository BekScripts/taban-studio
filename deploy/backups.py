"""Back up the home server's data, and restore it (ADR 0023).

A backup is one restic snapshot of three volumes: a physical copy of the whole
database cluster (our database, Supabase's, every account and role), the
database image's own key, and the uploaded files. restic encrypts it before it
leaves the server.

No snapshot is kept that can't be restored: the copy of the database is made in
a staging volume and checked against its manifest first, and a snapshot restic
calls incomplete is removed again.

The server's own secrets aren't in it. A restore makes new ones, and gives the
restored roles their new passwords.
"""

from __future__ import annotations

import contextlib
import json
import re
import shutil
import subprocess
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from secrets import token_hex
from typing import TYPE_CHECKING, Any, Final

from common import StackError, read_env

if TYPE_CHECKING:
    from collections.abc import Callable
    from pathlib import Path

    from stack import Stack

HOST: Final = "taban-studio"
"""The host name in every snapshot: the container's own is new each time."""

KEEP: Final = ("--keep-daily=14", "--keep-weekly=8", "--keep-monthly=12")
STALE_AFTER: Final = timedelta(hours=26)
DATABASE_WAIT_SECONDS: Final = 300
REPLACED: Final = ("db-data", "db-config", "media")
"""The volumes a restore replaces."""

COPIED: Final = ("db", "auth", "auth-gateway", "api")
"""What a restored copy needs to be signed in to and read. It never joins the tailnet."""

Fingerprint = dict[str, dict[str, str]]
"""Everything the API holds, from deploy/tools/fingerprint.py."""


def ping(url: str, *, ok: bool) -> None:
    """Tell healthchecks.io how a backup went. It is sent nothing else.

    A failure to tell it is printed and otherwise ignored: when no success
    arrives, it raises the alarm by itself.

    Args:
        url: The check's own address, or "" for none.
        ok: Whether the backup worked.
    """
    if not url:
        return
    for attempt in range(3):
        try:
            address = url if ok else f"{url.rstrip('/')}/fail"
            with urllib.request.urlopen(address, timeout=10):  # noqa: S310 — https, checked
                return
        except (urllib.error.URLError, TimeoutError):
            time.sleep(2 * attempt)
    print("backup: healthchecks.io can't be reached.")


def healthcheck_url(settings: dict[str, str]) -> str:
    """Read the healthchecks.io address from `server.env`; "" if there is none."""
    url = settings.get("HEALTHCHECK_URL", "")
    if url and not url.startswith("https://"):
        raise StackError("HEALTHCHECK_URL in server.env must start with https://")
    return url


@dataclass(frozen=True)
class Snapshot:
    """One backup.

    Attributes:
        id: restic's id for it.
        time: When it was made.
        tags: What it was made from: `postgres-17`, `image-…`, `commit-…`.
    """

    id: str
    time: datetime
    tags: tuple[str, ...]

    @classmethod
    def from_restic(cls, found: dict[str, Any]) -> Snapshot:
        """Read one entry of `restic snapshots --json`."""
        # restic writes nanoseconds, which Python can't read.
        written = re.sub(r"(\.\d{6})\d+", r"\1", found["time"])
        return cls(found["id"], datetime.fromisoformat(written), tuple(found.get("tags") or ()))

    def tag(self, name: str) -> str:
        """Return the value of a `name-value` tag, or "" if it has none."""
        return next(
            (tag.removeprefix(f"{name}-") for tag in self.tags if tag.startswith(f"{name}-")), ""
        )

    def __str__(self) -> str:
        """Say which it is, and when it was made."""
        return f"{self.id[:8]} of {self.time.astimezone(UTC):%Y-%m-%d %H:%M} UTC"


@dataclass(frozen=True)
class Backups:
    """A stack's backups.

    Attributes:
        stack: The stack they are of.
    """

    stack: Stack

    @property
    def settings_file(self) -> Path:
        """The keys to the backups."""
        return self.stack.config / "backup.env"

    @property
    def record(self) -> Path:
        """What the last good backup was, so its age can be told without asking the storage."""
        return self.stack.config / "last-backup.json"

    def require_settings(self) -> None:
        """Stop unless every value needed to reach the backups is filled in."""
        settings = read_env(self.settings_file, ".env.backup.example")
        needed = ["RESTIC_REPOSITORY", "RESTIC_PASSWORD"]
        if settings.get("RESTIC_REPOSITORY", "").startswith("s3:"):
            needed += ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY"]
        missing = [name for name in needed if not settings.get(name)]
        if missing:
            raise StackError(f"set {', '.join(missing)} in {self.settings_file}")
        if settings["RESTIC_REPOSITORY"].endswith("/bucket-name"):
            raise StackError(f"RESTIC_REPOSITORY in {self.settings_file} is still the example")

    def restic(
        self, *arguments: str, service: str = "restic", check: bool = True
    ) -> subprocess.CompletedProcess[str]:
        """Run restic in its one-off container."""
        return self.stack.compose(
            "run", "--rm", "--no-TTY", service, *arguments, check=check, capture=True, stdin=""
        )

    def init(self) -> None:
        """Create the repository, unless it is there already."""
        self.require_settings()
        found = self.restic("cat", "config", check=False)
        if found.returncode == 0:
            print("The backup repository is there already, and the password opens it.")
            return
        # 10: restic's code for "there is no repository". Anything else is a
        # wrong password, key or address, which `init` would only make worse.
        if found.returncode != 10:
            raise StackError(f"the backup repository can't be opened: {found.stderr[-500:]}")
        self.restic("init")
        print("Created the backup repository.")

    def snapshots(self, *filters: str) -> list[Snapshot]:
        """List the backups, oldest first."""
        listed = self.restic("snapshots", "--json", *filters).stdout
        return sorted(
            (Snapshot.from_restic(found) for found in json.loads(listed) or []),
            key=lambda snapshot: snapshot.time,
        )

    def find(self, wanted: str) -> Snapshot:
        """Find a backup by the start of its id, or the newest by `latest`."""
        found = self.snapshots()
        if wanted == "latest":
            if not found:
                raise StackError("there are no backups")
            return found[-1]
        matches = [snapshot for snapshot in found if snapshot.id.startswith(wanted)]
        if len(matches) != 1:
            raise StackError(f"{len(matches)} backups have an id starting with {wanted}")
        return matches[0]

    # --- making one ------------------------------------------------------------------

    def _wait_for_database(self, seconds: float) -> None:
        deadline = time.monotonic() + seconds
        while not self.stack.healthy("db"):
            if time.monotonic() >= deadline:
                raise StackError("the database isn't running, so there is no backup")
            time.sleep(1)

    def _staging(self, action: str) -> None:
        self.stack.compose(
            "exec", "--no-TTY", "db", "/etc/taban/backup.sh", action, capture=True, stdin=""
        )

    def backup(self, *, wait: float = DATABASE_WAIT_SECONDS) -> Snapshot:
        """Take a backup, and return it only if it can be restored.

        Args:
            wait: How long to wait for the database, which may still be
                starting after a reboot.

        Returns:
            The new snapshot.
        """
        self.require_settings()
        self._wait_for_database(wait)
        run = f"run-{token_hex(8)}"
        image = self.stack.database_image()
        tags = [f"postgres-{image.major}", f"image-{image.digest}", f"commit-{self.stack.tag}", run]
        try:
            self._staging("stage")
            made = self.restic(
                *("backup", "--json", "--quiet", f"--host={HOST}", "--group-by=host"),
                *(f"--tag={','.join(tags)}", "/snapshot"),
                check=False,
            )
        finally:
            with contextlib.suppress(subprocess.CalledProcessError):
                self._staging("clear")
        # Found by its tag: restic keeps a snapshot it could not finish reading.
        found = self.snapshots(f"--tag={run}")
        if made.returncode != 0 or len(found) != 1:
            for snapshot in found:
                self.restic("forget", snapshot.id)
            raise StackError(f"restic failed ({made.returncode}): {made.stderr[-500:].strip()}")
        snapshot = found[0]
        self._remember(snapshot)
        print(f"Backed up: {snapshot}.")
        return snapshot

    def _remember(self, snapshot: Snapshot) -> None:
        temporary = self.record.with_suffix(".new")
        temporary.write_text(
            json.dumps({"id": snapshot.id, "time": snapshot.time.isoformat()}), encoding="utf-8"
        )
        temporary.rename(self.record)

    def check(self) -> None:
        """Thin out old backups, then check the repository and part of its data."""
        self.require_settings()
        self.restic("forget", "--prune", "--group-by=host", *KEEP)
        self.restic("check", "--read-data-subset=5%")
        print(f"The backups are sound. {len(self.snapshots())} are kept.")

    def state(self, *, now: datetime | None = None) -> tuple[bool, str]:
        """Say how old the last good backup is, from this server's own record.

        Args:
            now: The time to count from.

        Returns:
            Whether that is as it should be, and a line saying so. A server
            whose backups aren't set up is said to have none, and passes.
        """
        if not self.settings_file.exists():
            return True, "not set up"
        try:
            last = json.loads(self.record.read_text(encoding="utf-8"))
        except FileNotFoundError:
            return False, "never"
        age = (now or datetime.now(UTC)) - datetime.fromisoformat(last["time"])
        hours = int(age.total_seconds() // 3600)
        fresh = age <= STALE_AFTER
        return fresh, f"{last['id'][:8]}, {hours} hours ago{'' if fresh else ': TOO OLD'}"

    # --- restoring one ---------------------------------------------------------------

    def restore(
        self,
        wanted: str,
        *,
        confirm: Callable[[str], bool],
        keep_current: bool = True,
        services: tuple[str, ...] = (),
    ) -> Snapshot:
        """Replace this stack's data with a backup, and start it.

        Args:
            wanted: The start of a snapshot's id, or `latest`.
            confirm: Asked before any existing data is replaced.
            keep_current: Back up the data being replaced first.
            services: What to start; everything if empty.

        Returns:
            The snapshot restored.
        """
        self.require_settings()
        self.stack.require_secrets()
        if not services:
            self.stack.require_tailnet_key()
        snapshot = self.find(wanted)
        self._check_fits(snapshot)
        # Everything that can fail without touching the data comes first.
        self.stack.build()
        if self.stack.database_exists():
            if not confirm(f"Everything saved since backup {snapshot} will be replaced by it."):
                raise StackError("nothing was changed")
            if keep_current:
                print("Backing up what is there now, before replacing it.")
                self.backup(wait=10)
            self.stack.compose("down")
            self.stack.remove_volumes(*REPLACED)
        print(f"Restoring {snapshot}.")
        self.restic("restore", f"{snapshot.id}:/snapshot", "--target=/snapshot", service="restore")
        self.stack.wait_for("db")
        self.stack.compose(
            *("exec", "--no-TTY", "db", "psql", "--quiet", "--no-psqlrc", "--no-password"),
            *("--username=supabase_admin", "--dbname=postgres"),
            "--file=/etc/taban/passwords.sql",
            stdin="",
        )
        # The backup may be older than this checkout.
        self.stack.migrate()
        self.stack.wait_for(*services)
        return snapshot

    def _check_fits(self, snapshot: Snapshot) -> None:
        image = self.stack.database_image()
        if snapshot.tag("postgres") != image.major:
            raise StackError(
                f"backup {snapshot} is of PostgreSQL {snapshot.tag('postgres') or 'unknown'}, and "
                f"this checkout runs {image.major}; check out commit {snapshot.tag('commit')}"
            )
        if snapshot.tag("image") != image.digest:
            print(
                f"Note: the backup was made with another build of the database image, at commit "
                f"{snapshot.tag('commit')}. The major version is the same, so it will start."
            )

    # --- proving one -----------------------------------------------------------------

    def fingerprint(self, email: str, password: str) -> Fingerprint:
        """Sign in to this stack, and read everything its API holds."""
        asked = json.dumps({"email": email, "password": password})
        found: Fingerprint = json.loads(
            self.stack.compose(
                "run", "--rm", "--no-TTY", "fingerprint", capture=True, stdin=asked
            ).stdout
        )
        return found

    def rehearse(self, wanted: str, email: str, password: str) -> Fingerprint:
        """Restore a backup into this stack, which must be new, and read it all back.

        Every row of every database is read too, not only what the API shows.
        """
        self.stack.create_secrets(ask_tailnet_key=False)
        self.restore(wanted, confirm=lambda _: False, services=COPIED)
        self.stack.compose(
            *("exec", "--no-TTY", "db", "sh", "-c"),
            "pg_dumpall --host=/run/postgresql --username=supabase_admin --no-password > /dev/null",
            capture=True,
            stdin="",
        )
        return self.fingerprint(email, password)

    def restore_test(self, email: str, password: str) -> Fingerprint:
        """Back up, restore that into a second, separate stack, and compare the two.

        The second stack has its own secrets and volumes, never joins the
        tailnet, and is removed again whatever happens.

        Args:
            email: A team member's address.
            password: Their password.

        Returns:
            What both stacks hold.
        """
        snapshot = self.backup()
        live = self.fingerprint(email, password)
        config = self.stack.config / "restore-test"
        copy = self.stack.sibling(config, f"{self.stack.project}-restore")
        copy.discard()
        shutil.rmtree(config, ignore_errors=True)
        config.mkdir(mode=0o700)
        try:
            for name in ("server.env", "backup.env"):
                shutil.copy2(self.stack.config / name, config / name)
            restored = Backups(copy).rehearse(snapshot.id, email, password)
        finally:
            copy.discard()
            shutil.rmtree(config, ignore_errors=True)
        if restored != live:
            parts = [name for name in live if live[name] != restored.get(name)]
            raise StackError(
                f"the restored copy differs from this server in: {', '.join(parts)}. If someone "
                "was saving just now, run it again"
            )
        return restored


def describe(found: Fingerprint) -> str:
    """Count what a fingerprint holds."""
    return ", ".join(f"{len(found[name])} {name}" for name in ("clients", "sites", "versions"))
