"""The profiles: every kind of business has one, and each agrees with the schema.

A profile is plain data, so these checks are what stop a slip in one: a
layout the section library doesn't build, a theme that isn't in the catalogue,
an action with nowhere to lead.
"""

import re
from typing import get_args

import pytest
from pydantic import BaseModel

from taban_domain import (
    ACTION_NEEDS,
    ACTION_SECTIONS,
    IMAGE_LED,
    PALETTES,
    PROFILES,
    SECTION_LAYOUTS,
    SECTION_NEEDS,
    THEMES,
    BusinessKind,
    Intake,
    Needs,
    OutlineFact,
    Profile,
    SectionType,
)

pytestmark = pytest.mark.unit

KINDS: list[BusinessKind] = list(get_args(BusinessKind))
PAGE_SLUG = r"^([a-z0-9]+(-[a-z0-9]+)*)?$"
NOTE_LIMIT = 120


def _profile(kind: BusinessKind) -> Profile:
    return PROFILES[kind]


def test_every_kind_has_a_profile_keyed_by_its_own_kind() -> None:
    assert list(PROFILES) == KINDS
    assert all(profile.kind == kind for kind, profile in PROFILES.items())


def test_the_section_types_are_the_schemas() -> None:
    assert set(get_args(SectionType)) == set(SECTION_LAYOUTS)
    assert set(SECTION_NEEDS) == set(SECTION_LAYOUTS)


def test_the_honesty_rules_are_fixed_in_section_needs() -> None:
    where_or_when: tuple[OutlineFact, ...] = ("service_areas", "hours")

    assert SECTION_NEEDS["reviews"] == Needs(all_of=("reviews",))
    assert SECTION_NEEDS["location"] == Needs(all_of=("address",))
    assert SECTION_NEEDS["booking"] == Needs(all_of=("booking_url",))
    assert SECTION_NEEDS["team"] == Needs(all_of=("team",))
    assert SECTION_NEEDS["price_list"] == Needs(all_of=("prices",))
    assert SECTION_NEEDS["quote_form"] == Needs(all_of=("lead_email",))
    assert SECTION_NEEDS["gallery"] == Needs(all_of=("photos",))
    assert SECTION_NEEDS["video"] == Needs(all_of=("video",))
    assert SECTION_NEEDS["before_after"] == Needs(all_of=("before_after",))
    assert SECTION_NEEDS["highlights"] == Needs(all_of=("services",), one_of=where_or_when)
    assert SECTION_NEEDS["faq"] == Needs(all_of=("services",), one_of=where_or_when)
    assert SECTION_NEEDS["service_area_hours"] == Needs(one_of=where_or_when)
    assert {kind for kind, needs in SECTION_NEEDS.items() if needs == Needs()} == {
        "hero",
        "about",
        "cta_band",
    }


def test_each_action_needs_its_own_fact_and_section() -> None:
    assert dict(ACTION_NEEDS) == {
        "call": "phone",
        "quote": "lead_email",
        "booking": "booking_url",
        "order": "order_url",
    }
    assert dict(ACTION_SECTIONS) == {"quote": "quote_form", "booking": "booking"}


def test_the_image_led_layouts_exist_in_the_schema() -> None:
    assert {kind: set(layouts) for kind, layouts in IMAGE_LED.items()} == {
        "hero": {"cover", "split"},
        "about": {"split", "overlap"},
    }
    for kind, layouts in IMAGE_LED.items():
        assert layouts <= set(SECTION_LAYOUTS[kind])


@pytest.mark.parametrize("kind", KINDS)
def test_every_layout_named_is_one_the_section_allows(kind: BusinessKind) -> None:
    for page in _profile(kind).pages:
        for slot in page.sections:
            assert slot.layouts, (page.slug, slot.type)
            assert len(set(slot.layouts)) == len(slot.layouts), (page.slug, slot.type)
            assert set(slot.layouts) <= set(SECTION_LAYOUTS[slot.type]), (page.slug, slot.type)


@pytest.mark.parametrize("kind", KINDS)
def test_every_slot_has_a_layout_that_needs_no_photo(kind: BusinessKind) -> None:
    for page in _profile(kind).pages:
        for slot in page.sections:
            image_led = IMAGE_LED.get(slot.type, frozenset())
            assert any(layout not in image_led for layout in slot.layouts), (page.slug, slot)


