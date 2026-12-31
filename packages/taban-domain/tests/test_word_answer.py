"""Raw answers: a right one becomes words, and any other is refused without repeating it."""

import json
from typing import Any, get_args

import pytest
from intake_samples import SEEDS, mappable_intake

from taban_domain import (
    ANSWER_BYTES,
    ANSWER_DEPTH,
    AnswerCode,
    AnswerRefused,
    SlotWords,
    WordsRefused,
    apply_words,
    intake_facts,
    parse_word_answer,
    site_skeleton,
    word_request,
)

pytestmark = pytest.mark.unit

INTAKE = mappable_intake(1)
FACTS = intake_facts(INTAKE)
SITE = site_skeleton(FACTS)
REQUEST = word_request(SITE, INTAKE)
PATH = REQUEST.slots[0].slot.path
GOOD = {"path": PATH, "text": "Leaks fixed"}

MARK = "Zqleak"
"""In every part of an answer that is wrong. No refusal may hold it."""


def _answer(*entries: object, **more: object) -> str:
    return json.dumps({"words": list(entries), **more})


def _found(raw: str) -> list[tuple[str, str]]:
    result = parse_word_answer(raw, REQUEST)
    assert isinstance(result, AnswerRefused)
    return [(problem.where, problem.code) for problem in result.problems]


# Right answers


def test_a_right_answer_gives_its_words_exactly_as_written() -> None:
    text = '  Caf\u00e9 "Leaks" \\ \U0001f527  '

    assert parse_word_answer(_answer({"path": PATH, "text": text}), REQUEST) == (
        SlotWords(PATH, text),
    )


def test_an_answer_with_no_words_is_right() -> None:
    assert parse_word_answer(' {"words": []}\n', REQUEST) == ()


@pytest.mark.parametrize("seed", SEEDS)
def test_property_every_slot_filled_to_its_limit_can_be_read(seed: int) -> None:
    """Written the longest way JSON allows, twelve characters for each one."""
    intake = mappable_intake(seed)
    request = word_request(site_skeleton(intake_facts(intake)), intake)
    words = tuple(
        SlotWords(entry.slot.path, "\U0001f527" * entry.slot.max_length) for entry in request.slots
    )

    raw = _answer(*({"path": word.path, "text": word.text} for word in words))

    assert parse_word_answer(raw, request) == words


@pytest.mark.parametrize(
    ("entries", "code"),
    [
        ([GOOD, GOOD], "slot.twice"),
        ([{"path": PATH, "text": ""}], "text.empty"),
        ([{"path": PATH, "text": "x" * 121}], "text.too_long"),
        ([{"path": PATH, "text": "\ud800"}], "text.control"),
        ([{"path": PATH, "text": "Call 555 555 0142"}], "text.phone"),
        ([{"path": PATH, "text": "Fully insured"}], "text.claim"),
    ],
)
def test_what_the_words_say_is_left_to_apply_words(entries: list[object], code: str) -> None:
    words = parse_word_answer(_answer(*entries), REQUEST)
    assert not isinstance(words, AnswerRefused)

    result = apply_words(SITE, FACTS, words)

    assert isinstance(result, WordsRefused)
    assert [problem.code for problem in result.problems] == [code]


# Refusals

