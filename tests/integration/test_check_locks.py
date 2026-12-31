"""`make check-locks` finds a stale lockfile, and changes nothing.

`uv run` and `pnpm run` rewrite a stale lockfile and carry on, so without this
check the gate passes on a lockfile that isn't the committed one (ADR 0031).
"""

from __future__ import annotations

import os
import re
import shutil
import subprocess
from pathlib import Path

import pytest

pytestmark = pytest.mark.integration

ROOT = Path(__file__).resolve().parents[2]
READ = (
    "Makefile",
    ".python-version",
    "uv.lock",
    "pyproject.toml",
    "packages/*/pyproject.toml",
    "web/package.json",
    "web/pnpm-lock.yaml",
    "web/pnpm-workspace.yaml",
    "web/apps/*/package.json",
    "web/packages/*/package.json",
)
"""All that the two package managers read to compare a lockfile."""


@pytest.fixture
def checkout(tmp_path: Path) -> Path:
    """A copy of the files that say what is installed, with a node_modules."""
    copy = tmp_path / "checkout"
    for pattern in READ:
        for path in ROOT.glob(pattern):
            target = copy / path.relative_to(ROOT)
            target.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(path, target)
    (copy / "web/node_modules").mkdir()
    (copy / "web/node_modules/kept.txt").write_text("installed before\n")
    return copy


def _check_locks(checkout: Path) -> subprocess.CompletedProcess[str]:
    # `make check` runs these tests: its own options must not reach this make.
    # UV_FROZEN, which the hosted jobs set, must not turn the check off.
    ours = {"MAKEFLAGS", "MFLAGS", "MAKELEVEL"}
    env = {name: value for name, value in os.environ.items() if name not in ours}
    return subprocess.run(
        ["make", "check-locks"],  # noqa: S607 — make from PATH
        cwd=checkout,
        env={**env, "UV_FROZEN": "1"},
        capture_output=True,
        text=True,
        check=False,
    )


def _files(folder: Path) -> dict[str, bytes]:
    return {
        str(path.relative_to(folder)): path.read_bytes()
        for path in folder.rglob("*")
        if path.is_file()
    }


def _change(manifest: Path, requirement: str, new: str) -> None:
    text, found = re.subn(requirement, new, manifest.read_text())
    assert found == 1
    manifest.write_text(text)


def test_passes_when_both_lockfiles_are_up_to_date(checkout: Path) -> None:
    before = _files(checkout)

    result = _check_locks(checkout)

    assert result.returncode == 0, result.stdout + result.stderr
    assert _files(checkout) == before


@pytest.mark.parametrize(
    ("manifest", "requirement", "new", "uv_passed"),
    [
        ("pyproject.toml", r'"structlog>=[^"]+"', '"structlog>=1"', False),
        ("web/package.json", r'"prettier": "[^"]+"', '"prettier": ">=1"', True),
    ],
    ids=["uv.lock", "pnpm-lock.yaml"],
)
def test_refuses_a_stale_lockfile_and_writes_nothing(
    checkout: Path, manifest: str, requirement: str, new: str, uv_passed: bool
) -> None:
    _change(checkout / manifest, requirement, new)
    before = _files(checkout)

    result = _check_locks(checkout)

    assert result.returncode != 0
    # make prints each command before it runs it, and stops at the first that fails.
    assert ("install --frozen-lockfile" in result.stdout) is uv_passed
    assert _files(checkout) == before
