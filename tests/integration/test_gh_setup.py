"""`scripts/gh_setup.py`, with a stand-in for `gh` that keeps what it is told to create."""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

import pytest
from gh_setup import LABELS, MILESTONES, main

pytestmark = pytest.mark.integration

ROOT = Path(__file__).resolve().parents[2]

FAKE_GH = """\
#!{python}
import json, pathlib, sys
args, store = sys.argv[1:], pathlib.Path({store!r})
state = json.loads(store.read_text())
def after(flag):
    return args[args.index(flag) + 1]
if args[:2] == ["label", "list"]:
    print(json.dumps(state["labels"]))
elif args[0] == "label":
    label = {{"name": args[2], "color": after("--color"), "description": after("--description")}}
    others = [found for found in state["labels"] if found["name"].lower() != args[2].lower()]
    state["labels"] = [*others, label]
    state["writes"] += 1
elif "POST" in args:
    fields = dict(value.split("=", 1) for value in args if value.startswith(("title=", "desc")))
    state["milestones"].append(fields["title"])
    state["writes"] += 1
elif args[0] == "api":
    print("\\n".join(state["milestones"]))
store.write_text(json.dumps(state))
"""


@pytest.fixture
def store(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """What the stand-in repository holds: one label of its own, and no milestone."""
    path = tmp_path / "store.json"
    own = {"name": "bug", "color": "d73a4a", "description": "Something isn't working"}
    path.write_text(json.dumps({"labels": [own], "milestones": [], "writes": 0}))
    tools = tmp_path / "bin"
    tools.mkdir()
    (tools / "gh").write_text(FAKE_GH.format(python=sys.executable, store=str(path)))
    (tools / "gh").chmod(0o755)
    monkeypatch.setenv("PATH", str(tools), prepend=":")
    return path


def _run(*extra: str) -> int:
    return main(["--repo", "taban/example", *extra])


def test_creates_every_label_and_milestone_and_keeps_the_others(store: Path) -> None:
    assert _run() == 0

    state = json.loads(store.read_text())
    assert {label["name"] for label in state["labels"]} == {
        "bug",
        *(label.name for label in LABELS),
    }
    assert state["milestones"] == [milestone.title for milestone in MILESTONES]


def test_a_second_run_changes_nothing(store: Path) -> None:
    _run()
    before = json.loads(store.read_text())

    assert _run() == 0
    assert json.loads(store.read_text()) == before


def test_puts_back_a_label_whose_colour_was_changed(store: Path) -> None:
    _run()
    state = json.loads(store.read_text())
    ready = next(label for label in state["labels"] if label["name"] == "ready")
    ready["color"] = "000000"
    store.write_text(json.dumps(state))

    _run()

    labels = {label["name"]: label for label in json.loads(store.read_text())["labels"]}
    assert labels["ready"]["color"] == "0e8a16"


def test_a_dry_run_writes_nothing(store: Path) -> None:
    assert _run("--dry-run") == 0
    assert json.loads(store.read_text())["writes"] == 0


def test_descriptions_fit_githubs_limit() -> None:
    assert [label.name for label in LABELS if len(label.description) > 100] == []


def test_milestones_are_named_as_in_the_roadmap() -> None:
    roadmap = (ROOT / "docs/reference/site-system-roadmap.md").read_text()
    phases = re.findall(r"^### (Phase [2-6] — .+)$", roadmap, re.MULTILINE)

    assert [milestone.title for milestone in MILESTONES] == phases


def test_the_issue_form_offers_exactly_the_area_labels() -> None:
    form = (ROOT / ".github/ISSUE_TEMPLATE/task.yml").read_text()
    offered = re.findall(r"^\s+- (area:\w+)$", form, re.MULTILINE)

    assert offered == [label.name for label in LABELS if label.name.startswith("area:")]
