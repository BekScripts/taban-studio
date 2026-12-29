"""Run Taban Studio's containers on the home server (ADR 0023).

Aziz runs this through `sudo make server-…`, following
docs/how-to/run-on-the-home-server.md. `make stack-check` runs the same code on
the Mac, with another project name and throwaway secrets. It uses only Python's
standard library, so the server needs no packages.

- `secrets` creates every missing secret, each in a file only one container can
  read, and never prints one. Safe to run again.
- `migrate` starts the database and runs every migration not yet applied, as
  the owner role.
- `up` builds the images from this checkout and starts everything, waiting
  until every service is healthy.
- `user-add` creates an account and puts it on the team.
- `status` shows each service, and fails unless all of them are healthy.
- `down` stops everything. The data stays.

Usage:
    sudo python3 deploy/stack.py [--config /etc/taban-studio] <command>
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import json
import os
import secrets
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, Final

if TYPE_CHECKING:
    from collections.abc import Callable, Mapping, Sequence

ROOT: Final = Path(__file__).resolve().parents[1]
DEPLOY: Final = ROOT / "deploy"
DEFAULT_CONFIG: Final = Path("/etc/taban-studio")
PROJECT: Final = "taban-studio"
SERVICES: Final = ("db", "auth", "auth-gateway", "api", "studio")
HEALTHY_WITHIN_SECONDS: Final = 240

MOUNTED: Final = (
    "auth/start.sh",
    "auth-gateway/nginx.conf",
    "db/pg_hba.conf",
    "db/zz-taban-init.sh",
)
"""Files the containers read from this checkout. Compose doesn't notice when
one changes, so their hash is a label: a change recreates the containers."""

CONSUMERS: Final[Mapping[str, int]] = {
    "db": 100,
    "auth": 10003,
    "api": 10001,
    "migrate": 10001,
    "admin": 10001,
}
"""Each container that reads secrets, and the uid it runs as in compose.yaml."""


class StackError(Exception):
    """A command could not be carried out. The message is for the person at the terminal."""


# --- secrets -------------------------------------------------------------------------


PASSWORDS: Final[tuple[tuple[str, ...], ...]] = (
    ("db/postgres_password",),
    ("db/supabase_auth_admin_password", "auth/supabase_auth_admin_password"),
    ("db/taban_owner_password", "migrate/database_owner_password"),
    ("db/taban_app_password", "api/database_password", "admin/database_password"),
)
"""Each password, and every file that holds it."""

JWT_KEYS: Final = "auth/jwt_keys"
ADMIN_KEY: Final = "admin/gotrue_admin_key"

SECRET_FILES: Final = (*(path for paths in PASSWORDS for path in paths), JWT_KEYS, ADMIN_KEY)


def new_password() -> str:
    """Return 256 random bits in characters that need no escaping in a URL or in SQL."""
    return secrets.token_urlsafe(32)


def new_admin_key() -> dict[str, object]:
    """Make the key that signs the account commands' tokens.

    GoTrue gets it with `verify` only, so it never signs a user's token with
    it, and never publishes it: it leaves shared keys out of its key set.
    """
    value = base64.urlsafe_b64encode(secrets.token_bytes(32)).rstrip(b"=").decode()
    return {
        "kty": "oct",
        "alg": "HS256",
        "use": "sig",
        "key_ops": ["verify"],
        "kid": secrets.token_hex(16),
        "k": value,
    }


@dataclass(frozen=True)
class SecretsFolder:
    """The secrets on this computer: one folder for each container.

    Attributes:
        root: The folder, readable by its owner only.
        chown: Whether to give each file to its container's uid. Only root can;
            Docker Desktop maps every file to whoever reads it, so the Mac
            doesn't need it.
    """

    root: Path
    chown: bool

    def read(self, name: str) -> str | None:
        """Read a secret, or None if it doesn't exist yet."""
        try:
            return (self.root / name).read_text(encoding="utf-8")
        except FileNotFoundError:
            return None

    def write(self, name: str, value: str) -> None:
        """Write a new secret, whole or not at all, readable by its container only."""
        path = self.root / name
        for folder in (self.root, path.parent):
            folder.mkdir(mode=0o700, parents=True, exist_ok=True)
            folder.chmod(0o700)
        temporary = path.with_name(f".{path.name}.new")
        temporary.unlink(missing_ok=True)
        descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o400)
        with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
            os.fchmod(descriptor, 0o400)
            if self.chown:
                uid = CONSUMERS[path.parent.name]
                os.fchown(descriptor, uid, uid)
            handle.write(value)
            handle.flush()
            os.fsync(descriptor)
        temporary.rename(path)

    def missing(self) -> list[str]:
        """Name every secret file that doesn't exist yet."""
        return [name for name in SECRET_FILES if not (self.root / name).is_file()]

    def _agreed(self, names: Sequence[str]) -> str | None:
        """Return the value the existing copies hold, or None if there are none."""
        found = {value for name in names if (value := self.read(name)) is not None}
        if len(found) > 1:
            raise StackError(f"these files should hold the same secret and don't: {names}")
        return found.pop() if found else None

    def create_missing(
        self, new_signing_key: Callable[[], dict[str, object]], *, database_exists: bool
    ) -> list[str]:
        """Create every secret that doesn't exist yet, and leave the rest alone.

        A copy that is missing is made from the ones that remain.

        Args:
            new_signing_key: Makes the ES256 key, as a private JWK.
            database_exists: Whether there is a database already. It keeps the
                passwords it was created with, so a new one would lock
                everything out.

        Returns:
            The files created, by name.
        """
        plan: dict[str, str] = {}
        for names in PASSWORDS:
            value = self._agreed(names)
            if value is None and database_exists:
                raise StackError(
                    f"{names[0]} is gone, but the database that uses it still exists; "
                    "a new password would not match it"
                )
            for name in names:
                plan[name] = value if value is not None else new_password()
                value = plan[name]
        self._plan_keys(plan, new_signing_key)
        created = [name for name in SECRET_FILES if name in self.missing()]
        for name in created:
            self.write(name, plan[name])
        return created

    def _plan_keys(
        self, plan: dict[str, str], new_signing_key: Callable[[], dict[str, object]]
    ) -> None:
        keys, admin = self.read(JWT_KEYS), self.read(ADMIN_KEY)
        if keys is None:
            admin = admin if admin is not None else json.dumps(new_admin_key())
            keys = json.dumps([new_signing_key(), json.loads(admin)])
        held = next((key for key in json.loads(keys) if key.get("kty") == "oct"), None)
        if held is None or (admin is not None and json.loads(admin) != held):
            raise StackError(f"{ADMIN_KEY} is not the admin key in {JWT_KEYS}")
        plan[JWT_KEYS], plan[ADMIN_KEY] = keys, json.dumps(held)


