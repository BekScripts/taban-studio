"""Word slots: where the AI may write in a site skeleton, and putting its words there.

The skeleton leaves every piece of writing as a placeholder. `word_slots`
lists those places, and `apply_words` puts an answer's words in them, or
refuses the whole answer with every problem found. A fact the intake doesn't
know is a placeholder too, but never a slot: facts come from the intake,
never from the AI.

These rules fix where words may go and what form they take, and refuse the
usual wording of a claim no intake fact can back (`taban_domain.claims`). They
don't judge whether the words are true.

An answer may hold anything, so nothing here repeats it: no message, `repr` or
exception holds its text, and an unknown path is repeated only when it is
written like a real one.
"""

import re
import unicodedata
from collections.abc import Iterator, Mapping, Sequence
from dataclasses import dataclass, field
from types import MappingProxyType
from typing import Final, Literal, cast, get_args

from pydantic import BaseModel, StringConstraints

from taban_domain.claims import ClaimKind, claim_kinds
from taban_domain.intake_facts import IntakeFacts
from taban_domain.profiles.model import SectionType
from taban_domain.publish_checks import FILLER_PATTERNS
from taban_domain.site_file._types import LongText
from taban_domain.site_file.find import PlaceholderLocation, find_placeholders
from taban_domain.site_file.parsing import parse_site_file
from taban_domain.site_file.site import SiteFile
from taban_domain.skeleton import NOTES

SlotLines = Literal["one", "paragraphs"]
"""Whether a slot holds one line, or paragraphs with a blank line between them."""

WordProblemCode = Literal[
    "slot.unknown",
    "slot.twice",
    "text.empty",
    "text.too_long",
    "text.control",
    "text.markup",
    "text.url",
    "text.email",
    "text.phone",
    "text.filler",
    "text.claim",
]
"""Why an answer is refused, in the order one entry's problems are listed."""

_MESSAGES: Final[Mapping[WordProblemCode, str]] = MappingProxyType(
    {
        "slot.unknown": "{path} is not a place to write.",
        "slot.twice": "{path} is given more than once.",
        "text.empty": "{path} has no text.",
        "text.too_long": "{path} is over its limit of {limit} characters.",
        "text.control": (
            "{path} holds a control or invisible character, or a line break its field can't have."
        ),
        "text.markup": "{path} holds < or >. Write plain text.",
        "text.url": "{path} holds a web address, or a dot with no space after it.",
        "text.email": "{path} holds an email address.",
        "text.phone": "{path} holds what reads as a phone number.",
        "text.filler": "{path} holds filler text.",
        "text.claim": "{path} makes a claim the intake can't back: {claim}.",
    }
)

_CLAIMS: Final[Mapping[ClaimKind, str]] = MappingProxyType(
    {
        "review": "a review, a rating or praise from customers",
        "statistic": "a statistic or a count",
        "years": "years in business or of experience",
        "licence": "a licence, a qualification or insurance",
        "award": "an award or a ranking",
        "guarantee": "a guarantee or a warranty",
    }
)
"""Each kind of claim as its message words it."""

_STEP: Final = re.compile(r"([a-z_]+)|\[([0-9]+)\]")
"""One step of a site file path: a field name, or a list position."""

_PATH_SHAPE: Final = re.compile(
    r"[a-z_]+(?:\[[0-9]{1,3}\])?(?:\.[a-z_]+(?:\[[0-9]{1,3}\])?)*",
)
"""What an unknown path must look like to be repeated. A position has at most
three digits, so one can't hold a phone number."""

_PATH_LIMIT: Final = 120

_REFUSED_CATEGORIES: Final = frozenset({"Cc", "Cf", "Cs", "Co", "Zl", "Zp"})
"""Unicode's control, invisible, surrogate, private-use and line-separator characters."""

_URL: Final = re.compile(r"://|\bwww\.|[^\W_]\.[^\W\d_]{2,}", re.IGNORECASE)
"""A scheme, `www.`, or a dotted name such as `copperlark.example`."""

_EMAIL: Final = re.compile(r"[^@\s]@[^@\s]+\.[^@\s]")

