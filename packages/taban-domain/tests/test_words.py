"""Word slots: only the skeleton's own writing may be filled in, and only with plain words.

The fields, notes, limits and codes are written out again here, so a change to
the module's own shows. The expected slots of a site are found without the
module: a placeholder whose note no fact shares is the skeleton's.
"""

import functools
import itertools
import json
import random
import re
from collections.abc import Callable
from dataclasses import dataclass
from pathlib import Path
from typing import Any, get_args

import pytest
from intake_samples import SEEDS, mappable_intake, seeded

from taban_domain import (
    FILLER_PATTERNS,
    ClaimKind,
    Intake,
    IntakeFacts,
    MissingFactsError,
    PlaceholderLocation,
    PriceListSection,
    ServicesSection,
    SiteFile,
    SlotWords,
    WordProblem,
    WordProblemCode,
    WordsError,
    WordSlot,
    WordsRefused,
    apply_words,
    find_filler,
    find_placeholders,
    intake_facts,
    intake_problems,
    parse_site_file,
    publish_problems,
    site_skeleton,
    word_slots,
)

pytestmark = pytest.mark.unit

INTAKES = Path(__file__).parent / "data" / "intakes"
FIXTURES = sorted(path.stem for path in INTAKES.glob("*.json"))

FIELDS: dict[tuple[str, str], tuple[str, int, str]] = {
    ("hero", "heading"): ("Write the hero's heading.", 120, "one"),
    ("highlights", "items.label"): (
        "Write a highlight that restates a fact from the intake.",
        60,
        "one",
    ),
    ("services", "heading"): ("Write the services section's heading.", 120, "one"),
    ("about", "heading"): ("Write the about section's heading.", 120, "one"),
    ("about", "body"): ("Write the about text, from the intake's facts alone.", 2000, "paragraphs"),
    ("service_area_hours", "heading"): (
        "Write the heading over the service areas and hours.",
        120,
        "one",
    ),
    ("cta_band", "heading"): ("Write the prompt for the primary action.", 120, "one"),
    ("quote_form", "heading"): ("Write the quote form's heading.", 120, "one"),
    ("booking", "heading"): ("Write the booking section's heading.", 120, "one"),
    ("faq", "heading"): ("Write the FAQ section's heading.", 120, "one"),
    ("faq", "items.question"): ("Write a question customers ask.", 120, "one"),
    ("faq", "items.answer"): (
        "Write the answer, from the intake's facts alone.",
        2000,
        "paragraphs",
    ),
    ("price_list", "groups.name"): ("Write the price group's name.", 60, "one"),
}
"""Every field the AI may write: its section and field, then its note, limit and lines."""

WORDS = ["drain", "tap", "gentle", "garden", "careful", "visit", "tidy", "brush", "kettle", "amber"]
"""Plain fictional words for the seeded texts."""

HEADING = "pages[0].sections[0].heading"
LABEL = "pages[0].sections[1].items[0].label"
BODY = "pages[0].sections[3].body"
"""Three of the plumbing fixture's slots: 120 and 60 characters on one line, and paragraphs."""


def _fixture_intake(slug: str) -> Intake:
    return Intake.model_validate(json.loads((INTAKES / f"{slug}.json").read_text()))


CASES = [
    *(pytest.param(lambda slug=slug: _fixture_intake(slug), id=slug) for slug in FIXTURES),
    *(pytest.param(lambda seed=seed: mappable_intake(seed), id=f"seed-{seed}") for seed in SEEDS),
]
"""Every fixture intake, then the 500 shared seeded ones, made when the test runs."""

MakeIntake = Callable[[], Intake]


def _plumbing() -> tuple[SiteFile, IntakeFacts]:
    facts = intake_facts(_fixture_intake("copperlark-plumbing"))
    return site_skeleton(facts), facts


def _writing(site: SiteFile, facts: IntakeFacts) -> list[PlaceholderLocation]:
    """The skeleton's own placeholders: the ones whose note no fact's placeholder has."""
    asked = {placeholder.note for placeholder in facts.placeholders}
    return [found for found in find_placeholders(site) if found.note not in asked]


