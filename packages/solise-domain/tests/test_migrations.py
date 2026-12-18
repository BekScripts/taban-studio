import copy
import json
from pathlib import Path
from typing import Any

import pytest

from solise_domain import (
    CURRENT_SCHEMA_VERSION,
    PlaceholderLocation,
    SiteFileError,
    find_placeholders,
    parse_site_file,
)
from solise_domain.site_file.migrations import SERVICE_AREAS_NOTE, migrate

pytestmark = pytest.mark.unit


def test_current_version_is_two() -> None:
    assert CURRENT_SCHEMA_VERSION == 2


def test_leaves_a_current_file_unchanged(site_data: dict[str, Any]) -> None:
    migrated = migrate(site_data)

    assert migrated == site_data
    assert migrated is not site_data


def test_rejects_a_missing_schema_version(site_data: dict[str, Any]) -> None:
    del site_data["schema_version"]

    with pytest.raises(SiteFileError, match="schema_version: schema_version is missing"):
        parse_site_file(site_data)


@pytest.mark.parametrize("version", ["1", 1.0, True, None])
def test_rejects_a_schema_version_that_is_not_a_whole_number(
    site_data: dict[str, Any], version: object
) -> None:
    site_data["schema_version"] = version

    with pytest.raises(SiteFileError, match="schema_version must be a whole number"):
        parse_site_file(site_data)


def test_rejects_a_schema_version_newer_than_this_code(site_data: dict[str, Any]) -> None:
    site_data["schema_version"] = 3

    with pytest.raises(SiteFileError, match="schema_version 3 is newer than"):
        parse_site_file(site_data)


@pytest.mark.parametrize("version", [0, -1])
def test_rejects_a_schema_version_older_than_the_first(
    site_data: dict[str, Any], version: int
) -> None:
    site_data["schema_version"] = version

    with pytest.raises(SiteFileError, match=f"schema_version {version} is not a known version"):
        parse_site_file(site_data)


def _rename_tagline(data: dict[str, object]) -> dict[str, object]:
    business = dict(data["business"])  # type: ignore[call-overload]  # test data is a dict
    business["slogan"] = business.pop("tagline")
    return {**data, "business": business, "schema_version": 2}


def test_chains_migrations_up_to_the_current_version(site_data: dict[str, Any]) -> None:
    site_data["schema_version"] = 1
    migrated = migrate(site_data, migrations={1: _rename_tagline}, current=2)

    assert migrated["schema_version"] == 2
    assert migrated["business"]["slogan"] == site_data["business"]["tagline"]  # type: ignore[index]
    assert "slogan" not in site_data["business"]


def test_rejects_a_gap_in_the_migration_chain(site_data: dict[str, Any]) -> None:
    site_data["schema_version"] = 1
    with pytest.raises(SiteFileError, match="No migration from schema_version 1 to 2"):
        migrate(site_data, migrations={}, current=2)


def test_rejects_a_migration_that_does_not_set_the_new_version(
    site_data: dict[str, Any],
) -> None:
    site_data["schema_version"] = 1
    with pytest.raises(SiteFileError, match="did not set schema_version to 2"):
        migrate(site_data, migrations={1: dict}, current=2)


# Version 1 to version 2 (ADR 0014).

V1 = Path(__file__).parent / "data" / "v1"
V1_FILES = sorted(V1.glob("*.json"))


def _v1(name: str) -> dict[str, Any]:
    data: dict[str, Any] = json.loads((V1 / name).read_text(encoding="utf-8"))
    return data


def test_the_version_1_copies_are_the_samples_and_fixtures() -> None:
    assert [path.stem for path in V1_FILES] == [
        "fixture-clovermint-lawn-co",
        "fixture-copperlark-plumbing",
        "fixture-fern-and-fade-studio",
        "sample-full",
        "sample-minimal",
    ]
    assert all(_v1(path.name)["schema_version"] == 1 for path in V1_FILES)


@pytest.mark.parametrize("path", V1_FILES, ids=lambda path: path.stem)
def test_every_version_1_sample_and_fixture_migrates_and_validates(path: Path) -> None:
    data = _v1(path.name)
    before = copy.deepcopy(data)

    site = parse_site_file(data)

    assert site.schema_version == CURRENT_SCHEMA_VERSION
    assert site.business.kind == "other"
    assert data == before


def test_a_version_2_file_passes_through_unchanged(site_data: dict[str, Any]) -> None:
    migrated = migrate(site_data)

    assert migrated == site_data
    assert migrated is not site_data


@pytest.mark.parametrize(
    ("address", "areas", "serves"),
    [
        (True, ["Fictional Falls"], "both"),
        (True, [], "at_location"),
        (False, ["Fictional Falls"], "on_site"),
    ],
)
def test_serves_is_read_from_what_the_file_already_shows(
    address: bool, areas: list[str], serves: str
) -> None:
    data = _v1("sample-minimal.json")
    data["business"]["service_areas"] = areas
    if address:
        data["business"]["address"] = {
            "street": "1 Example Lane",
            "city": "Fictional Falls",
            "region": "Example State",
            "postal_code": "00000",
        }

    migrated = migrate(data)

    assert migrated["schema_version"] == 2
    assert migrated["business"]["serves"] == serves  # type: ignore[index]
    assert migrated["business"]["kind"] == "other"  # type: ignore[index]
    assert migrated["business"]["service_areas"] == areas  # type: ignore[index]
    parse_site_file(migrated)


def test_kind_is_never_guessed_from_the_trade() -> None:
    data = _v1("fixture-fern-and-fade-studio.json")
    assert data["business"]["trade"] == "hair salon"

    assert migrate(data)["business"]["kind"] == "other"  # type: ignore[index]


def test_a_file_with_neither_an_address_nor_areas_gets_a_placeholder_area() -> None:
    data = _v1("sample-minimal.json")
    assert "address" not in data["business"]
    assert not data["business"].get("service_areas")

    site = parse_site_file(data)

    assert site.business.serves == "on_site"
    assert find_placeholders(site) == [
        PlaceholderLocation("business.service_areas[0]", SERVICE_AREAS_NOTE)
    ]


def test_the_migration_never_changes_its_input() -> None:
    data = _v1("sample-full.json")
    before = copy.deepcopy(data)

    migrate(data)

    assert data == before
