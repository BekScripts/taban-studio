"""Run the evaluation set through the site generators and print their scorecards.

The set is ten fictional intakes in `packages/taban-domain/tests/data/evaluation/`,
and only ever those: there is no option to name another folder, so a client's
intake can't be run by mistake. Nothing here calls a model or the network: `replay`
reads raw answers written in advance.

Runs in the project environment (no PEP 723 header) because it imports the
workspace's own packages. It reads the set and changes nothing.

Exit codes: 0 when every check passes, 1 when any fails, 2 when the set can't
be read. Every offline generator exits 1 by design: the skeleton leaves every
word unwritten, and the canned and replayed answers hold planted mistakes.

Usage:
    uv run scripts/evaluate.py
    uv run scripts/evaluate.py --generator canned --json
    uv run scripts/evaluate.py --measure
"""

import argparse
import asyncio
import json
import sys
from collections import Counter
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass, field
from pathlib import Path
from types import MappingProxyType
from typing import Annotated, Final, Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    JsonValue,
    StringConstraints,
    ValidationError,
)

from taban_domain import Intake, KnownBusinessName, SlotWords
from taban_services import (
    CHECKS,
    CannedAnswer,
    CannedWordsGenerator,
    Evaluation,
    EvaluationCase,
    Finding,
    Measurement,
    ReplayGenerator,
    Scorecard,
    ScoreRow,
    SiteChange,
    SiteGenerator,
    SkeletonGenerator,
    evaluate,
)

EXIT_FAILED: Final = 1
EXIT_UNREADABLE: Final = 2

SET_FOLDER: Final = (
    Path(__file__).resolve().parents[1] / "packages/taban-domain/tests/data/evaluation"
)


class SetError(Exception):
    """The evaluation set can't be read. The message names files and fields, never a value."""


class _Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True, frozen=True)


class SetEntry(_Strict):
    """One intake of the set, as `set.json` lists it."""

    id: Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9]*(-[a-z0-9]+)*$")]
    group: Literal["trade", "beauty", "food", "other"]
    file: Annotated[str, StringConstraints(pattern=r"^(\.\./)?intakes/[a-z0-9-]+\.json$")]
    gaps: list[str]


class SetFile(_Strict):
    """`set.json`: the intakes, in the order a scorecard lists them."""

    intakes: Annotated[list[SetEntry], Field(min_length=1)]


class _Word(_Strict):
    path: str
    text: str


class _Change(_Strict):
    path: str
    value: JsonValue


class AnswerFile(_Strict):
    """One canned answer: words for the slots, and changes to the finished site."""

    words: list[_Word]
    changes: list[_Change]


@dataclass(frozen=True)
class EvaluationSet:
    """The set, read and checked.

    Attributes:
        entries: What `set.json` says about each intake.
        cases: The intakes, in the same order.
        answers: The canned answers, by business name.
        raw_answers: The raw answers to replay, by business name.
    """

    entries: tuple[SetEntry, ...]
    cases: tuple[EvaluationCase, ...]
    answers: Mapping[str, CannedAnswer]
    raw_answers: Mapping[str, str] = field(repr=False)


def read_set(folder: Path) -> EvaluationSet:
    """Read the evaluation set from its folder.

    Args:
        folder: The folder that holds `set.json`, `intakes/`, `answers/` and
            `answers_raw/`.

    Returns:
        The set.

    Raises:
        SetError: A file is missing, is not JSON or breaks its format; an id
            or a business name is repeated; or a file isn't named for its id.
            A raw answer may hold anything that is text.
    """
    entries = _read(folder / "set.json", SetFile).intakes
    cases: list[EvaluationCase] = []
    answers: dict[str, CannedAnswer] = {}
    raw_answers: dict[str, str] = {}
    for entry in entries:
        if Path(entry.file).stem != entry.id:
            raise SetError(f"set.json: {entry.id} names a file that isn't {entry.id}.json.")
        if any(case.id == entry.id for case in cases):
            raise SetError(f"set.json: {entry.id} is listed twice.")
        intake = _read(folder / entry.file, Intake)
        name = intake.business.name
        if not isinstance(name, KnownBusinessName) or name.value in answers:
            raise SetError(f"{entry.id}.json: the business needs a name no other intake has.")
        answer = _read(folder / "answers" / f"{entry.id}.json", AnswerFile)
        answers[name.value] = CannedAnswer(
            words=tuple(SlotWords(word.path, word.text) for word in answer.words),
            changes=tuple(SiteChange(change.path, change.value) for change in answer.changes),
        )
        raw_answers[name.value] = _text(folder / "answers_raw" / f"{entry.id}.txt")
        cases.append(EvaluationCase(entry.id, intake))
    return EvaluationSet(
        tuple(entries), tuple(cases), MappingProxyType(answers), MappingProxyType(raw_answers)
    )