@pytest.mark.parametrize("kind", KINDS)
def test_every_theme_and_palette_is_in_the_catalogues(kind: BusinessKind) -> None:
    profile = _profile(kind)

    assert profile.themes
    assert profile.palettes
    assert len(set(profile.themes)) == len(profile.themes)
    assert len(set(profile.palettes)) == len(profile.palettes)
    assert set(profile.themes) <= set(THEMES)
    assert set(profile.palettes) <= set(PALETTES)


@pytest.mark.parametrize("kind", KINDS)
def test_every_palette_is_made_for_one_of_the_profiles_themes(kind: BusinessKind) -> None:
    profile = _profile(kind)

    for palette in profile.palettes:
        assert set(PALETTES[palette].themes) & set(profile.themes), palette


@pytest.mark.parametrize("kind", KINDS)
def test_the_home_page_comes_first_and_every_slug_is_valid_and_unique(
    kind: BusinessKind,
) -> None:
    slugs = [page.slug for page in _profile(kind).pages]

    assert slugs[0] == ""
    assert len(set(slugs)) == len(slugs)
    for slug in slugs:
        assert re.fullmatch(PAGE_SLUG, slug), slug


@pytest.mark.parametrize("kind", KINDS)
def test_the_home_page_always_has_a_section(kind: BusinessKind) -> None:
    home = _profile(kind).pages[0]

    always = [slot for slot in home.sections if SECTION_NEEDS[slot.type] == slot.needs == Needs()]

    assert [slot.type for slot in always][:1] == ["hero"]


@pytest.mark.parametrize("kind", KINDS)
def test_every_page_has_content_and_no_section_type_twice(kind: BusinessKind) -> None:
    for page in _profile(kind).pages:
        types = [slot.type for slot in page.sections]

        assert types, page.slug
        assert len(set(types)) == len(types), page.slug
        assert set(types) - {"hero", "cta_band"}, page.slug


@pytest.mark.parametrize("kind", KINDS)
def test_the_actions_are_unique_and_end_in_a_call_when_nothing_else_is_known(
    kind: BusinessKind,
) -> None:
    actions = _profile(kind).actions

    assert len(set(actions)) == len(actions)
    assert "call" in actions


@pytest.mark.parametrize("kind", KINDS)
def test_every_action_that_leads_to_a_section_has_that_section(kind: BusinessKind) -> None:
    profile = _profile(kind)
    types = {slot.type for page in profile.pages for slot in page.sections}

    for action in profile.actions:
        section = ACTION_SECTIONS.get(action)
        assert section is None or section in types, action


def _names_an_intake_field(path: str) -> bool:
    model: type[BaseModel] = Intake
    for part in path.split("."):
        if part == "*":
            continue
        field = model.model_fields.get(part)
        if field is None:
            return False
        annotation = field.annotation
        inner = get_args(annotation)
        candidates = [annotation, *inner]
        nested = [
            item for item in candidates if isinstance(item, type) and issubclass(item, BaseModel)
        ]
        if nested:
            model = nested[0]
    return True


@pytest.mark.parametrize("kind", KINDS)
def test_every_fact_to_ask_for_names_an_intake_field(kind: BusinessKind) -> None:
    ask_for = _profile(kind).ask_for

    assert ask_for
    assert len(set(ask_for)) == len(ask_for)
    for path in ask_for:
        assert _names_an_intake_field(path), path


def test_a_wrong_path_does_not_name_an_intake_field() -> None:
    assert not _names_an_intake_field("contact.fax")
    assert not _names_an_intake_field("reviews")


@pytest.mark.parametrize("kind", KINDS)
def test_the_tone_and_page_purposes_are_short_notes(kind: BusinessKind) -> None:
    profile = _profile(kind)
    notes = [*profile.tone, *(page.purpose for page in profile.pages)]

    assert profile.tone
    for note in notes:
        assert note.strip() == note, note
        assert 0 < len(note) <= NOTE_LIMIT, note
        assert note.endswith("."), note
