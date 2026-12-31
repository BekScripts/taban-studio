"""`make check-web` in a fresh checkout, with a stand-in for `pnpm`.

ESLint reads the types Next.js generates for the team app. Git ignores them, so
a fresh checkout has none until the type check writes them.
"""

from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path

import pytest

pytestmark = pytest.mark.integration

ROOT = Path(__file__).resolve().parents[2]

# Notes its arguments, one a line, with an empty line after each call. Like the
# real commands, only the type check writes the types, and lint fails without them.
PNPM = """\
#!/bin/sh
printf '%s\\n' "$@" "" >> "{folder}/calls"
case "$*" in
  *"run typecheck") touch "{folder}/next-env.d.ts" ;;
  "run lint") test -f "{folder}/next-env.d.ts" ;;
esac
"""


def test_check_web_writes_the_generated_types_before_it_lints(tmp_path: Path) -> None:
    pnpm = tmp_path / "pnpm"
    pnpm.write_text(PNPM.format(folder=tmp_path))
    pnpm.chmod(0o755)
    # `make check` runs these tests: its own options must not reach this make.
    env = {
        name: value
        for name, value in os.environ.items()
        if name not in {"MAKEFLAGS", "MFLAGS", "MAKELEVEL"}
    }

    result = subprocess.run(  # noqa: S603 — make with fixed arguments
        ["make", "check-web", f"PNPM={pnpm}"],  # noqa: S607 — make from PATH
        cwd=ROOT,
        env=env,
        capture_output=True,
        text=True,
        check=False,
    )

    calls = [call.splitlines() for call in (tmp_path / "calls").read_text().split("\n\n") if call]
    assert calls == [
        ["--recursive", "--include-workspace-root", "--if-present", "run", "typecheck"],
        ["run", "lint"],
        ["run", "format:check"],
        ["run", "test"],
    ]
    assert result.returncode == 0, result.stderr


def test_the_team_apps_type_check_generates_the_types_before_it_reads_them() -> None:
    package = json.loads((ROOT / "web/apps/studio/package.json").read_text())

    generate, check = package["scripts"]["typecheck"].split(" && ")

    assert generate.endswith("next typegen")
    assert check == "tsc --noEmit"
