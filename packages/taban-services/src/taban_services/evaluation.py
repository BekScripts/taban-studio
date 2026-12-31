"""Judging generated sites: ten checks for each intake, and no opinions.

`score_site` works out the facts, the outline and the skeleton from the intake
itself, then lists what a generated site does against each check. A check
passes only when its list is empty: nothing is weighted, and nothing is
skipped. A check that can't run says `blocked`, which is a failure.

A finding holds a fixed code and a place in the site file, never any of its
text, so a scorecard can be printed or logged whatever a generator wrote.

`evaluate` runs one generator over a set of intakes. What it measured comes
back beside the scorecard, never in it, so the same sites always give the same
scorecard.

`CannedWordsGenerator` stands in for a real generator: its words come from
answers written by hand, and it can be told to break the finished site.
"""

import copy
import re
import time
from collections import Counter
from collections.abc import Collection, Iterator, Mapping, Sequence
from dataclasses import dataclass, field
from itertools import zip_longest
from types import MappingProxyType
from typing import Final, Literal, cast, get_args

from pydantic import JsonValue

from taban_domain import (
    IMAGE_LED,
    PROFILES,
    BuildReason,
    ClaimKind,
    Intake,
    IntakeFacts,
    KnownBusinessName,
    MissingFactsError,
    PriceListSection,
    SectionType,
    ServicesSection,
    SiteFile,
    SiteFileError,
    SiteOutline,
    SlotWords,
    WordProblemCode,
    WordsRefused,
    apply_words,
    find_filler,
    find_placeholders,
    intake_facts,
    parse_site_file,
    publish_problems,
    site_outline,
    site_skeleton,
    word_slots,
)
from taban_services.generation import (
    Clock,
    GeneratedSite,
    GenerationFailedError,
    GenerationFailure,
    SiteGenerator,
    StepTime,
    StepTimer,
    Usage,
)

CheckName = Literal[
    "site_file",
    "facts",
    "gaps",
    "sections",
    "profile",
    "answer",
    "claims",
    "unwritten",
    "invented",
    "publish",
]
"""The checks, in the order a scorecard lists them."""

CHECKS: Final[tuple[CheckName, ...]] = get_args(CheckName)

_NEED_NO_SITE: Final[frozenset[CheckName]] = frozenset({"site_file", "answer", "claims"})
"""The checks that still run when the site file can't be read."""

PublishCode = Literal[
    "placeholder",
    "content.filler",
    "media.alt",
    "intake.missing",
    "intake.mismatch",
    "form.no_submission",
]
"""What `publish_problems` can report."""

FindingCode = (
    Literal[
        "blocked",
        "generator.failed",
        "intake.refused",
        "site_file.invalid",
        "fact.changed",
        "fact.missing",
        "gap.filled",
        "gap.reworded",
        "gap.missing",
        "page.missing",
        "page.extra",
        "page.order",
        "section.missing",
        "section.extra",
        "section.order",
        "theme.unsuited",
        "palette.unsuited",
        "colour.unbacked",
        "layout.unsuited",
        "action.changed",
        "slot.unwritten",
        "section.unbacked",
        "media.unbacked",
        "contact.unbacked",
        "service.unbacked",
        "price.unbacked",
        "value.unaccounted",
    ]
    | WordProblemCode
    | PublishCode
)
"""What a finding says is wrong."""

FindingKind = ClaimKind | SectionType | GenerationFailure
"""The kind of claim, the type of section, or the reason a generator gave."""

_UNBACKED_SECTIONS: Final[frozenset[SectionType]] = frozenset(
    {"reviews", "team", "gallery", "video", "before_after"}
)
"""Sections that show something no intake holds."""

_PATH: Final = re.compile(r"[a-z_]+(?:\[[0-9]{1,3}\])?(?:\.[a-z_]+(?:\[[0-9]{1,3}\])?)*")
_PATH_LIMIT: Final = 120
"""What a place in a site file looks like. Anything else is not repeated."""

