"""Run Taban Studio's containers on the home server (ADR 0023).

Aziz runs this through `sudo make server-…`, following
docs/how-to/run-on-the-home-server.md. `make stack-check` runs the same code on
the Mac, with another project name and throwaway secrets. It uses only Python's
standard library, so the server needs no packages.

- `secrets` creates every missing secret, each in a file only one container can
  read, and never prints one. Safe to run again. It asks for the Tailscale
  auth key if there isn't one: that is the one secret it can't make.
- `tailnet-key` asks for a new Tailscale auth key, to join the tailnet again.
- `migrate` starts the database and runs every migration not yet applied, as
  the owner role.
- `up` builds the images from this checkout and starts everything, waiting
  until every service is healthy. It refuses a stack that would publish a port.
- `user-add` creates an account and puts it on the team; `user-password` gives
  one a new password.
- `status` shows each service, the team app's machine on the tailnet and what
  it serves, and the last backup's age, and fails unless all is well.
- `down` stops everything. The data stays.
- `backup-init`, `backup`, `backup-check`, `backups`, `restore` and
  `restore-test` are in `backups.py`; `update`, `rollback` and `timers` in
  `releases.py`.

One command that changes the stack runs at a time: the others wait.

Usage:
    sudo python3 deploy/stack.py [--config /etc/taban-studio] <command>
"""

from __future__ import annotations

import argparse
import base64
import contextlib
import getpass
import hashlib
import json
import os
import re
import secrets
import subprocess
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import TYPE_CHECKING, Final

from backups import Backups, describe, healthcheck_url, ping
from common import StackError, capture, complaint, exclusive, read_env
from releases import Releases

if TYPE_CHECKING:
    from collections.abc import Callable, Mapping, Sequence

ROOT: Final = Path(__file__).resolve().parents[1]
DEPLOY: Final = ROOT / "deploy"
DEFAULT_CONFIG: Final = Path("/etc/taban-studio")
DEFAULT_STATE: Final = Path("/var/lib/taban-studio")
PROJECT: Final = "taban-studio"
SERVICES: Final = ("db", "auth", "auth-gateway", "api", "studio", "tailscale")
HEALTHY_WITHIN_SECONDS: Final = 240

MOUNTED: Final = (
    "auth/start.sh",
    "auth-gateway/nginx.conf",
    "db/pg_hba.conf",
    "db/zz-taban-init.sh",
    "db/passwords.sql",
    "db/backup.sh",
    "restic/run.sh",
    "tailscale/serve.json",
)
"""Files the containers read from this checkout. Compose doesn't notice when
one changes, so their hash is a label: a change recreates the containers."""

CONSUMERS: Final[Mapping[str, int]] = {
    "db": 100,
    "auth": 10003,
    "api": 10001,
    "migrate": 10001,
    "admin": 10001,
    "tailscale": 10005,
}
"""Each container that reads secrets, and the uid it runs as in compose.yaml."""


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
"""The secrets this file makes."""

TAILNET_KEY: Final = "tailscale/tailnet_key"
"""The Tailscale auth key, made in the admin console and pasted in. It is used
once, to join the tailnet; after that the machine's own key is in its state."""

AUTH_KEY: Final = re.compile(r"tskey-auth-[A-Za-z0-9]+-[A-Za-z0-9]+")
TAILSCALE_SOCKET: Final = "--socket=/tmp/tailscaled.sock"
STUDIO_UPSTREAM: Final = "http://studio.taban.internal:3000"
"""Where Tailscale Serve sends every request: the team app, and nothing else."""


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
    """Read `server.env`, and stop unless it is filled in.

    Args:
        path: The file.

    Returns:
        The settings.
    """
    settings = read_env(path, ".env.server.example")
    origin = settings.get("STUDIO_ORIGIN", "")
    if not origin:
        raise StackError(f"set STUDIO_ORIGIN in {path}")
    if "tailnet-name" in origin:
        raise StackError(f"STUDIO_ORIGIN in {path} is still the example")
    if "STUDIO_PORT" in settings:
        raise StackError(f"STUDIO_PORT in {path} is no longer used: remove it")
    hostname = settings.setdefault("TAILSCALE_HOSTNAME", "taban")
    if not re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", hostname):
        raise StackError(f"TAILSCALE_HOSTNAME in {path} must be one lower-case name, like taban")
    # Serve answers on 443 only, for the machine's own name.
    if not re.fullmatch(rf"https://{re.escape(hostname)}(?:\.[a-z0-9-]+)+", origin):
        raise StackError(
            f"STUDIO_ORIGIN in {path} must be https://{hostname}.<tailnet>.ts.net, with no port, "
            "path or slash: the team app's own machine on the tailnet"
        )
    return settings


