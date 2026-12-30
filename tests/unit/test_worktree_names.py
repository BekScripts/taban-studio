"""`scripts/worktree.py`: the branch name and ports an issue's worktree gets."""

from __future__ import annotations

import pytest
from worktree import branch_name, ports_for

pytestmark = pytest.mark.unit


@pytest.mark.parametrize(
    ("title", "expected"),
    [
        ("feat: intake form", "feat/42-intake-form"),
        ("fix(api): refuse an empty name", "fix/42-refuse-an-empty-name"),
        ("Docs: Say how to restore", "docs/42-say-how-to-restore"),
        ("feat!: new site file version", "feat/42-new-site-file-version"),
        ("Asset upload & processing", "feat/42-asset-upload-processing"),
        ("Note: café menus", "feat/42-note-cafe-menus"),
        ("feat: форма", "feat/42-task"),
    ],
)
def test_branch_is_named_from_the_issues_title(title: str, expected: str) -> None:
    assert branch_name(42, title) == expected


def test_a_given_type_beats_the_titles() -> None:
    assert branch_name(42, "feat: tidy the presets", "chore") == "chore/42-tidy-the-presets"


def test_a_long_title_is_cut_between_words() -> None:
    title = "feat: forms generated from the schema for each section's text and images"

    assert branch_name(42, title) == "feat/42-forms-generated-from-the-schema-for-each"


def test_a_title_cannot_put_anything_but_plain_characters_in_the_name() -> None:
    name = branch_name(42, "fix: ../../etc; $(rm x) --force\n`y`")

    assert name == "fix/42-etc-rm-x-force-y"


def test_two_issues_share_no_port() -> None:
    first, second = ports_for(41), ports_for(42)

    ports = {first.studio, first.api, first.database, second.studio, second.api, second.database}
    assert len(ports) == 6


def test_ports_stay_below_the_ones_the_system_hands_out() -> None:
    assert ports_for(999).database < 32_768
    assert ports_for(123_456).database < 32_768
