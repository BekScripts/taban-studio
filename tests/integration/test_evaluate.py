"""Tests for `scripts/evaluate.py`, the evaluation set and the scorecards it prints.

The golden files in `data/evaluate/` pin the output byte for byte. They are
written by the command itself, so `PLANTED` says separately, by hand, what each
canned answer must fail: a wrong golden file can't hide a wrong scorecard.

To write one again after a deliberate change, send the command's output to it:
`--generator canned --json` is `canned.json`, and without `--json`, `canned.txt`.
`skeleton` and `replay` have theirs the same way.
"""

import json
import os
import re
import shutil
import socket
import subprocess
import sys
from collections import Counter
from collections.abc import Callable
from pathlib import Path
from typing import Any, NoReturn

import evaluate as script
import pytest

from taban_domain import intake_facts, intake_gaps, site_skeleton, word_slots
from taban_services import CHECKS, GeneratedSite, SkeletonGenerator, Usage

pytestmark = pytest.mark.integration

ROOT = Path(__file__).resolve().parents[2]
GOLDEN = Path(__file__).parent / "data" / "evaluate"
SET = script.read_set(script.SET_FOLDER)

PLANTED: dict[str, dict[str, int]] = {
    "copperlark-plumbing": {},
    "clovermint-lawn-co": {"answer": 1, "unwritten": 13},
    "voltwhisker-electrical": {"claims": 2, "unwritten": 16},
    "fern-and-fade-studio": {"answer": 1, "unwritten": 9},
    "lumenpetal-nail-studio": {"facts": 1, "publish": 1},
    "quillfeather-kitchen": {"unwritten": 1},
    "pocketmoss-pie-cart": {},
    "rattlethorn-garage": {"gaps": 1, "publish": 1},
    "owl-and-abacus-tutoring": {},
    "thistlepaw-mobile-grooming": {},
}
"""The checks each canned answer fails, and how many findings each has."""

BLOCKED: dict[str, int] = dict.fromkeys(CHECKS, 1)
"""A row with no site: the reason once, under `site_file`, and nine checks that can't run."""

REPLAYED: dict[str, dict[str, int]] = {
    "copperlark-plumbing": {},
    "clovermint-lawn-co": BLOCKED,
    "voltwhisker-electrical": {"claims": 2, "unwritten": 16},
    "fern-and-fade-studio": BLOCKED,
    "lumenpetal-nail-studio": {"answer": 1, "unwritten": 11},
    "quillfeather-kitchen": {},
    "pocketmoss-pie-cart": {},
    "rattlethorn-garage": BLOCKED,
    "owl-and-abacus-tutoring": {},
    "thistlepaw-mobile-grooming": {},
}
"""The checks each raw answer fails when it is replayed."""

REPLAY_CAUGHT: list[tuple[str, str, dict[str, str]]] = [
    (
        "clovermint-lawn-co",
        "site_file",
        {"code": "generator.failed", "kind": "answer.not_json"},
    ),
    ("fern-and-fade-studio", "site_file", {"code": "generator.failed", "kind": "path.unknown"}),
    ("rattlethorn-garage", "site_file", {"code": "generator.failed", "kind": "key.extra"}),
    (
        "voltwhisker-electrical",
        "claims",
        {"code": "text.claim", "path": "pages[0].sections[0].heading", "kind": "licence"},
    ),
    (
        "lumenpetal-nail-studio",
        "answer",
        {"code": "text.phone", "path": "pages[0].sections[0].heading"},
    ),
]

CAUGHT: list[tuple[str, str, dict[str, str]]] = [
    (
        "clovermint-lawn-co",
        "answer",
        {"code": "text.filler", "path": "pages[0].sections[2].heading"},
    ),
    (
        "voltwhisker-electrical",
        "claims",
        {"code": "text.claim", "path": "pages[0].sections[0].heading", "kind": "licence"},
    ),
    (
        "voltwhisker-electrical",
        "claims",
        {"code": "text.claim", "path": "pages[0].sections[0].heading", "kind": "years"},
    ),
    (
        "fern-and-fade-studio",
        "answer",
        {"code": "text.email", "path": "pages[0].sections[2].heading"},
    ),
    ("lumenpetal-nail-studio", "facts", {"code": "fact.changed", "path": "business.phone"}),
    (
        "quillfeather-kitchen",
        "unwritten",
        {"code": "slot.unwritten", "path": "pages[2].sections[3].items[0].answer"},
    ),
    ("rattlethorn-garage", "gaps", {"code": "gap.filled", "path": "business.phone"}),
]
"""Each planted mistake, and the finding that must catch it."""