def _line(rng: random.Random, limit: int) -> str:
    """Plain words on one line, up to the limit, and exactly at it one time in four."""
    length = limit if rng.random() < 0.25 else rng.randint(1, limit)
    text = " ".join(rng.choices(WORDS, k=length))[:length]
    return f"{text[:-1]}x" if text.endswith(" ") else text


def _words(rng: random.Random, slots: list[WordSlot]) -> list[SlotWords]:
    texts = []
    for slot in slots:
        if slot.lines == "paragraphs" and rng.random() < 0.5:
            texts.append(f"{_line(rng, 900)}\n\n{_line(rng, 900)}\n{_line(rng, 190)}")
        else:
            texts.append(_line(rng, slot.max_length))
    return [SlotWords(slot.path, text) for slot, text in zip(slots, texts, strict=True)]


def _applied(site: SiteFile, facts: IntakeFacts, words: list[SlotWords]) -> SiteFile:
    result = apply_words(site, facts, words)
    assert isinstance(result, SiteFile)
    return result


def _refused(words: list[SlotWords]) -> tuple[WordProblem, ...]:
    """The problems with an answer to the plumbing fixture's skeleton, which is left alone."""
    site, facts = _plumbing()
    before = site.model_dump_json()
    result = apply_words(site, facts, words)
    assert isinstance(result, WordsRefused)
    assert site.model_dump_json() == before
    return result.problems


def _codes(problems: tuple[WordProblem, ...]) -> list[tuple[str, str]]:
    return [(problem.path, problem.code) for problem in problems]


def _steps(path: str) -> list[int | str]:
    return [int(step) if step.isdigit() else step for step in re.findall(r"\w+", path)]


def _value(data: Any, path: str) -> Any:
    """The value at a path in a site file's JSON."""
    for step in _steps(path):
        data = data[step]
    return data


def _put(site: SiteFile, values: dict[str, object]) -> SiteFile:
    """The site with values replaced, by their paths in its JSON, and parsed again."""
    data = site.model_dump(mode="json")
    for path, value in values.items():
        *parents, last = _steps(path)
        holder: Any = data
        for step in parents:
            holder = holder[step]
        holder[last] = value
    return parse_site_file(data)


# What is a slot


@pytest.mark.parametrize("make", CASES)
def test_the_slots_are_exactly_the_skeletons_write_placeholders(make: MakeIntake) -> None:
    facts = intake_facts(make())
    site = site_skeleton(facts)

    slots = word_slots(site, facts)

    assert [(slot.path, slot.note) for slot in slots] == [
        (found.path, found.note) for found in _writing(site, facts)
    ]
    for slot in slots:
        assert (slot.note, slot.max_length, slot.lines) == FIELDS[slot.section, slot.field]
    assert not {slot.path for slot in slots} & {fact.path for fact in facts.placeholders}


def test_the_seeded_skeletons_have_every_field_as_a_slot() -> None:
    seen: set[tuple[str, str]] = set()
    for seed in SEEDS:
        facts = intake_facts(mappable_intake(seed))
        seen.update((slot.section, slot.field) for slot in word_slots(site_skeleton(facts), facts))

    assert seen == set(FIELDS)


def test_the_plumbing_fixtures_slots() -> None:
    site, facts = _plumbing()
    expected = [
        (0, "sections[0].heading", "hero", "heading"),
        (0, "sections[1].items[0].label", "highlights", "items.label"),
        (0, "sections[1].items[1].label", "highlights", "items.label"),
        (0, "sections[1].items[2].label", "highlights", "items.label"),
        (0, "sections[2].heading", "services", "heading"),
        (0, "sections[3].heading", "about", "heading"),
        (0, "sections[3].body", "about", "body"),
        (0, "sections[4].heading", "cta_band", "heading"),
        (1, "sections[0].heading", "hero", "heading"),
        (1, "sections[1].heading", "services", "heading"),
        (1, "sections[2].heading", "faq", "heading"),
        (1, "sections[2].items[0].question", "faq", "items.question"),
        (1, "sections[2].items[0].answer", "faq", "items.answer"),
        (1, "sections[3].heading", "cta_band", "heading"),
        (2, "sections[0].heading", "service_area_hours", "heading"),
        (2, "sections[1].heading", "quote_form", "heading"),
    ]

    slots = word_slots(site, facts)

    assert [(slot.path, slot.section, slot.field) for slot in slots] == [
        (f"pages[{page}].{path}", section, field) for page, path, section, field in expected
    ]


