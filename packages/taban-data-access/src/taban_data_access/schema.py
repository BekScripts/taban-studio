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
    Boolean,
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
    false,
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

_ADDRESS: Final = "coalesce(address LIKE 'https://_%' AND char_length(address) <= 2000, true)"
"""A preview's address, when there is one: the other CHECKs say when there must be."""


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

builds = Table(
    "builds",
    metadata,
    _id(),
    Column("site_id", UUID(as_uuid=True), nullable=False),
    Column("version_id", UUID(as_uuid=True), nullable=False),
    Column("mode", Text, nullable=False),
    Column("base_url", Text),
    Column("year", Integer, nullable=False),
    Column("requested_by", ForeignKey("team_members.user_id"), nullable=False),
    _time("requested_at"),
    Column("preview_link", Boolean, nullable=False, server_default=false()),
    ForeignKeyConstraint(["site_id", "version_id"], ["site_versions.site_id", "site_versions.id"]),
    # The activity log names a build with its version; this is what its key points at.
    UniqueConstraint("version_id", "id"),
    CheckConstraint("mode IN ('publish', 'preview')", name="mode"),
    CheckConstraint("NOT preview_link OR mode = 'preview'", name="preview_link_mode"),
    # A published site is only ever served over https. The full rule (exactly
    # an https:// origin) is taban_domain's base_url_problem, for new builds only.
    CheckConstraint(
        "mode = 'preview' OR coalesce(base_url LIKE 'https://%', false)", name="publish_base_url"
    ),
    _length("base_url", 1, 2000),
    CheckConstraint("year BETWEEN 2000 AND 9999", name="year"),
)
Index("ix_builds_site_id_requested_at", builds.c.site_id, builds.c.requested_at.desc())

build_results = Table(
    "build_results",
    metadata,
    Column("build_id", ForeignKey("builds.id"), primary_key=True),
    Column("outcome", Text, nullable=False),
    Column("failure", Text),
    Column("reasons", JSONB, nullable=False, server_default=text("'[]'::jsonb")),
    Column("log", Text, nullable=False, server_default=text("''")),
    Column("exit_code", Integer),
    Column("started_at", DateTime(timezone=True)),
    _time("finished_at"),
    Column("output_hash", Text),
    Column("file_count", Integer),
    Column("output_bytes", BigInteger),
    CheckConstraint("outcome IN ('succeeded', 'refused', 'failed')", name="outcome"),
    CheckConstraint("(outcome = 'failed') = (failure IS NOT NULL)", name="failure"),
    CheckConstraint("jsonb_typeof(reasons) = 'array'", name="reasons"),
    CheckConstraint("char_length(log) <= 65536", name="log_length"),
    CheckConstraint("(outcome = 'succeeded') = (output_hash IS NOT NULL)", name="output"),
    CheckConstraint("coalesce(output_hash ~ '^[0-9a-f]{64}$', true)", name="output_hash"),
    CheckConstraint(
        "(file_count IS NULL) = (output_hash IS NULL) "
        "AND (output_bytes IS NULL) = (output_hash IS NULL) "
        "AND coalesce(file_count > 0 AND output_bytes >= 0, true)",
        name="output_size",
    ),
)

hosting_sites = Table(
    "hosting_sites",
    metadata,
    _id(),
    Column("client_id", UUID(as_uuid=True), nullable=False),
    Column("site_id", UUID(as_uuid=True), nullable=False),
    Column("target", Text, nullable=False),
    Column("host_site_id", Text, nullable=False),
    Column("address", Text, nullable=False),
    _time("created_at"),
    # One hosting site per client on each host, and never one for two clients.
    UniqueConstraint("client_id", "target"),
    UniqueConstraint("target", "host_site_id"),
    ForeignKeyConstraint(["site_id", "client_id"], ["sites.id", "sites.client_id"]),
    CheckConstraint("target ~ '^[a-z][a-z0-9-]{0,31}$'", name="target"),
    _length("host_site_id", 1, 200),
    CheckConstraint("address LIKE 'https://%' AND char_length(address) <= 2000", name="address"),
)

