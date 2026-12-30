"""`taban-studio-admin`: database chores from the command line.

There is deliberately no API route for any of this. Whoever runs these
commands needs the database's credentials, which no browser ever has.

- `migrate` runs every migration not yet applied, as the owner role (from
  `.env.owner`). It is the only command that reads the owner's settings.
- `team add`, `team remove` and `team list` change or show who may use Taban
  Studio, as the app role (from `.env`). The first admin is added this way.
  Each change is written to the activity log with no actor: nobody is signed
  in on the command line.

Usage:
    taban-studio-admin migrate
    taban-studio-admin team add <user-id> <email> [--role admin]
    taban-studio-admin team remove <user-id>
    taban-studio-admin team list
"""

from __future__ import annotations

import argparse
import asyncio
import sys
from typing import TYPE_CHECKING
from uuid import UUID

import structlog
from pydantic import ValidationError

from taban_domain import StoreUnavailableError
from taban_studio.app import (
    DatabaseRoleError,
    SchemaNotCurrentError,
    migrate_database,
    open_team_service,
)
from taban_studio.config import OwnerSettings, Settings
from taban_studio.logging import configure_logging

if TYPE_CHECKING:
    from taban_domain import TeamRole

log = structlog.get_logger(__name__)


class AdminError(Exception):
    """A command could not be carried out. The message is for the person at the terminal."""


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="taban-studio-admin", description="Database chores for Taban Studio."
    )
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("migrate", help="run every migration not yet applied (owner role)")
    team = commands.add_parser("team", help="who may use Taban Studio").add_subparsers(
        dest="action", required=True
    )
    add = team.add_parser("add", help="put someone on the team, or change their email or role")
    add.add_argument("user_id", type=UUID, help="their Supabase user id")
    add.add_argument("email", help="the address they sign in with")
    add.add_argument("--role", choices=["admin", "member"], default="member")
    remove = team.add_parser("remove", help="take someone off the team")
    remove.add_argument("user_id", type=UUID, help="their Supabase user id")
    team.add_parser("list", help="show everyone on the team")
    return parser


def _write(line: str) -> None:
    sys.stdout.write(line + "\n")


async def _migrate(settings: Settings) -> None:
    try:
        owner = OwnerSettings()  # type: ignore[call-arg]  # read from .env.owner
    except ValidationError:
        raise AdminError(
            "set DATABASE_OWNER_PASSWORD in .env.owner (see .env.owner.example)"
        ) from None
    await migrate_database(settings, owner)
    log.info("database migrated")
    _write("The database has every migration.")


async def _team(settings: Settings, arguments: argparse.Namespace) -> None:
    async with open_team_service(settings) as team:
        if arguments.action == "add":
            role: TeamRole = arguments.role
            try:
                member = await team.add_member(arguments.user_id, arguments.email, role, by=None)
            except ValidationError:
                raise AdminError("that is not an email address") from None
            log.info("team member added", user_id=str(member.user_id), role=member.role)
            _write(f"{member.user_id} is on the team as {member.role}.")
        elif arguments.action == "remove":
            removed = await team.remove_member(arguments.user_id, by=None)
            if removed is None:
                raise AdminError(f"{arguments.user_id} is not on the team")
            log.info("team member removed", user_id=str(removed.user_id))
            _write(f"{removed.user_id} is off the team; their next request is refused.")
        else:
            members = await team.members()
            for member in members:
                _write(f"{member.user_id}  {member.role:<6}  {member.email}")
            _write(f"{len(members)} on the team.")


def main(argv: list[str] | None = None) -> int:
    """Run a command.

    Args:
        argv: Command-line arguments, without the program name.

    Returns:
        The process exit code: 0 on success, 1 when the command failed, 2
        when it was used wrongly.
    """
    arguments = _parser().parse_args(argv)
    try:
        settings = Settings()
    except ValidationError as error:
        sys.stderr.write(f"taban-studio-admin: the settings are invalid:\n{error}\n")
        return 2
    configure_logging(settings)
    # Logs go to stderr, so stdout carries only what the command answers.
    structlog.configure(
        logger_factory=structlog.PrintLoggerFactory(sys.stderr), cache_logger_on_first_use=False
    )
    # Migrations run as the owner and need only the app role's name, to grant
    # to it; the team commands connect as the app role.
    if arguments.command != "migrate" and not settings.database_configured:
        sys.stderr.write("taban-studio-admin: set DATABASE_PASSWORD in .env first.\n")
        return 2
    try:
        if arguments.command == "migrate":
            asyncio.run(_migrate(settings))
        else:
            asyncio.run(_team(settings, arguments))
    except AdminError as error:
        sys.stderr.write(f"taban-studio-admin: {error}.\n")
        return 1
    except StoreUnavailableError:
        sys.stderr.write(
            "taban-studio-admin: the database can't be reached. Is `make db` running?\n"
        )
        return 1
    except (DatabaseRoleError, SchemaNotCurrentError) as error:
        sys.stderr.write(f"taban-studio-admin: {error}\n")
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
