"""`make check` and the hosted CI run the same checks, and only for the owner.

This reads the workflows and the Makefile. A check on one side alone fails here
(ADR 0031), and so does a hosted run that a fork, or anyone but the owner, could
start (ADR 0032). The two conditions that decide what runs and what passes are
evaluated on sample events, as GitHub would.

Steps that use an action (`uses:`) set things up or upload files. What they do
isn't looked at, only their pins, what is uploaded, and the steps that install
the web side, which some checks can't run without.
"""

from __future__ import annotations

import re
import tomllib
from pathlib import Path
from typing import TYPE_CHECKING, Any, Final

import pytest
import yaml

if TYPE_CHECKING:
    from collections.abc import Mapping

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
    "Fail unless every needed job passed": "passes on the other jobs' results",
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
        "uses": "actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce",
        "with": {
            "node-version-file": "web/.node-version",
            "cache": "pnpm",
            "cache-dependency-path": "web/pnpm-lock.yaml",
        },
    },
    {"run": "pnpm install --frozen-lockfile", "working-directory": "web"},
]
"""The steps that install the web side, in order."""

TRIGGERS: Final[dict[str, dict[str, Any]]] = {
    "ci.yml": {"pull_request": None, "push": {"branches": ["main"]}, "workflow_dispatch": None},
    "docs.yml": {"workflow_dispatch": None},
}
"""What may start each workflow. When the repository is private again, only
`workflow_dispatch` (ADR 0032)."""

GUARD: Final = (
    "github.repository == 'BekScripts/taban-studio' && ( "
    "(github.event_name == 'workflow_dispatch' && github.actor == github.repository_owner) || "
    "(github.event_name == 'push' && github.ref == 'refs/heads/main') || "
    "(github.event_name == 'pull_request' && "
    "github.event.pull_request.head.repo.full_name == github.repository && "
    "github.event.pull_request.user.login == github.repository_owner))"
)
"""The condition on every `ci.yml` job: the owner's own work in this repository."""

SKIPPABLE: Final = ["test", "web", "contracts"]
"""The jobs a pull request may skip, if `changes` says that it can."""

LONGEST_JOB: Final = 30
"""The most minutes a job may be given. The slowest took 6 (2026-12-30)."""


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


def _gate(start: str = "check-now") -> set[str]:
    """Return every target that `make check-now`, or another target, runs, itself included."""
    reached: set[str] = set()
    waiting = [start]
    while waiting:
        target = waiting.pop()
        if target not in reached:
            reached.add(target)
            waiting += RULES[target][0]
    return reached


def _checked_by_ci() -> set[str]:
    """Return each Makefile recipe line that a `ci.yml` step runs, itself or in another form."""
    lines: set[str] = set()
    for where, _, command in _steps():
        if not where.startswith("ci.yml"):
            continue
        if found := re.fullmatch(r"make ([a-z-]+)(?: [A-Z_]+=\S+)*", command):
            target = SAME_CHECK.get(command, found[1])
            lines |= {line for reached in _gate(target) for line in RULES[reached][1]}
        else:
            command = command.replace(" --output-format=github", "")
            lines.add(re.sub(r"^uv ", "$(UV) ", command))
    return lines


def _triggers(workflow: dict[Any, Any]) -> dict[str, Any]:
    # YAML 1.1 reads the key `on` as true.
    on: dict[str, Any] = workflow["on"] if "on" in workflow else workflow[True]
    return on


def _condition(settings: dict[str, Any]) -> str:
    return " ".join(str(settings.get("if", "")).split())


