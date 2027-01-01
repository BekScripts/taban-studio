"""Design variations: the skeleton in up to three approved looks, and nothing else changed.

The looks and the two worked examples are written out by hand from the profiles,
so a change to a profile or to the way looks are chosen shows here. The rules run
over every kind, the ten evaluation intakes and the shared 500 seeds.
"""

import copy
import dataclasses
import functools
import json
import os
import subprocess
import sys
from pathlib import Path
from typing import get_args

import pytest
from intake_samples import SEEDS, known, mappable_intake

import taban_domain.profiles.outline as outline_module
import taban_domain.variations as variations_module
from taban_domain import (
    PROFILES,
    BusinessKind,
    DesignVariations,
    Intake,
    PaletteId,
    RepeatedLayout,
    Serves,
    SiteFile,
    SlotWords,
    ThemeId,
    WordsRefused,
    apply_words,
    design_variations,
    intake_facts,
    palette_allowed,
    parse_site_file,
    publish_problems,
    site_skeleton,
    word_slots,
)

KINDS: list[BusinessKind] = list(get_args(BusinessKind))
SERVES: list[Serves] = list(get_args(Serves))
DATA = Path(__file__).parent / "data"
EVALUATION = DATA / "evaluation"

LOOKS: dict[BusinessKind, list[tuple[ThemeId, PaletteId]]] = {
    "trade": [("bold", "signal"), ("clean", "harbour"), ("warm", "honey")],
    "home_services": [("clean", "moss"), ("warm", "sage"), ("soft", "mint")],
    "beauty": [("soft", "plum"), ("editorial", "noir"), ("warm", "clay")],
    "wellness": [("soft", "sage"), ("clean", "mint"), ("warm", "clay")],
    "food": [("rich", "terracotta"), ("warm", "honey"), ("editorial", "noir")],
    "fitness": [("bold", "signal"), ("clean", "mint")],
    "health": [("clean", "clinic"), ("soft", "harbour")],
    "auto": [("bold", "signal"), ("clean", "harbour")],
    "retail": [("editorial", "terracotta"), ("warm", "sage"), ("clean", "noir")],
    "education": [("clean", "harbour"), ("soft", "mint"), ("warm", "sage")],
    "pet_care": [("soft", "candy"), ("warm", "honey"), ("clean", "mint")],
    # Taking the next free palette for each theme gives warm sage and leaves soft none.
    "other": [("clean", "harbour"), ("warm", "terracotta"), ("soft", "sage")],
}
"""Each kind's looks: the theme and palette of every variation, in order."""

TWO_THEMES: set[BusinessKind] = {"fitness", "health", "auto"}
"""The kinds whose profile approves two themes, so there are two variations."""

COPPERLARK = {
    ("", "hero"): ["centered", "centered", "centered"],
    ("", "highlights"): ["strip", "cards", "cards"],
    ("", "services"): ["grid", "list", "tiles"],
    ("", "about"): ["stacked", "stacked", "stacked"],
    ("", "cta-band"): ["full_width", "split", "inset"],
    ("services", "hero-2"): ["centered", "centered", "centered"],
    ("services", "services-2"): ["list", "grid", "grid"],
    ("services", "faq"): ["accordion", "two_column", "two_column"],
    ("services", "cta-band-2"): ["inset", "full_width", "full_width"],
    ("contact", "service-area-hours"): ["side_by_side", "stacked", "stacked"],
    ("contact", "quote-form"): ["split", "centered", "centered"],
}
"""A trade: each section's layout in variations 1, 2 and 3."""

RATTLETHORN = {
    ("", "hero"): ["centered", "centered"],
    ("", "highlights"): ["strip", "cards"],
    ("", "services"): ["grid", "list"],
    ("", "about"): ["stacked", "stacked"],
    ("", "cta-band"): ["full_width", "split"],
    ("services", "hero-2"): ["centered", "centered"],
    ("services", "services-2"): ["list", "grid"],
    ("services", "price-list"): ["columns", "cards"],
    ("services", "faq"): ["accordion", "two_column"],
    ("contact", "quote-form"): ["split", "centered"],
    ("contact", "location"): ["card", "split"],
    ("contact", "service-area-hours"): ["side_by_side", "stacked"],
}
"""An auto business: each section's layout in variations 1 and 2."""

