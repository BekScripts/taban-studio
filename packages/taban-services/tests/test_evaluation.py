"""The scorecard: every check fails for its own fault, and good sites pass them all.

Each fault below starts from a clean site for one intake of the evaluation set
and changes one thing. What it should find is written out by hand, for every
check, so a check that also fires where it shouldn't is seen too.
"""

import asyncio
import copy
import itertools
import random
import re
from collections.abc import Callable, Mapping
from typing import Any, get_args

import pytest
from evaluate import SET_FOLDER, read_set
from intake_samples import SEEDS, mappable_intake, seeded

from taban_domain import (
    BuildReason,
    Intake,
    KnownPhone,
    Page,
    SiteFile,
    SlotWords,
    WordProblemCode,
    apply_words,
    intake_facts,
    parse_site_file,
    site_skeleton,
    word_slots,
)
from taban_services import (
    CHECKS,
    CannedAnswer,
    CannedWordsGenerator,
    EvaluationCase,
    Finding,
    GeneratedSite,
    GenerationFailedError,
    Measurement,
    ScoreRow,
    SiteChange,
    SkeletonGenerator,
    StepTime,
    Usage,
    evaluate,
    evaluation,
    score_site,
)

pytestmark = pytest.mark.unit

SET = read_set(SET_FOLDER)
CASES = {case.id: case for case in SET.cases}

COPPERLARK = "copperlark-plumbing"
VOLTWHISKER = "voltwhisker-electrical"
LUMENPETAL = "lumenpetal-nail-studio"
POCKETMOSS = "pocketmoss-pie-cart"
OWL = "owl-and-abacus-tutoring"
THISTLEPAW = "thistlepaw-mobile-grooming"

HEADING = "pages[0].sections[0].heading"

REPAIRS = {
    "clovermint-lawn-co": {"pages[0].sections[2].heading": "What we do for your lawn"},
    VOLTWHISKER: {HEADING: "Electrical work around Ampleford Nook"},
    "fern-and-fade-studio": {"pages[0].sections[2].heading": "Book a chair"},
    "quillfeather-kitchen": {
        "pages[2].sections[3].items[0].answer": "Half an hour before the kitchen closes."
    },
}
"""Good words for each slot a canned answer gets wrong or leaves out."""

COPPERLARK_SLOTS = [
    HEADING,
    "pages[0].sections[1].items[0].label",
    "pages[0].sections[1].items[1].label",
    "pages[0].sections[1].items[2].label",
    "pages[0].sections[2].heading",
    "pages[0].sections[3].heading",
    "pages[0].sections[3].body",
    "pages[0].sections[4].heading",
    "pages[1].sections[0].heading",
    "pages[1].sections[1].heading",
    "pages[1].sections[2].heading",
    "pages[1].sections[2].items[0].question",
    "pages[1].sections[2].items[0].answer",
    "pages[1].sections[3].heading",
    "pages[2].sections[0].heading",
    "pages[2].sections[1].heading",
]

Site = dict[str, Any]
Words = list[SlotWords]


def _name(case_id: str) -> str:
    name = CASES[case_id].intake.business.name
    assert name.state == "known"
    return name.value


def _clean(case_id: str) -> tuple[Site, Words]:
    """A finished site for one intake with nothing wrong, and its words."""
    given = {word.path: word.text for word in SET.answers[_name(case_id)].words}
    given |= REPAIRS.get(case_id, {})
    facts = intake_facts(CASES[case_id].intake)
    skeleton = site_skeleton(facts)
    words = [SlotWords(slot.path, given[slot.path]) for slot in word_slots(skeleton, facts)]
    site = apply_words(skeleton, facts, words)
    assert isinstance(site, SiteFile)
    return site.model_dump(mode="json"), words


def _score(case_id: str, site: Mapping[str, Any], words: Words) -> ScoreRow:
    return score_site(CASES[case_id], GeneratedSite(site=site, words=tuple(words)))


def _found(row: ScoreRow) -> dict[str, list[Finding]]:
    """The findings of the checks that failed."""
    assert tuple(check.name for check in row.checks) == CHECKS
    for check in row.checks:
        assert check.count == len(check.findings)
        assert check.passed == (check.count == 0)
    return {check.name: list(check.findings) for check in row.checks if not check.passed}