def _evaluate(expression: str, values: Mapping[str, str]) -> bool:
    """Return whether a workflow condition holds, by GitHub's rules.

    It knows only what `ci.yml` uses: names, quoted text, `==`, `!=`, `!`, `&&`,
    `||`, brackets and `always()`. As on GitHub, a name with no value equals no
    text but an empty one, and case doesn't count.
    """
    tokens: list[str] = re.findall(r"'[^']*'|always\(\)|&&|\|\||[!=]=|[!()]|[\w.-]+|\S", expression)

    def value() -> str:
        token = tokens.pop(0)
        if token.startswith("'"):
            return token[1:-1]
        assert re.fullmatch(r"(github|needs|steps)(\.[\w-]+)+", token), f"can't read {token!r}"
        return values.get(token, "")

    def term() -> bool:
        if tokens[0] == "!":
            tokens.pop(0)
            return not term()
        if tokens[0] == "always()":
            tokens.pop(0)
            return True
        if tokens[0] == "(":
            tokens.pop(0)
            inside = either()
            assert tokens.pop(0) == ")"
            return inside
        left, operator, right = value(), tokens.pop(0), value()
        assert operator in {"==", "!="}
        same = left.casefold() == right.casefold()
        return same if operator == "==" else not same

    def both() -> bool:
        holds = term()
        while tokens and tokens[0] == "&&":
            tokens.pop(0)
            # Read the rest even when the answer is known, to use up its tokens.
            following = term()
            holds = holds and following
        return holds

    def either() -> bool:
        holds = both()
        while tokens and tokens[0] == "||":
            tokens.pop(0)
            following = both()
            holds = holds or following
        return holds

    result = either()
    assert tokens == [], f"left over: {tokens}"
    return result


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


def test_every_step_of_the_local_gate_has_a_hosted_counterpart() -> None:
    missing = {
        target: line
        for target in _gate()
        for line in RULES[target][1]
        if line not in _checked_by_ci()
    }

    assert missing == {}, "add it to a job in ci.yml"


def test_the_lockfiles_are_checked_before_either_install() -> None:
    (job,) = _jobs_running("make check-locks")
    runs = [step.get("run", "") for step in CI_JOBS[job]["steps"]]

    checked = runs.index("make check-locks PNPM=pnpm")

    assert checked < runs.index("uv sync --all-packages --all-groups")
    assert checked < runs.index("pnpm install --frozen-lockfile")


def test_a_hosted_check_cannot_be_skipped_or_forgiven_within_its_job() -> None:
    excused = [
        f"{job}: {step.get('name') or step.get('run') or step['uses']}"
        for job, settings in CI_JOBS.items()
        for step in [settings, *settings["steps"]]
        if "continue-on-error" in step
        or ("run" in step and "if" in step and step.get("name") not in SETUP)
    ]

    assert excused == []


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


def test_each_workflow_starts_only_as_agreed() -> None:
    assert {file: _triggers(workflow) for file, workflow in WORKFLOWS.items()} == TRIGGERS


def test_every_hosted_job_has_the_guard() -> None:
    needs_all = f"{GUARD} && needs.changes.outputs.full == 'true'"

    conditions = {job: _condition(settings) for job, settings in CI_JOBS.items()}

    assert conditions == {
        "changes": GUARD,
        "quality": GUARD,
        **dict.fromkeys(SKIPPABLE, needs_all),
        "ci": f"always() && {GUARD}",
    }


HERE: Final = {
    "github.repository": "BekScripts/taban-studio",
    "github.repository_owner": "BekScripts",
}
PULL_REQUEST: Final = {
    **HERE,
    "github.event_name": "pull_request",
    "github.ref": "refs/pull/1/merge",
    "github.actor": "BekScripts",
    "github.event.pull_request.head.repo.full_name": "BekScripts/taban-studio",
    "github.event.pull_request.user.login": "BekScripts",
}
PUSH: Final = {**HERE, "github.event_name": "push", "github.ref": "refs/heads/main"}
MANUAL: Final = {
    **HERE,
    "github.event_name": "workflow_dispatch",
    "github.ref": "refs/heads/docs/1-a-page",
    "github.actor": "BekScripts",
}


def _without(event: dict[str, str], name: str) -> dict[str, str]:
    return {key: value for key, value in event.items() if key != name}


@pytest.mark.parametrize(
    "event",
    [
        pytest.param(PULL_REQUEST, id="the owner's pull request"),
        pytest.param(PUSH, id="a push to main"),
        pytest.param(MANUAL, id="the owner by hand"),
    ],
)
def test_the_guard_lets_the_owners_work_run(event: dict[str, str]) -> None:
    assert _evaluate(GUARD, event)


HEAD_REPO: Final = "github.event.pull_request.head.repo.full_name"
AUTHOR: Final = "github.event.pull_request.user.login"


