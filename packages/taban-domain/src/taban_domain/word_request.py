"""Word requests: what a generator sends for a site's words, and reading its answer.

`word_request` says everything a writer needs as plain data, naming no
provider: the instructions, the slots, the few facts the words may rest on and
the answer's JSON Schema. `parse_word_answer` turns a raw answer into words for
`apply_words`, which still checks every one of them.

Only listed facts are sent. The name, the trade, the service areas and the
services' names are typed by the team, so each is held back when it looks like
anything else: see `FactCode`. No check here can recognise every address, so
what a request holds is a privacy decision to make before one is ever sent.

An answer may hold anything, so nothing here repeats it: no message, `repr` or
exception holds its text, its paths or its keys.
"""

import json
import re
import unicodedata
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass, field
from types import MappingProxyType
from typing import Final, Literal, cast

from pydantic import JsonValue

from taban_domain.claims import claim_kinds
from taban_domain.intake_facts import intake_facts
from taban_domain.profiles.catalogue import PROFILES
from taban_domain.records.intake import Intake, KnownAddress, KnownHours
from taban_domain.site_file.site import PrimaryAction, SiteFile
from taban_domain.skeleton import NAV_LABELS
from taban_domain.word_instructions import (
    INSTRUCTION_MARKS,
    INSTRUCTION_WORDS,
    STREET_WORDS,
    UNIT_WORDS,
    WORD_INSTRUCTIONS,
)
from taban_domain.words import SlotWords, WordSlot, _steps, _text_problems, word_slots

FactCode = Literal["fact.text", "fact.own_address", "fact.address_like", "fact.instruction_like"]
"""Why a listed fact is held back.

- `fact.text`: the same text would be refused in a slot.
- `fact.own_address`: it holds the intake's own street line or postal code.
- `fact.address_like`: it reads like a street address or holds a ZIP-like number.
- `fact.instruction_like`: it reads like an instruction, not a fact.
"""

AnswerCode = Literal[
    "answer.too_large",
    "answer.not_json",
    "key.repeated",
    "type.wrong",
    "key.missing",
    "key.extra",
    "path.unknown",
]
"""Why a raw answer can't be read. The first three are found in this order, and
each stops the reading. The others are about its shape, and all are listed."""

ANSWER_BYTES: Final = 128 * 1024
"""The largest answer read, in UTF-8 bytes. Far more than every slot filled needs."""

ANSWER_DEPTH: Final = 8
"""The deepest nesting read. A right answer has three levels."""

_ANSWER_MESSAGES: Final[Mapping[AnswerCode, str]] = MappingProxyType(
    {
        "answer.too_large": "{where} is over the size limit.",
        "answer.not_json": "{where} is not JSON, or is nested too deep.",
        "key.repeated": "{where} gives a key more than once.",
        "type.wrong": "{where} is not the type it must be, or holds a value that isn't.",
        "key.missing": "{where} lacks a key it must have.",
        "key.extra": "{where} has a key it can't have.",
        "path.unknown": "{where} is for a place that is not in the request.",
    }
)


@dataclass(frozen=True)
class RequestSlot:
    """One slot, and the page it is on.

    Attributes:
        page: The page's slug, `home` for the first page, or `other` for a
            page no profile has.
        slot: The slot, from `word_slots`.
    """

    page: str
    slot: WordSlot


@dataclass(frozen=True)
class WithheldFact:
    """One reason a listed fact is not in the request. It never holds the text.

    Attributes:
        field: The intake field, dotted as in `IntakeGap`: `business.name`,
            `services.2.name`.
        code: The rule it breaks. A fact that breaks two is listed twice.
    """

    field: str
    code: FactCode