def origin_host(settings: Mapping[str, str]) -> str:
    """The team app's host name, from `STUDIO_ORIGIN`: what its machine is called."""
    return settings["STUDIO_ORIGIN"].removeprefix("https://")


def serve_problems(config: Mapping[str, object], host: str) -> list[str]:
    """Say what is wrong with a Tailscale Serve config, if anything.

    It must answer HTTPS on 443 for the team app's host only, pass every path
    to the team app, and keep Funnel, the way in from the internet, off.

    Args:
        config: The config, as `tailscale serve status --json` prints it.
        host: The host name it must serve.

    Returns:
        One line for each thing that is wrong; none if it is right.
    """
    problems = []
    if config.get("TCP") != {"443": {"HTTPS": True}}:
        problems.append(f"it should listen on 443 for HTTPS only, not {config.get('TCP')}")
    web = {f"{host}:443": {"Handlers": {"/": {"Proxy": STUDIO_UPSTREAM}}}}
    if config.get("Web") != web:
        problems.append(f"it should pass / to {STUDIO_UPSTREAM} only, for {host}:443")
    funnel = config.get("AllowFunnel") or {}
    if not isinstance(funnel, dict) or any(funnel.values()):
        problems.append("Funnel is on: the team app is on the internet")
    others = set(config) - {"TCP", "Web", "AllowFunnel"}
    if others:
        problems.append(f"it does more than serve the team app: {', '.join(sorted(others))}")
    return problems


def published_ports(config: Mapping[str, object]) -> list[str]:
    """Name each service a Compose config publishes a port for.

    Args:
        config: The project's config, as `docker compose config --format json`
            prints it.

    Returns:
        The services, sorted.
    """
    services = config.get("services")
    if not isinstance(services, dict):
        raise StackError("docker compose config listed no services")
    return sorted(name for name, service in services.items() if service.get("ports"))


def version() -> str:
    """Name the images after the commit they are built from, marking uncommitted changes."""
    git = ["git", "-C", str(ROOT)]
    commit = capture([*git, "rev-parse", "--short=12", "HEAD"])
    return f"{commit}-dirty" if capture([*git, "status", "--porcelain"]) else commit


