#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.13"
# dependencies = []
# ///
"""Give each GitHub issue its own git worktree, and remove it once it is merged.

- `add` (`make worktree`): creates `taban-studio-<issue>` beside the main
  checkout, on a branch named from the issue, runs `make setup` there, and gives
  its `.env` files ports of their own. Safe to run again: it picks up a folder
  or a branch that is already there.
- `remove` (`make worktree-remove`): deletes that folder, only when its pull
  request is merged and nothing in it would be lost. The branch stays.
- `build-dir` (`make setup`): prints where a checkout's builds go, outside it:
  `~/.cache/taban-studio/builds/<checkout folder>`. `remove` deletes it too.
- `hooks` (`make setup`): installs the git hooks. Every worktree of a clone
  shares one set of hooks, and pre-commit writes the path of the environment
  that installed them into each. They must run from the main checkout's, or
  removing a worktree would break every commit in all the others.

Needs `gh`, signed in, except for `hooks`.

Usage:
    uv run scripts/worktree.py add 42 [--type fix] [--base origin/main]
    uv run scripts/worktree.py remove 42            # say what would happen
    uv run scripts/worktree.py remove 42 --apply
    uv run scripts/worktree.py build-dir
    uv run scripts/worktree.py hooks
"""

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import unicodedata
from dataclasses import dataclass
from pathlib import Path

FOLDER_PREFIX = "taban-studio-"
# The one account whose issues are worked: the repository is public (AGENTS.md).
OWNER = "BekScripts"
TYPES = ("feat", "fix", "refactor", "test", "docs", "chore", "ci", "perf")
DEFAULT_TYPE = "feat"
SLUG_LENGTH = 40
HOOKS = ("pre-commit", "pre-push")


class WorktreeError(RuntimeError):
    """Something stops this; the message says what to do."""


@dataclass(frozen=True)
class Ports:
    """The ports a worktree's `make studio`, `make db` and API use.

    Attributes:
        studio: The team app.
        api: The API.
        database: The development database.
    """

    studio: int
    api: int
    database: int


def ports_for(issue: int) -> Ports:
    """Return the ports for an issue's worktree.

    They sit in 20000 to 29999: clear of the main checkout's ports, and below the
    ones the system hands out to programs that ask for any free port.

    Args:
        issue: The issue's number.
    """
    first = 20_000 + issue % 1_000 * 10
    return Ports(studio=first, api=first + 1, database=first + 2)


def branch_name(issue: int, title: str, kind: str | None = None) -> str:
    """Name an issue's branch: `<type>/<issue>-short-name`.

    Args:
        issue: The issue's number.
        title: Its title, such as `fix(api): refuse an empty name`.
        kind: The type, over the one the title starts with. With neither, `feat`.

    Returns:
        The branch name. Only lowercase letters, digits, `-` and one `/`,
        whatever the title holds.
    """
    prefix = re.match(r"\s*([a-z]+)(?:\([^)]*\))?!?:\s*(.*)", title, re.IGNORECASE | re.DOTALL)
    text = title
    if prefix and prefix[1].lower() in TYPES:
        kind, text = kind or prefix[1].lower(), prefix[2]
    ascii_text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_text.lower()).strip("-")
    if len(slug) > SLUG_LENGTH:
        slug = slug[: SLUG_LENGTH + 1].rpartition("-")[0] or slug[:SLUG_LENGTH]
    return f"{kind or DEFAULT_TYPE}/{issue}-{slug or 'task'}"


def _environment() -> dict[str, str]:
    # Not this script's own environment, and not the repository of a git hook
    # this may be running under: both would follow us into the new folder.
    return {
        name: value
        for name, value in os.environ.items()
        if name != "VIRTUAL_ENV" and not name.startswith("GIT_")
    }