# --- containers ----------------------------------------------------------------------


def config_hash(folder: Path = DEPLOY) -> str:
    """Hash the files the containers read from this checkout."""
    digest = hashlib.sha256()
    for name in MOUNTED:
        content = (folder / name).read_bytes()
        digest.update(f"{name}:{len(content)}:".encode() + content)
    return digest.hexdigest()[:16]


def read_settings(path: Path) -> dict[str, str]:
    """Read `server.env`: NAME=value lines and comments, nothing cleverer.

    Args:
        path: The file.

    Returns:
        The settings.
    """
    try:
        text = path.read_text(encoding="utf-8")
    except FileNotFoundError:
        raise StackError(f"{path} doesn't exist; copy .env.server.example there") from None
    settings = {}
    for line in text.splitlines():
        if line.strip() and not line.lstrip().startswith("#"):
            name, _, value = line.partition("=")
            settings[name.strip()] = value.strip()
    if not settings.get("STUDIO_ORIGIN"):
        raise StackError(f"set STUDIO_ORIGIN in {path}")
    if "machine-name.tailnet-name" in settings["STUDIO_ORIGIN"]:
        raise StackError(f"STUDIO_ORIGIN in {path} is still the example")
    return settings


def _capture(arguments: Sequence[str]) -> str:
    return subprocess.run(  # noqa: S603 — fixed programs, no shell
        list(arguments), check=True, capture_output=True, text=True, timeout=60
    ).stdout.strip()