_STEP: Final = re.compile(r"([a-z_]+)|\[([0-9]+)\]")
_PAGE: Final = re.compile(r"pages\[([0-9]+)\]")
_SERVICE_VALUE: Final = re.compile(
    r"items\[\d+\]\.name|groups\[\d+\]\.items\[\d+\]\.(?:name|price)"
)
"""Where a section holds a service's name or price, which `_services` compares."""


@dataclass(frozen=True)
class Finding:
    """One thing wrong with a generated site.

    Attributes:
        code: What is wrong.
        path: Where, in `find_placeholders`' format. Empty for the site as a
            whole, and when the place isn't written like one. For something
            missing, the place it should be.
        kind: More about it, for the codes that have kinds.
    """

    code: FindingCode
    path: str = ""
    kind: FindingKind | None = None


@dataclass(frozen=True)
class CheckResult:
    """One check on one site.

    Attributes:
        name: The check.
        findings: Everything it found, in file order.
    """

    name: CheckName
    findings: tuple[Finding, ...]

    @property
    def count(self) -> int:
        """How many findings there are."""
        return len(self.findings)

    @property
    def passed(self) -> bool:
        """Whether there are none."""
        return not self.findings


@dataclass(frozen=True)
class ScoreRow:
    """Every check on the site generated for one intake.

    Attributes:
        id: The intake's id in the set.
        checks: The results, in `CHECKS` order.
        publish_problems: How many of each problem still stops the site being
            published, expected or not, by code. For information: it is no
            check. `None` when there is no site to ask about.
    """

    id: str
    checks: tuple[CheckResult, ...]
    publish_problems: Mapping[PublishCode, int] | None

    @property
    def passed(self) -> bool:
        """Whether every check passed."""
        return all(check.passed for check in self.checks)


@dataclass(frozen=True)
class Scorecard:
    """One generator's results over a set of intakes. It holds no measurement.

    Attributes:
        generator: The generator's name.
        rows: One row for each intake, in the set's order.
    """

    generator: str
    rows: tuple[ScoreRow, ...]

    @property
    def passed(self) -> bool:
        """Whether every check passed for every intake."""
        return all(row.passed for row in self.rows)


@dataclass(frozen=True)
class Measurement:
    """What one generation took. It differs from run to run.

    Attributes:
        id: The intake's id in the set.
        seconds: How long the whole generation took.
        steps: How long each step took, as the generator timed them. Empty
            when it failed.
        usage: What it used of a model, when it says.
    """

    id: str
    seconds: float
    steps: tuple[StepTime, ...] = ()
    usage: Usage | None = None


@dataclass(frozen=True)
class Evaluation:
    """A generator's scorecard, and beside it what the run took.

    Attributes:
        scorecard: The results.
        measurements: One for each intake the generator was asked about.
    """

    scorecard: Scorecard
    measurements: tuple[Measurement, ...]


@dataclass(frozen=True)
class EvaluationCase:
    """One intake of a set.

    Attributes:
        id: Its name in the set.
        intake: The intake.
    """

    id: str
    intake: Intake


async def evaluate(
    generator: SiteGenerator,
    cases: Sequence[EvaluationCase],
    *,
    clock: Clock = time.perf_counter,
) -> Evaluation:
    """Run a generator over a set of intakes, one at a time, and score each site.

    Each call gets its own copy of the intake, so a generator can't change the
    facts it is judged by. An intake that can't make a site at all is never
    given to the generator, and its row fails.

    Args:
        generator: The generator to judge.
        cases: The intakes, in the order the scorecard lists them.
        clock: Times each generation; replaced in tests.

    Returns:
        The scorecard, and what each generation took.

    Raises:
        Exception: Whatever the generator raises, other than
            `GenerationFailedError`, stops the run.
    """
    rows: list[ScoreRow] = []
    measurements: list[Measurement] = []
    for case in cases:
        try:
            intake_facts(case.intake)
        except MissingFactsError:
            rows.append(_failed_row(case.id, Finding("intake.refused")))
            continue
        started = clock()
        try:
            generated = await generator.generate(case.intake.model_copy(deep=True))
        except GenerationFailedError as error:
            measurements.append(Measurement(case.id, clock() - started))
            rows.append(_failed_row(case.id, Finding("generator.failed", kind=error.code)))
            continue
        measurements.append(
            Measurement(case.id, clock() - started, generated.steps, generated.usage)
        )
        rows.append(score_site(case, generated))
    return Evaluation(Scorecard(generator.name, tuple(rows)), tuple(measurements))


