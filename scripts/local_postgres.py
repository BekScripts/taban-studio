"""Run PostgreSQL 17 on this computer: on 127.0.0.1 only, as a child process.

Runs in the project environment (no PEP 723 header): it uses the app's
settings and migrations. Used by:

- the tests (`tests/postgres_fixtures.py`) and `scripts/serve_test_api.py`
  (`make studio-local`): `throwaway_server()`, a server in a temporary
  folder with random passwords, deleted when it stops;
- `make db` and `make studio`: `serve`, the development server in
  `.local/postgres/`, which keeps its data;
- `make db-revision`: `revision`, which drafts the next migration against a
  throwaway server.

Every server listens on 127.0.0.1 only, with no Unix socket, and is started in
the foreground as a child of the process that needs it (never daemonised), so
it is part of that process's tree and stops with it.

The roles: initdb's superuser is used only here, to create the owner role
(owns the `taban` schema, runs migrations) and the app role (what the API
connects as), and the database.

A test run killed with SIGKILL leaves its server running. Every throwaway
server's folder starts with `taban-pg-` and records which process owns it;
`clean_leftovers` stops the server of any such folder whose owner is gone, and
deletes the folder. It never touches anything else.

Usage:
    uv run scripts/local_postgres.py serve       # make db
    uv run scripts/local_postgres.py revision --message "add invoices"
"""

from __future__ import annotations

import argparse
import asyncio
import contextlib
import json
import os
import platform
import secrets
import shutil
import signal
import socket
import subprocess
import sys
import tempfile
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import IO, TYPE_CHECKING, Final

import psycopg
from psycopg import sql

from taban_data_access import (
    DatabaseConfig,
    create_database_engine,
    upgrade_to_head,
    write_revision,
)

if TYPE_CHECKING:
    from collections.abc import Iterator

PG_MAJOR: Final = 17
HOST: Final = "127.0.0.1"
SUPERUSER: Final = "postgres"
THROWAWAY_PREFIX: Final = "taban-pg-"
OWNER_FILE: Final = "owner.json"
ROOT: Final = Path(__file__).resolve().parents[1]
DEV_ROOT: Final = ROOT / ".local" / "postgres"
READY_WITHIN_SECONDS: Final = 30
STOP_WITHIN_SECONDS: Final = 10
SERVER_LOCALE: Final = "C.UTF-8"
"""The locale initdb and the server run under. With none set, as in many
containers and agent shells, PostgreSQL 17 on macOS refuses to start
("postmaster became multithreaded during startup"). C.UTF-8 exists on macOS and
in glibc. The data folder's own locale is still C (`initdb --locale=C`)."""

BIN_DIRS: Final = (
    Path("/opt/homebrew/opt/postgresql@17/bin"),
    Path("/usr/local/opt/postgresql@17/bin"),
    Path("/usr/lib/postgresql/17/bin"),
    Path("/usr/pgsql-17/bin"),
)
"""Where PostgreSQL 17 is installed by Homebrew (Apple silicon, Intel), Debian
and Ubuntu, and Fedora and RHEL. PATH is searched after these."""


class PostgresNotFoundError(RuntimeError):
    """No PostgreSQL 17 server is installed where this script looks."""


@dataclass(frozen=True)
class Role:
    """A database role and its password.

    Attributes:
        name: The role's name.
        password: Its password. Left out of repr, so never printed.
    """

    name: str
    password: str = field(repr=False)


def install_hint() -> str:
    """Say how to install PostgreSQL 17 on this kind of computer."""
    if platform.system() == "Darwin":
        return "Install it with `brew install postgresql@17` (do not start it as a service)."
    return (
        "Install postgresql-17 from the PostgreSQL apt repository (Debian, Ubuntu; first set "
        "create_main_cluster = false in /etc/postgresql-common/createcluster.conf) or "
        "postgresql17-server from its yum repository (Fedora, RHEL)."
    )


def find_bin_dir() -> Path:
    """Find the folder holding PostgreSQL 17's `postgres` and `initdb`.

    Returns:
        The folder.

    Raises:
        PostgresNotFoundError: No PostgreSQL 17 server was found.
    """
    candidates = list(BIN_DIRS)
    on_path = shutil.which("postgres")
    if on_path is not None:
        candidates.append(Path(on_path).resolve().parent)
    for folder in candidates:
        server = folder / "postgres"
        if server.is_file() and (folder / "initdb").is_file() and _major(server) == PG_MAJOR:
            return folder
    raise PostgresNotFoundError(
        f"PostgreSQL {PG_MAJOR} is needed and was not found. {install_hint()}"
    )