@pytest.mark.parametrize(
    "event",
    [
        pytest.param({**PULL_REQUEST, HEAD_REPO: "someone/taban-studio"}, id="a fork"),
        pytest.param(_without(PULL_REQUEST, HEAD_REPO), id="a deleted fork"),
        pytest.param({**PULL_REQUEST, AUTHOR: "someone"}, id="another author, our branch"),
        pytest.param(_without(PULL_REQUEST, AUTHOR), id="no author"),
        pytest.param(
            {**PULL_REQUEST, "github.event_name": "pull_request_target"}, id="pull_request_target"
        ),
        pytest.param({**PUSH, "github.ref": "refs/heads/feat/1-a-page"}, id="another branch"),
        pytest.param({**PUSH, "github.ref": "refs/tags/main"}, id="a tag"),
        pytest.param(_without(PUSH, "github.ref"), id="a push to nowhere"),
        pytest.param({**MANUAL, "github.actor": "someone"}, id="someone else by hand"),
        pytest.param(_without(MANUAL, "github.actor"), id="nobody by hand"),
        pytest.param({**PULL_REQUEST, "github.event_name": "schedule"}, id="an unknown event"),
        pytest.param(_without(PULL_REQUEST, "github.event_name"), id="no event"),
        pytest.param({**PUSH, "github.repository": "someone/taban-studio"}, id="a fork's own main"),
        pytest.param({}, id="nothing at all"),
    ],
)
def test_the_guard_refuses_everything_else(event: dict[str, str]) -> None:
    assert not _evaluate(GUARD, event)


SKIP_LIST: Final = {
    "docs/**",
    "*.md",
    ".agents/**",
    ".claude/**",
    ".codex/**",
    "web/mockups/**",
}
"""Paths that no job but `quality` reads. Add one only if no test reads it."""


def _filter(name: str) -> dict[str, Any]:
    (step,) = [step for step in CI_JOBS["changes"]["steps"] if step.get("id") == name]
    settings: dict[str, Any] = step["with"]
    return settings


def test_a_file_off_the_skip_list_needs_every_job() -> None:
    settings = _filter("other")

    assert settings["predicate-quantifier"] == "every"
    assert set(yaml.safe_load(settings["filters"])["other"]) == {
        "**",
        *(f"!{path}" for path in SKIP_LIST),
    }


def test_a_docs_page_the_checks_read_needs_every_job() -> None:
    makefile = (ROOT / "Makefile").read_text()
    generated = set(re.findall(r"\$\(CONTRACTS_OUT\)/(docs/\S+\.md)", makefile))

    pages = set(yaml.safe_load(_filter("pages")["filters"])["pages"])

    assert generated
    assert pages == generated | {"docs/reference/site-system-roadmap.md"}
    assert all((ROOT / page).is_file() for page in pages)


CHANGES: Final = {"steps.other.outputs.other": "false", "steps.pages.outputs.pages": "false"}


@pytest.mark.parametrize(
    ("values", "full"),
    [
        pytest.param({**PULL_REQUEST, **CHANGES}, False, id="docs only"),
        pytest.param(
            {**PULL_REQUEST, **CHANGES, "steps.other.outputs.other": "true"}, True, id="other files"
        ),
        pytest.param(
            {**PULL_REQUEST, **CHANGES, "steps.pages.outputs.pages": "true"}, True, id="a read page"
        ),
        pytest.param(
            _without({**PULL_REQUEST, **CHANGES}, "steps.other.outputs.other"),
            True,
            id="no answer about other files",
        ),
        pytest.param(
            _without({**PULL_REQUEST, **CHANGES}, "steps.pages.outputs.pages"),
            True,
            id="no answer about the pages",
        ),
        pytest.param({**PUSH, **CHANGES}, True, id="main"),
        pytest.param({**MANUAL, **CHANGES}, True, id="by hand"),
    ],
)
def test_only_a_docs_pull_request_may_skip_jobs(values: dict[str, str], full: bool) -> None:
    output = CI_JOBS["changes"]["outputs"]["full"]
    found = re.fullmatch(r"\$\{\{(.*)\}\}", output, re.DOTALL)

    assert found
    assert _evaluate(found[1], values) is full


def _results(full: str, **results: str) -> dict[str, str]:
    skippable = "success" if full == "true" else "skipped"
    jobs = {"changes": "success", "quality": "success", **dict.fromkeys(SKIPPABLE, skippable)}
    return {
        "needs.changes.outputs.full": full,
        **{f"needs.{job}.result": result for job, result in {**jobs, **results}.items()},
    }