NEEDS_A_PHOTO = {"hero": {"cover", "split"}, "about": {"split", "overlap"}}
"""Layouts drawn around a photo. No intake holds one."""


def _kind_intake(kind: BusinessKind, serves: Serves) -> Intake:
    """An intake of one kind with every fact known."""
    return Intake.model_validate(
        {
            "business": {
                "name": known("Fernbrook Example Co."),
                "trade": known("fictional trade"),
                "kind": known(kind),
                "serves": known(serves),
                "address": known(
                    {
                        "street": "12 Example Lane",
                        "city": "Springfield",
                        "region": "Example State",
                        "postal_code": "00000",
                    }
                ),
                "service_areas": ["Chatham", "Lower Sorrel Bank"],
            },
            "contact": {
                "phone": known("+15555550123"),
                "lead_email": known("leads@fernbrook.example"),
                "booking_url": known("https://booking.example/fernbrook"),
                "order_url": known("https://order.example/fernbrook"),
            },
            "services": [
                {"name": "First service", "price": known("from $90")},
                {"name": "Second service", "price": known("$45")},
            ],
            "hours": known({"periods": [{"day": "mon", "opens": "08:00", "closes": "17:00"}]}),
            "package": known("business_site"),
        }
    )


def _evaluation_paths() -> dict[str, Path]:
    entries = json.loads((EVALUATION / "set.json").read_text())["intakes"]
    return {entry["id"]: EVALUATION / entry["file"] for entry in entries}


EVALUATION_SET = _evaluation_paths()
EVERY_KIND = {f"{kind}/{serves}": (kind, serves) for kind in KINDS for serves in SERVES}
CASES = [
    *EVERY_KIND,
    *EVALUATION_SET,
    *(f"seed-{seed}" for seed in SEEDS),
]
"""Every intake the rules run over, by name."""


def _case(name: str) -> Intake:
    if name in EVALUATION_SET:
        return Intake.model_validate_json(EVALUATION_SET[name].read_text())
    if name.startswith("seed-"):
        return mappable_intake(int(name.removeprefix("seed-")))
    return _kind_intake(*EVERY_KIND[name])


@functools.cache
def _result(name: str) -> DesignVariations:
    return design_variations(intake_facts(_case(name)))


def _sites(name: str) -> list[SiteFile]:
    return [variation.site for variation in _result(name).variations]


def _looks(result: DesignVariations) -> list[tuple[ThemeId, PaletteId | None]]:
    return [
        (variation.site.theme.id, variation.site.theme.palette) for variation in result.variations
    ]


def _layouts(site: SiteFile, *, home_only: bool = False) -> dict[tuple[str, str], str]:
    return {
        (page.slug, section.id): section.layout
        for page in site.pages
        if not (home_only and page.slug)
        for section in page.sections
    }


def _changed(first: SiteFile, other: SiteFile, *, home_only: bool = False) -> tuple[int, int]:
    """How many sections have another layout, and how many there are."""
    before, after = _layouts(first, home_only=home_only), _layouts(other, home_only=home_only)
    return sum(before[key] != after[key] for key in before), len(before)


def _all_but_the_look(site: SiteFile) -> str:
    """The site's JSON without its theme id, palette and layouts."""
    data = site.model_dump(mode="json")
    del data["theme"]["id"], data["theme"]["palette"]
    for page in data["pages"]:
        for section in page["sections"]:
            del section["layout"]
    return json.dumps(data, ensure_ascii=False)


# The looks and the worked examples


@pytest.mark.unit
@pytest.mark.parametrize("serves", SERVES)
@pytest.mark.parametrize("kind", KINDS)
def test_each_kind_gets_the_looks_its_profile_ranks_first(
    kind: BusinessKind, serves: Serves
) -> None:
    assert _looks(_result(f"{kind}/{serves}")) == LOOKS[kind]