def _major(server: Path) -> int | None:
    try:
        output = subprocess.run(  # noqa: S603 — a fixed program found above, no shell
            [str(server), "--version"], capture_output=True, text=True, check=True, timeout=10
        ).stdout
    except (OSError, subprocess.SubprocessError):
        return None
    version = output.strip().rsplit(" ", 2)
    for part in version:
        head = part.split(".", 1)[0]
        if head.isdigit():
            return int(head)
    return None


def free_port() -> int:
    """Return a TCP port on 127.0.0.1 that nothing is using right now."""
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
        probe.bind((HOST, 0))
        return int(probe.getsockname()[1])


def server_environment() -> dict[str, str]:
    """Return this process's environment, with `SERVER_LOCALE` as every locale."""
    return {**os.environ, "LC_ALL": SERVER_LOCALE, "LANG": SERVER_LOCALE}


def init_data_dir(bin_dir: Path, data_dir: Path, superuser: Role) -> None:
    """Create a data folder whose only door is scram-sha-256 on 127.0.0.1.

    The superuser's password is written to a file readable by its owner only,
    deleted as soon as initdb has read it.

    Args:
        bin_dir: Where PostgreSQL 17 is installed.
        data_dir: The folder to create. Must not exist yet.
        superuser: The superuser to create.
    """
    data_dir.parent.mkdir(parents=True, exist_ok=True)
    descriptor, name = tempfile.mkstemp(prefix="pw-", dir=data_dir.parent)
    try:
        with os.fdopen(descriptor, "w") as handle:
            handle.write(superuser.password)
        subprocess.run(  # noqa: S603 — PostgreSQL's own initdb, no shell
            [
                str(bin_dir / "initdb"),
                "--pgdata",
                str(data_dir),
                "--username",
                superuser.name,
                f"--pwfile={name}",
                "--auth=scram-sha-256",
                "--encoding=UTF8",
                "--locale=C",
                "--no-instructions",
            ],
            check=True,
            capture_output=True,
            timeout=120,
            env=server_environment(),
        )
    finally:
        Path(name).unlink(missing_ok=True)
    # Only TCP on 127.0.0.1, only with a password.
    (data_dir / "pg_hba.conf").write_text(
        "# Written by scripts/local_postgres.py: TCP on 127.0.0.1 only, with a password.\n"
        "host all all 127.0.0.1/32 scram-sha-256\n"
    )


@dataclass
class Server:
    """A PostgreSQL server running as a child of this process.

    Attributes:
        process: The `postgres` process.
        data_dir: Its data folder.
        port: The port it listens on, on 127.0.0.1.
        superuser: initdb's superuser.
    """

    process: subprocess.Popen[bytes]
    data_dir: Path
    port: int
    superuser: Role

    @property
    def host(self) -> str:
        """The address it listens on."""
        return HOST

    def admin(self, database: str = "postgres") -> psycopg.Connection[tuple[object, ...]]:
        """Connect as the superuser, in autocommit mode.

        Args:
            database: The database to connect to.

        Returns:
            An open connection. Close it, or use it in a `with` block.
        """
        return psycopg.connect(
            host=HOST,
            port=self.port,
            user=self.superuser.name,
            password=self.superuser.password,
            dbname=database,
            autocommit=True,
            connect_timeout=5,
        )

    def config(self, database: str, role: Role) -> DatabaseConfig:
        """Return how to reach a database on this server as a role."""
        return DatabaseConfig(
            host=HOST, port=self.port, name=database, user=role.name, password=role.password
        )

    def stop(self) -> None:
        """Stop the server: a fast shutdown, then a kill if it hangs."""
        if self.process.poll() is not None:
            return
        self.process.send_signal(signal.SIGINT)
        try:
            self.process.wait(STOP_WITHIN_SECONDS)
        except subprocess.TimeoutExpired:
            self.process.kill()
            self.process.wait(STOP_WITHIN_SECONDS)