def _shown(path: Path) -> str:
    return f"{path.parent.name}/{path.name}"


def _text(path: Path) -> str:
    try:
        return path.read_text(encoding="utf-8")
    except OSError as error:
        raise SetError(f"{_shown(path)}: can't be read ({error.strerror}).") from None
    except UnicodeDecodeError:
        raise SetError(f"{_shown(path)}: is not UTF-8 text.") from None


def _read[M: BaseModel](path: Path, model: type[M]) -> M:
    text, shown = _text(path), _shown(path)
    try:
        return model.model_validate_json(text)
    except ValidationError as error:
        places = sorted({".".join(str(step) for step in issue["loc"]) for issue in error.errors()})
        where = ", ".join(place for place in places if place) or "the whole file"
        raise SetError(f"{shown}: is not in its format, at {where}.") from None


GENERATORS: Final[Mapping[str, Callable[[EvaluationSet], SiteGenerator]]] = MappingProxyType(
    {
        "skeleton": lambda _: SkeletonGenerator(),
        "canned": lambda evaluation_set: CannedWordsGenerator(evaluation_set.answers),
        "replay": lambda evaluation_set: ReplayGenerator(evaluation_set.raw_answers),
    }
)
"""Every generator the command can run. With none named it runs `OFFLINE`."""

OFFLINE: Final = ("skeleton", "canned", "replay")
"""The generators that cost nothing. A real one is only ever run by name."""


# JSON


def scorecard_json(scorecard: Scorecard) -> dict[str, JsonValue]:
    """A scorecard as JSON, with every finding.

    Args:
        scorecard: The scorecard.

    Returns:
        The JSON object, the same for equal scorecards.
    """
    return {
        "generator": scorecard.generator,
        "passed": scorecard.passed,
        "rows": [
            {
                "id": row.id,
                "passed": row.passed,
                "checks": {
                    check.name: {
                        "passed": check.passed,
                        "count": check.count,
                        "findings": [_finding_json(finding) for finding in check.findings],
                    }
                    for check in row.checks
                },
                "publish_problems": _problems_json(row),
            }
            for row in scorecard.rows
        ],
    }


def _problems_json(row: ScoreRow) -> JsonValue:
    if row.publish_problems is None:
        return None
    return {str(code): count for code, count in row.publish_problems.items()}


def _finding_json(finding: Finding) -> dict[str, JsonValue]:
    shown: dict[str, JsonValue] = {"code": finding.code}
    if finding.path:
        shown["path"] = finding.path
    if finding.kind is not None:
        shown["kind"] = finding.kind
    return shown


def _measurements_json(evaluation: Evaluation) -> dict[str, JsonValue]:
    return {
        "generator": evaluation.scorecard.generator,
        "rows": [
            {
                "id": measured.id,
                "seconds": measured.seconds,
                "steps": [{"name": step.name, "seconds": step.seconds} for step in measured.steps],
                "usage": None
                if measured.usage is None
                else {
                    "model": measured.usage.model,
                    "tokens_in": measured.usage.tokens_in,
                    "tokens_out": measured.usage.tokens_out,
                },
            }
            for measured in evaluation.measurements
        ],
    }


# Tables