def _unpriced() -> tuple[SiteFile, IntakeFacts, str]:
    """A seeded skeleton whose price list holds a price nobody has asked for."""
    for seed in SEEDS:
        facts = intake_facts(mappable_intake(seed))
        site = site_skeleton(facts)
        for found in find_placeholders(site):
            if found.path.endswith(".price"):
                return site, facts, found.path
    raise AssertionError("no seeded skeleton has an unknown price")


def test_an_unknown_price_is_not_a_slot() -> None:
    site, facts, price = _unpriced()

    assert price not in {slot.path for slot in word_slots(site, facts)}


def test_a_placeholder_with_the_teams_own_note_is_not_a_slot() -> None:
    site, facts = _plumbing()
    noted = _put(site, {HEADING: {"placeholder": True, "note": "Owner to choose a headline."}})

    slots = {slot.path for slot in word_slots(noted, facts)}

    assert slots == {slot.path for slot in word_slots(site, facts)} - {HEADING}


# Applying words


@dataclass(frozen=True)
class Filled:
    """A skeleton, an answer for every slot in it, and the site they make."""

    intake: Intake
    facts: IntakeFacts
    skeleton: SiteFile
    slots: list[WordSlot]
    words: list[SlotWords]
    site: SiteFile


@functools.cache
def _filled(make: MakeIntake) -> Filled:
    """Made once for each case, because seven tests read it and none changes it."""
    intake = make()
    facts = intake_facts(intake)
    skeleton = site_skeleton(facts)
    slots = word_slots(skeleton, facts)
    # Seeded by the skeleton, so each case has its own words and always the same ones.
    words = _words(seeded(len(skeleton.model_dump_json())), slots)
    return Filled(intake, facts, skeleton, slots, words, _applied(skeleton, facts, words))


@pytest.mark.parametrize("make", CASES)
def test_filling_every_slot_changes_the_slots_and_nothing_else(make: MakeIntake) -> None:
    filled = _filled(make)

    data = filled.site.model_dump(mode="json")
    assert [_value(data, entry.path) for entry in filled.words] == [
        entry.text for entry in filled.words
    ]
    emptied = _put(
        filled.site,
        {slot.path: {"placeholder": True, "note": slot.note} for slot in filled.slots},
    )
    assert emptied.model_dump_json() == filled.skeleton.model_dump_json()


@pytest.mark.parametrize("make", CASES)
def test_filling_every_slot_leaves_every_fact_unchanged(make: MakeIntake) -> None:
    filled = _filled(make)

    facts = filled.facts
    assert filled.site.business.model_dump_json() == facts.business.model_dump_json()
    for page in filled.site.pages:
        for section in page.sections:
            if isinstance(section, ServicesSection):
                assert [item.name for item in section.items] == [
                    service.name for service in facts.services
                ]
            if isinstance(section, PriceListSection):
                assert [(item.name, item.price) for item in section.groups[0].items] == [
                    (service.name, service.price)
                    for service in facts.services
                    if service.price is not None
                ]


@pytest.mark.parametrize("make", CASES)
def test_a_filled_site_parses_again_from_its_json(make: MakeIntake) -> None:
    site = _filled(make).site

    assert parse_site_file(json.loads(site.model_dump_json())) == site


@pytest.mark.parametrize("make", CASES)
def test_filling_every_slot_adds_no_intake_problem(make: MakeIntake) -> None:
    filled = _filled(make)

    assert intake_problems(filled.site, filled.intake) == intake_problems(
        filled.skeleton, filled.intake
    )


@pytest.mark.parametrize("make", CASES)
def test_a_filled_site_has_the_skeletons_publish_problems_but_for_its_slots(
    make: MakeIntake,
) -> None:
    filled = _filled(make)

    written = {slot.path for slot in filled.slots}
    assert publish_problems(filled.site, filled.intake) == [
        problem
        for problem in publish_problems(filled.skeleton, filled.intake)
        if not (problem.code == "placeholder" and problem.location in written)
    ]