@dataclass(frozen=True)
class DatabaseImage:
    """The database's image in compose.yaml.

    Attributes:
        major: PostgreSQL's major version, such as `17`: a physical backup
            starts only in the same one.
        digest: The start of the image's digest.
    """

    major: str
    digest: str

    @classmethod
    def parse(cls, image: str) -> DatabaseImage:
        """Read `name:17.6.1.136@sha256:…`."""
        found = re.fullmatch(r"[^:]+:(\d+)\.[^@]+@sha256:([0-9a-f]{64})", image)
        if found is None:
            raise StackError(f"the database image is not pinned by digest: {image}")
        return cls(found[1], found[2][:12])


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
    def state(self) -> Path:
        """What a container keeps on the host: the tailnet machine's state.

        The server's is under /var/lib; any other stack keeps it with its
        settings, so it goes when they do.
        """
        return DEFAULT_STATE if self.config == DEFAULT_CONFIG else self.config / "state"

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
            "TABAN_CONFIG": str(self.config),
            "TABAN_SECRETS": str(self.config / "secrets"),
            "TABAN_STATE": str(self.state),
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
        key = json.loads(capture([*command, "python", "/opt/taban/tools/new_jwk.py"]))
        if not isinstance(key, dict) or key.get("alg") != "ES256":
            raise StackError("the key maker's answer is not an ES256 key")
        return key

    def sibling(self, config: Path, project: str) -> Stack:
        """Return another stack of the same version, with its own name, settings and data."""
        return Stack(config, project, self.overlays, self.tag)

    def database_image(self) -> DatabaseImage:
        """Read which database image this checkout runs."""
        text = (DEPLOY / "compose.yaml").read_text(encoding="utf-8")
        found = re.search(r"image: (supabase/postgres:\S+)", text)
        if found is None:
            raise StackError("compose.yaml names no database image")
        return DatabaseImage.parse(found[1])

    def healthy(self, service: str) -> bool:
        """Whether one service is running and healthy."""
        listed = self.compose("ps", "--format", "json", service, capture=True).stdout
        rows = [json.loads(line) for line in listed.splitlines()]
        return [(row["State"], row.get("Health")) for row in rows] == [("running", "healthy")]

    def remove_volumes(self, *names: str) -> None:
        """Delete some of this project's volumes, and what is in them."""
        capture(["docker", "volume", "rm", "--force", *(f"{self.project}_{n}" for n in names)])

    def discard(self) -> None:
        """Delete everything a throwaway project made. Never the server's own."""
        if self.project == PROJECT:
            raise StackError("this deletes the data, so it is only for throwaway projects")
        label = f"label=com.docker.compose.project={self.project}"
        for kind in ("container", "volume", "network"):
            everything = ["--all"] if kind == "container" else []
            found = capture(["docker", kind, "ls", *everything, "--quiet", "--filter", label])
            if found:
                force = ["--force"] if kind == "container" else []
                capture(["docker", kind, "rm", *force, *found.split()])

    def database_exists(self) -> bool:
        """Whether this project already has a database volume."""
        name = f"{self.project}_db-data"
        listed = capture(["docker", "volume", "ls", "--quiet", "--filter", f"name={name}"])
        return name in listed.splitlines()

    def create_secrets(self, *, ask_tailnet_key: bool = True) -> None:
        """Create every missing secret, printing only file names.

        Args:
            ask_tailnet_key: Ask for the Tailscale auth key if there is none and
                someone is at the terminal. A stack that never joins the
                tailnet, such as a restored copy, doesn't need one.
        """
        folder = self.secrets
        if folder.missing():
            self.compose("build", "--quiet", "api")
        created = folder.create_missing(
            self.new_signing_key, database_exists=self.database_exists()
        )
        for name in created:
            print(f"created {folder.root / name}")
        print(f"{len(created)} created, {len(SECRET_FILES) - len(created)} already there.")
        if ask_tailnet_key and folder.read(TAILNET_KEY) is None:
            if sys.stdin.isatty():
                self.set_tailnet_key()
            else:
                print("No Tailscale auth key yet: run `sudo make server-tailnet-key`.")

    def set_tailnet_key(self, key: str | None = None) -> None:
        """Save a Tailscale auth key, replacing the one there was.

        Args:
            key: The key, for `make stack-check`. None asks for it.
        """
        if key is None:
            print("A Tailscale auth key: one-off, tagged tag:taban (see the checklist).")
            key = getpass.getpass("Auth key (it won't show): ")
        key = key.strip()
        # Never the key itself in the message: it may be a real one, mistyped.
        if not AUTH_KEY.fullmatch(key):
            raise StackError("that is not a Tailscale auth key: it starts with tskey-auth-")
        self.secrets.write(TAILNET_KEY, key)
        print(f"saved {self.secrets.root / TAILNET_KEY}")

    def require_secrets(self) -> None:
        """Stop before Docker does: for a missing file, it would make an empty folder."""
        missing = self.secrets.missing()
        if missing:
            raise StackError(f"run `sudo make server-secrets` first; missing: {', '.join(missing)}")

    def require_tailnet_key(self) -> None:
        """Stop before anything starts that needs the Tailscale auth key."""
        if self.secrets.read(TAILNET_KEY) is None:
            raise StackError("there is no Tailscale auth key: run `sudo make server-tailnet-key`")

    def require_nothing_published(self) -> None:
        """Refuse a stack that publishes a port on the server: nothing may (ADR 0024)."""
        listed = self.compose("--profile", "*", "config", "--format", "json", capture=True)
        found = published_ports(json.loads(listed.stdout))
        if found:
            raise StackError(
                f"{', '.join(found)} would publish a port on this server, and nothing may: "
                "the team app is reached through Tailscale only"
            )

    def prepare_state(self) -> None:
        """Make the tailnet machine's folder, for its container's user only.

        Docker would make a missing one for root, and the container couldn't
        write to it.
        """
        folder = self.state / "tailscale"
        for path in (self.state, folder):
            path.mkdir(mode=0o700, exist_ok=True)
            path.chmod(0o700)
        if os.geteuid() == 0:
            os.chown(folder, CONSUMERS["tailscale"], CONSUMERS["tailscale"])

    def wait_for(self, *services: str) -> None:
        """Start services, or everything, and wait until they are healthy."""
        self.prepare_state()
        self.compose(
            *("up", "--detach", "--no-build", "--wait"),
            *("--wait-timeout", str(HEALTHY_WITHIN_SECONDS), *services),
        )

    def migrate(self) -> None:
        """Start the database if it isn't running, and run the missing migrations."""
        self.require_secrets()
        self.build()
        self.wait_for("db")
        self.compose("run", "--rm", "--no-TTY", "migrate")

    def up(self) -> None:
        """Build and start everything, and wait until it is healthy."""
        self.require_secrets()
        self.require_tailnet_key()
        self.build()
        self.wait_for()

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

    def change_password(self, email: str, *, password: str | None = None) -> None:
        """Give an account a new password, which signs it out everywhere.

        Args:
            email: The address it signs in with.
            password: The password, for `make stack-check`. None asks for it.
        """
        self.require_secrets()
        tty = [] if password is None and sys.stdin.isatty() else ["--no-TTY"]
        self.compose(
            *("run", "--rm", *tty, "admin", "password", email),
            stdin=None if password is None else password + "\n",
        )

    def tailnet(self) -> tuple[bool, str]:
        """Check the team app's machine on the tailnet: its name, and what it serves.

        Returns:
            Whether all is well, and a line that says so or says what isn't.
        """
        host = origin_host(read_settings(self.config / "server.env"))

        def ask(*command: str) -> dict[str, object]:
            asked = ("exec", "--no-TTY", "tailscale", "tailscale", TAILSCALE_SOCKET, *command)
            found: dict[str, object] = json.loads(
                self.compose(*asked, "--json", capture=True, stdin="").stdout
            )
            return found

        try:
            node, served = ask("status"), ask("serve", "status")
        except (subprocess.CalledProcessError, ValueError):
            return False, "not answering: is the tailscale service running?"
        me = node.get("Self")
        name = str(me.get("DNSName", "")).rstrip(".") if isinstance(me, dict) else ""
        if node.get("BackendState") != "Running":
            return False, f"not signed in ({node.get('BackendState')})"
        if name != host:
            return False, (
                f"this machine is {name}, but STUDIO_ORIGIN says {host}. Under Machines in "
                "the admin console, remove any old machine with that name, then give this one "
                "its name"
            )
        problems = serve_problems(served, host)
        if problems:
            return False, f"Tailscale Serve is wrong: {'; '.join(problems)}"
        return True, f"{name}, serving the team app on 443, Funnel off"

    def status(self) -> bool:
        """Print each service's state, the tailnet machine, and the last backup's age.

        Returns:
            Whether every service is healthy, the machine serves the team app
            under its own name, and the last backup is recent.
        """
        listed = self.compose("ps", "--all", "--format", "json", capture=True).stdout
        found = {row["Service"]: row for row in map(json.loads, listed.splitlines())}
        healthy = True
        for service in SERVICES:
            row = found.get(service, {})
            state, health = row.get("State", "missing"), row.get("Health") or "-"
            healthy = healthy and (state, health) == ("running", "healthy")
            print(f"{service:<13} {state:<10} {health:<10} {row.get('Status', '')}".rstrip())
        joined, line = self.tailnet()
        print(f"tailnet       {line}")
        backed_up, line = Backups(self).state()
        print(f"last backup   {line}")
        return healthy and joined and backed_up

    def down(self) -> None:
        """Stop and remove the containers and networks. The volumes stay."""
        self.compose("down")