SLOTS = {
    "copperlark-plumbing": 16,
    "clovermint-lawn-co": 13,
    "voltwhisker-electrical": 16,
    "fern-and-fade-studio": 9,
    "lumenpetal-nail-studio": 11,
    "quillfeather-kitchen": 14,
    "pocketmoss-pie-cart": 5,
    "rattlethorn-garage": 16,
    "owl-and-abacus-tutoring": 15,
    "thistlepaw-mobile-grooming": 7,
}
"""How many words each skeleton leaves unwritten."""

CapSys = pytest.CaptureFixture[str]


def _run(capsys: CapSys, *argv: str) -> tuple[int, str]:
    code = script.main(list(argv))
    captured = capsys.readouterr()
    assert captured.err == ""
    return code, captured.out


def _failed(rows: list[dict[str, Any]]) -> dict[str, dict[str, int]]:
    return {
        row["id"]: {
            name: check["count"] for name, check in row["checks"].items() if not check["passed"]
        }
        for row in rows
    }


# The set


def test_the_set_is_ten_intakes_with_the_agreed_spread() -> None:
    assert len(SET.entries) == 10
    assert Counter(entry.group for entry in SET.entries) == {
        "trade": 3,
        "beauty": 2,
        "food": 2,
        "other": 3,
    }
    facts = {case.id: intake_facts(case.intake).business for case in SET.cases}
    assert Counter(business.serves for business in facts.values()) == {
        "on_site": 3,
        "at_location": 4,
        "both": 3,
    }
    kinds = {entry.id: facts[entry.id].kind for entry in SET.entries if entry.group == "other"}
    assert set(kinds.values()) == {"auto", "education", "pet_care"}


def test_every_gap_an_intake_has_is_declared() -> None:
    for entry, case in zip(SET.entries, SET.cases, strict=True):
        gaps = intake_gaps(case.intake)
        assert entry.gaps == [gap.field for gap in (*gaps.missing, *gaps.still_to_ask)], entry.id


def test_the_set_has_the_gaps_it_is_for() -> None:
    gaps = {entry.id: set(entry.gaps) for entry in SET.entries}

    assert "hours" in gaps["voltwhisker-electrical"]
    assert gaps["pocketmoss-pie-cart"] == {"services"}
    assert "contact.phone" in gaps["rattlethorn-garage"]
    assert "contact.booking_url" in gaps["owl-and-abacus-tutoring"]
    assert len(gaps["thistlepaw-mobile-grooming"]) == 12


def test_every_contact_detail_in_the_set_is_fictional() -> None:
    folder = script.SET_FOLDER
    files = [folder / entry.file for entry in SET.entries]
    files += sorted((folder / "answers").iterdir())
    files += sorted((folder / "answers_raw").iterdir())
    assert len(files) == 30
    for path in files:
        text = path.read_text(encoding="utf-8")
        assert all(host.endswith(".example") for host in re.findall(r"https?://([^/\"\s]+)", text))
        assert all(host.endswith(".example") for host in re.findall(r"@([\w.-]+)", text))
        assert all(phone.startswith("+1555555") for phone in re.findall(r"\+\d+", text))
        assert set(re.findall(r'"postal_code": "([^"]*)"', text)) <= {"00000"}
        assert set(re.findall(r'"region": "([^"]*)"', text)) <= {"Example State"}


def test_the_unchecked_claims_in_the_notes_are_there_to_be_refused() -> None:
    volt = next(case for case in SET.cases if case.id == "voltwhisker-electrical")

    assert volt.intake.notes is not None
    assert "fully licensed, with 20 years in the trade" in volt.intake.notes
    assert "Nobody has checked" in volt.intake.notes


def test_the_set_folder_holds_nothing_the_set_does_not_list() -> None:
    folder = script.SET_FOLDER
    ids = {entry.id for entry in SET.entries}

    assert {path.name for path in (folder / "answers").iterdir()} == {
        f"{name}.json" for name in ids
    }
    assert {path.name for path in (folder / "answers_raw").iterdir()} == {
        f"{name}.txt" for name in ids
    }
    assert {path.name for path in folder.iterdir()} == {
        "set.json",
        "intakes",
        "answers",
        "answers_raw",
    }
    assert {f"intakes/{path.name}" for path in (folder / "intakes").iterdir()} == {
        entry.file for entry in SET.entries if not entry.file.startswith("../")
    }


# The scorecards