def _ask(*command: str, cwd: Path | None = None) -> str:
    """Run a command and return its output, or raise with what it said."""
    try:
        result = subprocess.run(  # noqa: S603 — no shell
            command, cwd=cwd, env=_environment(), capture_output=True, text=True, check=False
        )
    except FileNotFoundError:
        raise WorktreeError(f"{command[0]} is not installed.") from None
    if result.returncode != 0:
        said = result.stderr.strip() or f"exit code {result.returncode}"
        raise WorktreeError(f"`{' '.join(command[:3])}` failed: {said}")
    return result.stdout.strip()


def _run(*command: str, cwd: Path) -> None:
    """Run a command with its output on screen, or raise."""
    # Our own lines first: ours may be buffered, the command's are not.
    sys.stdout.flush()
    if subprocess.run(command, cwd=cwd, env=_environment(), check=False).returncode != 0:  # noqa: S603
        raise WorktreeError(f"`{' '.join(command)}` failed in {cwd}; see above.")


def _worktrees() -> dict[Path, str | None]:
    """Return every worktree's folder and branch. The main checkout comes first."""
    found: dict[Path, str | None] = {}
    folder: Path | None = None
    for line in _ask("git", "worktree", "list", "--porcelain").splitlines():
        key, _, value = line.partition(" ")
        if key == "worktree":
            folder = Path(value)
            found[folder] = None
        elif key == "branch" and folder is not None:
            found[folder] = value.removeprefix("refs/heads/")
    return found


def _main_checkout() -> Path:
    return next(iter(_worktrees()))


def builds_folder(checkout: Path) -> Path:
    """Return where a checkout's builds go: outside the repository, by its folder's name.

    Args:
        checkout: The main checkout or a worktree.

    Returns:
        `~/.cache/taban-studio/builds/<checkout folder>`, which `BUILD_DIR` names.
    """
    return Path.home() / ".cache/taban-studio/builds" / checkout.name


def _folder(main: Path, issue: int) -> Path:
    return main.parent / f"{FOLDER_PREFIX}{issue}"


def _issue_title(main: Path, issue: int) -> tuple[str, set[str]]:
    """Return an issue's title and labels, refusing one that may not start."""
    fields = "title,state,labels,url,author"
    found = json.loads(_ask("gh", "issue", "view", str(issue), "--json", fields, cwd=main))
    labels = {label["name"] for label in found["labels"]}
    if "/issues/" not in found["url"]:
        raise WorktreeError(f"#{issue} is a pull request, not an issue.")
    # An author that is missing is refused like any other account.
    if (found.get("author") or {}).get("login") != OWNER:
        raise WorktreeError(
            f"#{issue} was not opened by {OWNER}, so it is never worked, whatever its labels. "
            "Report it."
        )
    if found["state"] != "OPEN":
        raise WorktreeError(f"#{issue} is closed.")
    if "blocked" in labels:
        raise WorktreeError(f"#{issue} is blocked; its comments say on what.")
    if "ready" not in labels:
        raise WorktreeError(f"#{issue} is not labelled ready, so it can't start yet.")
    return found["title"], labels


def _add_folder(main: Path, folder: Path, issue: int, name: str, base: str) -> None:
    """Create the worktree, on the issue's branch if it has one already."""
    pattern = f"*/{issue}-*"
    local = _ask("git", "branch", "--list", pattern, "--format=%(refname:short)", cwd=main)
    remote = _ask(
        "git", "branch", "--remotes", "--list", f"origin/{pattern}", "--format=%(refname:lstrip=3)",
        cwd=main,
    )  # fmt: skip
    branches = sorted({*local.split(), *remote.split()})
    if len(branches) > 1:
        raise WorktreeError(
            f"#{issue} has several branches ({', '.join(branches)}). Add the one you want "
            f"yourself: git worktree add {folder} <branch>"
        )
    if not branches:
        print(f"worktree: new branch {name}, from {base}")
        _run("git", "worktree", "add", "--no-track", "-b", name, str(folder), base, cwd=main)
        return
    print(f"worktree: using the branch #{issue} already has, {branches[0]}")
    # With no local branch, git creates one that tracks origin's.
    _run("git", "worktree", "add", str(folder), branches[0], cwd=main)