def _ci_fails(results: dict[str, str]) -> bool:
    (verdict,) = [step for step in CI_JOBS["ci"]["steps"] if "if" in step]
    assert verdict["run"] == "exit 1"
    return _evaluate(verdict["if"], results)


@pytest.mark.parametrize("full", ["true", "false"])
def test_the_last_job_passes_when_every_needed_job_passed(full: str) -> None:
    assert not _ci_fails(_results(full))


@pytest.mark.parametrize("full", ["true", "false"])
@pytest.mark.parametrize("job", ["changes", "quality", *SKIPPABLE])
@pytest.mark.parametrize("result", ["failure", "cancelled", "skipped", ""])
def test_the_last_job_fails_when_a_needed_job_did_not_pass(
    full: str, job: str, result: str
) -> None:
    if full == "false" and job in SKIPPABLE and result == "skipped":
        result = "success"  # It ran although it wasn't needed: something is wrong.

    assert _ci_fails(_results(full, **{job: result}))


@pytest.mark.parametrize("full", ["", "yes"])
@pytest.mark.parametrize("result", ["success", "skipped"])
def test_the_last_job_fails_without_an_answer_from_changes(full: str, result: str) -> None:
    assert _ci_fails(_results(full, **dict.fromkeys(SKIPPABLE, result)))


def test_the_checks_run_on_the_pull_requests_own_commit() -> None:
    refs = {
        job: [
            step.get("with", {}).get("ref")
            for step in settings["steps"]
            if step.get("uses", "").startswith("actions/checkout@")
        ]
        for job, settings in CI_JOBS.items()
    }

    head = "${{ github.event.pull_request.head.sha || github.sha }}"
    assert refs.pop("changes") == [None]
    assert refs.pop("ci") == []
    assert refs == {job: [head] for job in ["quality", *SKIPPABLE]}


@pytest.mark.parametrize("file", WORKFLOWS)
def test_a_workflow_can_only_read_the_code(file: str) -> None:
    workflow = WORKFLOWS[file]

    assert workflow["permissions"] == {"contents": "read"}
    assert [job for job, settings in workflow["jobs"].items() if "permissions" in settings] == []


@pytest.mark.parametrize("file", WORKFLOWS)
def test_no_workflow_is_given_a_secret_or_a_token(file: str) -> None:
    given = re.findall(r"\bsecrets\b|github\.token|GITHUB_TOKEN", str(WORKFLOWS[file]))

    assert given == []


def test_the_changed_files_are_found_without_a_token() -> None:
    assert [_filter(name)["token"] for name in ("other", "pages")] == ["", ""]


@pytest.mark.parametrize("file", WORKFLOWS)
def test_every_job_is_bounded_and_on_a_standard_runner(file: str) -> None:
    jobs = WORKFLOWS[file]["jobs"]

    unbounded = [
        job for job in jobs if jobs[job].get("timeout-minutes", 0) not in range(1, LONGEST_JOB + 1)
    ]

    assert unbounded == []
    assert {settings["runs-on"] for settings in jobs.values()} == {"ubuntu-latest"}


def test_no_command_has_an_expression_written_into_it() -> None:
    # A branch name or a title would run as shell. Pass a value through `env:`.
    written = [where for where, _, command in _steps() if "${{" in command]

    assert written == []


@pytest.mark.parametrize("file", WORKFLOWS)
def test_every_action_is_pinned_to_a_commit_with_its_version(file: str) -> None:
    lines = (ROOT / ".github/workflows" / file).read_text().splitlines()
    uses = [line.strip() for line in lines if re.match(r"\s*(- )?uses:", line)]
    steps = [step for job in WORKFLOWS[file]["jobs"].values() for step in job["steps"]]

    pinned = re.compile(r"(- )?uses: [\w.-]+/[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+")

    assert [line for line in uses if not pinned.fullmatch(line)] == []
    assert len(uses) == len([step for step in steps if "uses" in step])


def test_ci_uploads_nothing_but_the_coverage_report() -> None:
    # Anyone can read what a run uploads while the repository is public.
    uploads = [
        step["with"]["path"]
        for settings in CI_JOBS.values()
        for step in settings["steps"]
        if "upload" in step.get("uses", "")
    ]

    assert uploads == ["coverage.xml"]