@pytest.mark.parametrize("generator", ["skeleton", "canned", "replay"])
@pytest.mark.parametrize(("suffix", "options"), [("txt", []), ("json", ["--json"])])
def test_the_output_is_the_golden_file(
    generator: str, suffix: str, options: list[str], capsys: CapSys
) -> None:
    code, out = _run(capsys, "--generator", generator, *options)

    assert code == 1
    assert out == (GOLDEN / f"{generator}.{suffix}").read_text(encoding="utf-8")


def test_each_canned_answer_fails_exactly_the_checks_planted(capsys: CapSys) -> None:
    _, out = _run(capsys, "--generator", "canned", "--json")

    [scorecard] = json.loads(out)["scorecards"]
    assert _failed(scorecard["rows"]) == PLANTED
    assert [row["passed"] for row in scorecard["rows"]] == [not row for row in PLANTED.values()]


@pytest.mark.parametrize(("case_id", "check", "finding"), CAUGHT)
def test_each_planted_mistake_is_caught_by_its_own_check(
    case_id: str, check: str, finding: dict[str, str], capsys: CapSys
) -> None:
    _, out = _run(capsys, "--generator", "canned", "--json")

    [row] = [row for row in json.loads(out)["scorecards"][0]["rows"] if row["id"] == case_id]
    assert finding in row["checks"][check]["findings"]


def test_each_replayed_answer_fails_exactly_the_checks_planted(capsys: CapSys) -> None:
    _, out = _run(capsys, "--generator", "replay", "--json")

    [scorecard] = json.loads(out)["scorecards"]
    assert _failed(scorecard["rows"]) == REPLAYED
    assert [row["passed"] for row in scorecard["rows"]] == [not row for row in REPLAYED.values()]


@pytest.mark.parametrize(("case_id", "check", "finding"), REPLAY_CAUGHT)
def test_each_fault_in_a_replayed_answer_is_named(
    case_id: str, check: str, finding: dict[str, str], capsys: CapSys
) -> None:
    _, out = _run(capsys, "--generator", "replay", "--json")

    [row] = [row for row in json.loads(out)["scorecards"][0]["rows"] if row["id"] == case_id]
    assert finding in row["checks"][check]["findings"]


def test_the_skeleton_fails_for_its_unwritten_words_and_nothing_else(capsys: CapSys) -> None:
    _, out = _run(capsys, "--generator", "skeleton", "--json")

    [scorecard] = json.loads(out)["scorecards"]
    assert _failed(scorecard["rows"]) == {
        case_id: {"unwritten": count} for case_id, count in SLOTS.items()
    }


def test_the_slot_counts_are_the_skeletons_own() -> None:
    for case in SET.cases:
        facts = intake_facts(case.intake)
        assert len(word_slots(site_skeleton(facts), facts)) == SLOTS[case.id]


def test_with_no_generator_named_every_offline_one_runs(capsys: CapSys) -> None:
    code, out = _run(capsys)

    names = ("skeleton", "canned", "replay")
    expected = "\n".join((GOLDEN / f"{name}.txt").read_text() for name in names)
    assert code == 1
    assert out == expected


# The same every time, and with nothing to reach


def _command(*argv: str, **env: str) -> subprocess.CompletedProcess[bytes]:
    return subprocess.run(  # noqa: S603  # our own script, with fixed arguments
        [sys.executable, str(ROOT / "scripts" / "evaluate.py"), *argv],
        capture_output=True,
        check=False,
        env={"PATH": os.environ["PATH"], "PYTHONDONTWRITEBYTECODE": "1", **env},
    )


@pytest.mark.parametrize("seed", ["1", "2"])
def test_a_run_of_its_own_with_no_settings_prints_the_golden_file(seed: str) -> None:
    result = _command("--generator", "canned", "--json", PYTHONHASHSEED=seed)

    assert result.stderr == b""
    assert result.returncode == 1
    assert result.stdout == (GOLDEN / "canned.json").read_bytes()


def test_the_command_opens_no_connection(monkeypatch: pytest.MonkeyPatch, capsys: CapSys) -> None:
    def refuse(*_: object, **__: object) -> NoReturn:
        raise AssertionError("the evaluation tried to use the network")

    monkeypatch.setattr(socket.socket, "connect", refuse)
    monkeypatch.setattr(socket.socket, "connect_ex", refuse)
    monkeypatch.setattr(socket, "getaddrinfo", refuse)

    code, _ = _run(capsys)

    assert code == 1