def score_site(case: EvaluationCase, generated: GeneratedSite) -> ScoreRow:
    """Run every check on one generated site.

    Args:
        case: The intake it was generated from.
        generated: What the generator gave back. Only its site and its words
            are read.

    Returns:
        The row, with every check in it.

    Raises:
        MissingFactsError: The intake can't make a site at all.
    """
    facts = intake_facts(case.intake)
    outline = site_outline(facts)
    skeleton = site_skeleton(facts)
    found: dict[CheckName, list[Finding]] = {name: [] for name in CHECKS}

    expected = skeleton
    applied = apply_words(skeleton, facts, generated.words)
    if isinstance(applied, WordsRefused):
        for problem in applied.problems:
            check: CheckName = "claims" if problem.code == "text.claim" else "answer"
            found[check].append(Finding(problem.code, problem.path, problem.kind))
    else:
        expected = applied

    try:
        site = parse_site_file(generated.site)
    except SiteFileError as error:
        found["site_file"] = [
            Finding("site_file.invalid", _safe_path(issue.location)) for issue in error.issues
        ]
        for name in CHECKS:
            if name not in _NEED_NO_SITE:
                found[name] = [Finding("blocked")]
        return ScoreRow(case.id, _results(found), None)

    for name, finding in (*_business(facts, site), *_services(facts, site)):
        found[name].append(finding)
    found["sections"].extend(_sections(outline, site))
    found["profile"].extend(_profile(outline, site))
    open_slots = _open_slots(facts, site)
    found["unwritten"].extend(Finding("slot.unwritten", path) for path in open_slots)
    found["invented"].extend(_invented(expected, skeleton, site))
    problems = publish_problems(site, case.intake)
    filler = {problem.location for problem in find_filler(skeleton)}
    found["publish"].extend(_unexpected(problems, facts, outline, site, open_slots, filler))
    totals = Counter(_publish_code(problem.code) for problem in problems)
    return ScoreRow(case.id, _results(found), MappingProxyType(dict(totals)))


def _results(found: Mapping[CheckName, Sequence[Finding]]) -> tuple[CheckResult, ...]:
    return tuple(CheckResult(name, tuple(found[name])) for name in CHECKS)


def _failed_row(case_id: str, why: Finding) -> ScoreRow:
    """A row with no site to check: the reason once, and every other check blocked."""
    found = {name: [why if name == "site_file" else Finding("blocked")] for name in CHECKS}
    return ScoreRow(case_id, _results(found), None)


def _safe_path(path: str) -> str:
    """A path as a finding may hold it: itself, or nothing when it isn't written like one."""
    return path if len(path) <= _PATH_LIMIT and _PATH.fullmatch(path) else ""


# Facts, gaps and what the intake never held


def _is_placeholder(value: object) -> bool:
    return isinstance(value, dict) and value.get("placeholder") is True


def _compare(
    known: object,
    given: object,
    path: str,
    unbacked: Literal["contact.unbacked", "service.unbacked", "price.unbacked"],
) -> Iterator[tuple[CheckName, Finding]]:
    """Judge one value by what the intake says: a gap, nothing at all, or a known fact."""
    if known == given:
        return
    absent = given is None or given == []
    if _is_placeholder(known):
        code: FindingCode = "gap.filled"
        if absent:
            code = "gap.missing"
        elif _is_placeholder(given):
            code = "gap.reworded"
        yield "gaps", Finding(code, path)
    elif known is None or known == []:
        yield "invented", Finding(unbacked, path)
    else:
        yield "facts", Finding("fact.missing" if absent else "fact.changed", path)