@dataclass(frozen=True)
class WordRequest:
    """Everything a writer needs for a site's words. Its `repr` shows no fact.

    Attributes:
        instructions: `WORD_INSTRUCTIONS`, the same in every request.
        tone: The profile's tone notes.
        primary_action: What the site asks visitors to do.
        facts: The facts the words may rest on, as JSON. One the intake
            doesn't know, or that is held back, is left out.
        slots: The places to write, in file order.
        withheld: The listed facts that were held back. For the team, and
            never part of what is sent.
    """

    instructions: tuple[str, ...]
    tone: tuple[str, ...]
    primary_action: PrimaryAction
    facts: dict[str, JsonValue] = field(repr=False)
    slots: tuple[RequestSlot, ...]
    withheld: tuple[WithheldFact, ...]

    @property
    def answer_schema(self) -> dict[str, JsonValue]:
        """The answer's JSON Schema: each slot's path with its own length limit."""
        limits: dict[int, list[JsonValue]] = {}
        for entry in self.slots:
            limits.setdefault(entry.slot.max_length, []).append(entry.slot.path)
        entries: list[JsonValue] = [
            _closed_object(
                path={"enum": paths},
                text={"type": "string", "minLength": 1, "maxLength": limit},
            )
            for limit, paths in limits.items()
        ]
        return _closed_object(
            words={
                "type": "array",
                "maxItems": len(self.slots),
                "items": {"anyOf": entries} if entries else False,
            }
        )

    def as_json(self) -> dict[str, JsonValue]:
        """Give exactly what is sent, as JSON. `withheld` is not in it."""
        return {
            "instructions": list(self.instructions),
            "tone": list(self.tone),
            "primary_action": self.primary_action,
            "facts": self.facts,
            "slots": [
                {
                    "path": entry.slot.path,
                    "page": entry.page,
                    "section": entry.slot.section,
                    "field": entry.slot.field,
                    "note": entry.slot.note,
                    "max_length": entry.slot.max_length,
                    "lines": entry.slot.lines,
                }
                for entry in self.slots
            ],
            "answer_schema": self.answer_schema,
        }


@dataclass(frozen=True)
class AnswerProblem:
    """One reason a raw answer can't be read.

    Attributes:
        where: `answer` for the whole of it, `words` for its list, or an
            entry's position: `words[3]`.
        code: The rule it breaks.
        message: The place and the rule in plain words, never the answer's text.
    """

    where: str
    code: AnswerCode
    message: str


@dataclass(frozen=True)
class AnswerRefused:
    """A raw answer that can't be read. None of it is kept.

    Attributes:
        problems: Every problem found, in the answer's order. Never empty.
    """

    problems: tuple[AnswerProblem, ...]


def word_request(site: SiteFile, intake: Intake) -> WordRequest:
    """Say what a generator needs to write a skeleton's words.

    It takes the whole intake, not only its facts, to hold back anything that
    repeats the business's address: `intake_facts` drops the address of a
    business that only travels. The address itself is never in the request.

    Args:
        site: The site skeleton, with or without some of its words applied.
        intake: The intake it was made from.

    Returns:
        The request, the same for the same site and intake.

    Raises:
        MissingFactsError: The intake lacks a fact every site needs.
        WordsError: The site's business is not the intake's.
    """
    facts = intake_facts(intake)
    slots = word_slots(site, facts)
    business = facts.business
    address = _own_address(intake)
    withheld: list[WithheldFact] = []

    def kept(path: str, text: str) -> list[JsonValue]:
        codes = list(_fact_problems(text, address))
        withheld.extend(WithheldFact(path, code) for code in codes)
        return [] if codes else [text]

    sent: dict[str, JsonValue] = {}
    for key, text in (("name", business.name), ("trade", business.trade)):
        for value in kept(f"business.{key}", text):
            sent[key] = value
    sent["kind"] = business.kind
    sent["serves"] = business.serves
    lists = {
        "service_areas": [
            (f"business.service_areas.{index}", area)
            for index, area in enumerate(intake.business.service_areas)
        ],
        "services": [
            (f"services.{index}.name", service.name)
            for index, service in enumerate(intake.services)
        ],
    }
    for key, entries in lists.items():
        values = [value for path, text in entries for value in kept(path, text)]
        if values:
            sent[key] = values
    if isinstance(intake.hours, KnownHours):
        sent["hours"] = [
            {"day": period.day, "opens": period.opens, "closes": period.closes}
            for period in intake.hours.value.periods
        ]
    return WordRequest(
        instructions=WORD_INSTRUCTIONS,
        tone=PROFILES[business.kind].tone,
        primary_action=site.primary_action,
        facts=sent,
        slots=tuple(RequestSlot(_page(site, slot), slot) for slot in slots),
        withheld=tuple(withheld),
    )