publishes = Table(
    "publishes",
    metadata,
    _id(),
    Column("site_id", UUID(as_uuid=True), nullable=False),
    Column("version_id", UUID(as_uuid=True), nullable=False),
    Column("build_id", UUID(as_uuid=True), nullable=False),
    Column("target", Text, nullable=False),
    Column("restores_id", UUID(as_uuid=True)),
    Column("hosting_name", Text),
    Column("requested_by", ForeignKey("team_members.user_id"), nullable=False),
    _time("requested_at"),
    # What a rollback's and an activity entry's keys point at.
    UniqueConstraint("site_id", "id"),
    ForeignKeyConstraint(["site_id", "version_id"], ["site_versions.site_id", "site_versions.id"]),
    ForeignKeyConstraint(["version_id", "build_id"], ["builds.version_id", "builds.id"]),
    # A rollback goes back to a publish of the same site. MATCH SIMPLE skips
    # the check while restores_id is NULL, which is what a publish needs.
    ForeignKeyConstraint(["site_id", "restores_id"], ["publishes.site_id", "publishes.id"]),
    CheckConstraint("target ~ '^[a-z][a-z0-9-]{0,31}$'", name="target"),
    CheckConstraint(
        "restores_id IS NULL OR (restores_id <> id AND hosting_name IS NULL)", name="rollback"
    ),
    _length("hosting_name", 1, 63),
)
Index(
    "ix_publishes_site_id_requested_at",
    publishes.c.site_id,
    publishes.c.requested_at.desc(),
    publishes.c.id.desc(),
)

publish_results = Table(
    "publish_results",
    metadata,
    Column("publish_id", ForeignKey("publishes.id"), primary_key=True),
    Column("state", Text, nullable=False),
    Column("reason", Text),
    Column("deploy_id", Text),
    _time("recorded_at"),
    # What a settlement's key points at, so only an unknown one can be settled.
    UniqueConstraint("publish_id", "state"),
    CheckConstraint("state IN ('ready', 'failed', 'unknown')", name="state"),
    CheckConstraint("(state = 'ready') = (reason IS NULL)", name="reason"),
    CheckConstraint("state <> 'ready' OR deploy_id IS NOT NULL", name="ready_has_deploy"),
    _length("deploy_id", 1, 200),
)

publish_settlements = Table(
    "publish_settlements",
    metadata,
    Column("publish_id", UUID(as_uuid=True), primary_key=True),
    # Always 'unknown': it is here for the key below, which refuses a
    # settlement of a publish that ended any other way, or has not ended.
    Column("result_state", Text, nullable=False, server_default=text("'unknown'")),
    Column("outcome", Text, nullable=False),
    Column("settled_by", ForeignKey("team_members.user_id"), nullable=False),
    _time("settled_at"),
    ForeignKeyConstraint(
        ["publish_id", "result_state"], ["publish_results.publish_id", "publish_results.state"]
    ),
    CheckConstraint("result_state = 'unknown'", name="result_state"),
    CheckConstraint("outcome IN ('ready', 'failed', 'accepted')", name="outcome"),
)

previews = Table(
    "previews",
    metadata,
    _id(),
    Column("site_id", UUID(as_uuid=True), nullable=False),
    Column("version_id", UUID(as_uuid=True), nullable=False),
    Column("build_id", UUID(as_uuid=True), nullable=False, unique=True),
    Column("target", Text, nullable=False),
    Column("hosting_name", Text),
    Column("requested_by", ForeignKey("team_members.user_id"), nullable=False),
    _time("requested_at"),
    # What an activity entry's key points at.
    UniqueConstraint("site_id", "id"),
    ForeignKeyConstraint(["site_id", "version_id"], ["site_versions.site_id", "site_versions.id"]),
    ForeignKeyConstraint(["version_id", "build_id"], ["builds.version_id", "builds.id"]),
    CheckConstraint("target ~ '^[a-z][a-z0-9-]{0,31}$'", name="target"),
    _length("hosting_name", 1, 63),
)
Index(
    "ix_previews_site_id_requested_at",
    previews.c.site_id,
    previews.c.requested_at.desc(),
    previews.c.id.desc(),
)

preview_results = Table(
    "preview_results",
    metadata,
    Column("preview_id", ForeignKey("previews.id"), primary_key=True),
    Column("state", Text, nullable=False),
    Column("reason", Text),
    Column("deploy_id", Text),
    Column("address", Text),
    _time("recorded_at"),
    # What a settlement's key points at, so only an unknown one can be settled.
    UniqueConstraint("preview_id", "state"),
    CheckConstraint("state IN ('ready', 'failed', 'unknown')", name="state"),
    CheckConstraint("(state = 'ready') = (reason IS NULL)", name="reason"),
    CheckConstraint("state <> 'ready' OR deploy_id IS NOT NULL", name="ready_has_deploy"),
    # An address is kept only for a preview that is served there.
    CheckConstraint("(state = 'ready') = (address IS NOT NULL)", name="ready_has_address"),
    CheckConstraint(_ADDRESS, name="address"),
    _length("deploy_id", 1, 200),
)