_PHONE: Final = re.compile(r"\d(?:[\s.()\[\]/\-\u2010-\u2015]*\d){6}")
"""Seven digits with only spaces, dots, brackets, hyphens or slashes between them."""


@dataclass(frozen=True)
class WordSlot:
    """One place the AI may write.

    Attributes:
        path: Where it is, in `find_placeholders`' format:
            `pages[0].sections[1].items[0].label`.
        section: The type of the section it is in.
        field: The field inside that section, without list positions:
            `items.label`.
        note: The skeleton's note on what to write.
        max_length: The most characters the site file allows there.
        lines: One line, or paragraphs.
    """

    path: str
    section: SectionType
    field: str
    note: str
    max_length: int
    lines: SlotLines


@dataclass(frozen=True)
class SlotWords:
    """One entry of an answer: a slot's path and the words for it.

    Its `repr` shows neither, so an answer can't reach a log by accident.

    Attributes:
        path: The slot, exactly as `WordSlot.path` writes it.
        text: The words, which are used exactly as given.
    """

    path: str = field(repr=False)
    text: str = field(repr=False)


@dataclass(frozen=True)
class WordProblem:
    """One reason an answer is refused.

    Attributes:
        path: The slot. For an unknown path that isn't written like one, the
            entry's position in the answer instead: `words[3]`.
        code: The rule it breaks.
        message: The path and the rule in plain words, never the answer's text.
        kind: The kind of claim, for `text.claim`; `None` for every other code.
    """

    path: str
    code: WordProblemCode
    message: str
    kind: ClaimKind | None = None


@dataclass(frozen=True)
class WordsRefused:
    """An answer that can't be used. None of it was applied.

    Attributes:
        problems: Every problem, in the answer's order. Never empty.
    """

    problems: tuple[WordProblem, ...]


class WordsError(ValueError):
    """The site and the facts are not the same business's.

    That is the caller's mistake, never a problem with an answer. The message
    holds nothing from either.
    """


def word_slots(site: SiteFile, facts: IntakeFacts) -> list[WordSlot]:
    """List every place in a skeleton the AI may still write.

    Only the skeleton's own placeholders for writing are slots. One that
    `intake_facts` made, for a fact the intake doesn't know, never is, and
    neither is one whose note the team wrote.

    Args:
        site: The site skeleton, with or without some of its words applied.
        facts: The intake's facts the skeleton was made from.

    Returns:
        The slots, in file order. Empty when there is nothing left to write.

    Raises:
        WordsError: The site's business is not exactly the facts' business.
    """
    if site.business.model_dump_json() != facts.business.model_dump_json():
        raise WordsError("The site's business is not the one in these facts.")
    slots = (_slot(site, found) for found in find_placeholders(site))
    return [slot for slot in slots if slot is not None]


def apply_words(
    site: SiteFile, facts: IntakeFacts, words: Sequence[SlotWords]
) -> SiteFile | WordsRefused:
    """Put an answer's words in a skeleton's slots, or refuse the whole answer.

    An answer may cover some of the slots: the others stay placeholders, so
    the site still can't be published, and a later call can fill them. Each
    text is written exactly as given.

    Args:
        site: The site skeleton. It is not changed.
        facts: The intake's facts the skeleton was made from.
        words: The answer. A list rather than a mapping, so a slot written
            twice is seen and refused.

    Returns:
        The new site file, once `parse_site_file` has accepted it, or every
        problem with the answer.

    Raises:
        WordsError: The site's business is not exactly the facts' business.
        SiteFileError: The result breaks a rule of the site file. That is a
            bug here, never a problem with the answer.
    """
    slots = {slot.path: slot for slot in word_slots(site, facts)}
    problems = _problems(slots, words)
    if problems:
        return WordsRefused(problems)
    written = site.model_copy(deep=True)
    for entry in words:
        *parents, name = _steps(entry.path)
        setattr(_at(written, parents), str(name), entry.text)
    return parse_site_file(written.model_dump(mode="json"))


# Slots