def scorecard_text(scorecard: Scorecard) -> str:
    """A scorecard as a table, then its findings grouped by code.

    Args:
        scorecard: The scorecard.

    Returns:
        The text, the same for equal scorecards.
    """
    table = [["intake", *CHECKS]]
    findings: list[list[str]] = []
    problems: list[list[str]] = []
    for row in scorecard.rows:
        table.append(
            [
                row.id,
                *("ok" if check.passed else f"FAIL {check.count}" for check in row.checks),
            ]
        )
        for check in row.checks:
            groups = Counter((finding.code, finding.kind) for finding in check.findings)
            for (code, kind), count in groups.items():
                shown = code if kind is None else f"{code} ({kind})"
                places = [
                    finding.path
                    for finding in check.findings
                    if (finding.code, finding.kind) == (code, kind)
                ]
                findings.append(
                    [row.id, check.name, shown, str(count), places[0] if count == 1 else ""]
                )
        if row.publish_problems is not None:
            counts = ", ".join(f"{code} {count}" for code, count in row.publish_problems.items())
            problems.append([row.id, counts or "none"])
    passed = sum(row.passed for row in scorecard.rows)
    return "\n".join(
        [
            f"Scorecard: {scorecard.generator}",
            "",
            *_columns(table),
            "",
            "Findings",
            *(_columns(findings) or ["none"]),
            "",
            "Still stops publishing (for information, not a check)",
            *(_columns(problems) or ["none"]),
            "",
            f"{passed} of {len(scorecard.rows)} intakes pass every check.",
        ]
    )


def measurements_text(measurements: Sequence[Measurement]) -> str:
    """What each generation took, as a table.

    Args:
        measurements: The measurements.

    Returns:
        The text. It differs from run to run.
    """
    table = [["intake", "total", "steps", "usage"]]
    for measured in measurements:
        steps = ", ".join(f"{step.name} {_ms(step.seconds)}" for step in measured.steps)
        usage = measured.usage
        used = (
            "none"
            if usage is None
            else f"{usage.model}: {usage.tokens_in} tokens in, {usage.tokens_out} out"
        )
        table.append([measured.id, _ms(measured.seconds), steps or "none", used])
    return "\n".join(["Measured (differs from run to run)", "", *_columns(table)])


def _ms(seconds: float) -> str:
    return f"{seconds * 1000:.1f} ms"


def _columns(rows: Sequence[Sequence[str]]) -> list[str]:
    widths = [max(len(cell) for cell in column) for column in zip(*rows, strict=True)]
    return [
        "  ".join(cell.ljust(width) for cell, width in zip(row, widths, strict=True)).rstrip()
        for row in rows
    ]


async def _run(evaluation_set: EvaluationSet, names: Sequence[str]) -> list[Evaluation]:
    return [
        await evaluate(GENERATORS[name](evaluation_set), evaluation_set.cases) for name in names
    ]


def main(argv: list[str] | None = None) -> int:
    """Run the set and print the scorecards.

    Args:
        argv: The arguments, without the program name. Defaults to `sys.argv`.

    Returns:
        The exit code: 0 when every check passes, 1 when any fails, 2 when the
        set can't be read.
    """
    parser = argparse.ArgumentParser(description=(__doc__ or "").splitlines()[0])
    parser.add_argument(
        "--generator",
        choices=list(GENERATORS),
        help="the generator to run (default: every offline one)",
    )
    parser.add_argument("--json", action="store_true", help="print JSON, with every finding")
    parser.add_argument(
        "--measure",
        action="store_true",
        help="also print the time each step took, and any model usage; differs from run to run",
    )
    args = parser.parse_args(argv)

    try:
        evaluation_set = read_set(SET_FOLDER)
    except SetError as error:
        print(f"The evaluation set can't be read. {error}", file=sys.stderr)
        return EXIT_UNREADABLE

    names = OFFLINE if args.generator is None else (args.generator,)
    evaluations = asyncio.run(_run(evaluation_set, names))
    if args.json:
        output: dict[str, JsonValue] = {
            "scorecards": [scorecard_json(evaluation.scorecard) for evaluation in evaluations]
        }
        if args.measure:
            output["measurements"] = [_measurements_json(evaluation) for evaluation in evaluations]
        print(json.dumps(output, indent=2, ensure_ascii=False))
    else:
        parts = []
        for evaluation in evaluations:
            parts.append(scorecard_text(evaluation.scorecard))
            if args.measure:
                parts.append(measurements_text(evaluation.measurements))
        print("\n\n".join(parts))
    return 0 if all(evaluation.scorecard.passed for evaluation in evaluations) else EXIT_FAILED


if __name__ == "__main__":
    raise SystemExit(main())