def _give_ports(folder: Path, ports: Ports) -> None:
    """Replace the default ports in the new `.env` files, and nothing else.

    A line that no longer holds the default was set by hand, and stays.
    """
    lines = {
        folder / ".env": {
            "API_PORT=8000": f"API_PORT={ports.api}",
            "DATABASE_PORT=54317": f"DATABASE_PORT={ports.database}",
        },
        folder / "web/apps/studio/.env.local": {
            "TABAN_API_URL=http://127.0.0.1:8000": f"TABAN_API_URL=http://127.0.0.1:{ports.api}",
            "STUDIO_ORIGIN=http://127.0.0.1:3000": f"STUDIO_ORIGIN=http://127.0.0.1:{ports.studio}",
        },
    }
    for path, changes in lines.items():
        old = path.read_text().splitlines()
        path.write_text("".join(f"{changes.get(line, line)}\n" for line in old))


def add(issue: int, *, kind: str | None = None, base: str = "origin/main") -> Path:
    """Create an issue's worktree and set it up.

    Args:
        issue: The issue's number.
        kind: The branch's type, over the one the issue's title starts with.
        base: What a new branch starts from.

    Returns:
        The worktree's folder.

    Raises:
        WorktreeError: If the issue may not start, or a step fails. Running it
            again picks up where it stopped.
    """
    main = _main_checkout()
    title, labels = _issue_title(main, issue)
    folder = _folder(main, issue)
    _ask("git", "fetch", "--quiet", "origin", cwd=main)
    if folder in _worktrees():
        print(f"worktree: {folder} is already there; running its setup again")
    elif folder.exists():
        raise WorktreeError(f"{folder} exists and is not a worktree of this repository.")
    else:
        _add_folder(main, folder, issue, branch_name(issue, title, kind), base)
    _run("make", "setup", cwd=folder)
    ports = ports_for(issue)
    _give_ports(folder, ports)

    print()
    if "needs-plan" in labels and "plan-approved" not in labels:
        print(
            f"worktree: #{issue} needs a plan first. Post it as a comment on the issue, and stop."
        )
    print(
        f"worktree: ports for make studio, unless you set others: team app {ports.studio}, "
        f"API {ports.api}, database {ports.database}"
    )
    print(f"worktree: {_worktrees()[folder]} is ready in\n{folder}")
    return folder


def _contains(main: Path, commit: str, other: str) -> bool:
    """Whether `commit` is part of `other`. False if `other` isn't in this clone."""
    result = subprocess.run(  # noqa: S603 — no shell
        ["git", "merge-base", "--is-ancestor", commit, other],  # noqa: S607 — git from PATH
        cwd=main,
        env=_environment(),
        capture_output=True,
        check=False,
    )
    return result.returncode == 0


def _hooks_folder(main: Path) -> Path:
    path = _ask("git", "rev-parse", "--path-format=absolute", "--git-path", "hooks", cwd=main)
    return Path(path)


def _hooks_run_from(main: Path, checkout: Path) -> bool:
    """Whether any installed hook runs from this checkout's environment."""
    python = f"INSTALL_PYTHON={checkout}/.venv/"
    paths = [_hooks_folder(main) / name for name in HOOKS]
    return any(python in path.read_text() for path in paths if path.is_file())


