"""Upgrading old site files to the current format.

Each migration takes a file at version N and returns it at version N + 1.
`migrate` chains them until the file is current. Version 1 is the first
format, so there are no migrations yet; the step still runs on every parse so
that adding version 2 means adding one function, not new plumbing.
"""

from collections.abc import Callable, Mapping

from solise_domain.site_file.errors import SiteFileError, SiteFileIssue

CURRENT_SCHEMA_VERSION = 1
"""The version this code reads and writes."""

OLDEST_SCHEMA_VERSION = 1
"""The oldest version that can still be migrated."""

Migration = Callable[[dict[str, object]], dict[str, object]]
"""Turns a file at version N into the same file at version N + 1. Must not
mutate its input."""

MIGRATIONS: Mapping[int, Migration] = {}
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