def parse_word_answer(raw: str, request: WordRequest) -> tuple[SlotWords, ...] | AnswerRefused:
    """Read a raw answer, or refuse it with every problem in its shape.

    What the words say is not checked here: `apply_words` does that, and
    refuses a slot written twice, a text that is too long, a contact detail,
    filler or a claim.

    Args:
        raw: The answer, exactly as it came.
        request: The request it answers. Only its slots may be written.

    Returns:
        The words in the answer's order, each exactly as given, or the
        problems. An answer with no words is a right one.
    """
    if len(raw) > ANSWER_BYTES or len(raw.encode("utf-8", "surrogatepass")) > ANSWER_BYTES:
        return _refused("answer.too_large")
    answer = _decoded(raw)
    if answer is None:
        return _refused("answer.not_json")
    if answer.repeated:
        return _refused("key.repeated")
    problems = tuple(_shape_problems(answer.value, {entry.slot.path for entry in request.slots}))
    if problems:
        return AnswerRefused(problems)
    words = cast("dict[str, list[dict[str, str]]]", answer.value)["words"]
    return tuple(SlotWords(entry["path"], entry["text"]) for entry in words)


# Facts


def _own_address(intake: Intake) -> tuple[str, ...]:
    """The intake's street line and postal code, whether or not the site shows them."""
    fact = intake.business.address
    if not isinstance(fact, KnownAddress):
        return ()
    return (fact.value.street, fact.value.postal_code)


_ONE_LINE: Final = WordSlot(
    path="", section="hero", field="heading", note="", max_length=2000, lines="one"
)
"""Stands for any one-line slot. Longer than every listed fact's own limit."""

_ZIP_DIGITS: Final = 5


def _fact_problems(text: str, address: Sequence[str]) -> Iterator[FactCode]:
    words = _folded_words(text)
    if any(_text_problems(_ONE_LINE, text)) or claim_kinds(text):
        yield "fact.text"
    if any(_holds(words, _folded_words(part)) for part in address):
        yield "fact.own_address"
    if _reads_like_an_address(words):
        yield "fact.address_like"
    if (
        text.splitlines() != [text]
        or not INSTRUCTION_MARKS.isdisjoint(unicodedata.normalize("NFKC", text))
        or not INSTRUCTION_WORDS.isdisjoint(words)
    ):
        yield "fact.instruction_like"


def _folded_words(text: str) -> list[str]:
    """A text's words, without case, accents, full-width forms or punctuation."""
    letters = "".join(
        char
        for char in unicodedata.normalize("NFKD", text)
        if not unicodedata.category(char).startswith("M")
    )
    return re.findall(r"[^\W_]+", letters.casefold())


def _holds(words: Sequence[str], part: Sequence[str]) -> bool:
    """Whether a run of whole words spells `part`, however either is spaced."""
    wanted = "".join(part)
    return bool(wanted) and any(
        "".join(words[start:end]) == wanted
        for start in range(len(words))
        for end in range(start + 1, len(words) + 1)
    )