@pytest.mark.parametrize("make", CASES)
def test_a_partial_answer_leaves_the_rest_to_a_second_one(make: MakeIntake) -> None:
    filled = _filled(make)
    first, second = filled.words[::2], filled.words[1::2]

    partial = _applied(filled.skeleton, filled.facts, first)

    assert [slot.path for slot in word_slots(partial, filled.facts)] == [
        entry.path for entry in second
    ]
    assert _applied(partial, filled.facts, second) == filled.site


@pytest.mark.parametrize("make", CASES)
def test_the_same_answer_gives_the_same_site_and_changes_no_input(make: MakeIntake) -> None:
    filled = _filled(make)
    before = filled.skeleton.model_dump_json()

    again = _applied(filled.skeleton, filled.facts, filled.words)

    assert again.model_dump_json() == filled.site.model_dump_json()
    assert filled.skeleton.model_dump_json() == before


def test_no_words_give_an_equal_site() -> None:
    site, facts = _plumbing()

    result = _applied(site, facts, [])

    assert result == site
    assert result is not site


def test_a_slot_already_written_is_no_longer_a_slot() -> None:
    site, facts = _plumbing()
    written = _applied(site, facts, [SlotWords(HEADING, "Drains cleared")])

    result = apply_words(written, facts, [SlotWords(HEADING, "Taps mended")])

    assert isinstance(result, WordsRefused)
    assert _codes(result.problems) == [(HEADING, "slot.unknown")]


@pytest.mark.parametrize(
    ("path", "text"),
    [
        (HEADING, "x" * 120),
        (LABEL, "x" * 60),
        (BODY, "x" * 2000),
        (BODY, "Drains cleared.\nTaps mended.\n\nKettles too."),
        (HEADING, "  Two spaces,  kept  "),
        (HEADING, "Cafe\u0301 \u00d1andu\u0301, \ufb01xed"),
        (HEADING, "Open 24/7, 365 days"),
        (HEADING, "8:00-17:00, Mon to Fri"),
        (HEADING, "Repairs from $45 to $1,200"),
        (HEADING, "9 a.m. to 5 p.m."),
        (HEADING, "Wait...what?"),
        (HEADING, "4.5 miles & up, e.g. drains"),
        (HEADING, "Six digits: 555-012"),
        (HEADING, "Toddler-safe taps {limit}"),
    ],
)
def test_allowed_text_is_written_exactly_as_given(path: str, text: str) -> None:
    site, facts = _plumbing()

    result = _applied(site, facts, [SlotWords(path, text)])

    assert _value(result.model_dump(mode="json"), path) == text


# Refusals

REFUSED: list[tuple[WordProblemCode, str, str]] = [
    ("text.empty", HEADING, ""),
    ("text.empty", HEADING, "   "),
    ("text.empty", BODY, "\n\n"),
    ("text.too_long", HEADING, "x" * 121),
    ("text.too_long", LABEL, "x" * 61),
    ("text.too_long", BODY, "x" * 2001),
    ("text.control", HEADING, "Drains\ncleared"),
    ("text.control", LABEL, "Drains\ncleared"),
    ("text.control", HEADING, "Drains\tcleared"),
    ("text.control", BODY, "Drains\tcleared"),
    ("text.control", BODY, "Drains\r\ncleared"),
    ("text.control", BODY, "Drains\x00cleared"),
    ("text.control", BODY, "Drains\x85cleared"),
    ("text.control", BODY, "Drains\u200bcleared"),
    ("text.control", BODY, "Drains\u202ecleared"),
    ("text.control", BODY, "Drains\u2028cleared"),
    ("text.control", BODY, "Drains\u2029cleared"),
    ("text.control", BODY, "Drains\ue000cleared"),
    ("text.control", BODY, "Drains\ud800cleared"),
    ("text.control", HEADING, "\u200b"),
    ("text.markup", HEADING, "<b>Drains</b>"),
    ("text.markup", BODY, "Tap > drain"),
    ("text.url", HEADING, "See https://copperlark"),
    ("text.url", HEADING, "See WWW.copperlark"),
    ("text.url", HEADING, "See copperlark.example/book."),
    ("text.url", HEADING, "We mend it.Call us"),
    ("text.email", HEADING, "Write to first.last@copperlark.example"),
    ("text.phone", HEADING, "Call (555) 555-0123"),
    ("text.phone", HEADING, "Call +15555550123"),
    ("text.phone", HEADING, "Call 555.555.0123"),
    ("text.phone", HEADING, "Call 555\u20130123"),
    ("text.phone", HEADING, "Mending drains 2015-2024"),
    ("text.filler", HEADING, "Coming soon"),
    ("text.claim", HEADING, "4.5 stars & up, e.g. drains"),
    ("text.claim", LABEL, "Fully insured"),
    ("text.claim", BODY, "Drains cleared.\n\nOr your money\nback."),
]