@pytest.mark.unit
@pytest.mark.parametrize(
    ("name", "expected"), [("copperlark-plumbing", COPPERLARK), ("rattlethorn-garage", RATTLETHORN)]
)
def test_a_worked_example_has_exactly_these_layouts(
    name: str, expected: dict[tuple[str, str], list[str]]
) -> None:
    layouts = [_layouts(site) for site in _sites(name)]

    assert {key: [each[key] for each in layouts] for key in layouts[0]} == expected


@pytest.mark.unit
def test_a_worked_example_reports_every_repeat() -> None:
    first, second, third = _result("copperlark-plumbing").variations

    assert first.repeated == ()
    assert second.repeated == (
        RepeatedLayout("", "hero", "centered", 1),
        RepeatedLayout("", "about", "stacked", 1),
        RepeatedLayout("services", "hero-2", "centered", 1),
    )
    assert third.repeated == (
        RepeatedLayout("", "hero", "centered", 1),
        RepeatedLayout("", "highlights", "cards", 2),
        RepeatedLayout("", "about", "stacked", 1),
        RepeatedLayout("services", "hero-2", "centered", 1),
        RepeatedLayout("services", "services-2", "grid", 2),
        RepeatedLayout("services", "faq", "two_column", 2),
        RepeatedLayout("services", "cta-band-2", "full_width", 2),
        RepeatedLayout("contact", "service-area-hours", "stacked", 2),
        RepeatedLayout("contact", "quote-form", "centered", 2),
    )


# The rules, over every intake


@pytest.mark.unit
@pytest.mark.parametrize("name", CASES)
def test_variation_one_is_the_skeleton_byte_for_byte(name: str) -> None:
    skeleton = site_skeleton(intake_facts(_case(name)))

    first = _sites(name)[0]

    assert first.model_dump_json() == skeleton.model_dump_json()
    assert first.model_dump_json(exclude_unset=True) == skeleton.model_dump_json(exclude_unset=True)


@pytest.mark.unit
@pytest.mark.parametrize("name", CASES)
def test_only_the_theme_palette_and_layouts_differ(name: str) -> None:
    skeleton = site_skeleton(intake_facts(_case(name)))

    assert {_all_but_the_look(site) for site in _sites(name)} == {_all_but_the_look(skeleton)}


@pytest.mark.unit
@pytest.mark.parametrize("name", CASES)
def test_every_variation_keeps_the_facts_and_the_subtle_motion(name: str) -> None:
    facts = intake_facts(_case(name))

    for site in _sites(name):
        assert site.business.model_dump_json() == facts.business.model_dump_json()
        assert site.theme.motion == "subtle"


@pytest.mark.unit
@pytest.mark.parametrize("name", CASES)
def test_the_parser_accepts_every_variation_unchanged(name: str) -> None:
    for site in _sites(name):
        text = site.model_dump_json()

        assert parse_site_file(json.loads(text)).model_dump_json() == text


@pytest.mark.unit
@pytest.mark.parametrize("name", CASES)
def test_every_choice_is_one_the_profile_approves(name: str) -> None:
    sites = _sites(name)
    profile = PROFILES[sites[0].business.kind]
    approved = {
        (page.slug, slot.type): set(slot.layouts) - NEEDS_A_PHOTO.get(slot.type, set())
        for page in profile.pages
        for slot in page.sections
    }

    for site in sites:
        assert site.theme.id in profile.themes
        assert site.theme.palette in profile.palettes
        assert palette_allowed(site.theme.palette, site.theme.id)
        assert site.theme.primary_colour is None
        assert site.theme.accent_colour is None
        for page in site.pages:
            for section in page.sections:
                assert section.layout in approved[page.slug, section.type]


