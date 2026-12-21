"""Serve the API and a fake Supabase Auth, for the web side's tests and `make studio-local`.

Runs in the project environment (no PEP 723 header) because it imports the
`taban_studio` app. It starts, on 127.0.0.1 only and on free ports:

- a fake Supabase Auth (`fake_supabase_auth.py`): sign-in, refresh, sign-out
  and the published signing key, at the paths Supabase uses, with a throwaway
  key that lives only in this process;
- a throwaway PostgreSQL 17 (`local_postgres.py`), migrated, with the two
  fictional team members (`member`, `admin`) added as `make team-add` would;
- the API, built by `create_app` from ordinary settings that point
  `SUPABASE_URL` at the fake and the database settings at the throwaway
  server, connecting as its app role.

Nothing here swaps a key source or a team by a setting: the API fetches its
keys over HTTP exactly as it would from Supabase. The settings are built from
values given here alone: no `.env` file or environment variable is read
(`stack_settings`).

Only the tests, `make check-studio-browser` and `make studio-local` start it.
Nothing can be configured to point at it ahead of time: its ports are chosen
when it starts and its signing key dies with it.

When both are listening it prints one JSON line to stdout and nothing else:
`base_url` (the API), `token`, `user_id` and `email` (a valid access token for
the team member), `supabase_url`, `publishable_key`, `database_port`, and
`users`: the fixed fictional accounts with their passwords. The database's
passwords are never printed. Logs go to stderr. It serves until
its stdin closes (so a crashed test run leaves nothing listening), or until
SIGINT or SIGTERM.

Usage:
    uv run scripts/serve_test_api.py [--token-lifetime 600]
"""

import argparse
import asyncio
import json
import socket
import sys
import threading
import uuid

import structlog
import uvicorn
from fake_supabase_auth import PUBLISHABLE_KEY, USERS, start_fake_auth
from local_postgres import ensure_database, ensure_roles, migrate, new_role, throwaway_server
from pydantic import HttpUrl, SecretStr
from pydantic_settings import BaseSettings, PydanticBaseSettingsSource

from taban_studio.app import create_app, open_team_service
from taban_studio.config import Settings

HOST = "127.0.0.1"
DATABASE = "taban_studio"


class StackDatabase:
    """Where the test stack's database is, and the app role's credentials.

    Args:
        port: The throwaway server's port, on 127.0.0.1.
        user: The app role's name.
        password: The app role's password. Never printed.
    """

    def __init__(self, port: int, user: str, password: str) -> None:
        self.port = port
        self.user = user
        self._password = password

    @property
    def password(self) -> str:
        """The app role's password."""
        return self._password

    def __repr__(self) -> str:
        """Show where the database is, never its password."""
        return f"StackDatabase(port={self.port}, user={self.user!r})"


class _StackSettings(Settings):
    """The API's settings, read from the values passed in and nowhere else."""

    @classmethod
    def settings_customise_sources(
        cls,
        settings_cls: type[BaseSettings],
        init_settings: PydanticBaseSettingsSource,
        env_settings: PydanticBaseSettingsSource,
        dotenv_settings: PydanticBaseSettingsSource,
        file_secret_settings: PydanticBaseSettingsSource,
    ) -> tuple[PydanticBaseSettingsSource, ...]:
        # Not even a value given here is safe from the environment: a
        # DATABASE_PASSWORD variable, say, would beat the one passed in.
        return (init_settings,)


def stack_settings(project_url: str, issuer: str, port: int, database: StackDatabase) -> Settings:
    """Build the API's settings from these values alone.

    No environment variable and no `.env` file is read, so nothing from a
    developer's own settings (their Supabase project, their database) reaches
    the test API.

    Args:
        project_url: The fake Supabase Auth's project URL.
        issuer: The `iss` the fake puts in its tokens.
        port: The port the API's socket is bound to.
        database: The throwaway database, reached as its app role.

    Returns:
        Settings for the test environment, trusting only the fake.
    """
    return _StackSettings(
        environment="test",
        log_level="INFO",
        log_json=False,
        api_host=HOST,
        api_port=port,
        supabase_url=HttpUrl(project_url),
        auth_issuer=issuer,
        auth_audience="authenticated",
        database_host=HOST,
        database_port=database.port,
        database_name=DATABASE,
        database_user=database.user,
        database_password=SecretStr(database.password),
    )


async def seed_team(settings: Settings) -> None:
    """Add the two fictional accounts to the team, as `make team-add` would."""
    async with open_team_service(settings) as team:
        for name in ("member", "admin"):
            user = USERS[name]
            await team.add_member(user.id, user.email, name, by=None)


def main(argv: list[str] | None = None) -> int:
    """Serve the fake Supabase Auth and the API until stdin closes.

    Args:
        argv: Command-line arguments, without the program name.

    Returns:
        The process exit code: 0 once the API has stopped.
    """
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0] if __doc__ else None)
    parser.add_argument(
        "--token-lifetime",
        type=int,
        default=600,
        help="seconds the printed access token stays valid (default: 600)",
    )
    args = parser.parse_args(argv)
    # Logs to stderr: stdout carries only the one JSON line the test reads.
    structlog.configure(logger_factory=structlog.PrintLoggerFactory(sys.stderr))

    with throwaway_server(log=sys.stderr.buffer) as postgres:
        owner, app = new_role("taban_owner"), new_role("taban_app")
        ensure_roles(postgres, owner, app)
        ensure_database(postgres, DATABASE, owner=owner.name, app=app.name)
        migrate(postgres, DATABASE, owner=owner, app=app.name)
        return _serve(args, StackDatabase(postgres.port, app.name, app.password))


def _serve(args: argparse.Namespace, database: StackDatabase) -> int:
    fake = start_fake_auth()
    project_url = fake.project_url

    api_socket = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    api_socket.bind((HOST, 0))
    api_socket.listen(64)
    settings = stack_settings(project_url, fake.auth.issuer, api_socket.getsockname()[1], database)
    asyncio.run(seed_team(settings))
    server = uvicorn.Server(
        uvicorn.Config(create_app(settings), log_level="warning", access_log=False)
    )

    member = USERS["member"]
    token = fake.auth.access_token(member, str(uuid.uuid4()), lifetime=args.token_lifetime)
    # The socket is already listening, so a request sent as soon as this line
    # is read waits in the backlog instead of being refused.
    print(
        json.dumps(
            {
                "base_url": f"http://{HOST}:{api_socket.getsockname()[1]}",
                "token": token,
                "user_id": str(member.id),
                "email": member.email,
                "supabase_url": project_url,
                "publishable_key": PUBLISHABLE_KEY,
                "database_port": database.port,
                "users": {
                    name: {"id": str(user.id), "email": user.email, "password": user.password}
                    for name, user in USERS.items()
                },
            }
        ),
        flush=True,
    )

    def stop_when_stdin_closes() -> None:
        sys.stdin.buffer.read()
        server.should_exit = True

    threading.Thread(target=stop_when_stdin_closes, daemon=True).start()
    try:
        asyncio.run(server.serve(sockets=[api_socket]))
    except KeyboardInterrupt:
        # Ctrl-C in `make studio-local`: uvicorn has already shut down.
        pass
    finally:
        fake.shutdown()
        fake.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