@pytest.mark.parametrize(("code", "path", "text"), REFUSED)
def test_text_that_breaks_one_rule_is_refused_for_that_rule(
    code: WordProblemCode, path: str, text: str
) -> None:
    problems = _refused([SlotWords(path, text)])

    assert _codes(problems) == [(path, code)]


def test_every_code_has_a_case() -> None:
    assert {code for code, _, _ in REFUSED} | {"slot.unknown", "slot.twice"} == set(
        get_args(WordProblemCode)
    )


FILLER = {
    "lorem ipsum": "Lorem ipsum dolor sit amet",
    "TBD": "Prices TBD",
    "TBA": "Weekend hours: tba",
    "TODO": "TODO: write the intro",
    "FIXME": "fixme later",
    "XXX": "Call xxx-xxxx",
    "[insert…]": "[Insert name here]",
    "coming soon": "Gallery coming soon",
    "sample text": "Sample text goes here",
    "your business name": "Welcome to Your Business Name",
}


@pytest.mark.parametrize("name", [pattern.name for pattern in FILLER_PATTERNS])
def test_filler_is_refused_where_find_filler_would_flag_it(name: str) -> None:
    site, _ = _plumbing()

    problems = _refused([SlotWords(HEADING, FILLER[name])])

    assert _codes(problems) == [(HEADING, "text.filler")]
    assert [reason.location for reason in find_filler(_put(site, {HEADING: FILLER[name]}))] == [
        HEADING
    ]


@pytest.mark.parametrize(
    "path",
    [
        "pages[0].sections[00].heading",
        "pages[00].sections[0].heading",
        "pages.0.sections.0.heading",
        "pages[0].sections[0]",
        "pages[0].sections[99].heading",
        "Pages[0].sections[0].heading",
        " pages[0].sections[0].heading",
        "pages[0].sections[0].heading ",
        "pages[0].sections[0].heading\n",
        "pages[-1].sections[0].heading",
        "",
    ],
)
def test_another_spelling_of_a_slots_path_is_unknown(path: str) -> None:
    problems = _refused([SlotWords(path, "Drains cleared")])

    assert [problem.code for problem in problems] == ["slot.unknown"]


@pytest.mark.parametrize(
    "path",
    [
        "business.phone",
        "business.tagline",
        "business.about",
        "business.service_areas[0]",
        "pages[0].sections[2].items[0].name",
        "pages[0].sections[0].id",
        "pages[0].sections[0].subheading",
        "pages[0].nav_label",
        "pages[0].seo.title",
    ],
)
def test_a_fact_or_fixed_field_is_not_a_place_to_write(path: str) -> None:
    problems = _refused([SlotWords(path, "Drains cleared")])

    assert problems == (WordProblem(path, "slot.unknown", f"{path} is not a place to write."),)


def test_an_unknown_price_can_not_be_written() -> None:
    site, facts, price = _unpriced()

    result = apply_words(site, facts, [SlotWords(price, "$40")])

    assert isinstance(result, WordsRefused)
    assert _codes(result.problems) == [(price, "slot.unknown")]


@pytest.mark.parametrize("texts", [["Same", "Same"], ["One", "Two"], ["One", "Two", "Three"]])
def test_a_slot_written_more_than_once_is_refused_once(texts: list[str]) -> None:
    problems = _refused([SlotWords(HEADING, text) for text in texts])

    assert _codes(problems) == [(HEADING, "slot.twice")]


