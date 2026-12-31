"""`scripts/signoff.py` posts a status only for the commit that was checked.

Git is real. `make` runs a stand-in for `make check`, and `gh` notes what it is
asked to post.
"""

from __future__ import annotations

import subprocess
from dataclasses import dataclass
from typing import TYPE_CHECKING

import pytest
from signoff import main

if TYPE_CHECKING:
    from pathlib import Path

pytestmark = pytest.mark.integration


def _git(folder: Path, *args: str) -> str:
    done = subprocess.run(  # noqa: S603 — git with fixed arguments
        ["git", *args],  # noqa: S607 — git from PATH
        cwd=folder,
        capture_output=True,
        text=True,
        check=True,
    )
    return done.stdout.strip()


@dataclass(frozen=True)
class Clone:
    """A pushed, clean checkout, and what `gh api` was called with."""

    folder: Path
    calls: Path

    def head(self) -> str:
        return _git(self.folder, "rev-parse", "HEAD")

    def posted(self) -> str:
        return self.calls.read_text() if self.calls.exists() else ""

    def check_runs(self, recipe: str) -> None:
        """Make `make check` run this, and push the commit that says so."""
        (self.folder / "Makefile").write_text(f"check:\n\t@{recipe}\n")
        _git(self.folder, "commit", "--quiet", "--all", "-m", "chore: check")
        _git(self.folder, "push", "--quiet", "origin", "HEAD:main")


@pytest.fixture
def clone(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Clone:
    """A clone whose `make check` passes and changes nothing."""
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", str(tmp_path / "gitconfig"))
    # `make check` runs these tests: its own options must not reach this make.
    for name in ("MAKEFLAGS", "MFLAGS", "MAKELEVEL"):
        monkeypatch.delenv(name, raising=False)
    (tmp_path / "gitconfig").write_text(
        "[user]\nname = Test\nemail = test@taban.example\n[init]\ndefaultBranch = main\n"
    )
    calls, tools = tmp_path / "calls", tmp_path / "bin"
    tools.mkdir()
    (tools / "gh").write_text(f'#!/bin/sh\n[ "$1" = auth ] || echo "$@" >> "{calls}"\n')
    (tools / "gh").chmod(0o755)
    monkeypatch.setenv("PATH", str(tools), prepend=":")

    origin, folder = tmp_path / "origin.git", tmp_path / "taban-studio"
    _git(tmp_path, "init", "--quiet", "--bare", str(origin))
    _git(tmp_path, "clone", "--quiet", str(origin), str(folder))
    (folder / "Makefile").write_text("")
    _git(folder, "add", ".")
    monkeypatch.chdir(folder)
    found = Clone(folder, calls)
    found.check_runs("true")
    return found


def test_posts_a_green_status_for_the_commit_it_checked(clone: Clone) -> None:
    assert main([]) == 0

    assert f"/statuses/{clone.head()} " in clone.posted()
    assert "state=success" in clone.posted()


def test_posts_nothing_when_the_check_fails(clone: Clone) -> None:
    clone.check_runs("false")

    assert main([]) == 1

    assert clone.posted() == ""


@pytest.mark.parametrize("options", [[], ["--dry-run"]], ids=["", "dry run"])
def test_refuses_when_the_check_changed_a_file(
    clone: Clone, capsys: pytest.CaptureFixture[str], options: list[str]
) -> None:
    clone.check_runs("echo '# rewritten' >> Makefile")

    assert main(options) == 1

    said = capsys.readouterr().out
    assert "make check passed, but the working tree is no longer clean" in said
    assert " M Makefile" in said
    assert clone.posted() == ""


def test_refuses_when_head_moved_during_the_check(
    clone: Clone, capsys: pytest.CaptureFixture[str]
) -> None:
    clone.check_runs("git commit --quiet --allow-empty -m 'chore: meanwhile'")
    checked = clone.head()

    assert main([]) == 1

    said = capsys.readouterr().out
    assert f"make check passed, but HEAD moved from {checked[:12]} to {clone.head()[:12]}" in said
    assert clone.posted() == ""


def test_refuses_when_git_cannot_say_whether_the_tree_is_clean(
    clone: Clone, capsys: pytest.CaptureFixture[str]
) -> None:
    clone.check_runs("mv .git .git-away")

    assert main([]) == 1

    assert "git status failed" in capsys.readouterr().out
    assert clone.posted() == ""