def start_server(
    bin_dir: Path,
    data_dir: Path,
    superuser: Role,
    *,
    port: int | None = None,
    throwaway: bool = False,
    log: IO[bytes] | int = subprocess.DEVNULL,
) -> Server:
    """Start `postgres` in the foreground, as a child, and wait until it answers.

    Args:
        bin_dir: Where PostgreSQL 17 is installed.
        data_dir: A data folder made by `init_data_dir`.
        superuser: Its superuser, to check it answers.
        port: The port to listen on; a free one if None.
        throwaway: Trade durability for speed (fsync off): for data that is
            deleted when the server stops.
        log: Where the server's own log goes.

    Returns:
        The running server.
    """
    for attempt in range(3):
        chosen = port if port is not None else free_port()
        arguments = [
            str(bin_dir / "postgres"),
            "-D",
            str(data_dir),
            "-h",
            HOST,
            "-p",
            str(chosen),
            "-c",
            "unix_socket_directories=",
            # Leave DETAIL lines (row values) and failing statements (which
            # could hold a password) out of the server's own log.
            "-c",
            "log_error_verbosity=terse",
            "-c",
            "log_min_error_statement=panic",
        ]
        if throwaway:
            arguments += ["-c", "fsync=off", "-c", "synchronous_commit=off"]
            arguments += ["-c", "full_page_writes=off"]
        process = subprocess.Popen(  # noqa: S603 — no shell
            arguments, stdout=log, stderr=log, env=server_environment()
        )
        server = Server(process=process, data_dir=data_dir, port=chosen, superuser=superuser)
        if _wait_until_ready(server):
            return server
        server.stop()
        if port is not None or attempt == 2:
            break
    raise RuntimeError(f"PostgreSQL did not start in {data_dir}; is the port taken?")


def _wait_until_ready(server: Server) -> bool:
    deadline = time.monotonic() + READY_WITHIN_SECONDS
    while time.monotonic() < deadline:
        if server.process.poll() is not None:
            return False
        try:
            with server.admin():
                return True
        except psycopg.OperationalError:
            time.sleep(0.1)
    return False


def ensure_roles(server: Server, *roles: Role) -> None:
    """Create each role, or set its password if it exists. None of them is privileged.

    Args:
        server: The server.
        *roles: The roles: the owner and the app role.
    """
    with server.admin() as connection:
        for role in roles:
            exists = connection.execute(
                "SELECT 1 FROM pg_roles WHERE rolname = %s", (role.name,)
            ).fetchone()
            connection.execute(
                sql.SQL(
                    "{} ROLE {} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS PASSWORD {}"
                ).format(
                    sql.SQL("ALTER" if exists else "CREATE"),
                    sql.Identifier(role.name),
                    sql.Literal(role.password),
                )
            )


def ensure_database(
    server: Server, name: str, *, owner: str, app: str, template: str | None = None
) -> None:
    """Create the database if it doesn't exist, owned by the owner role.

    Only the app role (and the owner) may connect, and nobody may create
    objects in `public`.

    Args:
        server: The server.
        name: The database.
        owner: The owner role's name.
        app: The app role's name.
        template: A database to copy, such as a migrated template.
    """
    with server.admin() as connection:
        exists = connection.execute(
            "SELECT 1 FROM pg_database WHERE datname = %s", (name,)
        ).fetchone()
        if not exists:
            statement = sql.SQL("CREATE DATABASE {} OWNER {}").format(
                sql.Identifier(name), sql.Identifier(owner)
            )
            if template is not None:
                statement += sql.SQL(" TEMPLATE {}").format(sql.Identifier(template))
            connection.execute(statement)
        # A copy doesn't keep the template's database-level privileges.
        connection.execute(
            sql.SQL("REVOKE ALL ON DATABASE {} FROM PUBLIC").format(sql.Identifier(name))
        )
        connection.execute(
            sql.SQL("GRANT CONNECT ON DATABASE {} TO {}").format(
                sql.Identifier(name), sql.Identifier(app)
            )
        )
    with server.admin(name) as connection:
        connection.execute("REVOKE ALL ON SCHEMA public FROM PUBLIC")


def drop_database(server: Server, name: str) -> None:
    """Drop a database, closing any connection to it first."""
    with server.admin() as connection:
        connection.execute(
            sql.SQL("DROP DATABASE IF EXISTS {} WITH (FORCE)").format(sql.Identifier(name))
        )


def migrate(server: Server, database: str, *, owner: Role, app: str) -> None:
    """Run every migration not yet applied, as the owner role.

    Args:
        server: The server.
        database: The database to migrate.
        owner: The owner role.
        app: The app role's name, which the migrations grant to.
    """

    async def run() -> None:
        engine = create_database_engine(server.config(database, owner))
        try:
            await upgrade_to_head(engine, app_role=app)
        finally:
            await engine.dispose()

    asyncio.run(run())


