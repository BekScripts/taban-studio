"""`scripts/worktree.py` against throwaway repositories, with a stand-in for `gh`."""

from __future__ import annotations

import json
import subprocess
from dataclasses import dataclass
from pathlib import Path

import pytest
from worktree import _give_ports, main, ports_for

pytestmark = pytest.mark.integration

ROOT = Path(__file__).resolve().parents[2]

OPENER = {"login": "BekScripts"}

MAKEFILE = """\
setup:
\t@cp .env.example .env
\t@cp web/apps/studio/.env.example web/apps/studio/.env.local
"""


def _git(folder: Path, *args: str) -> str:
    return subprocess.run(  # noqa: S603 — git with fixed arguments
        ["git", *args],  # noqa: S607 — git from PATH
        cwd=folder,
        capture_output=True,
        text=True,
        check=True,
    ).stdout.strip()


@dataclass
class Clone:
    """A main checkout named like the real one, its bare origin, and what `gh` answers."""

    main: Path
    answers: Path

    def folder(self, issue: int) -> Path:
        return self.main.parent / f"taban-studio-{issue}"

    def issue(
        self,
        *labels: str,
        title: str = "feat: intake form",
        state: str = "OPEN",
        author: dict[str, str] | None = OPENER,
    ) -> None:
        answer = {
            "author": author,
            "title": title,
            "state": state,
            "labels": [{"name": label} for label in labels],
            "url": "https://github.example/taban/issues/42",
        }
        (self.answers / "issue").write_text(json.dumps(answer))

    def merged(self, *heads: str) -> None:
        pulls = [{"number": 50 + index, "headRefOid": head} for index, head in enumerate(heads)]
        (self.answers / "pr").write_text(json.dumps(pulls))