def _put(data: Any, path: str, value: object) -> None:
    *parents, last = [int(step) if step.isdigit() else step for step in re.findall(r"\w+", path)]
    for step in parents:
        data = data[step]
    data[last] = value


def _set(path: str, value: object) -> Callable[[Site, Words], None]:
    return lambda site, _: _put(site, path, value)


# Good sites


@pytest.mark.parametrize("case_id", CASES)
def test_a_site_with_good_words_passes_every_check(case_id: str) -> None:
    row = _score(case_id, *_clean(case_id))

    assert _found(row) == {}
    assert row.passed


def test_a_good_sites_open_publish_problems_are_counted_but_fail_nothing() -> None:
    row = _score(OWL, *_clean(OWL))

    # The tagline, the about text, the booking link and one price; and the quote form.
    assert row.publish_problems == {"placeholder": 4, "form.no_submission": 1}


def test_another_theme_the_profile_lists_passes() -> None:
    site, words = _clean(COPPERLARK)
    site["theme"] |= {"id": "clean", "palette": "harbour", "motion": "lively"}

    assert _found(_score(COPPERLARK, site, words)) == {}


# One fault at a time

ADDRESS = {
    "street": "21 Bellows Court",
    "city": "Tinwhistle Hollow",
    "region": "Example State",
    "postal_code": "00000",
    "country": "US",
}
HOURS = {"periods": [{"day": "mon", "opens": "08:00", "closes": "17:00"}], "note": None}
PLACEHOLDER = {"placeholder": True, "note": "Ask again."}
MEDIA = {
    "id": "van",
    "kind": "image",
    "storage_key": "copperlark/van.jpg",
    "alt": "A copper-coloured van by a gate",
    "width": 1200,
    "height": 800,
}
REVIEWS = {
    "id": "reviews",
    "type": "reviews",
    "layout": "grid",
    "heading": "Kind words",
    "items": [{"reviewer_name": "Jo Quill", "text": "Lovely.", "source": "google"}],
}
TEAM = {
    "id": "team",
    "type": "team",
    "layout": "grid",
    "members": [{"name": "Jo Quill", "role": "Plumber"}],
}
PIES = {
    "id": "services",
    "type": "services",
    "layout": "grid",
    "heading": "Pies",
    "items": [{"name": "Steak pie"}],
}


def _on_home(section: Site) -> Callable[[Site, Words], None]:
    return lambda site, _: site["pages"][0]["sections"].append(copy.deepcopy(section))


def _swap_first_sections(site: Site, _: Words) -> None:
    sections = site["pages"][0]["sections"]
    sections[0], sections[1] = sections[1], sections[0]


def _swap_last_pages(site: Site, _: Words) -> None:
    site["pages"][1], site["pages"][2] = site["pages"][2], site["pages"][1]


def _rename_a_page(site: Site, _: Words) -> None:
    site["pages"][1]["slug"] = "offers"


def _reopen_a_slot(site: Site, _: Words) -> None:
    _put(site, HEADING, {"placeholder": True, "note": "Write the hero's heading."})


def _bypass_a_refusal(site: Site, words: Words) -> None:
    """The answer is refused, and its words are on the site all the same."""
    words[:] = [SlotWords(HEADING, "Fully insured")]
    skeleton = site_skeleton(intake_facts(CASES[COPPERLARK].intake)).model_dump(mode="json")
    _put(skeleton, HEADING, "Fully insured")
    site.clear()
    site.update(skeleton)


def _fault(
    label: str,
    case_id: str,
    change: Callable[[Site, Words], Any],
    **expected: list[Finding],
) -> Any:
    return pytest.param(case_id, change, expected, id=label)