def version() -> str:
    """Name the images after the commit they are built from, marking uncommitted changes."""
    git = ["git", "-C", str(ROOT)]
    commit = _capture([*git, "rev-parse", "--short=12", "HEAD"])
    return f"{commit}-dirty" if _capture([*git, "status", "--porcelain"]) else commit


@dataclass
class Stack:
    """The Compose project, and where its settings and secrets are.

    Attributes:
        config: The folder holding `server.env` and `secrets/`.
        project: The Compose project's name: what every container, network and
            volume is named after.
        overlays: Extra Compose files, for `make stack-check` only.
    """

    config: Path
    project: str = PROJECT
    overlays: tuple[Path, ...] = ()
    tag: str = field(default_factory=version)

    @property
    def secrets(self) -> SecretsFolder:
        """This stack's secrets."""
        return SecretsFolder(self.config / "secrets", chown=os.geteuid() == 0)

    @property
    def api_image(self) -> str:
        """The API's image, built from this checkout."""
        return f"taban-studio-api:{self.tag}"

    def environment(self) -> dict[str, str]:
        """Return what `docker compose` sees: only what it needs, so no stray variable wins."""
        kept = {
            name: value
            for name, value in os.environ.items()
            if name in {"PATH", "HOME", "TMPDIR"} or name.startswith("DOCKER_")
        }
        return {
            **kept,
            **read_settings(self.config / "server.env"),
            "TABAN_SECRETS": str(self.config / "secrets"),
            "TABAN_VERSION": self.tag,
            "TABAN_CONFIG_HASH": config_hash(),
        }

    def compose(
        self,
        *arguments: str,
        check: bool = True,
        capture: bool = False,
        stdin: str | None = None,
        timeout: float | None = None,
        extra: Mapping[str, str] | None = None,
    ) -> subprocess.CompletedProcess[str]:
        """Run `docker compose` on this project.

        Args:
            *arguments: The command and its arguments. Never a secret: pass
                that through `stdin` or `extra`.
            check: Raise if it fails.
            capture: Return its output instead of showing it.
            stdin: What it reads, if not this process's own stdin.
            timeout: Seconds to allow it.
            extra: More environment variables.

        Returns:
            The finished process.
        """
        files = [DEPLOY / "compose.yaml", *self.overlays]
        command = ["docker", "compose", "--project-name", self.project]
        command += [part for file in files for part in ("--file", str(file))]
        # Compose would read a stray deploy/.env otherwise.
        command += ["--env-file", os.devnull, *arguments]
        return subprocess.run(  # noqa: S603 — docker, no shell
            command,
            check=check,
            text=True,
            input=stdin,
            stdout=subprocess.PIPE if capture else None,
            stderr=subprocess.PIPE if capture else None,
            timeout=timeout,
            env={**self.environment(), **(extra or {})},
        )

    def build(self) -> None:
        """Build the API's and the team app's images from this checkout."""
        self.compose("build", "--quiet", "api", "studio")

    def new_signing_key(self) -> dict[str, object]:
        """Make the ES256 key inside the API's image, which has the cryptography for it."""
        command = ["docker", "run", "--rm", "--network", "none", "--read-only"]
        command += ["--cap-drop", "ALL", self.api_image]
        key = json.loads(_capture([*command, "python", "/opt/taban/tools/new_jwk.py"]))
        if not isinstance(key, dict) or key.get("alg") != "ES256":
            raise StackError("the key maker's answer is not an ES256 key")
        return key

    def database_exists(self) -> bool:
        """Whether this project already has a database volume."""
        name = f"{self.project}_db-data"
        listed = _capture(["docker", "volume", "ls", "--quiet", "--filter", f"name={name}"])
        return name in listed.splitlines()

    def create_secrets(self) -> None:
        """Create every missing secret, printing only file names."""
        folder = self.secrets
        if folder.missing():
            self.compose("build", "--quiet", "api")
        created = folder.create_missing(
            self.new_signing_key, database_exists=self.database_exists()
        )
        for name in created:
            print(f"created {folder.root / name}")
        print(f"{len(created)} created, {len(SECRET_FILES) - len(created)} already there.")

    def require_secrets(self) -> None:
        """Stop before Docker does: for a missing file, it would make an empty folder."""
        missing = self.secrets.missing()
        if missing:
            raise StackError(f"run `sudo make server-secrets` first; missing: {', '.join(missing)}")

    def _wait(self, *services: str) -> None:
        self.compose(
            *("up", "--detach", "--no-build", "--wait"),
            *("--wait-timeout", str(HEALTHY_WITHIN_SECONDS), *services),
        )

    def migrate(self) -> None:
        """Start the database if it isn't running, and run the missing migrations."""
        self.require_secrets()
        self.build()
        self._wait("db")
        self.compose("run", "--rm", "--no-TTY", "migrate")

    def up(self) -> None:
        """Build and start everything, and wait until it is healthy."""
        self.require_secrets()
        self.build()
        self._wait()

    def add_user(self, email: str, role: str, *, password: str | None = None) -> None:
        """Create an account and put it on the team.

        Args:
            email: The address to sign in with.
            role: `admin` or `member`.
            password: The password, for `make stack-check`. None asks for it.
        """
        self.require_secrets()
        tty = [] if password is None and sys.stdin.isatty() else ["--no-TTY"]
        self.compose(
            *("run", "--rm", *tty, "admin", "add", email, "--role", role),
            stdin=None if password is None else password + "\n",
        )

    def status(self) -> bool:
        """Print each service's state.

        Returns:
            Whether every one of them is running and healthy.
        """
        listed = self.compose("ps", "--all", "--format", "json", capture=True).stdout
        found = {row["Service"]: row for row in map(json.loads, listed.splitlines())}
        healthy = True
        for service in SERVICES:
            row = found.get(service, {})
            state, health = row.get("State", "missing"), row.get("Health") or "-"
            healthy = healthy and (state, health) == ("running", "healthy")
            print(f"{service:<13} {state:<10} {health:<10} {row.get('Status', '')}".rstrip())
        return healthy

    def down(self) -> None:
        """Stop and remove the containers and networks. The volumes stay."""
        self.compose("down")