def _start_time(pid: int) -> str | None:
    """Return when a process started, as `ps` prints it, or None if it isn't running.

    Always in the C locale: `ps` writes the date in the shell's language, and a
    run in another terminal must read the same text, or it takes this run's
    server for a leftover and stops it.
    """
    try:
        output = subprocess.run(  # noqa: S603 — fixed program and arguments, no shell
            ["ps", "-o", "lstart=", "-p", str(pid)],  # noqa: S607 — ps from PATH
            env={**os.environ, "LC_ALL": "C"},
            capture_output=True,
            text=True,
            check=False,
            timeout=10,
        ).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return None
    return output or None


def _command(pid: int) -> str:
    try:
        return subprocess.run(  # noqa: S603 — fixed program and arguments, no shell
            ["ps", "-o", "command=", "-p", str(pid)],  # noqa: S607 — ps from PATH
            capture_output=True,
            text=True,
            check=False,
            timeout=10,
        ).stdout.strip()
    except (OSError, subprocess.SubprocessError):
        return ""


def _alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        return True
    return True


def clean_leftovers(temp_root: Path | None = None, *, grace_seconds: float = 60) -> list[Path]:
    """Stop and delete the throwaway servers whose owning process is gone.

    Only folders named `taban-pg-*` directly in the temporary folder are
    looked at. A folder is a leftover when the process recorded in its
    `owner.json` no longer runs (same pid and same start time), or when it has
    no `owner.json` and is older than `grace_seconds`. Its server is stopped
    only if the process in its `postmaster.pid` runs from that very folder.

    Args:
        temp_root: The folder to look in; the system's temporary folder if None.
        grace_seconds: How old a folder without an owner must be to count.

    Returns:
        The folders deleted.
    """
    root = Path(temp_root or tempfile.gettempdir())
    removed: list[Path] = []
    for folder in sorted(root.glob(f"{THROWAWAY_PREFIX}*")):
        if not folder.is_dir() or folder.is_symlink() or folder.parent != root:
            continue
        if not _is_leftover(folder, grace_seconds):
            continue
        _stop_postmaster(folder / "data")
        shutil.rmtree(folder, ignore_errors=True)
        removed.append(folder)
    return removed


def _is_leftover(folder: Path, grace_seconds: float) -> bool:
    try:
        owner = json.loads((folder / OWNER_FILE).read_text())
    except FileNotFoundError:
        return time.time() - folder.stat().st_mtime > grace_seconds
    except (OSError, ValueError):
        return True
    pid, started = owner.get("pid"), owner.get("started")
    return not (isinstance(pid, int) and started and _start_time(pid) == started)


def _stop_postmaster(data_dir: Path) -> None:
    try:
        first = (data_dir / "postmaster.pid").read_text().splitlines()[0]
        pid = int(first)
    except (OSError, ValueError, IndexError):
        return
    # Never signal a process that isn't this folder's own server.
    if not _alive(pid) or str(data_dir) not in _command(pid):
        return
    with contextlib.suppress(ProcessLookupError):
        os.kill(pid, signal.SIGINT)
    deadline = time.monotonic() + STOP_WITHIN_SECONDS
    while _alive(pid) and time.monotonic() < deadline:
        time.sleep(0.1)
    if _alive(pid):
        with contextlib.suppress(ProcessLookupError):
            os.kill(pid, signal.SIGKILL)


@contextlib.contextmanager
def throwaway_server(log: IO[bytes] | int = subprocess.DEVNULL) -> Iterator[Server]:
    """Run a server in a new temporary folder, and delete everything when done.

    Cleans up any leftovers from killed runs first.

    Args:
        log: Where the server's own log goes.

    Yields:
        The running server. Only its superuser exists.
    """
    clean_leftovers()
    bin_dir = find_bin_dir()
    folder = Path(tempfile.mkdtemp(prefix=THROWAWAY_PREFIX))
    try:
        (folder / OWNER_FILE).write_text(
            json.dumps({"pid": os.getpid(), "started": _start_time(os.getpid())})
        )
        superuser = Role(SUPERUSER, secrets.token_urlsafe(24))
        init_data_dir(bin_dir, folder / "data", superuser)
        server = start_server(bin_dir, folder / "data", superuser, throwaway=True, log=log)
        try:
            yield server
        finally:
            server.stop()
    finally:
        shutil.rmtree(folder, ignore_errors=True)