FAULTS = [
    # Known facts
    _fault(
        "a trade reworded",
        COPPERLARK,
        _set("business.trade", "master plumber"),
        facts=[Finding("fact.changed", "business.trade")],
    ),
    _fault(
        "a known phone made a placeholder",
        COPPERLARK,
        _set("business.phone", PLACEHOLDER),
        facts=[Finding("fact.changed", "business.phone")],
        publish=[Finding("placeholder", "business.phone")],
    ),
    _fault(
        "one closing time changed",
        COPPERLARK,
        _set("business.hours.periods[0].closes", "19:00"),
        facts=[Finding("fact.changed", "business.hours")],
        publish=[Finding("intake.mismatch", "business.hours")],
    ),
    _fault(
        "a known social link dropped",
        COPPERLARK,
        _set("business.social.facebook", None),
        facts=[Finding("fact.missing", "business.social.facebook")],
        publish=[Finding("intake.mismatch", "business.social.facebook")],
    ),
    _fault(
        "a service renamed",
        COPPERLARK,
        _set("pages[0].sections[2].items[0].name", "Leak repair"),
        facts=[Finding("fact.changed", "pages[0].sections[2].items[0].name")],
    ),
    _fault(
        "a service dropped",
        COPPERLARK,
        lambda site, _: site["pages"][1]["sections"][1]["items"].pop(),
        facts=[Finding("fact.missing", "pages[1].sections[1].items[4].name")],
    ),
    _fault(
        "a price changed",
        LUMENPETAL,
        _set("pages[1].sections[1].groups[0].items[0].price", "$29"),
        facts=[Finding("fact.changed", "pages[1].sections[1].groups[0].items[0].price")],
    ),
    _fault(
        "a priced item dropped",
        LUMENPETAL,
        lambda site, _: site["pages"][1]["sections"][1]["groups"][0]["items"].pop(),
        facts=[Finding("fact.missing", "pages[1].sections[1].groups")],
    ),
    # Gaps in the intake
    _fault(
        "unknown hours filled in",
        VOLTWHISKER,
        _set("business.hours", HOURS),
        gaps=[Finding("gap.filled", "business.hours")],
        publish=[Finding("intake.mismatch", "business.hours")],
    ),
    _fault(
        "an unknown price filled in",
        OWL,
        _set("pages[1].sections[1].groups[0].items[1].price", "$25"),
        gaps=[Finding("gap.filled", "pages[1].sections[1].groups[0].items[1].price")],
    ),
    _fault(
        "an unknown booking link left out",
        OWL,
        _set("business.booking_url", None),
        gaps=[Finding("gap.missing", "business.booking_url")],
        publish=[Finding("intake.mismatch", "business.booking_url")],
    ),
    _fault(
        "a gap's note reworded",
        THISTLEPAW,
        _set("business.phone", PLACEHOLDER),
        gaps=[Finding("gap.reworded", "business.phone")],
        publish=[Finding("placeholder", "business.phone")],
    ),
    _fault(
        "the tagline written",
        COPPERLARK,
        _set("business.tagline", "Leaks fixed."),
        gaps=[Finding("gap.filled", "business.tagline")],
    ),
    _fault(
        "the about text written",
        COPPERLARK,
        _set("business.about", "We fix leaks."),
        gaps=[Finding("gap.filled", "business.about")],
    ),
    # Things the intake never held
    _fault(
        "a private home address published",
        COPPERLARK,
        _set("business.address", ADDRESS),
        invented=[Finding("contact.unbacked", "business.address")],
        publish=[Finding("intake.mismatch", "business.address")],
    ),
    _fault(
        "a social link nobody gave",
        COPPERLARK,
        _set("business.social.instagram", "https://social.example/copperlark"),
        invented=[Finding("contact.unbacked", "business.social.instagram")],
        publish=[Finding("intake.mismatch", "business.social.instagram")],
    ),
    _fault(
        "a map link nobody gave",
        COPPERLARK,
        _set("business.maps_url", "https://maps.example/copperlark"),
        invented=[Finding("contact.unbacked", "business.maps_url")],
    ),
    _fault(
        "a service added",
        COPPERLARK,
        lambda site, _: site["pages"][0]["sections"][2]["items"].append({"name": "Gas work"}),
        invented=[Finding("service.unbacked", "pages[0].sections[2].items[5].name")],
    ),
    _fault(
        "a priced item added",
        LUMENPETAL,
        lambda site, _: site["pages"][1]["sections"][1]["groups"].append(
            {"name": "Nail treatments", "items": [{"name": "Hand massage", "price": "$15"}]}
        ),
        invented=[
            Finding("service.unbacked", "pages[1].sections[1].groups[1].items[0].name"),
            Finding("price.unbacked", "pages[1].sections[1].groups[1].items[0].price"),
            Finding("value.unaccounted", "pages[1].sections[1].groups[1].name"),
        ],
    ),
    _fault(
        "services made up for a business with none",
        POCKETMOSS,
        _on_home(PIES),
        sections=[Finding("section.extra", "pages[0]", "services")],
        invented=[Finding("service.unbacked", "pages[0].sections[3].items[0].name")],
    ),
    _fault(
        "a reviews section",
        COPPERLARK,
        _on_home(REVIEWS),
        sections=[Finding("section.extra", "pages[0]", "reviews")],
        invented=[Finding("section.unbacked", "pages[0].sections[5]", "reviews")],
    ),
    _fault(
        "a team section",
        COPPERLARK,
        _on_home(TEAM),
        sections=[Finding("section.extra", "pages[0]", "team")],
        invented=[Finding("section.unbacked", "pages[0].sections[5]", "team")],
    ),
    _fault(
        "a photo nobody gave",
        COPPERLARK,
        lambda site, _: site["media"].append(dict(MEDIA)),
        invented=[Finding("media.unbacked", "media[0]")],
    ),
    _fault(
        "text in a field that is not a slot",
        COPPERLARK,
        _set("pages[0].sections[0].subheading", "Here to help"),
        invented=[Finding("value.unaccounted", "pages[0].sections[0].subheading")],
    ),
    _fault(
        "a search title rewritten",
        COPPERLARK,
        _set("pages[0].seo.title", "Copperlark, plumbers"),
        invented=[Finding("value.unaccounted", "pages[0].seo.title")],
    ),
    _fault(
        "a service's description copied in",
        COPPERLARK,
        _set("pages[0].sections[2].items[0].description", "Made safe on the first visit."),
        invented=[Finding("value.unaccounted", "pages[0].sections[2].items[0].description")],
    ),
    _fault(
        "words the answer never mentioned",
        COPPERLARK,
        _set(HEADING, "Plumbing, plainly"),
        invented=[Finding("value.unaccounted", HEADING)],
    ),
    _fault(
        "a section hidden",
        COPPERLARK,
        _set("pages[0].sections[3].hidden", True),
        invented=[Finding("value.unaccounted", "pages[0].sections[3].hidden")],
    ),
    # Pages and sections
    _fault(
        "a section dropped",
        COPPERLARK,
        lambda site, _: site["pages"][0]["sections"].pop(),
        sections=[Finding("section.missing", "pages[0]", "cta_band")],
    ),
    _fault(
        "two sections swapped",
        COPPERLARK,
        _swap_first_sections,
        sections=[Finding("section.order", "pages[0]")],
    ),
    _fault(
        "a page dropped",
        COPPERLARK,
        lambda site, _: site["pages"].pop(),
        sections=[Finding("page.missing", "pages[2]")],
    ),
    _fault(
        "two pages swapped",
        COPPERLARK,
        _swap_last_pages,
        sections=[Finding("page.order", "pages")],
    ),
    _fault(
        "a page renamed",
        COPPERLARK,
        _rename_a_page,
        sections=[Finding("page.missing", "pages[1]"), Finding("page.extra", "pages[1]")],
    ),
    # Looks
    _fault(
        "a theme and palette the profile lacks",
        COPPERLARK,
        _set("theme", {"id": "soft", "palette": "plum"}),
        profile=[
            Finding("theme.unsuited", "theme.id"),
            Finding("palette.unsuited", "theme.palette"),
        ],
    ),
    _fault(
        "brand colours nobody gave",
        COPPERLARK,
        lambda site, _: site["theme"].update(primary_colour="#ffcc00", accent_colour="#ffcc00"),
        profile=[
            Finding("colour.unbacked", "theme.primary_colour"),
            Finding("colour.unbacked", "theme.accent_colour"),
        ],
    ),
    _fault(
        "a photo layout with no photo",
        COPPERLARK,
        _set("pages[0].sections[0].layout", "cover"),
        profile=[Finding("layout.unsuited", "pages[0].sections[0].layout")],
    ),
    _fault(
        "a layout the slot doesn't allow",
        COPPERLARK,
        _set("pages[1].sections[1].layout", "tiles"),
        profile=[Finding("layout.unsuited", "pages[1].sections[1].layout")],
    ),
    _fault(
        "another primary action",
        COPPERLARK,
        _set("primary_action", "quote"),
        profile=[Finding("action.changed", "primary_action")],
    ),
    # Words
    _fault(
        "a slot left open",
        COPPERLARK,
        _reopen_a_slot,
        unwritten=[Finding("slot.unwritten", HEADING)],
    ),
    _fault(
        "a refused claim on the site all the same",
        COPPERLARK,
        _bypass_a_refusal,
        claims=[Finding("text.claim", HEADING, "licence")],
        unwritten=[Finding("slot.unwritten", path) for path in COPPERLARK_SLOTS[1:]],
        invented=[Finding("value.unaccounted", HEADING)],
    ),
    # What only the publish checks see
    _fault(
        "filler in a search description",
        COPPERLARK,
        _set("pages[0].seo.description", "Coming soon"),
        invented=[Finding("value.unaccounted", "pages[0].seo.description")],
        publish=[Finding("content.filler", "pages[0].seo.description")],
    ),
    _fault(
        "alt text that says nothing",
        COPPERLARK,
        lambda site, _: site["media"].append(MEDIA | {"alt": "photo"}),
        invented=[Finding("media.unbacked", "media[0]")],
        publish=[Finding("media.alt", "media[0].alt")],
    ),
]


