"""`make check` covers every check the hosted workflows run (ADR 0031).

A hosted run costs money, so it must never be the only way to find a fault, and
nothing may start one but a person. This reads the workflows and the Makefile:
a check added to a workflow alone fails here.

Steps that use an action (`uses:`) set things up or upload files. They aren't
looked at, except those that install the web side, which some checks can't run
without.
"""

from __future__ import annotations

import re
import tomllib
from pathlib import Path
from typing import Any, Final

import pytest
import yaml

pytestmark = pytest.mark.unit

ROOT: Final = Path(__file__).resolve().parents[2]
WORKFLOWS: Final[dict[str, dict[Any, Any]]] = {
    path.name: yaml.safe_load(path.read_text())
    for path in sorted((ROOT / ".github/workflows").glob("*.y*ml"))
}

PYTHON: Final = (ROOT / ".python-version").read_text().strip()
"""The version uv runs every local check with."""

SETUP: Final = {
    "uv sync --all-packages --all-groups": "installs the Python side, as `make setup` does",
    "uv sync --group docs": "the same, with only what the docs build needs",
    "PostgreSQL 17, with no cluster of its own": "installs what a developer's machine has already",
    "Fail if any job failed": "passes on the other jobs' results",
    'echo "All checks passed."': "says so",
}
"""Steps that check nothing, by name or by command, and why each is here."""

SAME_CHECK: Final = {
    "pnpm install --frozen-lockfile": "check-locks",
    "make test-ci": "test",
}
"""Commands the gate runs in another form, and the target that runs it."""

CI_JOBS: Final[dict[str, dict[str, Any]]] = WORKFLOWS["ci.yml"]["jobs"]

NEEDS_BOTH_SIDES: Final = {
    "make test-ci": "some Python tests run the real site builder",
    "make check-web": "some web tests start the API",
    "make check-contracts": "Python writes the schema, and Node the types",
}
"""Checks that need Python and the web side both, and why."""

WEB_INSTALL: Final[list[dict[str, Any]]] = [
    {
        "uses": "pnpm/action-setup@73e46992e05b19abd31f2f3c20e0e7370d762115",
        "with": {"package_json_file": "web/package.json"},
    },
    {
        "uses": "actions/setup-node@v7",
        "with": {
            "node-version-file": "web/.node-version",
            "cache": "pnpm",
            "cache-dependency-path": "web/pnpm-lock.yaml",
        },
    },
    {"run": "pnpm install --frozen-lockfile", "working-directory": "web"},
]
"""The steps that install the web side, in order."""


def _rules() -> dict[str, tuple[list[str], list[str]]]:
    """Return each Makefile target's prerequisites and recipe lines."""
    rules: dict[str, tuple[list[str], list[str]]] = {}
    recipe: list[str] | None = None
    for line in (ROOT / "Makefile").read_text().replace("\\\n", " ").splitlines():
        if line.startswith("\t"):
            if recipe is not None:
                recipe.append(line.strip().lstrip("@"))
        elif found := re.match(r"([a-z][a-z-]*):(?!=)([^#]*)", line):
            recipe = []
            rules[found[1]] = (found[2].split(), recipe)
        elif line.strip():
            recipe = None
    return rules


RULES: Final = _rules()


def _gate() -> set[str]:
    """Return every target `make check-now` runs, itself included."""
    reached: set[str] = set()
    waiting = ["check-now"]
    while waiting:
        target = waiting.pop()
        if target not in reached:
            reached.add(target)
            waiting += RULES[target][0]
    return reached


def _triggers(workflow: dict[Any, Any]) -> set[str]:
    # YAML 1.1 reads the key `on` as true.
    on = workflow.get("on", workflow.get(True))
    return {on} if isinstance(on, str) else set(on or ())


def _steps() -> list[tuple[str, str, str]]:
    """Return each step that runs a command: where it is, its name, the command."""
    return [
        (f"{file}, job {job}", step.get("name", ""), " ".join(step["run"].split()))
        for file, workflow in WORKFLOWS.items()
        for job, settings in workflow["jobs"].items()
        for step in settings["steps"]
        if "run" in step
    ]


