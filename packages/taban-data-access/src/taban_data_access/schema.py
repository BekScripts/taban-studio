"""The tables, declared once with SQLAlchemy Core.

These declarations are what the migrations must produce: a test migrates an
empty database and compares it with this metadata. Everything lives in the
`taban` schema, never `public`, so Supabase's Data API cannot reach it.

Constraint names follow `NAMING`, so a migration and a test can name each one.
Rules that autogenerate cannot see (CHECK constraints, triggers, grants) are
written into the migrations by hand and checked by name in the tests.
"""

from typing import Final

from sqlalchemy import (
    BigInteger,
    CheckConstraint,
    Column,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    MetaData,
    Table,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID

SCHEMA: Final = "taban"
"""The schema every table lives in."""

NAMING: Final = {
    "pk": "pk_%(table_name)s",
    "fk": "fk_%(table_name)s_%(column_0_N_name)s",
    "uq": "uq_%(table_name)s_%(column_0_N_name)s",
    "ck": "ck_%(table_name)s_%(constraint_name)s",
    "ix": "ix_%(table_name)s_%(column_0_N_name)s",
}

metadata = MetaData(schema=SCHEMA, naming_convention=NAMING)


def _id() -> Column[object]:
    return Column(
        "id", UUID(as_uuid=True), primary_key=True, server_default=text("gen_random_uuid()")
    )


def _time(name: str) -> Column[object]:
    return Column(name, DateTime(timezone=True), nullable=False, server_default=func.now())


def _length(column: str, low: int, high: int, *, name: str | None = None) -> CheckConstraint:
    return CheckConstraint(
        f"char_length({column}) BETWEEN {low} AND {high}", name=name or f"{column}_length"
    )


team_members = Table(
    "team_members",
    metadata,
    Column("user_id", UUID(as_uuid=True), primary_key=True),
    Column("email", Text, nullable=False),
    Column("role", Text, nullable=False),
    _time("added_at"),
    Column("removed_at", DateTime(timezone=True)),
    CheckConstraint("email = lower(email) AND char_length(email) BETWEEN 3 AND 254", name="email"),
    CheckConstraint("role IN ('admin', 'member')", name="role"),
    CheckConstraint("removed_at IS NULL OR removed_at >= added_at", name="removed_after_added"),
)

clients = Table(
    "clients",
    metadata,
    _id(),
    Column("name", Text, nullable=False),
    Column("business_kind", Text, nullable=False),
    Column("contact_name", Text),
    Column("email", Text),
    Column("phone", Text),
    Column("notes", Text),
    Column("status", Text, nullable=False, server_default=text("'lead'")),
    Column("current_intake_version_id", UUID(as_uuid=True)),
    _time("created_at"),
    _time("updated_at"),
    _length("name", 1, 200),
    _length("contact_name", 1, 200),
    _length("email", 3, 254),
    _length("phone", 8, 16),
    _length("notes", 0, 10_000),
    CheckConstraint("status IN ('lead', 'active', 'archived')", name="status"),
    # The current intake belongs to this client. MATCH SIMPLE skips the check
    # while current_intake_version_id is NULL, which is what a new client needs.
    # use_alter: the two tables point at each other.
    ForeignKeyConstraint(
        ["id", "current_intake_version_id"],
        ["intake_versions.client_id", "intake_versions.id"],
        use_alter=True,
    ),
)
Index("ix_clients_status_created_at", clients.c.status, clients.c.created_at.desc())

sites = Table(
    "sites",
    metadata,
    _id(),
    Column("client_id", ForeignKey("clients.id"), nullable=False, index=True),
    Column("name", Text, nullable=False),
    Column("current_version_id", UUID(as_uuid=True)),
    _time("created_at"),
    _time("updated_at"),
    _length("name", 1, 200),
    UniqueConstraint("id", "client_id"),
    # The current version belongs to this site. MATCH SIMPLE skips the check
    # while current_version_id is NULL, which is what a new site needs.
    # use_alter: the two tables point at each other.
    ForeignKeyConstraint(
        ["id", "current_version_id"],
        ["site_versions.site_id", "site_versions.id"],
        use_alter=True,
    ),
)

site_versions = Table(
    "site_versions",
    metadata,
    _id(),
    Column("site_id", ForeignKey("sites.id"), nullable=False),
    Column("number", Integer, nullable=False),
    Column("schema_version", Integer, nullable=False),
    Column("site_file", JSONB, nullable=False),
    Column("note", Text),
    Column("saved_by", ForeignKey("team_members.user_id"), nullable=False),
    _time("saved_at"),
    UniqueConstraint("site_id", "number"),
    UniqueConstraint("site_id", "id"),
    CheckConstraint("number > 0", name="number_positive"),
    CheckConstraint("schema_version > 0", name="schema_version_positive"),
    CheckConstraint(
        "jsonb_typeof(site_file) = 'object' "
        "AND coalesce((site_file ->> 'schema_version') = schema_version::text, false)",
        name="site_file_matches_schema_version",
    ),
    _length("note", 0, 500),
)

intake_versions = Table(
    "intake_versions",
    metadata,
    _id(),
    Column("client_id", ForeignKey("clients.id"), nullable=False),
    Column("number", Integer, nullable=False),
    Column("format_version", Integer, nullable=False),
    Column("intake", JSONB, nullable=False),
    Column("saved_by", ForeignKey("team_members.user_id"), nullable=False),
    _time("saved_at"),
    UniqueConstraint("client_id", "number"),
    UniqueConstraint("client_id", "id"),
    CheckConstraint("number > 0", name="number_positive"),
    CheckConstraint("format_version > 0", name="format_version_positive"),
    CheckConstraint(
        "jsonb_typeof(intake) = 'object' "
        "AND coalesce((intake ->> 'format_version') = format_version::text, false)",
        name="intake_matches_format_version",
    ),
)

assets = Table(
    "assets",
    metadata,
    _id(),
    Column("client_id", ForeignKey("clients.id"), nullable=False, index=True),
    Column("site_id", UUID(as_uuid=True), index=True),
    Column("storage_key", Text, nullable=False),
    Column("kind", Text, nullable=False),
    Column("content_type", Text, nullable=False),
    Column("size_bytes", BigInteger, nullable=False),
    Column("width", Integer),
    Column("height", Integer),
    Column("created_by", ForeignKey("team_members.user_id"), nullable=False),
    _time("created_at"),
    UniqueConstraint("storage_key"),
    # client_id is NOT NULL, so this check runs whenever site_id is set.
    ForeignKeyConstraint(["site_id", "client_id"], ["sites.id", "sites.client_id"]),
    _length("storage_key", 1, 300),
    CheckConstraint("kind IN ('image', 'video')", name="kind"),
    CheckConstraint("content_type LIKE kind || '/%'", name="content_type_matches_kind"),
    CheckConstraint("size_bytes > 0", name="size_positive"),
    CheckConstraint(
        "(width IS NULL) = (height IS NULL) AND coalesce(width > 0 AND height > 0, true)",
        name="dimensions",
    ),
)

activity = Table(
    "activity",
    metadata,
    _id(),
    _time("occurred_at"),
    Column("actor_id", ForeignKey("team_members.user_id")),
    Column("kind", Text, nullable=False),
    Column("client_id", ForeignKey("clients.id")),
    Column("site_id", UUID(as_uuid=True)),
    Column("version_id", UUID(as_uuid=True)),
    Column("intake_version_id", UUID(as_uuid=True)),
    Column("member_id", ForeignKey("team_members.user_id")),
    ForeignKeyConstraint(["site_id", "client_id"], ["sites.id", "sites.client_id"]),
    ForeignKeyConstraint(["site_id", "version_id"], ["site_versions.site_id", "site_versions.id"]),
    ForeignKeyConstraint(
        ["client_id", "intake_version_id"], ["intake_versions.client_id", "intake_versions.id"]
    ),
    CheckConstraint(
        "num_nonnulls(client_id, site_id, version_id, intake_version_id, member_id) >= 1",
        name="subject",
    ),
    CheckConstraint("actor_id IS NOT NULL OR kind LIKE 'team.%'", name="actor"),
    # The composite keys above are MATCH SIMPLE: one NULL column skips the
    # whole check. These make sure a site always comes with its client, and a
    # version with its site, and an intake version with its client, so every
    # key is always checked.
    CheckConstraint("site_id IS NULL OR client_id IS NOT NULL", name="site_has_client"),
    CheckConstraint("version_id IS NULL OR site_id IS NOT NULL", name="version_has_site"),
    CheckConstraint("intake_version_id IS NULL OR client_id IS NOT NULL", name="intake_has_client"),
)
Index(
    "ix_activity_client_id_occurred_at",
    activity.c.client_id,
    activity.c.occurred_at.desc(),
    activity.c.id.desc(),
)

APPEND_ONLY: Final = ("site_versions", "intake_versions", "activity")
"""Tables whose rows are never changed or deleted: the app role may only read
and add to them, and triggers refuse anyone else."""

APP_PRIVILEGES: Final = {
    "team_members": frozenset({"SELECT", "INSERT", "UPDATE"}),
    "clients": frozenset({"SELECT", "INSERT", "UPDATE"}),
    "sites": frozenset({"SELECT", "INSERT", "UPDATE"}),
    "site_versions": frozenset({"SELECT", "INSERT"}),
    "intake_versions": frozenset({"SELECT", "INSERT"}),
    "assets": frozenset({"SELECT", "INSERT", "UPDATE"}),
    "activity": frozenset({"SELECT", "INSERT"}),
    "alembic_version": frozenset({"SELECT"}),
}
"""Exactly what the API's role may do on each table. No DELETE or TRUNCATE anywhere."""