# --- command line --------------------------------------------------------------------


def main(argv: list[str] | None = None) -> int:
    """Run a command.

    Args:
        argv: Command-line arguments, without the program name.

    Returns:
        The process exit code.
    """
    parser = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    parser.add_argument(
        "--config",
        type=Path,
        default=DEFAULT_CONFIG,
        help="the folder holding server.env and secrets/ (default: %(default)s)",
    )
    parser.add_argument(
        "--project", default=PROJECT, help="the Compose project's name (default: %(default)s)"
    )
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("secrets", help="create every missing secret")
    commands.add_parser("migrate", help="start the database and run the missing migrations")
    commands.add_parser("up", help="build and start everything")
    adding = commands.add_parser("user-add", help="create an account and put it on the team")
    adding.add_argument("email", help="the address to sign in with")
    adding.add_argument("--role", choices=["admin", "member"], default="member")
    commands.add_parser("status", help="show each service; fails unless all are healthy")
    commands.add_parser("down", help="stop everything; the data stays")
    arguments = parser.parse_args(argv)
    if arguments.config == DEFAULT_CONFIG and os.geteuid() != 0:
        print("stack: this needs root; run it with sudo, on the server.", file=sys.stderr)
        return 2
    try:
        stack = Stack(config=arguments.config.resolve(), project=arguments.project)
        if arguments.command == "secrets":
            stack.create_secrets()
        elif arguments.command == "migrate":
            stack.migrate()
        elif arguments.command == "up":
            stack.up()
        elif arguments.command == "user-add":
            stack.add_user(arguments.email, arguments.role)
        elif arguments.command == "status":
            return 0 if stack.status() else 1
        else:
            stack.down()
    except StackError as error:
        print(f"stack: {error}.", file=sys.stderr)
        return 1
    except subprocess.CalledProcessError as error:
        # Never the captured output or the environment: only what was run.
        print(f"stack: `{error.cmd[0]}` failed (exit {error.returncode}).", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
