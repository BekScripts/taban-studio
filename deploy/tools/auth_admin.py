"""Create an account in the home server's Supabase Auth, and put it on the team.

Runs in the one-off `admin` container (`make server-user-add`), the only
client of GoTrue's admin routes. It signs a token that lasts 60 seconds with
the admin key, and asks GoTrue to create the user, already confirmed: no email
is ever sent. Then it adds the user to the team, as the app role.

The password is typed at a prompt, or read from stdin when that isn't a
terminal. It is never an argument: any user on the server can read those.

Usage:
    python auth_admin.py add <email> [--role admin]
"""

from __future__ import annotations

import argparse
import getpass
import json
import sys
import time
from pathlib import Path
from typing import Final

import httpx2
import jwt

from taban_studio.admin import main as studio_admin

AUTH_URL: Final = "http://auth.taban.internal:9999"
ADMIN_KEY: Final = Path("/run/secrets/gotrue_admin_key")
TOKEN_SECONDS: Final = 60
MIN_PASSWORD: Final = 12
MAX_PASSWORD_BYTES: Final = 72  # bcrypt reads no more, and GoTrue refuses it
PAGE: Final = 200


class AccountError(Exception):
    """The account could not be created. The message is for the person at the terminal."""


def admin_token(key: dict[str, object], *, now: int) -> str:
    """Sign a short-lived token GoTrue accepts on its admin routes.

    The API never accepts it: it refuses every shared-secret algorithm.

    Args:
        key: The `oct` JWK that GoTrue also holds, to check tokens only.
        now: The time, in seconds since 1970.

    Returns:
        The token.
    """
    return jwt.encode(
        {"role": "service_role", "iat": now, "exp": now + TOKEN_SECONDS},
        jwt.PyJWK(key).key,
        algorithm="HS256",
        headers={"kid": key["kid"]},
    )


def check_password(password: str) -> str:
    """Refuse a password GoTrue would refuse, before asking it.

    Args:
        password: What was typed.

    Returns:
        The same password.
    """
    if len(password) < MIN_PASSWORD:
        raise AccountError(f"the password needs at least {MIN_PASSWORD} characters")
    if len(password.encode()) > MAX_PASSWORD_BYTES:
        raise AccountError(f"the password may be at most {MAX_PASSWORD_BYTES} bytes long")
    return password


def read_password() -> str:
    """Ask for the password twice, or read one line when stdin isn't a terminal."""
    if not sys.stdin.isatty():
        return check_password(sys.stdin.readline().rstrip("\n"))
    password = check_password(getpass.getpass("Password (it won't show): "))
    if getpass.getpass("The same password again: ") != password:
        raise AccountError("the two passwords differ; nothing was created")
    return password


def find_user(client: httpx2.Client, email: str) -> str | None:
    """Find an account by email address.

    Args:
        client: A client for GoTrue that carries an admin token.
        email: The address.

    Returns:
        The user's id, or None.
    """
    page = 1
    while True:
        answer = client.get("/admin/users", params={"page": page, "per_page": PAGE})
        answer.raise_for_status()
        users = answer.json()["users"]
        for user in users:
            if str(user.get("email", "")).lower() == email.lower():
                return str(user["id"])
        if len(users) < PAGE:
            return None
        page += 1


def create_user(client: httpx2.Client, email: str, password: str) -> str:
    """Create a confirmed account.

    Args:
        client: A client for GoTrue that carries an admin token.
        email: The address to sign in with.
        password: The password.

    Returns:
        The new user's id.
    """
    answer = client.post(
        "/admin/users", json={"email": email, "password": password, "email_confirm": True}
    )
    if answer.is_success:
        return str(answer.json()["id"])
    # GoTrue's message says what is wrong and never repeats the password.
    try:
        reason = answer.json().get("msg", "no reason given")
    except ValueError:
        reason = "no reason given"
    raise AccountError(f"Supabase Auth refused ({answer.status_code}): {reason}")


def add(email: str, role: str) -> int:
    """Create the account if there is none, then put it on the team.

    Safe to run again: an existing account keeps its password.

    Args:
        email: The address to sign in with.
        role: `admin` or `member`.

    Returns:
        The process exit code.
    """
    key = json.loads(ADMIN_KEY.read_text(encoding="utf-8"))

    def connect() -> httpx2.Client:
        token = admin_token(key, now=int(time.time()))
        return httpx2.Client(
            base_url=AUTH_URL, headers={"Authorization": f"Bearer {token}"}, timeout=10
        )

    with connect() as client:
        user_id = find_user(client, email)
    if user_id is None:
        password = read_password()
        # A new token: typing the password may have outlasted the first.
        with connect() as client:
            user_id = create_user(client, email, password)
        sys.stdout.write(f"Created an account for {email}: {user_id}\n")
    else:
        sys.stdout.write(f"{email} already has an account, with its password unchanged.\n")
    sys.stdout.flush()
    return studio_admin(["team", "add", user_id, email, "--role", role])


def main(argv: list[str] | None = None) -> int:
    """Run a command.

    Args:
        argv: Command-line arguments, without the program name.

    Returns:
        The process exit code.
    """
    parser = argparse.ArgumentParser(prog="auth_admin", description="Accounts for Taban Studio.")
    commands = parser.add_subparsers(dest="command", required=True)
    adding = commands.add_parser("add", help="create an account and put it on the team")
    adding.add_argument("email", help="the address to sign in with")
    adding.add_argument("--role", choices=["admin", "member"], default="member")
    arguments = parser.parse_args(argv)
    try:
        return add(arguments.email, arguments.role)
    except AccountError as error:
        sys.stderr.write(f"auth_admin: {error}.\n")
    except httpx2.HTTPStatusError as error:
        sys.stderr.write(f"auth_admin: Supabase Auth answered {error.response.status_code}.\n")
    except httpx2.TransportError:
        sys.stderr.write("auth_admin: Supabase Auth can't be reached. Is the stack up?\n")
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