@pytest.fixture
def clone(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Clone:
    """A clone with one commit, and `gh` answering from files."""
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", str(tmp_path / "gitconfig"))
    # Removing a worktree deletes its builds under ~/.cache: never the real one.
    monkeypatch.setenv("HOME", str(tmp_path / "home"))
    (tmp_path / "gitconfig").write_text(
        "[user]\nname = Test\nemail = test@taban.example\n[init]\ndefaultBranch = main\n"
    )
    answers, tools = tmp_path / "answers", tmp_path / "bin"
    answers.mkdir()
    tools.mkdir()
    (tools / "gh").write_text(f'#!/bin/sh\ncat "{answers}/$1"\n')
    (tools / "gh").chmod(0o755)
    monkeypatch.setenv("PATH", str(tools), prepend=":")

    origin, checkout = tmp_path / "origin.git", tmp_path / "work" / "taban-studio"
    _git(tmp_path, "init", "--quiet", "--bare", str(origin))
    _git(tmp_path, "clone", "--quiet", str(origin), str(checkout))
    (checkout / "web/apps/studio").mkdir(parents=True)
    for name in (".env.example", "web/apps/studio/.env.example"):
        (checkout / name).write_text((ROOT / name).read_text())
    (checkout / "Makefile").write_text(MAKEFILE)
    (checkout / ".gitignore").write_text(".env\n.env.local\n")
    _git(checkout, "add", ".")
    _git(checkout, "commit", "--quiet", "-m", "chore: start")
    _git(checkout, "push", "--quiet", "origin", "HEAD:main")
    monkeypatch.chdir(checkout)
    found = Clone(checkout, answers)
    found.issue("ready")
    found.merged()
    return found


def _commit(folder: Path) -> str:
    (folder / "work.txt").write_text("done\n")
    _git(folder, "add", ".")
    _git(folder, "commit", "--quiet", "-m", "feat: work")
    return _git(folder, "rev-parse", "HEAD")


def test_adds_a_folder_beside_the_checkout_on_the_issues_branch(
    clone: Clone, capsys: pytest.CaptureFixture[str]
) -> None:
    assert main(["add", "42"]) == 0

    folder = clone.folder(42)
    assert _git(folder, "branch", "--show-current") == "feat/42-intake-form"
    assert capsys.readouterr().out.splitlines()[-1] == str(folder)


def test_gives_the_new_worktree_its_own_ports(clone: Clone) -> None:
    main(["add", "42"])

    ports = ports_for(42)
    env = (clone.folder(42) / ".env").read_text().splitlines()
    studio = (clone.folder(42) / "web/apps/studio/.env.local").read_text().splitlines()
    assert {f"API_PORT={ports.api}", f"DATABASE_PORT={ports.database}"} <= set(env)
    assert {
        f"TABAN_API_URL=http://127.0.0.1:{ports.api}",
        f"STUDIO_ORIGIN=http://127.0.0.1:{ports.studio}",
    } <= set(studio)


def test_keeps_a_port_set_by_hand(tmp_path: Path) -> None:
    (tmp_path / "web/apps/studio").mkdir(parents=True)
    (tmp_path / "web/apps/studio/.env.local").write_text("")
    (tmp_path / ".env").write_text("API_PORT=8123\nDATABASE_PORT=54317\n")

    _give_ports(tmp_path, ports_for(42))

    assert (tmp_path / ".env").read_text() == "API_PORT=8123\nDATABASE_PORT=20422\n"


def test_adding_again_keeps_the_work_already_there(clone: Clone) -> None:
    main(["add", "42"])
    head = _commit(clone.folder(42))

    assert main(["add", "42"]) == 0
    assert _git(clone.folder(42), "rev-parse", "HEAD") == head


def test_picks_up_a_branch_already_on_origin(clone: Clone) -> None:
    _git(clone.main, "push", "--quiet", "origin", "HEAD:refs/heads/fix/42-started-elsewhere")

    main(["add", "42"])

    assert _git(clone.folder(42), "branch", "--show-current") == "fix/42-started-elsewhere"


@pytest.mark.parametrize(
    ("labels", "state", "why"),
    [
        ((), "OPEN", "not labelled ready"),
        (("ready", "blocked"), "OPEN", "is blocked"),
        (("ready",), "CLOSED", "is closed"),
    ],
)
def test_refuses_an_issue_that_may_not_start(
    clone: Clone,
    capsys: pytest.CaptureFixture[str],
    labels: tuple[str, ...],
    state: str,
    why: str,
) -> None:
    clone.issue(*labels, state=state)

    assert main(["add", "42"]) == 1
    assert why in capsys.readouterr().err
    assert not clone.folder(42).exists()


@pytest.mark.parametrize(
    "author",
    [
        pytest.param({"login": "someone-else"}, id="another account"),
        pytest.param({"login": "BekScripts-team"}, id="a name like the owner's"),
        pytest.param({"login": "someone-else", "name": "BekScripts"}, id="the owner's name"),
        pytest.param({"login": ""}, id="a deleted account"),
        pytest.param({}, id="no login"),
        pytest.param(None, id="no author"),
    ],
)
def test_refuses_an_issue_the_owner_did_not_open_even_if_ready(
    clone: Clone, capsys: pytest.CaptureFixture[str], author: dict[str, str] | None
) -> None:
    clone.issue("ready", "plan-approved", author=author)

    assert main(["add", "42"]) == 1

    assert "not opened by BekScripts" in capsys.readouterr().err
    assert not clone.folder(42).exists()
    assert not _git(clone.main, "branch", "--list", "*/42-*")


def test_says_when_a_plan_comes_first(clone: Clone, capsys: pytest.CaptureFixture[str]) -> None:
    clone.issue("ready", "needs-plan")

    main(["add", "42"])

    assert "needs a plan first" in capsys.readouterr().out


def test_removes_a_merged_worktree_and_keeps_its_branch(clone: Clone) -> None:
    main(["add", "42"])
    clone.merged(_commit(clone.folder(42)))

    assert main(["remove", "42", "--apply"]) == 0

    assert not clone.folder(42).exists()
    assert "feat/42-intake-form" in _git(clone.main, "branch", "--list")


def test_removing_a_worktree_deletes_its_builds_and_no_other(clone: Clone) -> None:
    main(["add", "42"])
    clone.merged(_commit(clone.folder(42)))
    builds = Path.home() / ".cache/taban-studio/builds"
    (builds / "taban-studio-42/outputs").mkdir(parents=True)
    (builds / "taban-studio/outputs").mkdir(parents=True)

    assert main(["remove", "42", "--apply"]) == 0

    assert not (builds / "taban-studio-42").exists()
    assert (builds / "taban-studio").exists()


def test_prints_where_a_checkouts_builds_go(
    clone: Clone, capsys: pytest.CaptureFixture[str]
) -> None:
    assert main(["build-dir"]) == 0

    printed = capsys.readouterr().out.strip()
    assert printed == str(Path.home() / ".cache/taban-studio/builds/taban-studio")
    assert not Path(printed).is_relative_to(clone.main)


def test_removes_nothing_without_apply(clone: Clone, capsys: pytest.CaptureFixture[str]) -> None:
    main(["add", "42"])
    clone.merged(_commit(clone.folder(42)))

    assert main(["remove", "42"]) == 0

    assert "would remove" in capsys.readouterr().out
    assert clone.folder(42).exists()


def test_keeps_a_worktree_whose_pull_request_is_not_merged(
    clone: Clone, capsys: pytest.CaptureFixture[str]
) -> None:
    main(["add", "42"])

    assert main(["remove", "42", "--apply"]) == 1
    assert "no merged pull request" in capsys.readouterr().err
    assert clone.folder(42).exists()


def test_keeps_a_worktree_with_uncommitted_changes(
    clone: Clone, capsys: pytest.CaptureFixture[str]
) -> None:
    main(["add", "42"])
    clone.merged(_commit(clone.folder(42)))
    (clone.folder(42) / "more.txt").write_text("not saved\n")

    assert main(["remove", "42", "--apply"]) == 1
    assert "uncommitted changes" in capsys.readouterr().err
    assert clone.folder(42).exists()


def test_keeps_a_worktree_with_commits_made_after_the_merge(
    clone: Clone, capsys: pytest.CaptureFixture[str]
) -> None:
    main(["add", "42"])
    clone.merged(_commit(clone.folder(42)))
    (clone.folder(42) / "work.txt").write_text("more\n")
    _git(clone.folder(42), "commit", "--quiet", "-am", "feat: more")

    assert main(["remove", "42", "--apply"]) == 1
    assert "not merged" in capsys.readouterr().err
    assert clone.folder(42).exists()


def test_keeps_a_worktree_the_git_hooks_run_from(
    clone: Clone, capsys: pytest.CaptureFixture[str]
) -> None:
    main(["add", "42"])
    clone.merged(_commit(clone.folder(42)))
    hooks = clone.main / ".git/hooks"
    hooks.mkdir(exist_ok=True)
    (hooks / "pre-push").write_text(f"INSTALL_PYTHON={clone.folder(42)}/.venv/bin/python\n")

    assert main(["remove", "42", "--apply"]) == 1
    assert "every commit would fail" in capsys.readouterr().err
    assert clone.folder(42).exists()


def test_the_default_ports_it_replaces_are_the_ones_in_the_examples() -> None:
    env = (ROOT / ".env.example").read_text().splitlines()
    studio = (ROOT / "web/apps/studio/.env.example").read_text().splitlines()

    assert {"API_PORT=8000", "DATABASE_PORT=54317"} <= set(env)
    assert {
        "TABAN_API_URL=http://127.0.0.1:8000",
        "STUDIO_ORIGIN=http://127.0.0.1:3000",
    } <= set(studio)