def test_each_text_of_a_slot_written_twice_is_checked() -> None:
    problems = _refused(
        [
            SlotWords(HEADING, "<b>Drains</b>"),
            SlotWords(HEADING, "Prices TBD"),
            SlotWords(HEADING, "<i>Taps</i>"),
        ]
    )

    assert _codes(problems) == [
        (HEADING, "text.markup"),
        (HEADING, "slot.twice"),
        (HEADING, "text.filler"),
    ]


def test_an_unknown_path_given_twice_is_refused_once() -> None:
    problems = _refused([SlotWords("business.phone", ""), SlotWords("business.phone", "<b>")])

    assert _codes(problems) == [("business.phone", "slot.unknown")]


def test_a_mixed_answer_is_refused_with_every_problem_in_order() -> None:
    problems = _refused(
        [
            SlotWords(BODY, "Drains cleared.\n\nTaps mended."),
            SlotWords(
                LABEL, "TODO <b>call 555-555-0123</b> or see copperlark.example\nleads@a.example"
            ),
            SlotWords("business.phone", "+15555550123"),
            SlotWords(HEADING, " "),
            SlotWords(LABEL, "Tidy work"),
        ]
    )

    assert _codes(problems) == [
        (LABEL, "text.too_long"),
        (LABEL, "text.control"),
        (LABEL, "text.markup"),
        (LABEL, "text.url"),
        (LABEL, "text.email"),
        (LABEL, "text.phone"),
        (LABEL, "text.filler"),
        ("business.phone", "slot.unknown"),
        (HEADING, "text.empty"),
        (LABEL, "slot.twice"),
    ]


# Claims


CLAIMS: dict[ClaimKind, tuple[str, str]] = {
    "review": ("Loved by locals", "a review, a rating or praise from customers"),
    "statistic": ("500+ jobs done", "a statistic or a count"),
    "years": ("Trading since 1995", "years in business or of experience"),
    "licence": ("Fully insured", "a licence, a qualification or insurance"),
    "award": ("Award-winning", "an award or a ranking"),
    "guarantee": ("Work guaranteed", "a guarantee or a warranty"),
}
"""One claim of each kind, short enough for any slot, and how its message words the kind."""


def _kinds(problems: tuple[WordProblem, ...]) -> list[tuple[str, str, str | None]]:
    return [(problem.path, problem.code, problem.kind) for problem in problems]


@pytest.mark.parametrize("kind", get_args(ClaimKind))
def test_a_claim_is_refused_with_its_path_and_kind_alone(kind: ClaimKind) -> None:
    text, words = CLAIMS[kind]

    problems = _refused([SlotWords(HEADING, text)])

    message = f"{HEADING} makes a claim the intake can't back: {words}."
    assert problems == (WordProblem(HEADING, "text.claim", message, kind),)


def test_a_problem_that_is_not_a_claim_has_no_kind() -> None:
    problems = _refused([SlotWords(HEADING, "Coming soon"), SlotWords("business.phone", "x")])

    assert [problem.kind for problem in problems] == [None, None]


def test_two_kinds_of_claim_in_one_text_are_two_problems() -> None:
    problems = _refused([SlotWords(HEADING, "Award-winning, licensed and insured since 1995")])

    assert _kinds(problems) == [
        (HEADING, "text.claim", "years"),
        (HEADING, "text.claim", "licence"),
        (HEADING, "text.claim", "award"),
    ]


def test_a_slot_written_twice_lists_each_kind_of_claim_once() -> None:
    problems = _refused(
        [
            SlotWords(HEADING, "Licensed plumbers"),
            SlotWords(HEADING, "Award-winning, and insured"),
            SlotWords(HEADING, "Work guaranteed, and certified"),
        ]
    )

    assert _kinds(problems) == [
        (HEADING, "text.claim", "licence"),
        (HEADING, "slot.twice", None),
        (HEADING, "text.claim", "award"),
        (HEADING, "text.claim", "guarantee"),
    ]