def _slot(site: SiteFile, found: PlaceholderLocation) -> WordSlot | None:
    """The slot a placeholder is, or None when it stands for something else."""
    match _steps(found.path):
        case ["pages", int(page), "sections", int(index), *inside]:
            section = site.pages[page].sections[index]
        case _:
            return None
    name = ".".join(step for step in inside if isinstance(step, str))
    if NOTES.get(f"{section.type}.{name}") != found.note:
        return None
    # Only a model's field can hold a placeholder in a section.
    holder = cast("BaseModel", _at(section, inside[:-1]))
    limits = _text_limits(type(holder).model_fields[str(inside[-1])].annotation)
    if limits is None or limits.max_length is None:  # pragma: no cover
        raise AssertionError(f"unreachable: {section.type}.{name} has no length limit")
    return WordSlot(
        path=found.path,
        section=section.type,
        field=name,
        note=found.note,
        max_length=limits.max_length,
        lines="paragraphs" if limits == _text_limits(LongText) else "one",
    )


def _steps(path: str) -> list[str | int]:
    return [match[1] or int(match[2]) for match in _STEP.finditer(path)]


def _at(value: object, steps: Sequence[str | int]) -> object:
    for step in steps:
        value = cast("list[object]", value)[step] if isinstance(step, int) else getattr(value, step)
    return value


def _text_limits(annotation: object) -> StringConstraints | None:
    """The limits on the text a field's type holds, wherever they are nested in it."""
    for part in get_args(annotation):
        limits = part if isinstance(part, StringConstraints) else _text_limits(part)
        if limits is not None:
            return limits
    return None


# Checking an answer


def _problems(slots: Mapping[str, WordSlot], words: Sequence[SlotWords]) -> tuple[WordProblem, ...]:
    """Every problem in the answer's order: each path, code and kind of claim once."""
    found: dict[tuple[str, WordProblemCode, ClaimKind | None], WordProblem] = {}
    given: set[str] = set()
    for index, entry in enumerate(words):
        slot = slots.get(entry.path)
        broken: list[tuple[WordProblemCode, ClaimKind | None]]
        if slot is None:
            shown, limit, broken = _shown_path(entry.path, index), None, [("slot.unknown", None)]
        else:
            shown, limit = slot.path, slot.max_length
            broken = [(code, None) for code in _text_problems(slot, entry.text)]
            broken += [("text.claim", kind) for kind in claim_kinds(entry.text)]
            if entry.path in given:
                broken.insert(0, ("slot.twice", None))
        given.add(entry.path)
        for code, kind in broken:
            claim = _CLAIMS[kind] if kind else None
            message = _MESSAGES[code].format(path=shown, limit=limit, claim=claim)
            found.setdefault((entry.path, code, kind), WordProblem(shown, code, message, kind))
    return tuple(found.values())


def _shown_path(path: str, index: int) -> str:
    """An unknown path as a problem may show it: itself, or its position in the answer.

    A path that starts `words[` is shown by its position too, so that a
    position never names the wrong entry.
    """
    if len(path) <= _PATH_LIMIT and _PATH_SHAPE.fullmatch(path) and not path.startswith("words["):
        return path
    return f"words[{index}]"


def _text_problems(slot: WordSlot, text: str) -> Iterator[WordProblemCode]:
    if not text.strip():
        yield "text.empty"
        return
    if len(text) > slot.max_length:
        yield "text.too_long"
    allowed = "\n" if slot.lines == "paragraphs" else ""
    if any(
        unicodedata.category(char) in _REFUSED_CATEGORIES and char not in allowed for char in text
    ):
        yield "text.control"
    if "<" in text or ">" in text:
        yield "text.markup"
    # An email address holds a dotted name, but is reported only as an email address.
    if any(_URL.search(word) for word in text.split() if not _EMAIL.search(word)):
        yield "text.url"
    if _EMAIL.search(text):
        yield "text.email"
    if _PHONE.search(text):
        yield "text.phone"
    if any(pattern.regex.search(text) for pattern in FILLER_PATTERNS):
        yield "text.filler"