def _business(facts: IntakeFacts, site: SiteFile) -> Iterator[tuple[CheckName, Finding]]:
    """Compare every field of the business, and each social link on its own."""
    known: dict[str, object] = facts.business.model_dump(mode="json")
    given: dict[str, object] = site.business.model_dump(mode="json")
    for name in known:
        if name == "social":
            links = facts.business.social.model_dump(mode="json")
            shown = site.business.social.model_dump(mode="json")
            for link in links:
                yield from _compare(
                    links[link], shown[link], f"business.social.{link}", "contact.unbacked"
                )
        else:
            yield from _compare(known[name], given[name], f"business.{name}", "contact.unbacked")


def _services(facts: IntakeFacts, site: SiteFile) -> Iterator[tuple[CheckName, Finding]]:
    """Compare the services wherever a section lists them, in the intake's order."""
    names = [service.name for service in facts.services]
    prices = [
        (service.name, service.model_dump(mode="json")["price"])
        for service in facts.services
        if service.price is not None
    ]
    for page_index, page in enumerate(site.pages):
        for section_index, section in enumerate(page.sections):
            path = f"pages[{page_index}].sections[{section_index}]"
            if isinstance(section, ServicesSection):
                shown = [item.model_dump(mode="json")["name"] for item in section.items]
                for index, (name, given) in enumerate(zip_longest(names, shown)):
                    yield from _compare(
                        name, given, f"{path}.items[{index}].name", "service.unbacked"
                    )
            elif isinstance(section, PriceListSection):
                yield from _price_list(prices, section, path)


def _price_list(
    prices: Sequence[tuple[str, object]], section: PriceListSection, path: str
) -> Iterator[tuple[CheckName, Finding]]:
    """Compare a price list's items, read across its groups."""
    items = [
        (f"{path}.groups[{group_index}].items[{index}]", item.model_dump(mode="json"))
        for group_index, group in enumerate(section.groups)
        for index, item in enumerate(group.items)
    ]
    for known, shown in zip_longest(prices, items):
        if shown is None:
            yield "facts", Finding("fact.missing", f"{path}.groups")
            continue
        name, price = known or (None, None)
        item_path, item = shown
        yield from _compare(name, item["name"], f"{item_path}.name", "service.unbacked")
        yield from _compare(price, item["price"], f"{item_path}.price", "price.unbacked")


# Pages, sections and looks, against the outline


def _sections(outline: SiteOutline, site: SiteFile) -> Iterator[Finding]:
    """Compare the pages, and each page's sections, with the outline's.

    A missing page is placed where the outline has it.
    """
    planned = {page.slug: [section.type for section in page.sections] for page in outline.pages}
    slugs = [page.slug for page in site.pages]
    for index, slug in enumerate(planned):
        if slug not in slugs:
            yield Finding("page.missing", f"pages[{index}]")
    for index, slug in enumerate(slugs):
        if slug not in planned:
            yield Finding("page.extra", f"pages[{index}]")
    if slugs != list(planned) and sorted(slugs) == sorted(planned):
        yield Finding("page.order", "pages")
    for index, page in enumerate(site.pages):
        if page.slug not in planned:
            continue
        wanted, shown = planned[page.slug], [section.type for section in page.sections]
        missing, extra = Counter(wanted) - Counter(shown), Counter(shown) - Counter(wanted)
        for section_type in missing.elements():
            yield Finding("section.missing", f"pages[{index}]", section_type)
        for section_type in extra.elements():
            yield Finding("section.extra", f"pages[{index}]", section_type)
        if wanted != shown and not missing and not extra:
            yield Finding("section.order", f"pages[{index}]")