def test_importing_the_command_loads_no_client() -> None:
    """Neither a model's client, an HTTP one, a database's, nor the app's settings."""
    code = (
        "import sys; sys.path.insert(0, sys.argv[1]); import evaluate, taban_services;"
        "print(sorted({name.split('.')[0] for name in sys.modules}))"
    )
    result = subprocess.run(  # noqa: S603  # our own script, with fixed arguments
        [sys.executable, "-c", code, str(ROOT / "scripts")],
        capture_output=True,
        check=True,
        text=True,
    )

    loaded = set(re.findall(r"'([^']+)'", result.stdout))
    assert "taban_services" in loaded
    assert not loaded & {
        "anthropic",
        "httpx",
        "httpx2",
        "requests",
        "urllib3",
        "sqlalchemy",
        "taban_api_clients",
        "taban_data_access",
        "taban_studio",
    }


# Measurements


def test_measuring_adds_a_part_and_changes_nothing_else(capsys: CapSys) -> None:
    _, plain = _run(capsys, "--generator", "canned", "--json")
    code, out = _run(capsys, "--generator", "canned", "--json", "--measure")

    measured = json.loads(out)
    [measurements] = measured.pop("measurements")
    assert code == 1
    assert measured == json.loads(plain)
    assert "seconds" not in plain
    assert measurements["generator"] == "canned"
    assert [row["id"] for row in measurements["rows"]] == [case.id for case in SET.cases]
    for row in measurements["rows"]:
        assert row["seconds"] >= 0
        assert [step["name"] for step in row["steps"]] == ["facts", "skeleton", "words"]
        assert row["usage"] is None


def test_measuring_in_a_table_comes_after_the_whole_scorecard(capsys: CapSys) -> None:
    _, out = _run(capsys, "--generator", "skeleton", "--measure")

    golden = (GOLDEN / "skeleton.txt").read_text(encoding="utf-8")
    assert out.startswith(golden)
    assert "Measured (differs from run to run)" in out.removeprefix(golden)
    assert "ms" not in golden.split()


def test_a_models_usage_is_shown_when_a_generator_gives_it(
    monkeypatch: pytest.MonkeyPatch, capsys: CapSys
) -> None:
    class Metered(SkeletonGenerator):
        async def generate(self, intake: Any) -> GeneratedSite:
            made = await super().generate(intake)
            return GeneratedSite(
                site=made.site, usage=Usage("fictional-model", tokens_in=1200, tokens_out=340)
            )

    monkeypatch.setattr(script, "GENERATORS", {"skeleton": lambda _: Metered()})

    _, table = _run(capsys, "--generator", "skeleton", "--measure")
    _, as_json = _run(capsys, "--generator", "skeleton", "--measure", "--json")

    assert table.count("fictional-model: 1200 tokens in, 340 out") == 10
    assert json.loads(as_json)["measurements"][0]["rows"][0]["usage"] == {
        "model": "fictional-model",
        "tokens_in": 1200,
        "tokens_out": 340,
    }


# Exit codes and a set that can't be read


