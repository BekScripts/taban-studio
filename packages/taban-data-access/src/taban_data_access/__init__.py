"""Persistence for Taban Studio: the PostgreSQL store, its migrations, and file storage.

This module is the package's public API. Consumers import from the package root
only::

    from taban_data_access import PostgresStore, create_database_engine

Everything re-exported here is a supported contract. Anything not listed in
`__all__` is internal and may change without a version bump.
"""

from taban_data_access.files import FileBuildLock, LocalBuildOutputs, LocalMediaFiles
from taban_data_access.migrate import (
    app_role_problems,
    head_revision,
    schema_is_current,
    upgrade_to_head,
    valid_role_name,
    write_revision,
)
from taban_data_access.postgres import (
    DatabaseConfig,
    PostgresStore,
    PostgresTeamDirectory,
    create_database_engine,
)
from taban_data_access.schema import APP_PRIVILEGES, APPEND_ONLY, SCHEMA, metadata

__all__ = [
    "APPEND_ONLY",
    "APP_PRIVILEGES",
    "SCHEMA",
    "DatabaseConfig",
    "FileBuildLock",
    "LocalBuildOutputs",
    "LocalMediaFiles",
    "PostgresStore",
    "PostgresTeamDirectory",
    "app_role_problems",
    "create_database_engine",
    "head_revision",
    "metadata",
    "schema_is_current",
    "upgrade_to_head",
    "valid_role_name",
    "write_revision",
]

__version__ = "0.1.0"
