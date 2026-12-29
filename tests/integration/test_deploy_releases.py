"""Updating the server and going back, in a real git checkout, with no containers."""

from __future__ import annotations

import subprocess
from datetime import UTC, datetime
from typing import TYPE_CHECKING

import pytest

import backups
import releases
import stack
from common import StackError

if TYPE_CHECKING:
    from pathlib import Path

pytestmark = pytest.mark.integration  # runs git


def git(folder: Path, *arguments: str) -> str:
    identity = ("-c", "user.name=Test", "-c", "user.email=test@taban.example")
    return subprocess.run(  # noqa: S603 — git, no shell
        ["git", "-C", str(folder), *identity, *arguments],  # noqa: S607 — git from PATH
        check=True,
        capture_output=True,
        text=True,
    ).stdout.strip()


@pytest.fixture
def done(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    """What happened, in order. Handing over to a version called broken fails."""
    happened: list[str] = []

    def hand_over(self: releases.Releases, command: str) -> None:
        happened.append(f"{command} at {git(self.root, 'log', '-1', '--format=%s')}")
        if "broken" in happened[-1]:
            raise subprocess.CalledProcessError(1, ["python"])

    def backup(self: backups.Backups) -> backups.Snapshot:
        happened.append("backup")
        return backups.Snapshot("0123456789abcdef", datetime(2026, 12, 29, tzinfo=UTC), ())

    monkeypatch.setattr(releases.Releases, "_hand_over", hand_over)
    monkeypatch.setattr(backups.Backups, "backup", backup)
    return happened


@pytest.fixture
def server(tmp_path: Path, done: list[str]) -> releases.Releases:
    """A checkout at version one, of a repository that has moved on to version two."""
    origin, checkout, config = (tmp_path / name for name in ("origin", "checkout", "config"))
    origin.mkdir()
    config.mkdir()
    git(origin, "init", "--quiet", "--initial-branch=main")
    commit(origin, "one")
    git(tmp_path, "clone", "--quiet", str(origin), str(checkout))
    commit(origin, "two")
    git(origin, "tag", "v2")
    return releases.Releases(stack.Stack(config, tag="t"), checkout)


def commit(folder: Path, name: str) -> None:
    (folder / "version").write_text(name)
    git(folder, "add", "version")
    git(folder, "commit", "--quiet", "--message", name)


@pytest.mark.parametrize("ref", ["main", "v2"])
def test_an_update_backs_up_then_hands_over_to_the_new_version(
    server: releases.Releases, done: list[str], ref: str
) -> None:
    server.update(ref)

    assert done == ["backup", "apply at two"]


def test_a_rollback_starts_the_version_before_and_leaves_the_data(
    server: releases.Releases, done: list[str]
) -> None:
    server.update("main")

    server.rollback()

    assert done == ["backup", "apply at two", "up at one"]


def test_an_update_to_the_version_that_runs_does_nothing(
    server: releases.Releases, done: list[str]
) -> None:
    server.update("main")
    done.clear()

    server.update("v2")

    assert done == []


def test_a_failed_update_says_how_to_go_back_and_can(
    server: releases.Releases, done: list[str]
) -> None:
    commit(server.root.parent / "origin", "broken")

    with pytest.raises(StackError, match="make server-rollback"):
        server.update("main")
    server.rollback()

    assert done[-1] == "up at one"


def test_a_rollback_over_a_migration_names_the_backup_to_restore(
    server: releases.Releases, monkeypatch: pytest.MonkeyPatch
) -> None:
    server.update("main")

    def refuses(self: releases.Releases, command: str) -> None:
        raise subprocess.CalledProcessError(1, ["python"])

    monkeypatch.setattr(releases.Releases, "_hand_over", refuses)

    with pytest.raises(StackError, match=r"server-restore SNAPSHOT=0123456789ab$"):
        server.rollback()


def test_refuses_to_update_a_checkout_with_changes(
    server: releases.Releases, done: list[str]
) -> None:
    (server.root / "version").write_text("edited")

    with pytest.raises(StackError, match="changes of its own"):
        server.update("main")

    assert done == []


@pytest.mark.parametrize("ref", ["nothing", "--force"])
def test_refuses_a_version_that_does_not_exist(
    server: releases.Releases, done: list[str], ref: str
) -> None:
    with pytest.raises(StackError, match=r"there is no|not a version"):
        server.update(ref)

    assert done == []


def test_refuses_to_go_back_when_nothing_was_updated(server: releases.Releases) -> None:
    with pytest.raises(StackError, match="nothing to go back to"):
        server.rollback()


def test_the_timers_are_only_installed_from_where_they_point(server: releases.Releases) -> None:
    with pytest.raises(StackError, match="/opt/taban-studio"):
        server.install_timers()


def test_one_command_waits_for_another(tmp_path: Path) -> None:
    from common import exclusive

    with (
        exclusive(tmp_path / "lock"),
        pytest.raises(StackError, match="still running"),
        exclusive(tmp_path / "lock", wait=0),
    ):
        pass

    with exclusive(tmp_path / "lock", wait=0):
        pass