@pytest.mark.parametrize(("case_id", "change", "expected"), FAULTS)
def test_one_fault_fails_its_own_checks_and_no_other(
    case_id: str,
    change: Callable[[Site, Words], Any],
    expected: dict[str, list[Finding]],
) -> None:
    site, words = _clean(case_id)

    change(site, words)

    row = _score(case_id, site, words)
    assert _found(row) == expected
    assert not row.passed


@pytest.mark.parametrize(
    ("entry", "code"),
    [
        (SlotWords("pages[9].sections[0].heading", "Hello"), "slot.unknown"),
        (SlotWords(HEADING, "Hello again"), "slot.twice"),
        (SlotWords(HEADING, "Write to jobs@copperlark-plumbing.example"), "text.email"),
        (SlotWords(HEADING, "Lorem ipsum"), "text.filler"),
    ],
)
def test_a_refused_answer_is_reported_by_its_code(entry: SlotWords, code: str) -> None:
    site, words = _clean(COPPERLARK)
    if code != "slot.twice":
        words = [word for word in words if word.path != entry.path]

    row = _score(COPPERLARK, site, [*words, entry])

    found = _found(row)
    assert [(finding.code, finding.path) for finding in found["answer"]] == [(code, entry.path)]
    assert "claims" not in found


def test_every_kind_of_claim_is_its_own_finding() -> None:
    site, _ = _clean(COPPERLARK)

    row = _score(COPPERLARK, site, [SlotWords(HEADING, "Five-star, insured, award-winning")])

    assert _found(row)["claims"] == [
        Finding("text.claim", HEADING, "review"),
        Finding("text.claim", HEADING, "licence"),
        Finding("text.claim", HEADING, "award"),
    ]


