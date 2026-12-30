"""Prove a lost server can be brought back from the password manager alone.

`make stack-restore-from-s3`, run once from the Mac after the server's first
backup (ADR 0023). It asks for the four values the password manager holds,
restores the newest backup from the bucket into a new stack on this computer,
with new secrets, and signs in to it. Nothing comes from the server.

The restored data is real client data. It stays in Docker volumes that are
deleted when this ends, however it ends, and no port is published. The four
values are written to one file only you can read, under `.local/`, deleted with
the rest. In the bucket, only restic's lock comes and goes.

Usage:
    uv run scripts/restore_from_s3.py
"""

from __future__ import annotations

import argparse
import getpass
import os
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Final

ROOT: Final = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "deploy"))

import stack as server  # noqa: E402 — deploy/ is not a package
from backups import Backups, describe  # noqa: E402
from common import StackError, complaint  # noqa: E402

PROJECT: Final = "taban-studio-from-s3"
CONFIG: Final = ROOT / ".local" / "restore-from-s3"

ASKED: Final = (
    ("RESTIC_REPOSITORY", "Repository (s3:s3.<region>.amazonaws.com/<bucket>): ", False),
    ("RESTIC_PASSWORD", "The backups' password (it won't show): ", True),
    ("AWS_ACCESS_KEY_ID", "Access key id: ", False),
    ("AWS_SECRET_ACCESS_KEY", "Secret access key (it won't show): ", True),
)


def ask() -> dict[str, str]:
    """Ask for the four values, hiding the two that are secret."""
    return {
        name: (getpass.getpass(prompt) if hidden else input(prompt)).strip()
        for name, prompt, hidden in ASKED
    }


def write_private(path: Path, settings: dict[str, str]) -> None:
    """Write a settings file only its owner can read."""
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
        handle.writelines(f"{name}={value}\n" for name, value in settings.items())


def restore(copy: server.Stack) -> None:
    """Ask for everything, restore the newest backup and sign in to it."""
    print("From the password manager, and nowhere else:")
    write_private(copy.config / "backup.env", ask())
    # Only so the settings are complete: the team app doesn't start here.
    write_private(copy.config / "server.env", {"STUDIO_ORIGIN": "https://taban.restore.invalid"})
    backups = Backups(copy)
    backups.require_settings()
    # The keys are tried before anything else is asked or built.
    snapshot = backups.find("latest")
    print(f"The keys work. The newest backup is {snapshot}.")
    print("Your Taban Studio account, to read the restored copy:")
    email = input("Email: ").strip()
    password = getpass.getpass("Password (it won't show): ")
    found = backups.rehearse(snapshot.id, email, password)
    print(f"\nBackup {snapshot} is restored, and you could sign in to it.")
    print(f"It holds {describe(found)}:")
    for name in sorted(found["clients"].values()):
        print(f"  {name}")
    print("Check that these are the clients you expect.")


def main(argv: list[str] | None = None) -> int:
    """Run the test, then delete everything it made.

    Args:
        argv: Command-line arguments, without the program name.

    Returns:
        The process exit code.
    """
    argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0]).parse_args(argv)
    copy = server.Stack(CONFIG, PROJECT)
    copy.discard()
    shutil.rmtree(CONFIG, ignore_errors=True)
    CONFIG.mkdir(mode=0o700, parents=True)
    try:
        restore(copy)
    except StackError as error:
        print(f"restore-from-s3: {error}.", file=sys.stderr)
        return 1
    except subprocess.CalledProcessError as error:
        print(f"restore-from-s3: failed. {complaint(error)}", file=sys.stderr)
        return 1
    finally:
        copy.discard()
        shutil.rmtree(CONFIG, ignore_errors=True)
        print("The restored copy and the keys are deleted from this computer.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