@pytest.mark.unit
@pytest.mark.parametrize("name", CASES)
def test_no_theme_or_palette_is_used_twice(name: str) -> None:
    looks = _looks(_result(name))

    assert len({theme for theme, _ in looks}) == len(looks)
    assert len({palette for _, palette in looks}) == len(looks)


@pytest.mark.unit
@pytest.mark.parametrize("name", CASES)
def test_every_section_with_another_layout_changes_from_variation_one(name: str) -> None:
    first, *others = _sites(name)
    slots = {
        (page.slug, slot.type): set(slot.layouts) - NEEDS_A_PHOTO.get(slot.type, set())
        for page in PROFILES[first.business.kind].pages
        for slot in page.sections
    }

    for other in others:
        for page, other_page in zip(first.pages, other.pages, strict=True):
            for section, other_section in zip(page.sections, other_page.sections, strict=True):
                can_change = len(slots[page.slug, section.type]) > 1
                assert (section.layout != other_section.layout) == can_change


@pytest.mark.unit
@pytest.mark.parametrize("name", CASES)
def test_half_the_site_and_a_third_of_its_home_page_change(name: str) -> None:
    first, *others = _sites(name)

    for other in others:
        changed, sections = _changed(first, other)
        home_changed, home_sections = _changed(first, other, home_only=True)
        assert changed * 2 >= sections
        assert home_changed * 3 >= home_sections


@pytest.mark.unit
@pytest.mark.parametrize("name", CASES)
def test_variations_two_and_three_differ_on_the_home_page(name: str) -> None:
    sites = _sites(name)

    if sites[0].business.kind in TWO_THEMES:
        assert len(sites) == 2
    else:
        changed, _ = _changed(sites[1], sites[2], home_only=True)
        assert changed >= 1


@pytest.mark.unit
@pytest.mark.parametrize("name", CASES)
def test_fewer_than_three_variations_says_what_ran_short(name: str) -> None:
    result = _result(name)
    short = result.variations[0].site.business.kind in TWO_THEMES

    assert [variation.number for variation in result.variations] == ([1, 2] if short else [1, 2, 3])
    assert result.short_of == ("themes" if short else None)


@pytest.mark.unit
@pytest.mark.parametrize("name", CASES)
def test_repeated_lists_exactly_the_layouts_an_earlier_variation_has(name: str) -> None:
    variations = _result(name).variations
    layouts = [_layouts(variation.site) for variation in variations]

    for index, variation in enumerate(variations):
        expected = []
        for key, layout in layouts[index].items():
            same = [number + 1 for number in range(index) if layouts[number][key] == layout]
            if same:
                expected.append(RepeatedLayout(*key, layout, same[0]))
        assert list(variation.repeated) == expected


@pytest.mark.unit
@pytest.mark.parametrize("name", CASES)
def test_the_same_intake_gives_the_same_bytes_and_the_facts_are_not_changed(name: str) -> None:
    facts = intake_facts(_case(name))
    before = copy.deepcopy(facts)

    again = design_variations(facts)

    assert [variation.site.model_dump_json() for variation in again.variations] == [
        site.model_dump_json() for site in _sites(name)
    ]
    assert again == _result(name)
    assert facts == before


@pytest.mark.unit
@pytest.mark.parametrize("name", CASES)
def test_no_variation_is_nearer_to_publishing_than_the_skeleton(name: str) -> None:
    intake = _case(name)
    expected = publish_problems(site_skeleton(intake_facts(intake)), intake)

    assert expected
    for site in _sites(name):
        assert publish_problems(site, intake) == expected


@pytest.mark.unit
@pytest.mark.parametrize("name", CASES)
def test_every_variation_has_the_skeletons_word_slots(name: str) -> None:
    facts = intake_facts(_case(name))
    expected = word_slots(site_skeleton(facts), facts)

    for site in _sites(name):
        assert word_slots(site, facts) == expected