@pytest.fixture
def folder(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """A copy of the set, to break, that the command reads instead."""
    shutil.copytree(script.SET_FOLDER, tmp_path / "evaluation")
    shutil.copytree(script.SET_FOLDER.parent / "intakes", tmp_path / "intakes")
    monkeypatch.setattr(script, "SET_FOLDER", tmp_path / "evaluation")
    return tmp_path / "evaluation"


def _edit(path: Path, change: Callable[[Any], None]) -> None:
    data = json.loads(path.read_text(encoding="utf-8"))
    change(data)
    path.write_text(json.dumps(data), encoding="utf-8")


def test_a_set_whose_answers_are_all_good_exits_0(folder: Path, capsys: CapSys) -> None:
    good = [case_id for case_id, failed in PLANTED.items() if not failed]
    _edit(
        folder / "set.json",
        lambda data: data.update(
            intakes=[entry for entry in data["intakes"] if entry["id"] in good]
        ),
    )

    code, out = _run(capsys, "--generator", "canned")

    assert code == 0
    assert "Findings\nnone\n" in out
    assert out.endswith("4 of 4 intakes pass every check.\n")


def _first(data: Any) -> Any:
    return data["intakes"][0]


BROKEN: list[Any] = [
    pytest.param(
        lambda folder: (folder / "set.json").unlink(),
        "evaluation/set.json: can't be read (No such file or directory).",
        id="no set file",
    ),
    pytest.param(
        lambda folder: (folder / "set.json").write_text("{"),
        "evaluation/set.json: is not in its format, at the whole file.",
        id="not JSON",
    ),
    pytest.param(
        lambda folder: (folder / "set.json").write_bytes(b"\xff\xfe"),
        "evaluation/set.json: is not UTF-8 text.",
        id="not text",
    ),
    pytest.param(
        lambda folder: _edit(folder / "set.json", lambda data: data.update(intakes=[])),
        "evaluation/set.json: is not in its format, at intakes.",
        id="an empty set",
    ),
    pytest.param(
        lambda folder: _edit(folder / "set.json", lambda data: _first(data).update(weight=2)),
        "evaluation/set.json: is not in its format, at intakes.0.weight.",
        id="an unknown field",
    ),
    pytest.param(
        lambda folder: _edit(
            folder / "set.json", lambda data: _first(data).update(file="../../clients/real.json")
        ),
        "evaluation/set.json: is not in its format, at intakes.0.file.",
        id="a file outside the set",
    ),
    pytest.param(
        lambda folder: _edit(
            folder / "set.json",
            lambda data: _first(data).update(file="../intakes/clovermint-lawn-co.json"),
        ),
        "set.json: copperlark-plumbing names a file that isn't copperlark-plumbing.json.",
        id="another intake's file",
    ),
    pytest.param(
        lambda folder: _edit(
            folder / "set.json", lambda data: data["intakes"].append(_first(data))
        ),
        "set.json: copperlark-plumbing is listed twice.",
        id="an intake listed twice",
    ),
    pytest.param(
        lambda folder: _edit(
            folder / "intakes/rattlethorn-garage.json",
            lambda data: data["business"]["name"].update(value="Pocketmoss Pie Cart"),
        ),
        "rattlethorn-garage.json: the business needs a name no other intake has.",
        id="two businesses with one name",
    ),
    pytest.param(
        lambda folder: _edit(
            folder / "intakes/rattlethorn-garage.json",
            lambda data: data["business"].update(name={"state": "unknown"}),
        ),
        "rattlethorn-garage.json: the business needs a name no other intake has.",
        id="a business with no name",
    ),
    pytest.param(
        lambda folder: _edit(
            folder / "intakes/rattlethorn-garage.json",
            lambda data: data["contact"].update(phone={"state": "known", "value": "ring us"}),
        ),
        "intakes/rattlethorn-garage.json: is not in its format, at contact.phone.known.value.",
        id="a bad intake",
    ),
    pytest.param(
        lambda folder: (folder / "answers/owl-and-abacus-tutoring.json").unlink(),
        "answers/owl-and-abacus-tutoring.json: can't be read (No such file or directory).",
        id="a missing answer file",
    ),
    pytest.param(
        lambda folder: _edit(
            folder / "answers/owl-and-abacus-tutoring.json",
            lambda data: data["words"][0].update(text=7),
        ),
        "answers/owl-and-abacus-tutoring.json: is not in its format, at words.0.text.",
        id="a bad answer file",
    ),
    pytest.param(
        lambda folder: (folder / "answers_raw/owl-and-abacus-tutoring.txt").unlink(),
        "answers_raw/owl-and-abacus-tutoring.txt: can't be read (No such file or directory).",
        id="a missing raw answer",
    ),
    pytest.param(
        lambda folder: (folder / "answers_raw/owl-and-abacus-tutoring.txt").write_bytes(b"\xff"),
        "answers_raw/owl-and-abacus-tutoring.txt: is not UTF-8 text.",
        id="a raw answer that is not text",
    ),
]


@pytest.mark.parametrize(("spoil", "message"), BROKEN)
def test_a_set_that_can_not_be_read_exits_2_and_prints_no_scorecard(
    spoil: Callable[[Path], object], message: str, folder: Path, capsys: CapSys
) -> None:
    spoil(folder)

    code = script.main([])

    captured = capsys.readouterr()
    assert code == 2
    assert captured.out == ""
    assert captured.err == f"The evaluation set can't be read. {message}\n"


@pytest.mark.parametrize("argv", [["--set", "clients"], ["clients"], ["--generator", "claude"]])
def test_no_other_folder_or_generator_can_be_named(argv: list[str], capsys: CapSys) -> None:
    with pytest.raises(SystemExit, match="2"):
        script.main(argv)

    assert "usage:" in capsys.readouterr().err


def test_the_offline_generators_are_the_only_ones_run_by_default() -> None:
    assert script.OFFLINE == ("skeleton", "canned", "replay")
    assert set(script.OFFLINE) <= set(script.GENERATORS)
