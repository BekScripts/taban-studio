"""Upgrading old site files to the current format.

Each migration takes a file at version N and returns it at version N + 1.
`migrate` chains them until the file is current. ADR 0014 records why
version 2 was needed and how a version 1 file is upgraded.
"""

from collections.abc import Callable, Mapping

from solise_domain.site_file.errors import SiteFileError, SiteFileIssue

CURRENT_SCHEMA_VERSION = 2
"""The version this code reads and writes."""

OLDEST_SCHEMA_VERSION = 1
"""The oldest version that can still be migrated."""

Migration = Callable[[dict[str, object]], dict[str, object]]
"""Turns a file at version N into the same file at version N + 1. Must not
mutate its input."""

SERVICE_AREAS_NOTE = "Owner to confirm the places the business serves"
"""The placeholder a version 1 file gets when it named neither an address nor
any service areas: version 2 needs one or the other, and the migration never
guesses which."""


def _to_version_2(data: dict[str, object]) -> dict[str, object]:
    """Add `kind` and `serves` to a version 1 file's business.

    `kind` becomes `other`: it is never guessed from the free-text `trade`.
    `serves` is read from what the file already shows, so the site renders as
    it did: an address and service areas mean `both`, an address alone
    `at_location`, service areas alone `on_site`. A file with neither becomes
    `on_site` with one placeholder service area, so it still opens but cannot
    be published until someone states where the business works.
    """
    business = dict(data.get("business") or {})  # type: ignore[call-overload]  # raw JSON: validated after migrating
    has_address = business.get("address") is not None
    areas = list(business.get("service_areas") or [])
    if has_address and areas:
        serves = "both"
    elif has_address:
        serves = "at_location"
    else:
        serves = "on_site"
        if not areas:
            areas = [{"placeholder": True, "note": SERVICE_AREAS_NOTE}]
    business.setdefault("kind", "other")
    business["serves"] = serves
    if serves != "at_location":
        business["service_areas"] = areas
    return {**data, "business": business, "schema_version": 2}


MIGRATIONS: Mapping[int, Migration] = {1: _to_version_2}
"""Migrations keyed by the version they upgrade from."""


def migrate(
    data: Mapping[str, object],
    *,
    migrations: Mapping[int, Migration] = MIGRATIONS,
    current: int = CURRENT_SCHEMA_VERSION,
) -> dict[str, object]:
    """Bring raw site file data up to the current schema version.

    Args:
        data: Already-parsed JSON for one site file. Not modified.
        migrations: The migration steps. Defaults to the real ones; tests pass
            their own.
        current: The version to migrate to.

    Returns:
        A copy of the data at version `current`, not yet validated.

    Raises:
        SiteFileError: If `schema_version` is missing, not a whole number,
            newer than `current`, older than the oldest supported version, or
            has no migration path.
    """
    version = _read_version(data, current)
    upgraded = dict(data)
    while version < current:
        step = migrations.get(version)
        if step is None:
            raise _version_error(f"No migration from schema_version {version} to {version + 1}.")
        upgraded = step(upgraded)
        version += 1
        if upgraded.get("schema_version") != version:
            raise _version_error(
                f"The migration from version {version - 1} did not set schema_version to {version}."
            )
    return upgraded


def _read_version(data: Mapping[str, object], current: int) -> int:
    if "schema_version" not in data:
        raise _version_error(
            f"schema_version is missing. Every site file starts with a schema_version; "
            f"the current one is {current}."
        )
    version = data["schema_version"]
    if not isinstance(version, int) or isinstance(version, bool):
        raise _version_error(f"schema_version must be a whole number, not {version!r}.")
    if version > current:
        raise _version_error(
            f"schema_version {version} is newer than this version of Solise Digitals "
            f"understands (up to {current}). Update Solise Digitals before opening this file."
        )
    if version < OLDEST_SCHEMA_VERSION:
        raise _version_error(
            f"schema_version {version} is not a known version. Versions start at "
            f"{OLDEST_SCHEMA_VERSION}."
        )
    return version


def _version_error(message: str) -> SiteFileError:
    return SiteFileError([SiteFileIssue("schema_version", message)])