def remove(issue: int, *, apply: bool) -> None:
    """Delete an issue's worktree, if its pull request is merged.

    Args:
        issue: The issue's number.
        apply: Delete it. Otherwise only check, and say what would happen.

    Raises:
        WorktreeError: If it isn't merged, or deleting it would lose something.
    """
    worktrees = _worktrees()
    main = next(iter(worktrees))
    folder = _folder(main, issue)
    if folder == main or folder not in worktrees:
        raise WorktreeError(f"there is no worktree at {folder}.")
    if Path.cwd().resolve().is_relative_to(folder.resolve()):
        raise WorktreeError(f"you are inside it. Run this from {main}.")
    branch = worktrees[folder]
    if branch is None:
        raise WorktreeError(f"{folder} is not on a branch, so its pull request can't be found.")
    if _ask("git", "status", "--porcelain", cwd=folder):
        raise WorktreeError(f"{folder} has uncommitted changes. Commit or discard them first.")

    fields = ("--state", "merged", "--json", "number,headRefOid")
    merged = json.loads(_ask("gh", "pr", "list", "--head", branch, *fields, cwd=main))
    if not merged:
        raise WorktreeError(f"{branch} has no merged pull request yet.")
    _ask("git", "fetch", "--quiet", "origin", cwd=main)
    head = _ask("git", "rev-parse", "HEAD", cwd=folder)
    safe = ["origin/main", *(pull["headRefOid"] for pull in merged)]
    if not any(_contains(main, head, commit) for commit in safe):
        raise WorktreeError(f"{branch} has commits that were not merged. Push them, or drop them.")
    if _hooks_run_from(main, folder):
        raise WorktreeError(
            f"the git hooks run from {folder}, so every commit would fail without it. "
            f"Run `make setup` in {main} first."
        )

    pull = f"#{merged[0]['number']}"
    if not apply:
        print(f"worktree: would remove {folder} ({branch}, merged in {pull}). --apply does it.")
        return
    _run("git", "worktree", "remove", str(folder), cwd=main)
    # Its builds are outside it (BUILD_DIR), so git leaves them behind.
    shutil.rmtree(builds_folder(folder), ignore_errors=True)
    print(
        f"worktree: removed {folder} ({branch}, merged in {pull}), and its builds. "
        "The local branch stays."
    )


def install_hooks() -> None:
    """Install the commit and push hooks, run by the main checkout's environment.

    Raises:
        WorktreeError: In a worktree, if the main checkout was never set up.
    """
    here = Path(_ask("git", "rev-parse", "--show-toplevel"))
    main = _main_checkout()
    if here == main:
        _run("uv", "run", "pre-commit", "install", "--install-hooks", cwd=here)
        return
    # The tools this branch's hooks need. Writes nothing under .git.
    _run("uv", "run", "pre-commit", "install-hooks", cwd=here)
    if all(
        path.is_file() and f"INSTALL_PYTHON={main}/.venv/" in path.read_text()
        for path in (_hooks_folder(main) / name for name in HOOKS)
    ):
        print(f"the git hooks already run from {main}")
        return
    python = main / ".venv/bin/python"
    if not python.is_file():
        raise WorktreeError(f"set up the main checkout first: run `make setup` in {main}.")
    _run(str(python), "-m", "pre_commit", "install", cwd=here)


def main(argv: list[str] | None = None) -> int:
    """Run a subcommand.

    Args:
        argv: Command-line arguments, without the program name.

    Returns:
        The process exit code: 1 if something stopped it.
    """
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0] if __doc__ else None)
    commands = parser.add_subparsers(dest="command", required=True)
    adding = commands.add_parser("add", help="create an issue's worktree and set it up")
    adding.add_argument("issue", type=int, help="the issue's number")
    adding.add_argument(
        "--type", choices=TYPES, help="the branch's type (default: from the title, or feat)"
    )
    adding.add_argument(
        "--base", default="origin/main", help="what a new branch starts from (default: origin/main)"
    )
    removing = commands.add_parser("remove", help="delete a merged issue's worktree")
    removing.add_argument("issue", type=int, help="the issue's number")
    removing.add_argument("--apply", action="store_true", help="delete it (default: only check)")
    commands.add_parser("build-dir", help="print where this checkout's builds go")
    commands.add_parser("hooks", help="install the git hooks")
    args = parser.parse_args(argv)
    try:
        if args.command == "add":
            add(args.issue, kind=args.type, base=args.base)
        elif args.command == "remove":
            remove(args.issue, apply=args.apply)
        elif args.command == "build-dir":
            print(builds_folder(Path(_ask("git", "rev-parse", "--show-toplevel"))))
        else:
            install_hooks()
    except WorktreeError as error:
        print(f"worktree: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
