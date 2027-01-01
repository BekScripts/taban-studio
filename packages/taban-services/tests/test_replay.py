"""The replay generator: a raw answer goes the whole way, and a bad one leaves no trace."""

import asyncio
import json

import pytest
from evaluate import SET_FOLDER, read_set

from taban_domain import (
    Intake,
    MissingFactsError,
    SlotWords,
    WordsRefused,
    apply_words,
    intake_facts,
    parse_site_file,
    site_skeleton,
    word_slots,
)
from taban_services import GeneratedSite, GenerationFailedError, ReplayGenerator, StepTime

pytestmark = pytest.mark.unit

INTAKE = next(
    case.intake for case in read_set(SET_FOLDER).cases if case.id == "pocketmoss-pie-cart"
)
NAME = "Pocketmoss Pie Cart"
FACTS = intake_facts(INTAKE)
SKELETON = site_skeleton(FACTS)
PATHS = [slot.path for slot in word_slots(SKELETON, FACTS)]
MARK = "Zqpie"


def _replay(raw: str, intake: Intake = INTAKE) -> GeneratedSite:
    return asyncio.run(ReplayGenerator({NAME: raw}).generate(intake))


def _answer(*words: tuple[str, str]) -> str:
    return json.dumps({"words": [{"path": path, "text": text} for path, text in words]})


def test_a_good_answer_is_in_the_site() -> None:
    result = _replay(_answer((PATHS[0], "Pies on Fridays")))

    words = (SlotWords(PATHS[0], "Pies on Fridays"),)
    assert result.words == words
    assert parse_site_file(result.site) == apply_words(SKELETON, FACTS, words)
    assert result.usage is None


def test_each_step_is_timed() -> None:
    ticks = iter(range(10))
    generator = ReplayGenerator({NAME: _answer()}, clock=lambda: next(ticks))

    steps = asyncio.run(generator.generate(INTAKE)).steps

    assert steps == tuple(
        StepTime(name, 1) for name in ("facts", "skeleton", "request", "answer", "words")
    )


def test_words_that_are_refused_are_given_back_and_not_used() -> None:
    words = SlotWords(PATHS[0], "Award-winning pies")
    assert isinstance(apply_words(SKELETON, FACTS, [words]), WordsRefused)

    result = _replay(_answer((PATHS[0], "Award-winning pies")))

    assert result.words == (words,)
    assert parse_site_file(result.site) == SKELETON


@pytest.mark.parametrize(
    ("raw", "code"),
    [
        (MARK + "x" * 200_000, "answer.too_large"),
        (f'{{"words": ["{MARK}', "answer.not_json"),
        (f'{{"words": NaN, "{MARK}": 1}}', "answer.not_json"),
        (f'{{"{MARK}": 1, "{MARK}": 2}}', "key.repeated"),
        (f'{{"words": "{MARK}"}}', "type.wrong"),
        (f'{{"words": [], "{MARK}": 1}}', "key.extra"),
        (_answer((MARK, "Pies")), "path.unknown"),
    ],
)
def test_an_answer_that_can_not_be_read_fails_with_its_code_and_keeps_nothing(
    raw: str, code: str
) -> None:
    with pytest.raises(GenerationFailedError, match=code) as caught:
        _replay(raw)

    error = caught.value
    assert error.code == code
    assert error.__cause__ is None
    assert error.__context__ is None
    assert vars(error) == {"code": code}
    assert error.args == (f"No site was generated: {code}.",)
    assert MARK not in repr(error)


def test_an_intake_with_no_answer_fails() -> None:
    with pytest.raises(GenerationFailedError, match=r"answer\.missing"):
        asyncio.run(ReplayGenerator({}).generate(INTAKE))


def test_an_intake_that_can_not_make_a_site_is_refused() -> None:
    data = INTAKE.model_dump(mode="json")
    data["business"]["trade"] = {"state": "unknown"}

    with pytest.raises(MissingFactsError, match="can't make a site file yet"):
        _replay(_answer(), Intake.model_validate(data))
