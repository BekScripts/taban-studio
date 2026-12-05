from typing import Any

import pytest

from solise_domain import CURRENT_SCHEMA_VERSION, SiteFileError, parse_site_file
from solise_domain.site_file.migrations import migrate

pytestmark = pytest.mark.unit


def test_current_version_is_one() -> None:
    assert CURRENT_SCHEMA_VERSION == 1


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
    site_data["schema_version"] = 2

    with pytest.raises(SiteFileError, match="schema_version 2 is newer than"):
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
    migrated = migrate(site_data, migrations={1: _rename_tagline}, current=2)

    assert migrated["schema_version"] == 2
    assert migrated["business"]["slogan"] == site_data["business"]["tagline"]  # type: ignore[index]
    assert "slogan" not in site_data["business"]


def test_rejects_a_gap_in_the_migration_chain(site_data: dict[str, Any]) -> None:
    with pytest.raises(SiteFileError, match="No migration from schema_version 1 to 2"):
        migrate(site_data, migrations={}, current=2)


def test_rejects_a_migration_that_does_not_set_the_new_version(
    site_data: dict[str, Any],
) -> None:
    with pytest.raises(SiteFileError, match="did not set schema_version to 2"):
        migrate(site_data, migrations={1: dict}, current=2)