@pytest.mark.unit
def test_one_set_of_words_fits_every_variation() -> None:
    facts = intake_facts(_case("copperlark-plumbing"))
    answer = json.loads((EVALUATION / "answers" / "copperlark-plumbing.json").read_text())
    words = [SlotWords(word["path"], word["text"]) for word in answer["words"]]

    written = [apply_words(site, facts, words) for site in _sites("copperlark-plumbing")]

    sites = [site for site in written if not isinstance(site, WordsRefused)]
    assert len(sites) == 3
    assert len({_all_but_the_look(site) for site in sites}) == 1
    assert "Plumbing repairs around Tinwhistle Hollow" in sites[2].model_dump_json()


# Profiles with too few choices


def _with_lists(
    monkeypatch: pytest.MonkeyPatch, themes: tuple[ThemeId, ...], palettes: tuple[PaletteId, ...]
) -> DesignVariations:
    """The variations of a trade whose profile has these themes and palettes."""
    trade = dataclasses.replace(PROFILES["trade"], themes=themes, palettes=palettes)
    profiles = {**PROFILES, "trade": trade}
    monkeypatch.setattr(outline_module, "PROFILES", profiles)
    monkeypatch.setattr(variations_module, "PROFILES", profiles)
    return design_variations(intake_facts(_kind_intake("trade", "both")))


@pytest.mark.unit
@pytest.mark.parametrize(
    ("themes", "palettes", "looks", "short_of"),
    [
        pytest.param(("bold",), ("signal", "mint"), [("bold", "signal")], "themes", id="one-theme"),
        pytest.param(
            ("bold", "clean", "warm"),
            ("signal",),
            [("bold", "signal")],
            "palettes",
            id="one-palette",
        ),
        pytest.param(
            ("bold", "clean", "warm"),
            ("signal", "honey"),
            [("bold", "signal"), ("clean", "honey")],
            "palettes",
            id="two-palettes",
        ),
        # Neither candy nor clinic is made for warm.
        pytest.param(
            ("bold", "warm", "clean"),
            ("signal", "candy", "clinic"),
            [("bold", "signal"), ("clean", "candy")],
            "pairs",
            id="two-pairs-fit",
        ),
        pytest.param(
            ("bold", "warm", "rich"),
            ("signal", "candy", "clinic"),
            [("bold", "signal")],
            "pairs",
            id="no-other-pair-fits",
        ),
        pytest.param(
            ("bold", "warm", "clean", "soft"),
            ("signal", "candy", "clinic"),
            [("bold", "signal"), ("clean", "candy"), ("soft", "clinic")],
            None,
            id="a-theme-nothing-fits-is-passed-over",
        ),
    ],
)
def test_short_lists_give_fewer_variations_never_an_unlisted_choice(
    monkeypatch: pytest.MonkeyPatch,
    themes: tuple[ThemeId, ...],
    palettes: tuple[PaletteId, ...],
    looks: list[tuple[ThemeId, PaletteId]],
    short_of: str | None,
) -> None:
    result = _with_lists(monkeypatch, themes, palettes)

    assert _looks(result) == looks
    assert result.short_of == short_of


# The same in every process


_PRINT_SITES = """
import pathlib, sys
from taban_domain import Intake, design_variations, intake_facts
for path in sys.argv[1:]:
    intake = Intake.model_validate_json(pathlib.Path(path).read_text())
    for variation in design_variations(intake_facts(intake)).variations:
        print(variation.site.model_dump_json())
"""


@pytest.mark.integration
@pytest.mark.parametrize("seed", ["1", "2"])
def test_another_process_gives_the_same_bytes(seed: str) -> None:
    env = {
        "PATH": os.environ["PATH"],
        "PYTHONHASHSEED": seed,
        "PYTHONIOENCODING": "utf-8",
    }

    result = subprocess.run(  # noqa: S603  # our own code, with fixed arguments
        [sys.executable, "-c", _PRINT_SITES, *map(str, EVALUATION_SET.values())],
        capture_output=True,
        check=True,
        env=env,
    )

    expected = [site.model_dump_json() for name in EVALUATION_SET for site in _sites(name)]
    assert result.stdout.decode().splitlines() == expected
    assert len(expected) == 29