REFUSED: list[tuple[str, str, list[tuple[str, str]]]] = [
    ("too large", MARK + "x" * ANSWER_BYTES, [("answer", "answer.too_large")]),
    ("empty", "", [("answer", "answer.not_json")]),
    ("cut off", _answer({"path": PATH, "text": MARK})[:-4], [("answer", "answer.not_json")]),
    ("fenced", f"```json\n{_answer(GOOD)}\n```", [("answer", "answer.not_json")]),
    ("text before", f"{MARK}: {_answer(GOOD)}", [("answer", "answer.not_json")]),
    ("text after", f"{_answer(GOOD)} {MARK}", [("answer", "answer.not_json")]),
    ("byte order mark", "\ufeff" + _answer(GOOD), [("answer", "answer.not_json")]),
    ("NaN", '{"words": NaN}', [("answer", "answer.not_json")]),
    ("Infinity", '{"words": -Infinity}', [("answer", "answer.not_json")]),
    ("raw line break", f'{{"{MARK}\n": 1}}', [("answer", "answer.not_json")]),
    ("very deep", "[" * 100_000, [("answer", "answer.not_json")]),
    (
        "a key twice",
        f'{{"words": [], "words": ["{MARK}"]}}',
        [("answer", "key.repeated")],
    ),
    (
        "a key twice inside an entry",
        f'{{"words": [{{"path": "{PATH}", "text": "a", "text": "{MARK}"}}]}}',
        [("answer", "key.repeated")],
    ),
    ("a list", f'["{MARK}"]', [("answer", "type.wrong")]),
    ("a string", f'"{MARK}"', [("answer", "type.wrong")]),
    ("null", "null", [("answer", "type.wrong")]),
    ("a huge number", "9" * 5000, [("answer", "type.wrong")]),
    ("no words", "{}", [("answer", "key.missing")]),
    (
        "another key",
        json.dumps({MARK: MARK}),
        [("answer", "key.missing"), ("answer", "key.extra")],
    ),
    ("an extra key", _answer(GOOD, **{MARK: MARK}), [("answer", "key.extra")]),
    ("words not a list", f'{{"words": "{MARK}"}}', [("words", "type.wrong")]),
    ("an entry not an object", _answer(GOOD, MARK), [("words[1]", "type.wrong")]),
    ("an entry with no text", _answer({"path": PATH}), [("words[0]", "key.missing")]),
    ("an entry with no path", _answer({"text": MARK}), [("words[0]", "key.missing")]),
    ("an entry with an extra key", _answer({**GOOD, MARK: 1}), [("words[0]", "key.extra")]),
    ("text not a string", _answer({"path": PATH, "text": [MARK]}), [("words[0]", "type.wrong")]),
    ("text is null", _answer({"path": PATH, "text": None}), [("words[0]", "type.wrong")]),
    ("path not a string", _answer({"path": 7, "text": MARK}), [("words[0]", "type.wrong")]),
    ("an unknown path", _answer({"path": MARK, "text": "a"}), [("words[0]", "path.unknown")]),
    (
        "a slot's path with a space",
        _answer({"path": f"{PATH} ", "text": MARK}),
        [("words[0]", "path.unknown")],
    ),
    (
        "the tagline",
        _answer({"path": "business.tagline", "text": MARK}),
        [("words[0]", "path.unknown")],
    ),
    (
        "the about text",
        _answer({"path": "business.about", "text": MARK}),
        [("words[0]", "path.unknown")],
    ),
    (
        "every fault of its shape at once",
        _answer(GOOD, MARK, {"path": MARK, "text": 7, "why": MARK}, {"path": PATH}, extra=MARK),
        [
            ("answer", "key.extra"),
            ("words[1]", "type.wrong"),
            ("words[2]", "type.wrong"),
            ("words[2]", "key.extra"),
            ("words[2]", "path.unknown"),
            ("words[3]", "key.missing"),
        ],
    ),
]
CASES = [pytest.param(raw, found, id=name) for name, raw, found in REFUSED]


@pytest.mark.parametrize(("raw", "found"), CASES)
def test_an_answer_that_can_not_be_read_is_refused_by_its_codes(
    raw: str, found: list[tuple[str, str]]
) -> None:
    assert _found(raw) == found


@pytest.mark.parametrize(("raw", "found"), CASES)
def test_a_refusal_never_repeats_the_answer(raw: str, found: list[tuple[str, str]]) -> None:
    result = parse_word_answer(raw, REQUEST)

    assert isinstance(result, AnswerRefused)
    assert len(result.problems) == len(found)
    assert MARK.casefold() not in repr(result).casefold()
    assert "business." not in repr(result)
    assert all(problem.message.startswith(problem.where) for problem in result.problems)


def test_every_code_has_a_case() -> None:
    assert {code for _, _, found in REFUSED for _, code in found} == set(get_args(AnswerCode))


# The order, and the limits


@pytest.mark.parametrize(
    ("raw", "code"),
    [
        ("{" + " " * ANSWER_BYTES, "answer.too_large"),  # and not JSON
        ('{"words": 1, "words": 2', "answer.not_json"),  # and a key twice
        ('{"nope": 1, "nope": 2}', "key.repeated"),  # and the wrong shape
    ],
)
def test_the_first_of_the_whole_answers_problems_is_the_only_one(raw: str, code: str) -> None:
    assert _found(raw) == [("answer", code)]


def test_an_answer_may_be_as_large_as_the_limit_and_no_larger() -> None:
    empty = '{"words": []}'
    fits = empty + " " * (ANSWER_BYTES - len(empty))

    assert parse_word_answer(fits, REQUEST) == ()
    assert _found(fits + " ") == [("answer", "answer.too_large")]


def test_the_limit_counts_bytes_not_characters() -> None:
    raw = '"' + "\u00e9" * (ANSWER_BYTES // 2) + '"'
    assert len(raw) < ANSWER_BYTES

    assert _found(raw) == [("answer", "answer.too_large")]


def test_an_answer_may_nest_as_deep_as_the_limit_and_no_deeper() -> None:
    deepest = "[" * ANSWER_DEPTH + "]" * ANSWER_DEPTH

    assert _found(deepest) == [("answer", "type.wrong")]
    assert _found(f"[{deepest}]") == [("answer", "answer.not_json")]


def test_brackets_in_the_words_are_not_nesting() -> None:
    text = '\\"' + "[{" * 40

    assert parse_word_answer(_answer({"path": PATH, "text": text}), REQUEST) == (
        SlotWords(PATH, text),
    )


def test_words_do_not_show_in_a_repr() -> None:
    words: Any = parse_word_answer(_answer({"path": PATH, "text": MARK}), REQUEST)

    assert MARK not in repr(words)