def _reads_like_an_address(words: Sequence[str]) -> bool:
    # Letters and digits run together are read apart: "Box12", "IL62701".
    parts = re.findall(r"\d+|\D+", " ".join(words))
    split = " ".join(parts).split()
    first = next((index for index, part in enumerate(split) if part.isdigit()), None)
    if first is None:
        return False
    text = f" {' '.join(split)} "
    return (
        not STREET_WORDS.isdisjoint(split[first + 1 :])
        or any(f" {unit} " in text for unit in UNIT_WORDS)
        or any(part.isdigit() and len(part) == _ZIP_DIGITS for part in split)
    )


# Slots and the schema


def _page(site: SiteFile, slot: WordSlot) -> str:
    """The slot's page. A slug the team made up could hold anything, so it isn't repeated."""
    slug = site.pages[cast("int", _steps(slot.path)[1])].slug
    if slug not in NAV_LABELS:
        return "other"
    return slug or "home"


def _closed_object(**properties: JsonValue) -> dict[str, JsonValue]:
    return {
        "type": "object",
        "properties": properties,
        "required": list(properties),
        "additionalProperties": False,
    }


# Reading an answer


@dataclass(frozen=True)
class _Decoded:
    value: object = field(repr=False)
    repeated: bool


def _refused(code: AnswerCode) -> AnswerRefused:
    return AnswerRefused((_problem("answer", code),))


def _problem(where: str, code: AnswerCode) -> AnswerProblem:
    return AnswerProblem(where, code, _ANSWER_MESSAGES[code].format(where=where))


def _decoded(raw: str) -> _Decoded | None:
    """The answer's JSON, or None. Python's own error holds the whole answer, so it ends here."""
    if _too_deep(raw):
        return None
    repeated = False

    def pairs(entries: list[tuple[str, object]]) -> dict[str, object]:
        nonlocal repeated
        made = dict(entries)
        repeated = repeated or len(made) < len(entries)
        return made

    try:
        # A number is never right here, so its size is no reason to fail: 0 stands for it.
        value: object = json.loads(
            raw,
            object_pairs_hook=pairs,
            parse_int=lambda _: 0,
            parse_float=lambda _: 0.0,
            parse_constant=_not_json,
        )
    except ValueError:
        return None
    return _Decoded(value, repeated)


def _not_json(_: str) -> object:
    raise ValueError("NaN and Infinity are not JSON.")


def _too_deep(raw: str) -> bool:
    """Whether the brackets outside strings nest deeper than `ANSWER_DEPTH`."""
    depth, in_string, escaped = 0, False, False
    for char in raw:
        if in_string:
            if escaped:
                escaped = False
            elif char == "\\":
                escaped = True
            elif char == '"':
                in_string = False
        elif char == '"':
            in_string = True
        elif char in "[{":
            depth += 1
            if depth > ANSWER_DEPTH:
                return True
        elif char in "]}":
            depth -= 1
    return False


def _shape_problems(answer: object, paths: set[str]) -> Iterator[AnswerProblem]:
    if not isinstance(answer, dict):
        yield _problem("answer", "type.wrong")
        return
    yield from _key_problems("answer", answer, {"words"})
    if "words" not in answer:
        return
    words = answer["words"]
    if not isinstance(words, list):
        yield _problem("words", "type.wrong")
        return
    for index, entry in enumerate(words):
        where = f"words[{index}]"
        if not isinstance(entry, dict):
            yield _problem(where, "type.wrong")
            continue
        if not all(isinstance(entry.get(key, ""), str) for key in ("path", "text")):
            yield _problem(where, "type.wrong")
        yield from _key_problems(where, entry, {"path", "text"})
        path = entry.get("path")
        if isinstance(path, str) and path not in paths:
            yield _problem(where, "path.unknown")


def _key_problems(
    where: str, holder: Mapping[object, object], keys: set[str]
) -> Iterator[AnswerProblem]:
    if keys - holder.keys():
        yield _problem(where, "key.missing")
    if holder.keys() - keys:
        yield _problem(where, "key.extra")