# --- command line --------------------------------------------------------------------


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    parser.add_argument(
        "--config",
        type=Path,
        default=DEFAULT_CONFIG,
        help="the folder holding server.env, backup.env and secrets/ (default: %(default)s)",
    )
    parser.add_argument(
        "--project", default=PROJECT, help="the Compose project's name (default: %(default)s)"
    )
    # For the stack.py that an update hands over to: its parent holds the lock.
    parser.add_argument("--locked", action="store_true", help=argparse.SUPPRESS)
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("secrets", help="create every missing secret")
    commands.add_parser("tailnet-key", help="save a new Tailscale auth key")
    commands.add_parser("migrate", help="start the database and run the missing migrations")
    commands.add_parser("up", help="build and start everything")
    adding = commands.add_parser("user-add", help="create an account and put it on the team")
    adding.add_argument("email", help="the address to sign in with")
    adding.add_argument("--role", choices=["admin", "member"], default="member")
    changing = commands.add_parser("user-password", help="give an account a new password")
    changing.add_argument("email", help="the address it signs in with")
    commands.add_parser("status", help="show each service and the last backup's age")
    commands.add_parser("down", help="stop everything; the data stays")
    commands.add_parser("backup-init", help="create the backup repository, once")
    commands.add_parser("backup", help="take a backup, and tell healthchecks.io")
    commands.add_parser("backup-check", help="thin out old backups and check the rest")
    commands.add_parser("backups", help="list the backups")
    restoring = commands.add_parser("restore", help="replace the data with a backup")
    restoring.add_argument("--snapshot", default="latest", help="its id (default: %(default)s)")
    restoring.add_argument(
        "--without-backup",
        action="store_true",
        help="don't back up the data being replaced: for a database that no longer runs",
    )
    commands.add_parser("restore-test", help="restore into a second stack and compare")
    updating = commands.add_parser("update", help="back up, then switch to another version")
    updating.add_argument("ref", help="a tag, a branch on GitHub, or a commit")
    commands.add_parser("apply", help="bring the stack to this checkout; `update` runs it")
    commands.add_parser("rollback", help="go back to the version before the last update")
    commands.add_parser("timers", help="install and start the backup timers")
    return parser