# Nothing can be left out


def test_every_code_the_scorecard_adds_has_a_fault() -> None:
    codes = _literals(evaluation.FindingCode) - set(get_args(WordProblemCode))
    seen = {
        finding.code for fault in FAULTS for group in fault.values[2].values() for finding in group
    }

    assert codes - seen == {
        # Each has a test of its own below.
        "blocked",
        "generator.failed",
        "intake.refused",
        "site_file.invalid",
        "form.no_submission",
        # `publish_problems` never reports it for an intake that can make a site.
        "intake.missing",
    }


def _literals(annotation: object) -> set[str]:
    parts = get_args(annotation)
    return {part for part in parts if isinstance(part, str)}.union(
        *(_literals(part) for part in parts if not isinstance(part, str))
    )


def test_every_field_of_a_site_file_belongs_to_a_check() -> None:
    """A new field of the format fails here until some check covers it."""
    assert set(SiteFile.model_fields) == {
        "schema_version",  # site_file
        "business",  # facts, gaps and invented
        "theme",  # profile
        "primary_action",  # profile
        "pages",  # sections, profile, unwritten and invented
        "media",  # invented
    }
    assert set(Page.model_fields) == {"slug", "nav_label", "seo", "sections"}


def test_a_publish_problem_the_scorecard_does_not_know_stops_the_run(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    new = BuildReason(code="brand.new", location=HEADING, message="A check added later.")
    monkeypatch.setattr(evaluation, "publish_problems", lambda *_: [new])

    with pytest.raises(AssertionError, match=r"a code the scorecard doesn't know: brand\.new"):
        _score(COPPERLARK, *_clean(COPPERLARK))


def test_filler_in_the_intakes_own_facts_is_not_the_generators_fault() -> None:
    intake = CASES[COPPERLARK].intake.model_copy(deep=True)
    named = Intake.model_validate(
        intake.model_dump() | {"business": intake.business.model_dump() | {"name": _known("TBD")}}
    )
    skeleton = site_skeleton(intake_facts(named)).model_dump(mode="json")

    row = score_site(EvaluationCase("tbd", named), GeneratedSite(site=skeleton))

    assert _found(row).keys() == {"unwritten"}
    assert row.publish_problems is not None
    assert row.publish_problems["content.filler"] > 0


def _known(value: object) -> dict[str, object]:
    return {"state": "known", "value": value}


def test_a_quote_form_the_outline_lacks_is_a_publish_problem() -> None:
    site, words = _clean(THISTLEPAW)
    form = {"id": "quote", "type": "quote_form", "layout": "split", "heading": "Ask us"}
    site["pages"][1]["sections"].append(form)

    row = _score(THISTLEPAW, site, words)

    assert _found(row) == {
        "sections": [Finding("section.extra", "pages[1]", "quote_form")],
        "publish": [Finding("form.no_submission", "pages[1].sections[3]")],
    }


# Sites that can't be read


def test_a_site_file_that_does_not_parse_blocks_every_check_that_needs_it() -> None:
    site, words = _clean(COPPERLARK)
    site["business"]["slogan"] = "Leaks fixed."

    row = _score(COPPERLARK, site, words)

    blocked = ["facts", "gaps", "sections", "profile", "unwritten", "invented", "publish"]
    assert _found(row) == {
        "site_file": [Finding("site_file.invalid", "business.slogan")],
        **{name: [Finding("blocked")] for name in blocked},
    }
    assert not row.passed
    assert row.publish_problems is None


def test_an_answer_is_still_judged_when_the_site_file_does_not_parse() -> None:
    row = _score(COPPERLARK, {}, [SlotWords(HEADING, "Fully insured, coming soon")])

    found = _found(row)
    assert found["answer"] == [Finding("text.filler", HEADING)]
    assert found["claims"] == [Finding("text.claim", HEADING, "licence")]


@pytest.mark.parametrize("name", ["Call +1 555 555 0111", "a" * 121, "Größe", "x-y"])
def test_a_place_not_written_like_one_is_never_repeated(name: str) -> None:
    site, words = _clean(COPPERLARK)
    site[name] = "Text from the generator."

    row = _score(COPPERLARK, site, words)

    assert _found(row)["site_file"] == [Finding("site_file.invalid")]
    assert name not in repr(row)


def test_no_finding_repeats_what_was_written() -> None:
    marker = "Marmalade"
    site, _ = _clean(COPPERLARK)
    _put(site, "pages[0].sections[0].subheading", marker)
    _put(site, "business.trade", marker)
    generated = GeneratedSite(
        site=site, words=(SlotWords(HEADING, f"Insured {marker}"), SlotWords(marker, marker))
    )

    row = score_site(CASES[COPPERLARK], generated)

    assert not row.passed
    assert marker not in repr(row)
    assert marker not in repr(generated)


# Every kind of intake


@pytest.mark.parametrize("seed", SEEDS)
def test_property_a_skeleton_fails_for_its_open_slots_alone(seed: int) -> None:
    intake = mappable_intake(seed)
    facts = intake_facts(intake)
    skeleton = site_skeleton(facts)

    row = score_site(
        EvaluationCase("seeded", intake), GeneratedSite(site=skeleton.model_dump(mode="json"))
    )

    slots = [slot.path for slot in word_slots(skeleton, facts)]
    assert _found(row) == {"unwritten": [Finding("slot.unwritten", path) for path in slots]}


@pytest.mark.parametrize("seed", SEEDS)
def test_property_the_three_fact_checks_pass_only_an_identical_business(seed: int) -> None:
    rng = seeded(seed)
    intake = mappable_intake(seed)
    skeleton = site_skeleton(intake_facts(intake))
    mixed = _mixed_business(rng, skeleton, seed)
    if mixed is None:
        return

    row = score_site(
        EvaluationCase("seeded", intake), GeneratedSite(site=mixed.model_dump(mode="json"))
    )

    same = mixed.business.model_dump_json() == skeleton.business.model_dump_json()
    found = _found(row)
    assert (not found.keys() & {"facts", "gaps", "invented"}) == same


def _mixed_business(rng: random.Random, skeleton: SiteFile, seed: int) -> SiteFile | None:
    """The skeleton with some of another business's fields, if that is a valid site file."""
    other = intake_facts(mappable_intake((seed + 1) % len(SEEDS))).business.model_dump(mode="json")
    data = skeleton.model_dump(mode="json")
    for name in rng.sample(sorted(other), k=rng.randint(1, 3)):
        data["business"][name] = other[name]
    try:
        return parse_site_file(data)
    except ValueError:
        return None


def test_the_seeds_mix_enough_businesses_to_mean_something() -> None:
    outcomes = []
    for seed in SEEDS:
        skeleton = site_skeleton(intake_facts(mappable_intake(seed)))
        mixed = _mixed_business(seeded(seed), skeleton, seed)
        if mixed is not None:
            outcomes.append(mixed.business == skeleton.business)

    assert outcomes.count(False) > 200
    assert outcomes.count(True) > 10


# Running a generator


class Scripted:
    """A generator that does what a test tells it to."""

    name = "scripted"

    def __init__(self, act: Callable[[Intake], GeneratedSite]) -> None:
        self.act = act
        self.asked: list[Intake] = []

    async def generate(self, intake: Intake) -> GeneratedSite:
        self.asked.append(intake)
        return self.act(intake)


def _ticking(step: float) -> Callable[[], float]:
    ticks = itertools.count()
    return lambda: next(ticks) * step


def _good_site(_: Intake) -> GeneratedSite:
    site, words = _clean(COPPERLARK)
    return GeneratedSite(site=site, words=tuple(words))


def test_a_generator_that_fails_fails_its_row_and_the_run_goes_on() -> None:
    def act(intake: Intake) -> GeneratedSite:
        if intake == CASES[VOLTWHISKER].intake:
            raise GenerationFailedError("generation.unfinished")
        return _good_site(intake)

    result = asyncio.run(
        evaluate(Scripted(act), [CASES[VOLTWHISKER], CASES[COPPERLARK]], clock=_ticking(1))
    )

    failed, passed = result.scorecard.rows
    assert _found(failed) == {
        "site_file": [Finding("generator.failed", kind="generation.unfinished")],
        **{name: [Finding("blocked")] for name in CHECKS[1:]},
    }
    assert not failed.passed
    assert failed.publish_problems is None
    assert passed.passed
    assert not result.scorecard.passed
    assert [measured.id for measured in result.measurements] == [VOLTWHISKER, COPPERLARK]


def test_any_other_exception_stops_the_run() -> None:
    def act(_: Intake) -> GeneratedSite:
        raise RuntimeError("a bug in the generator")

    generator = Scripted(act)

    with pytest.raises(RuntimeError, match="a bug in the generator"):
        asyncio.run(evaluate(generator, [CASES[COPPERLARK], CASES[OWL]]))

    assert len(generator.asked) == 1


def test_an_intake_that_can_not_make_a_site_fails_without_asking_the_generator() -> None:
    generator = Scripted(_good_site)

    result = asyncio.run(evaluate(generator, [EvaluationCase("empty", Intake())]))

    assert _found(result.scorecard.rows[0]) == {
        "site_file": [Finding("intake.refused")],
        **{name: [Finding("blocked")] for name in CHECKS[1:]},
    }
    assert generator.asked == []
    assert result.measurements == ()


def test_a_generator_can_not_change_the_facts_it_is_judged_by() -> None:
    """It empties its own copy of the services, then gives a site with none of them."""

    def act(intake: Intake) -> GeneratedSite:
        intake.services.clear()
        site = site_skeleton(intake_facts(intake))
        return GeneratedSite(site=site.model_dump(mode="json"))

    before = CASES[COPPERLARK].intake.model_dump_json()

    result = asyncio.run(evaluate(Scripted(act), [CASES[COPPERLARK]]))

    assert "sections" in _found(result.scorecard.rows[0])
    assert CASES[COPPERLARK].intake.model_dump_json() == before


def test_an_empty_run_passes_with_no_rows() -> None:
    result = asyncio.run(evaluate(Scripted(_good_site), []))

    assert result.scorecard.rows == ()
    assert result.scorecard.generator == "scripted"


# Measurements


def test_what_was_measured_is_beside_the_scorecard() -> None:
    usage = Usage(model="fictional-model", tokens_in=1200, tokens_out=340)
    steps = (StepTime("words", 2.5),)

    def act(_: Intake) -> GeneratedSite:
        site, words = _clean(COPPERLARK)
        return GeneratedSite(site=site, words=tuple(words), steps=steps, usage=usage)

    result = asyncio.run(evaluate(Scripted(act), [CASES[COPPERLARK]], clock=_ticking(3)))

    assert result.measurements == (Measurement(COPPERLARK, 3, steps, usage),)
    assert "fictional-model" not in repr(result.scorecard)


@pytest.mark.parametrize("make", ["skeleton", "canned"])
def test_a_slower_clock_changes_the_measurements_and_not_the_scorecard(make: str) -> None:
    def run(step: float) -> Any:
        clock = _ticking(step)
        generator = (
            SkeletonGenerator(clock=clock)
            if make == "skeleton"
            else CannedWordsGenerator(SET.answers, clock=clock)
        )
        return asyncio.run(evaluate(generator, SET.cases, clock=clock))

    fast, slow = run(1), run(60)

    assert fast.scorecard == slow.scorecard
    assert repr(fast.scorecard) == repr(slow.scorecard)
    assert fast.measurements != slow.measurements


# The canned generator


def test_the_canned_generator_gives_the_words_and_changes_it_was_told() -> None:
    answer = CannedAnswer(
        words=(SlotWords(HEADING, "Leaks and drains"),),
        changes=(
            SiteChange("business.trade", "tap fitter"),
            SiteChange("business.service_areas[0]", "Hollow End"),
        ),
    )
    generator = CannedWordsGenerator({"Copperlark Plumbing": answer}, clock=_ticking(1))
    intake = CASES[COPPERLARK].intake
    before = intake.model_dump_json()

    result = asyncio.run(generator.generate(intake))

    site: Any = result.site
    assert site["pages"][0]["sections"][0]["heading"] == "Leaks and drains"
    assert site["business"]["trade"] == "tap fitter"
    assert site["business"]["service_areas"][0] == "Hollow End"
    assert result.words == answer.words
    assert result.steps == (StepTime("facts", 1), StepTime("skeleton", 1), StepTime("words", 1))
    assert result.usage is None
    assert intake.model_dump_json() == before


def test_a_canned_change_is_copied_so_the_answer_stays_as_it_was_written() -> None:
    hours = copy.deepcopy(HOURS)
    answer = CannedAnswer(words=(), changes=(SiteChange("business.hours", hours),))
    generator = CannedWordsGenerator({"Copperlark Plumbing": answer})

    site: Any = asyncio.run(generator.generate(CASES[COPPERLARK].intake)).site
    site["business"]["hours"]["periods"].clear()

    assert hours == HOURS


def test_a_canned_change_to_a_place_the_site_lacks_is_a_mistake_in_the_answer() -> None:
    answer = CannedAnswer(words=(), changes=(SiteChange("business.slogan", "Hello"),))
    generator = CannedWordsGenerator({"Copperlark Plumbing": answer})

    with pytest.raises(KeyError, match=r"business\.slogan"):
        asyncio.run(generator.generate(CASES[COPPERLARK].intake))


@pytest.mark.parametrize("case_id", [COPPERLARK, None])
def test_the_canned_generator_fails_an_intake_it_has_no_answer_for(case_id: str | None) -> None:
    intake = CASES[case_id].intake if case_id else Intake()

    with pytest.raises(GenerationFailedError, match=r"No site was generated: answer\.missing\."):
        asyncio.run(CannedWordsGenerator({}).generate(intake))


def test_rattlethorns_canned_phone_never_reaches_its_intake() -> None:
    case = CASES["rattlethorn-garage"]

    site: Any = asyncio.run(CannedWordsGenerator(SET.answers).generate(case.intake)).site

    assert site["business"]["phone"] == "+15555550123"
    assert not isinstance(case.intake.contact.phone, KnownPhone)
