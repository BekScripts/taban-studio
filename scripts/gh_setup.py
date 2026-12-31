#!/usr/bin/env -S uv run --script
# /// script
# requires-python = ">=3.13"
# dependencies = []
# ///
"""Create the GitHub labels and milestones the issue workflow uses.

Safe to run again: a label or milestone that is already right is left alone, and
one of these labels whose colour or description has drifted is put back. It
never deletes anything, and never touches a label or milestone not listed here.

`make gh-setup` runs this. Needs `gh`, signed in (`gh auth login`).

Usage:
    uv run scripts/gh_setup.py
    uv run scripts/gh_setup.py --dry-run          # say what would change
    uv run scripts/gh_setup.py --repo owner/name  # another repository
"""

import argparse
import json
import subprocess
import sys
from dataclasses import dataclass


@dataclass(frozen=True)
class Label:
    """A GitHub label.

    Attributes:
        name: Its name, such as `size:S`.
        color: Six hex digits, without the `#`.
        description: What it means, at most 100 characters (GitHub's limit).
    """

    name: str
    color: str
    description: str


@dataclass(frozen=True)
class Milestone:
    """A GitHub milestone: one phase of the roadmap.

    Attributes:
        title: The phase's heading in the roadmap.
        description: The phase's goal.
    """

    title: str
    description: str


SIZE_COLOR = "c5def5"
AREA_COLOR = "bfdadc"

LABELS = (
    Label("ready", "0e8a16", "Can start: an agent may take it"),
    Label("needs-plan", "fbca04", "Post a plan as a comment, then stop until plan-approved"),
    Label("plan-approved", "1d76db", "The orchestrator approved the plan: build it"),
    Label("in-progress", "5319e7", "An agent has it. One per area at a time"),
    Label("blocked", "b60205", "Waiting for an answer; the question is in the comments"),
    Label("size:S", SIZE_COLOR, "One session"),
    Label("size:M", SIZE_COLOR, "One or two sessions"),
    Label("size:L", SIZE_COLOR, "Split it into smaller issues before it starts"),
    Label("area:schema", AREA_COLOR, "The site file format and contracts/"),
    Label("area:database", AREA_COLOR, "Tables, migrations and repositories"),
    Label("area:api", AREA_COLOR, "Routes in src/taban_studio"),
    Label("area:studio", AREA_COLOR, "The team app"),
    Label("area:sections", AREA_COLOR, "Sections, themes and effects"),
    Label("area:builder", AREA_COLOR, "The static site builder"),
    Label("area:deploy", AREA_COLOR, "The home server"),
    Label("area:ai", AREA_COLOR, "Generation with the Claude API"),
    Label("area:publish", AREA_COLOR, "Publishing client sites"),
    Label("area:docs", AREA_COLOR, "Documentation and skills"),
    Label("area:ci", AREA_COLOR, "The gate, git hooks, make targets and workflows"),
)

MILESTONES = (
    Milestone(
        "Phase 2 — Back end and team app",
        "The team can create a client, fill in details, and shape the site by hand "
        "with live preview.",
    ),
    Milestone(
        "Phase 3 — AI generation",
        "Intake material becomes a complete draft site in minutes.",
    ),
    Milestone(
        "Phase 4 — Publish",
        "One click takes an approved site live on the client's domain.",
    ),
    Milestone(
        "Phase 5 — Operate and maintain",
        "Looking after many live sites takes minutes, which is what makes the Care Plan "
        "profitable.",
    ),
    Milestone(
        "Phase 6 — Visual editor",
        "Drag-and-drop editing on the live preview.",
    ),
)


class GhError(RuntimeError):
    """A `gh` command failed."""


def _gh(*args: str) -> str:
    try:
        result = subprocess.run(  # noqa: S603 — no shell
            ["gh", *args],  # noqa: S607 — gh from PATH
            capture_output=True,
            text=True,
            check=False,
        )
    except FileNotFoundError:
        raise GhError("gh is not installed. Install it with `brew install gh`.") from None
    if result.returncode != 0:
        raise GhError(f"gh {' '.join(args[:2])} failed: {result.stderr.strip()}")
    return result.stdout


def label_state(label: Label, existing: dict[str, Label]) -> str:
    """Say what a label needs.

    Args:
        label: The label as it should be.
        existing: The repository's labels by lowercase name: GitHub ignores case.

    Returns:
        `create`, `update` or `keep`.
    """
    found = existing.get(label.name.lower())
    if found is None:
        return "create"
    same = (found.name, found.color.lower(), found.description) == (
        label.name,
        label.color,
        label.description,
    )
    return "keep" if same else "update"


def _existing_labels(repo: str) -> dict[str, Label]:
    fields = "name,color,description"
    found = json.loads(_gh("label", "list", "--repo", repo, "--limit", "1000", "--json", fields))
    return {
        item["name"].lower(): Label(item["name"], item["color"], item["description"])
        for item in found
    }


def _existing_milestones(repo: str) -> set[str]:
    # Closed ones count too: a finished phase is not opened again.
    path = f"repos/{repo}/milestones?state=all&per_page=100"
    return set(_gh("api", "--paginate", path, "--jq", ".[].title").splitlines())


def _apply_label(repo: str, label: Label, state: str) -> None:
    details = ("--color", label.color, "--description", label.description)
    if state == "create":
        _gh("label", "create", label.name, "--repo", repo, *details)
    else:
        _gh("label", "edit", label.name, "--repo", repo, "--name", label.name, *details)


def set_up(repo: str | None, *, dry_run: bool) -> None:
    """Create or repair every label and milestone, printing one line for each.

    Args:
        repo: `owner/name`, or None for the repository of the current folder.
        dry_run: Say what would change, and change nothing.

    Raises:
        GhError: If a `gh` command fails. Running again picks up where it stopped.
    """
    name = repo or json.loads(_gh("repo", "view", "--json", "nameWithOwner"))["nameWithOwner"]
    print(f"gh-setup: {name}{' (dry run: nothing is changed)' if dry_run else ''}")
    counts = {"create": 0, "update": 0, "keep": 0}
    words = {"create": "created", "update": "updated", "keep": "already there"}
    if dry_run:
        words |= {"create": "would create", "update": "would update"}

    labels = _existing_labels(name)
    for label in LABELS:
        state = label_state(label, labels)
        if state != "keep" and not dry_run:
            _apply_label(name, label, state)
        counts[state] += 1
        print(f"  label      {label.name:<16} {words[state]}")

    titles = _existing_milestones(name)
    for milestone in MILESTONES:
        state = "keep" if milestone.title in titles else "create"
        if state == "create" and not dry_run:
            fields = (
                "-f",
                f"title={milestone.title}",
                "-f",
                f"description={milestone.description}",
            )
            _gh("api", "--method", "POST", f"repos/{name}/milestones", *fields)
        counts[state] += 1
        print(f"  milestone  {milestone.title} {words[state]}")

    print("gh-setup: " + ", ".join(f"{counts[state]} {words[state]}" for state in counts))


def main(argv: list[str] | None = None) -> int:
    """Set up the repository's labels and milestones.

    Args:
        argv: Command-line arguments, without the program name.

    Returns:
        The process exit code: 1 if a `gh` command failed.
    """
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0] if __doc__ else None)
    parser.add_argument("--repo", help="owner/name (default: the current folder's repository)")
    parser.add_argument("--dry-run", action="store_true", help="say what would change, and stop")
    args = parser.parse_args(argv)
    try:
        set_up(args.repo, dry_run=args.dry_run)
    except GhError as error:
        print(f"gh-setup: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