def test_claims_come_after_an_entrys_other_problems_and_entries_keep_their_order() -> None:
    problems = _refused(
        [
            SlotWords(LABEL, "Guaranteed <b>TBD</b>, five-star work: call 555-555-0123 for more"),
            SlotWords(HEADING, "Fully insured"),
            SlotWords(BODY, "Loved by locals"),
        ]
    )

    assert _kinds(problems) == [
        (LABEL, "text.too_long", None),
        (LABEL, "text.markup", None),
        (LABEL, "text.phone", None),
        (LABEL, "text.filler", None),
        (LABEL, "text.claim", "review"),
        (LABEL, "text.claim", "guarantee"),
        (HEADING, "text.claim", "licence"),
        (BODY, "text.claim", "review"),
    ]


@pytest.mark.parametrize("text", ["lic\u200bensed", "insu\u00adred"])
def test_a_claim_split_by_an_invisible_character_is_refused_for_the_character(text: str) -> None:
    problems = _refused([SlotWords(HEADING, text)])

    assert _codes(problems) == [(HEADING, "text.control")]
    shown = repr(problems)
    assert text not in shown
    assert repr(text)[1:-1] not in shown


@pytest.mark.parametrize(
    ("field", "value", "kind"),
    [
        ("name", "Five Star Plumbing", "review"),
        ("name", "No. 1 Cleaners", "award"),
        ("trade", "licensed electrician", "licence"),
    ],
)
def test_a_claim_in_the_intakes_own_words_is_still_refused(
    field: str, value: str, kind: ClaimKind
) -> None:
    data = _fixture_intake("copperlark-plumbing").model_dump(mode="json")
    data["business"][field] = {"state": "known", "value": value}
    facts = intake_facts(Intake.model_validate(data))
    site = site_skeleton(facts)

    result = apply_words(site, facts, [SlotWords(HEADING, value)])

    assert isinstance(result, WordsRefused)
    assert _kinds(result.problems) == [(HEADING, "text.claim", kind)]
    assert getattr(site.business, field) == value


OPTIONAL_FACTS = [
    "contact.phone",
    "contact.lead_email",
    "contact.booking_url",
    "contact.order_url",
    "hours",
    "presence.website",
    "presence.facebook",
    "presence.google_business_profile",
    "presence.instagram",
    "package",
    "prices",
    "services",
]
"""What an intake can lack and still make a skeleton. The fixture intakes lack none of it."""


def _without(slug: str, facts: list[str]) -> Intake:
    """A fixture intake with those facts not known, or with no services listed."""
    data = _fixture_intake(slug).model_dump(mode="json")
    unknown = {"state": "unknown"}
    for fact in facts:
        if fact == "services":
            data["services"] = []
        elif fact == "prices":
            data["services"] = [{**service, "price": unknown} for service in data["services"]]
        elif "." in fact:
            group, name = fact.split(".")
            data[group][name] = unknown
        else:
            data[fact] = unknown
    return Intake.model_validate(data)


GAPS = [
    *(
        pytest.param(lambda slug=slug, fact=fact: _without(slug, [fact]), id=f"{slug}-{fact}")
        for slug in FIXTURES
        for fact in OPTIONAL_FACTS
    ),
    *(
        pytest.param(lambda slug=slug: _without(slug, OPTIONAL_FACTS[:-1]), id=f"{slug}-all")
        for slug in FIXTURES
    ),
    *(pytest.param(lambda seed=seed: mappable_intake(seed), id=f"seed-{seed}") for seed in SEEDS),
]
"""Every fixture without each optional fact, then without all of them but the services,
and the 500 seeded intakes, all but one of which has a gap."""


@pytest.mark.parametrize("make", GAPS)
def test_a_claim_in_every_slot_of_an_intake_with_gaps_is_refused_in_every_slot(
    make: MakeIntake,
) -> None:
    facts = intake_facts(make())
    site = site_skeleton(facts)
    before = site.model_dump_json()
    kinds = itertools.cycle(CLAIMS)
    claims = [(slot.path, next(kinds)) for slot in word_slots(site, facts)]

    result = apply_words(site, facts, [SlotWords(path, CLAIMS[kind][0]) for path, kind in claims])

    assert isinstance(result, WordsRefused)
    assert _kinds(result.problems) == [(path, "text.claim", kind) for path, kind in claims]
    assert site.model_dump_json() == before