def _profile(outline: SiteOutline, site: SiteFile) -> Iterator[Finding]:
    """Check the looks and the action are ones the kind's profile offers."""
    if site.theme.id not in outline.themes:
        yield Finding("theme.unsuited", "theme.id")
    if site.theme.palette not in outline.palettes:
        yield Finding("palette.unsuited", "theme.palette")
    if site.theme.primary_colour is not None:
        yield Finding("colour.unbacked", "theme.primary_colour")
    if site.theme.accent_colour is not None:
        yield Finding("colour.unbacked", "theme.accent_colour")
    if site.primary_action != outline.primary_action:
        yield Finding("action.changed", "primary_action")
    layouts = {
        (page.slug, slot.type): slot.layouts
        for page in PROFILES[outline.kind].pages
        for slot in page.sections
    }
    for page_index, page in enumerate(site.pages):
        for section_index, section in enumerate(page.sections):
            allowed = layouts.get((page.slug, section.type))
            # A section the profile doesn't have there is `_sections`' to report.
            if allowed is None:
                continue
            # No intake holds a photo, so no layout drawn around one is suited.
            if section.layout not in allowed or section.layout in IMAGE_LED.get(section.type, ()):
                yield Finding(
                    "layout.unsuited", f"pages[{page_index}].sections[{section_index}].layout"
                )


# Words, and everything else on a page


def _open_slots(facts: IntakeFacts, site: SiteFile) -> list[str]:
    """The slots still to be written, whatever the site did to the business."""
    judged = site.model_copy(update={"business": facts.business})
    return [slot.path for slot in word_slots(judged, facts)]


_Key = tuple[str, SectionType | None, int]
"""A page's own fields, or a section: its page's slug, its type, and which of that type it is."""


def _parts(site: SiteFile) -> Iterator[tuple[_Key, str, dict[str, object]]]:
    """Each page's own fields, then each of its sections, with its path and its JSON.

    A layout is left out: `_profile` judges it.
    """
    for page_index, page in enumerate(site.pages):
        path = f"pages[{page_index}]"
        yield (page.slug, None, 0), path, page.model_dump(mode="json", exclude={"sections"})
        seen: Counter[SectionType] = Counter()
        for index, section in enumerate(page.sections):
            seen[section.type] += 1
            yield (
                (page.slug, section.type, seen[section.type]),
                f"{path}.sections[{index}]",
                section.model_dump(mode="json", exclude={"layout"}),
            )


def _values(value: object, path: str = "") -> Iterator[tuple[str, object]]:
    """Every value under a part and its path. A placeholder is one value; None is none."""
    if isinstance(value, dict) and not _is_placeholder(value):
        for name, inner in value.items():
            yield from _values(inner, f"{path}.{name}" if path else name)
    elif isinstance(value, list):
        for index, inner in enumerate(value):
            yield from _values(inner, f"{path}[{index}]")
    elif value is not None:
        yield path, value


def _invented(expected: SiteFile, skeleton: SiteFile, site: SiteFile) -> Iterator[Finding]:
    """Find what no fact backs: whole sections, media, and values from nowhere.

    A value on a page must be the skeleton's or a word `apply_words` accepted
    for that place. A slot left as its placeholder is `unwritten`'s to report,
    and a section the outline lacks is `sections`' to report.
    """
    for index in range(len(site.media)):
        yield Finding("media.unbacked", f"media[{index}]")
    accepted = {key: dict(_values(part)) for key, _, part in _parts(expected)}
    unwritten = {key: dict(_values(part)) for key, _, part in _parts(skeleton)}
    for key, path, part in _parts(site):
        section_type = key[1]
        if section_type in _UNBACKED_SECTIONS:
            yield Finding("section.unbacked", path, section_type)
        if key not in accepted:
            continue
        for place, value in _values(part):
            if section_type in ("services", "price_list") and _SERVICE_VALUE.fullmatch(place):
                continue
            if value not in (accepted[key].get(place), unwritten[key].get(place)):
                yield Finding("value.unaccounted", f"{path}.{place}")


# What would stop it being published


def _publish_code(code: str) -> PublishCode:
    for known in get_args(PublishCode):
        if code == known:
            return cast("PublishCode", known)
    raise AssertionError(f"publish_problems has a code the scorecard doesn't know: {code}")


