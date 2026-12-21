"""Alembic's entry point: runs the migrations on the connection it is given.

Migrations never read a URL or a password from a file. `taban_data_access.migrate`
opens a connection as the owner role and hands it over in
`config.attributes["connection"]`, with the app role's name in
`config.attributes["app_role"]`.
"""

from alembic import context
from sqlalchemy import text

from taban_data_access.migrate import include_name
from taban_data_access.schema import SCHEMA, metadata

if context.is_offline_mode():
    raise RuntimeError("Taban Studio's migrations run online only, on a live connection.")

connection = context.config.attributes["connection"]
# Alembic keeps its version table in the schema, so the schema must exist
# before the first migration runs. Migration 0001 sets its privileges.
connection.execute(text(f"CREATE SCHEMA IF NOT EXISTS {SCHEMA}"))
# The same options as COMPARE_OPTIONS in taban_data_access.migrate.
context.configure(
    connection=connection,
    target_metadata=metadata,
    version_table_schema=SCHEMA,
    include_schemas=True,
    include_name=include_name,
    compare_type=True,
    compare_server_default=True,
)

with context.begin_transaction():
    context.run_migrations()