def new_role(name: str) -> Role:
    """Return a role with a fresh random password."""
    return Role(name, secrets.token_urlsafe(24))


def _serve(arguments: argparse.Namespace) -> int:
    """`make db`: run the development server until Ctrl-C or stdin closes."""
    from taban_studio.config import OwnerSettings, Settings

    settings = Settings()
    app_password = settings.database_password.get_secret_value()
    if not app_password:
        print(
            "local_postgres: set DATABASE_PASSWORD in .env to a long random value first, "
            "e.g. the output of `openssl rand -base64 24`.",
            file=sys.stderr,
        )
        return 2
    try:
        owner_settings = OwnerSettings()  # type: ignore[call-arg]  # read from .env.owner
    except ValueError:
        print(
            "local_postgres: set DATABASE_OWNER_PASSWORD in .env.owner (see .env.owner.example).",
            file=sys.stderr,
        )
        return 2
    owner = Role(owner_settings.user, owner_settings.password.get_secret_value())
    app = Role(settings.database_user, app_password)
    bin_dir = find_bin_dir()
    root: Path = arguments.data_dir
    data_dir = root / "data"
    secret_file = root / "superuser-password"
    if not data_dir.exists():
        root.mkdir(parents=True, exist_ok=True)
        superuser = new_role(SUPERUSER)
        secret_file.touch(mode=0o600)
        secret_file.write_text(superuser.password)
        init_data_dir(bin_dir, data_dir, superuser)
    superuser = Role(SUPERUSER, secret_file.read_text().strip())
    with (root / "server.log").open("ab") as log:
        server = start_server(bin_dir, data_dir, superuser, port=settings.database_port, log=log)
        try:
            ensure_roles(server, owner, app)
            ensure_database(server, settings.database_name, owner=owner.name, app=app.name)
            migrate(server, settings.database_name, owner=owner, app=app.name)
            print(json.dumps({"database_port": server.port}), flush=True)
            print(
                f"local_postgres: PostgreSQL {PG_MAJOR} is serving {settings.database_name} on "
                f"{HOST}:{server.port}. Ctrl-C stops it.",
                file=sys.stderr,
            )
            stopped = threading.Event()
            # make studio stops its children with SIGTERM: shut down cleanly.
            signal.signal(signal.SIGTERM, lambda *_: stopped.set())
            if not sys.stdin.isatty():

                def stop_when_stdin_closes() -> None:
                    # The raw descriptor, not sys.stdin: a thread still blocked
                    # in a buffered read when Python exits makes it abort.
                    while os.read(0, 65536):
                        pass
                    stopped.set()

                threading.Thread(target=stop_when_stdin_closes, daemon=True).start()
            with contextlib.suppress(KeyboardInterrupt):
                while not stopped.is_set() and server.process.poll() is None:
                    stopped.wait(0.5)
        finally:
            server.stop()
    return 0


def _revision(arguments: argparse.Namespace) -> int:
    """`make db-revision`: draft the next migration against a throwaway server."""
    owner, app = new_role("taban_owner"), new_role("taban_app")

    async def draft(server: Server) -> Path:
        engine = create_database_engine(server.config("taban_studio", owner))
        try:
            return await write_revision(engine, message=arguments.message)
        finally:
            await engine.dispose()

    with throwaway_server() as server:
        ensure_roles(server, owner, app)
        ensure_database(server, "taban_studio", owner=owner.name, app=app.name)
        migrate(server, "taban_studio", owner=owner, app=app.name)
        path = asyncio.run(draft(server))
    print(f"wrote {path.relative_to(ROOT)}: review it, and add by hand what autogenerate can't see")
    return 0


def main(argv: list[str] | None = None) -> int:
    """Run a subcommand.

    Args:
        argv: Command-line arguments, without the program name.

    Returns:
        The process exit code.
    """
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0] if __doc__ else None)
    commands = parser.add_subparsers(dest="command", required=True)
    serve = commands.add_parser("serve", help="run the development server in .local/postgres")
    serve.add_argument(
        "--data-dir",
        type=Path,
        default=DEV_ROOT,
        help="where the server keeps its data (default: .local/postgres)",
    )
    revision = commands.add_parser("revision", help="draft the next migration")
    revision.add_argument("--message", required=True, help="what the migration does")
    arguments = parser.parse_args(argv)
    try:
        if arguments.command == "serve":
            return _serve(arguments)
        return _revision(arguments)
    except PostgresNotFoundError as error:
        print(f"local_postgres: {error}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