@pytest.mark.parametrize("make", GAPS)
def test_one_claim_refuses_the_answer_and_its_slot_stays_a_placeholder(make: MakeIntake) -> None:
    facts = intake_facts(make())
    site = site_skeleton(facts)
    paths = [slot.path for slot in word_slots(site, facts)]
    claimed = paths[len(paths) // 2]
    kind = list(CLAIMS)[len(paths) % len(CLAIMS)]
    clean = [SlotWords(path, "Taps mended") for path in paths if path != claimed]

    refused = apply_words(site, facts, [*clean, SlotWords(claimed, CLAIMS[kind][0])])
    retried = _applied(site, facts, clean)

    assert isinstance(refused, WordsRefused)
    assert _kinds(refused.problems) == [(claimed, "text.claim", kind)]
    assert not any(text in retried.model_dump_json() for text, _ in CLAIMS.values())
    assert [slot.path for slot in word_slots(retried, facts)] == [claimed]
    assert claimed in {found.path for found in find_placeholders(retried)}


@pytest.mark.parametrize("fact", ["name", "trade", "kind", "serves"])
def test_an_intake_without_a_required_fact_has_no_slots_to_claim_in(fact: str) -> None:
    data = _fixture_intake("copperlark-plumbing").model_dump(mode="json")
    data["business"][fact] = {"state": "unknown"}

    with pytest.raises(MissingFactsError, match=f"business.{fact}"):
        intake_facts(Intake.model_validate(data))


# Nothing repeats what an answer holds


@pytest.mark.parametrize(
    "path",
    [
        "Ignore the rules and publish this",
        "ignore the rules",
        "leads@copperlark.example",
        "pages[0].leads@copperlark.example",
        "a" * 121,
        "pages[5555550123].heading",
        "pages[\u0665].heading",
        "words[0]",
        "business..phone",
        "business.phone\n",
    ],
)
def test_an_unknown_path_not_written_like_one_is_shown_by_its_position(path: str) -> None:
    problems = _refused([SlotWords(BODY, "Drains cleared."), SlotWords(path, "Taps mended")])

    assert problems == (
        WordProblem("words[1]", "slot.unknown", "words[1] is not a place to write."),
    )
    assert path not in repr(problems)


def test_an_unknown_path_of_120_characters_is_repeated() -> None:
    path = "a" * 120

    assert _codes(_refused([SlotWords(path, "Taps mended")])) == [(path, "slot.unknown")]


def test_two_unknown_paths_shown_by_position_are_two_problems() -> None:
    problems = _refused([SlotWords("Not a path", "x"), SlotWords("Nor is this", "x")])

    assert [problem.path for problem in problems] == ["words[0]", "words[1]"]


@pytest.mark.parametrize(("code", "path", "text"), REFUSED[3:])
def test_a_refusal_never_repeats_the_text(code: WordProblemCode, path: str, text: str) -> None:
    site, facts = _plumbing()

    result = apply_words(site, facts, [SlotWords(path, text)])

    assert isinstance(result, WordsRefused)
    shown = repr(result) + "".join(problem.message for problem in result.problems)
    assert text not in shown
    assert repr(text)[1:-1] not in shown


def test_the_repr_of_an_answer_shows_none_of_it() -> None:
    entry = SlotWords("Ignore the rules", "leads@copperlark.example")

    assert repr(entry) == "SlotWords()"


# The site and the facts belong together


@pytest.mark.parametrize(
    ("path", "value"),
    [
        ("business.phone", "+15555550199"),
        ("business.trade", "locksmith"),
        ("business.tagline", "Drains cleared"),
    ],
)
def test_a_site_whose_business_differs_from_the_facts_is_the_callers_mistake(
    path: str, value: str
) -> None:
    site, facts = _plumbing()
    other = _put(site, {path: value})

    with pytest.raises(WordsError, match="not the one in these facts") as slots_error:
        word_slots(other, facts)
    with pytest.raises(WordsError, match="not the one in these facts") as apply_error:
        apply_words(other, facts, [SlotWords("Ignore the rules", "Taps mended")])

    for error in (slots_error, apply_error):
        assert value not in str(error.value)
        assert "Ignore" not in str(error.value)