def _unexpected(
    problems: Sequence[BuildReason],
    facts: IntakeFacts,
    outline: SiteOutline,
    site: SiteFile,
    open_slots: Collection[str],
    filler: Collection[str | None],
) -> Iterator[Finding]:
    """The publish problems the intake doesn't explain.

    It explains an open slot, a gap that is still its placeholder, a quote form
    the outline has, and filler the skeleton holds too, because the intake's own
    facts do: a business called "TBD".
    """
    gaps = {(gap.path, gap.note) for gap in facts.placeholders}
    prices = {gap.note for gap in facts.placeholders if gap.path.startswith("services[")}
    notes = {found.path: found.note for found in find_placeholders(site)}
    forms = {
        page.slug
        for page in outline.pages
        if any(section.type == "quote_form" for section in page.sections)
    }
    for problem in problems:
        path = problem.location or ""
        match problem.code:
            case "placeholder":
                note = notes[path]
                gap = (path, note) in gaps or (path.endswith(".price") and note in prices)
                known = path in open_slots or gap
            case "content.filler":
                known = path in filler
            case "form.no_submission":
                page = _PAGE.match(path)
                known = page is not None and site.pages[int(page[1])].slug in forms
            case _:
                known = False
        if not known:
            yield Finding(_publish_code(problem.code), _safe_path(path))


# The stand-in generator


@dataclass(frozen=True)
class SiteChange:
    """One value a canned answer puts in the finished site, to break it on purpose.

    Attributes:
        path: Where, in `find_placeholders`' format. The place must exist.
        value: What to put there.
    """

    path: str
    value: JsonValue = field(repr=False)


@dataclass(frozen=True)
class CannedAnswer:
    """What a generator might have answered for one intake, written by hand.

    Attributes:
        words: The words for the skeleton's slots.
        changes: Values to put in the finished site, which words can't reach.
    """

    words: tuple[SlotWords, ...]
    changes: tuple[SiteChange, ...] = ()


class CannedWordsGenerator:
    """A generator whose answers are written in advance: no model, no network.

    Attributes:
        name: Always `canned`.
    """

    name = "canned"

    def __init__(
        self, answers: Mapping[str, CannedAnswer], *, clock: Clock = time.perf_counter
    ) -> None:
        """Make the generator.

        Args:
            answers: The answers, by the business's name exactly as its intake
                has it.
            clock: Times the steps; replaced in tests.
        """
        self._answers = dict(answers)
        self._clock = clock

    async def generate(self, intake: Intake) -> GeneratedSite:
        """Fill the skeleton with the answer for this intake.

        An answer `apply_words` refuses is not used, so the site is then the
        skeleton. The answer's changes are made to the finished site alone.

        Args:
            intake: The intake.

        Returns:
            The site, with the answer's words exactly as they are written.

        Raises:
            GenerationFailedError: There is no answer for this business.
            MissingFactsError: The intake lacks a fact every site needs.
        """
        timer = StepTimer(self._clock)
        name = intake.business.name
        answer = self._answers.get(name.value) if isinstance(name, KnownBusinessName) else None
        if answer is None:
            raise GenerationFailedError("answer.missing")
        facts = intake_facts(intake)
        timer.done("facts")
        skeleton = site_skeleton(facts)
        timer.done("skeleton")
        applied = apply_words(skeleton, facts, answer.words)
        written = skeleton if isinstance(applied, WordsRefused) else applied
        site: dict[str, JsonValue] = written.model_dump(mode="json")
        for change in answer.changes:
            _put(site, change)
        timer.done("words")
        return GeneratedSite(site=site, words=answer.words, steps=timer.steps)


def _put(site: dict[str, JsonValue], change: SiteChange) -> None:
    """Put a change's value where it says, which must be a place the site has."""
    steps = [match[1] or int(match[2]) for match in _STEP.finditer(change.path)]
    holder: object = site
    for step in steps[:-1]:
        if isinstance(step, int):
            holder = cast("list[object]", holder)[step]
        else:
            holder = cast("dict[str, object]", holder)[step]
    last, value = steps[-1], copy.deepcopy(change.value)
    if isinstance(last, int):
        cast("list[object]", holder)[last] = value
    elif last in cast("dict[str, object]", holder):
        cast("dict[str, object]", holder)[last] = value
    else:
        raise KeyError(change.path)
