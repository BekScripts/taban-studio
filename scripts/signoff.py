#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.13"
# dependencies = []
# ///
"""Run `make check` and post a green `local/make-check` status to GitHub for HEAD.

The status is the pull request's visible sign that the local gate passed (ADR
0009); hosted CI is only compared with it (ADR 0032). It is posted for the exact
commit that was checked, so the working tree must be clean and HEAD must already
be on `origin`, and both must still be so when `make check` ends (ADR 0031). The
status carries no machine name, username or path.

`make signoff` runs this. Needs `gh`, signed in (`gh auth login`).

Usage:
    uv run scripts/signoff.py
    uv run scripts/signoff.py --dry-run   # check everything, post nothing
"""

import argparse
import shutil
import subprocess

CONTEXT = "local/make-check"
DESCRIPTION = "make check passed locally"


def _run(*args: str) -> subprocess.CompletedProcess[str]:
    return subprocess.run(args, capture_output=True, text=True, check=False)  # noqa: S603


def _problem() -> str | None:
    """Return why HEAD cannot be signed off yet, or None if it can."""
    if shutil.which("gh") is None:
        return "gh is not installed. Install it (brew install gh), run 'gh auth login', then retry."
    if _run("gh", "auth", "status").returncode != 0:
        return "gh is not signed in. Run 'gh auth login', then retry."
    if _run("git", "status", "--porcelain").stdout.strip():
        return (
            "The working tree has uncommitted changes, so 'make check' would not be checking "
            "HEAD. Commit or stash them, push, then retry."
        )
    if _run("git", "fetch", "--quiet", "origin").returncode != 0:
        return "Could not fetch from origin. Check your network and access, then retry."
    if not _run("git", "branch", "--remotes", "--contains", "HEAD").stdout.strip():
        return "HEAD is not on origin yet. Push it first (git push), then retry."
    return None


def _changed_since(sha: str) -> str | None:
    """Return why `make check` may not have checked `sha`, or None if it did."""
    status = _run("git", "status", "--porcelain")
    if status.returncode != 0:
        return f"git status failed:\n{status.stderr}"
    if status.stdout:
        return (
            "the working tree is no longer clean, so what it checked is not "
            f"{sha[:12]}. These changed while it ran:\n{status.stdout}"
        )
    head = _run("git", "rev-parse", "HEAD").stdout.strip()
    if head != sha:
        return f"HEAD moved from {sha[:12]} to {head[:12]} while it ran."
    return None


def main(argv: list[str] | None = None) -> int:
    """Check, then post the status.

    Args:
        argv: Command-line arguments, without the program name.

    Returns:
        0 when the status was posted (or would be, with --dry-run); 1 otherwise.
    """
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0] if __doc__ else None)
    parser.add_argument(
        "--dry-run", action="store_true", help="run every check but do not post the status"
    )
    args = parser.parse_args(argv)

    if problem := _problem():
        print(f"signoff: {problem}")
        return 1
    sha = _run("git", "rev-parse", "HEAD").stdout.strip()

    print(f"signoff: running make check for {sha[:12]}")
    if subprocess.run(["make", "check"], check=False).returncode != 0:  # noqa: S607
        print("signoff: make check failed; nothing was posted.")
        return 1
    if changed := _changed_since(sha):
        print(f"signoff: nothing was posted. make check passed, but {changed}")
        return 1

    if args.dry_run:
        print(f"signoff: make check passed; --dry-run, so no status was posted for {sha[:12]}.")
        return 0
    posted = _run(
        "gh",
        "api",
        "--method",
        "POST",
        f"repos/{{owner}}/{{repo}}/statuses/{sha}",
        "-f",
        "state=success",
        "-f",
        f"context={CONTEXT}",
        "-f",
        f"description={DESCRIPTION}",
    )
    if posted.returncode != 0:
        print(f"signoff: make check passed, but posting the status failed:\n{posted.stderr}")
        return 1
    print(f"signoff: posted {CONTEXT} = success for {sha}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