preview_settlements = Table(
    "preview_settlements",
    metadata,
    Column("preview_id", UUID(as_uuid=True), primary_key=True),
    # Always 'unknown', for the key below: see publish_settlements.
    Column("result_state", Text, nullable=False, server_default=text("'unknown'")),
    Column("outcome", Text, nullable=False),
    Column("address", Text),
    Column("settled_by", ForeignKey("team_members.user_id"), nullable=False),
    _time("settled_at"),
    ForeignKeyConstraint(
        ["preview_id", "result_state"], ["preview_results.preview_id", "preview_results.state"]
    ),
    CheckConstraint("result_state = 'unknown'", name="result_state"),
    CheckConstraint("outcome IN ('ready', 'failed')", name="outcome"),
    CheckConstraint("(outcome = 'ready') = (address IS NOT NULL)", name="ready_has_address"),
    CheckConstraint(_ADDRESS, name="address"),
)

preview_removals = Table(
    "preview_removals",
    metadata,
    _id(),
    Column("preview_id", ForeignKey("previews.id"), nullable=False),
    Column("requested_by", ForeignKey("team_members.user_id"), nullable=False),
    _time("requested_at"),
)
Index(
    "ix_preview_removals_preview_id_requested_at",
    preview_removals.c.preview_id,
    preview_removals.c.requested_at.desc(),
)

preview_removal_results = Table(
    "preview_removal_results",
    metadata,
    Column("removal_id", ForeignKey("preview_removals.id"), primary_key=True),
    Column("state", Text, nullable=False),
    Column("reason", Text),
    _time("recorded_at"),
    CheckConstraint("state IN ('removed', 'failed', 'unknown')", name="state"),
    CheckConstraint("(state = 'removed') = (reason IS NULL)", name="reason"),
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
    Column("build_id", UUID(as_uuid=True)),
    Column("publish_id", UUID(as_uuid=True)),
    Column("preview_id", UUID(as_uuid=True)),
    ForeignKeyConstraint(["site_id", "client_id"], ["sites.id", "sites.client_id"]),
    ForeignKeyConstraint(["site_id", "version_id"], ["site_versions.site_id", "site_versions.id"]),
    ForeignKeyConstraint(
        ["client_id", "intake_version_id"], ["intake_versions.client_id", "intake_versions.id"]
    ),
    ForeignKeyConstraint(["version_id", "build_id"], ["builds.version_id", "builds.id"]),
    ForeignKeyConstraint(["site_id", "publish_id"], ["publishes.site_id", "publishes.id"]),
    ForeignKeyConstraint(["site_id", "preview_id"], ["previews.site_id", "previews.id"]),
    CheckConstraint(
        "num_nonnulls(client_id, site_id, version_id, intake_version_id, member_id, build_id, "
        "publish_id, preview_id) >= 1",
        name="subject",
    ),
    CheckConstraint("actor_id IS NOT NULL OR kind LIKE 'team.%'", name="actor"),
    # The composite keys above are MATCH SIMPLE: one NULL column skips the
    # whole check. These make sure a site always comes with its client, and a
    # version with its site, an intake version with its client, a build with
    # its version, and a publish or a preview with its site, so every key is
    # always checked.
    CheckConstraint("site_id IS NULL OR client_id IS NOT NULL", name="site_has_client"),
    CheckConstraint("version_id IS NULL OR site_id IS NOT NULL", name="version_has_site"),
    CheckConstraint("intake_version_id IS NULL OR client_id IS NOT NULL", name="intake_has_client"),
    CheckConstraint("build_id IS NULL OR version_id IS NOT NULL", name="build_has_version"),
    CheckConstraint("publish_id IS NULL OR site_id IS NOT NULL", name="publish_has_site"),
    CheckConstraint("preview_id IS NULL OR site_id IS NOT NULL", name="preview_has_site"),
)
Index(
    "ix_activity_client_id_occurred_at",
    activity.c.client_id,
    activity.c.occurred_at.desc(),
    activity.c.id.desc(),
)

APPEND_ONLY: Final = (
    "site_versions",
    "intake_versions",
    "activity",
    "builds",
    "build_results",
    "hosting_sites",
    "publishes",
    "publish_results",
    "publish_settlements",
    "previews",
    "preview_results",
    "preview_settlements",
    "preview_removals",
    "preview_removal_results",
)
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
    "builds": frozenset({"SELECT", "INSERT"}),
    "build_results": frozenset({"SELECT", "INSERT"}),
    "hosting_sites": frozenset({"SELECT", "INSERT"}),
    "publishes": frozenset({"SELECT", "INSERT"}),
    "publish_results": frozenset({"SELECT", "INSERT"}),
    "publish_settlements": frozenset({"SELECT", "INSERT"}),
    "previews": frozenset({"SELECT", "INSERT"}),
    "preview_results": frozenset({"SELECT", "INSERT"}),
    "preview_settlements": frozenset({"SELECT", "INSERT"}),
    "preview_removals": frozenset({"SELECT", "INSERT"}),
    "preview_removal_results": frozenset({"SELECT", "INSERT"}),
    "alembic_version": frozenset({"SELECT"}),
}
"""Exactly what the API's role may do on each table. No DELETE or TRUNCATE anywhere."""