def _confirm(question: str) -> bool:
    print(question)
    return input("Type 'replace' to go on: ").strip() == "replace"


def _back_up(stack: Stack) -> None:
    url = healthcheck_url(read_settings(stack.config / "server.env"))
    try:
        Backups(stack).backup()
    except BaseException:
        ping(url, ok=False)
        raise
    ping(url, ok=True)


def _check_backups(stack: Stack) -> None:
    url = healthcheck_url(read_settings(stack.config / "server.env"))
    try:
        Backups(stack).check()
    except BaseException:
        # No ping when it works: that would hide a nightly backup that failed.
        ping(url, ok=False)
        raise


def _restore_test(stack: Stack) -> None:
    print("Sign in as a team member: the test reads both copies as you.")
    email = input("Email: ").strip()
    password = getpass.getpass("Password (it won't show): ")
    found = Backups(stack).restore_test(email, password)
    print(f"The restore works: the copy holds the same {describe(found)}, and you could sign in.")


def _run(stack: Stack, arguments: argparse.Namespace) -> int:
    backups, releases = Backups(stack), Releases(stack, ROOT)
    commands: dict[str, Callable[[], object]] = {
        "secrets": stack.create_secrets,
        "tailnet-key": stack.set_tailnet_key,
        "migrate": stack.migrate,
        "up": stack.up,
        "user-add": lambda: stack.add_user(arguments.email, arguments.role),
        "user-password": lambda: stack.change_password(arguments.email),
        "down": stack.down,
        "backup-init": backups.init,
        "backup": lambda: _back_up(stack),
        "backup-check": lambda: _check_backups(stack),
        "backups": lambda: print(*backups.snapshots(), sep="\n"),
        "restore": lambda: backups.restore(
            arguments.snapshot, confirm=_confirm, keep_current=not arguments.without_backup
        ),
        "restore-test": lambda: _restore_test(stack),
        "update": lambda: releases.update(arguments.ref),
        "apply": releases.apply,
        "rollback": releases.rollback,
        "timers": releases.install_timers,
    }
    if arguments.command == "status":
        return 0 if stack.status() else 1
    if arguments.command in STARTS_EVERYTHING:
        stack.require_nothing_published()
    commands[arguments.command]()
    return 0


UNLOCKED: Final = frozenset({"status", "user-add", "user-password", "backups"})
"""Commands that change nothing another one depends on."""

STARTS_EVERYTHING: Final = frozenset({"up", "update", "apply", "restore"})
"""Commands that start the whole stack, so refuse one that publishes a port.
`rollback` hands over to `up`, and `update` to `apply`, in the version they
switch to, so each version checks its own Compose file."""


def main(argv: list[str] | None = None) -> int:
    """Run a command.

    Args:
        argv: Command-line arguments, without the program name.

    Returns:
        The process exit code.
    """
    arguments = _parser().parse_args(argv)
    # An update's files must be readable in the containers, whatever root's own
    # mask is. Secrets are written with their own modes.
    os.umask(0o022)
    if arguments.config == DEFAULT_CONFIG and os.geteuid() != 0:
        print("stack: this needs root; run it with sudo, on the server.", file=sys.stderr)
        return 2
    try:
        stack = Stack(config=arguments.config.resolve(), project=arguments.project)
        if not stack.config.is_dir():
            raise StackError(f"{stack.config} doesn't exist")
        free = arguments.locked or arguments.command in UNLOCKED
        with contextlib.nullcontext() if free else exclusive(stack.config / "lock"):
            return _run(stack, arguments)
    except StackError as error:
        print(f"stack: {error}.", file=sys.stderr)
    except subprocess.CalledProcessError as error:
        # What the program said, but never what it was given.
        said = complaint(error)
        print(f"stack: `{error.cmd[0]}` failed (exit {error.returncode}). {said}", file=sys.stderr)
    except subprocess.TimeoutExpired as error:
        print(f"stack: `{error.cmd[0]}` took too long.", file=sys.stderr)
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