def _in_the_gate(command: str) -> bool:
    if command in SAME_CHECK:
        return SAME_CHECK[command] in _gate()
    if found := re.fullmatch(r"make ([a-z-]+)(?: [A-Z_]+=\S+)*", command):
        return found[1] in _gate()
    # How GitHub shows a finding, not what is looked for.
    command = command.replace(" --output-format=github", "")
    return command in {
        line.replace("$(UV)", "uv") for target in _gate() for line in RULES[target][1]
    }


def _jobs_running(check: str) -> list[str]:
    """Return the `ci.yml` jobs that run a check, whatever variables it is given."""
    return [
        job
        for job, settings in CI_JOBS.items()
        if any(f"{step.get('run', '')} ".startswith(f"{check} ") for step in settings["steps"])
    ]


def test_every_check_a_workflow_runs_is_in_the_local_gate() -> None:
    missing = [
        f"{where}: {command}"
        for where, name, command in _steps()
        if name not in SETUP and command not in SETUP and not _in_the_gate(command)
    ]

    assert missing == [], "add it to check-now in the Makefile, or to SETUP if it checks nothing"


def test_the_named_steps_are_all_still_in_a_workflow() -> None:
    present = {text for _, name, command in _steps() for text in (name, command)}

    assert {*SETUP, *SAME_CHECK} - present == set()


@pytest.mark.parametrize("check", NEEDS_BOTH_SIDES)
def test_the_web_side_is_installed_before_a_check_that_needs_it(check: str) -> None:
    jobs = _jobs_running(check)

    installed = {}
    for job in jobs:
        steps = CI_JOBS[job]["steps"]
        runs = [f"{step.get('run', '')} ".startswith(f"{check} ") for step in steps]
        installed[job] = [step for step in steps[: runs.index(True)] if step in WEB_INSTALL]

    assert jobs
    assert installed == dict.fromkeys(jobs, WEB_INSTALL)


@pytest.mark.parametrize("check", NEEDS_BOTH_SIDES)
def test_a_change_to_either_side_runs_a_check_that_needs_both(check: str) -> None:
    jobs = _jobs_running(check)
    either = {f"needs.changes.outputs.{name} == 'true'" for name in CI_JOBS["changes"]["outputs"]}

    conditions = {job: set(" ".join(CI_JOBS[job]["if"].split()).split(" || ")) for job in jobs}

    assert jobs
    assert conditions == dict.fromkeys(jobs, either)


def test_the_last_job_waits_for_every_other_one() -> None:
    assert set(CI_JOBS["ci"]["needs"]) == CI_JOBS.keys() - {"ci"}


def test_the_hosted_test_run_only_adds_a_report_to_the_local_one() -> None:
    (local,), (hosted,) = RULES["test"][1], RULES["test-ci"][1]

    assert hosted == f"{local} --cov-report=xml"


def test_the_hosted_tests_run_on_the_same_python_as_the_local_ones() -> None:
    hosted = [
        version
        for workflow in WORKFLOWS.values()
        for job in workflow["jobs"].values()
        for version in job.get("strategy", {}).get("matrix", {}).get("python-version", [])
    ]

    assert hosted == [PYTHON]


@pytest.mark.parametrize(
    "manifest",
    [ROOT / "pyproject.toml", *sorted(ROOT.glob("packages/*/pyproject.toml"))],
    ids=lambda path: path.parent.name,
)
def test_no_package_accepts_a_python_older_than_the_one_tested(manifest: Path) -> None:
    project = tomllib.loads(manifest.read_text())["project"]

    assert project["requires-python"] == f">={PYTHON}"


def test_stale_lockfiles_are_looked_for_before_anything_can_rewrite_one() -> None:
    assert RULES["check-now"][0][0] == "check-locks"


@pytest.mark.parametrize("file", WORKFLOWS)
def test_only_a_person_can_start_a_hosted_run(file: str) -> None:
    assert _triggers(WORKFLOWS[file]) == {"workflow_dispatch"}
