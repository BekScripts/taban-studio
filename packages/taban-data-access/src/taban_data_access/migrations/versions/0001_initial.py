"""The first tables: team members, clients, sites, site versions, assets, activity.

Revision: 0001
Follows: nothing

Runs as the owner role, which owns everything it creates. The API's role (the
app role) gets USAGE on the schema and only the table privileges it needs:
SELECT and INSERT on the append-only tables, SELECT, INSERT and UPDATE on the
others. Nobody but the owner may DELETE or TRUNCATE, and triggers refuse even
the owner on the append-only tables.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

from taban_data_access.migrate import app_role

revision: str = "0001"
down_revision: str | None = None
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SCHEMA = "taban"


def _id() -> sa.Column[object]:
    return sa.Column(
        "id", postgresql.UUID(as_uuid=True), server_default=sa.text("gen_random_uuid()")
    )


def _time(name: str) -> sa.Column[object]:
    return sa.Column(
        name, sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
    )


def upgrade() -> None:
    """Create the tables, their triggers and the app role's privileges."""
    op.create_table(
        "team_members",
        sa.Column("user_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("email", sa.Text(), nullable=False),
        sa.Column("role", sa.Text(), nullable=False),
        _time("added_at"),
        sa.Column("removed_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint(
            "email = lower(email) AND char_length(email) BETWEEN 3 AND 254",
            name=op.f("ck_team_members_email"),
        ),
        sa.CheckConstraint("role IN ('admin', 'member')", name=op.f("ck_team_members_role")),
        sa.CheckConstraint(
            "removed_at IS NULL OR removed_at >= added_at",
            name=op.f("ck_team_members_removed_after_added"),
        ),
        sa.PrimaryKeyConstraint("user_id", name=op.f("pk_team_members")),
        schema=SCHEMA,
    )
    op.create_table(
        "clients",
        _id(),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("business_kind", sa.Text(), nullable=False),
        sa.Column("contact_name", sa.Text(), nullable=True),
        sa.Column("email", sa.Text(), nullable=True),
        sa.Column("phone", sa.Text(), nullable=True),
        sa.Column("notes", sa.Text(), nullable=True),
        sa.Column("status", sa.Text(), server_default=sa.text("'lead'"), nullable=False),
        _time("created_at"),
        _time("updated_at"),
        sa.CheckConstraint(
            "char_length(name) BETWEEN 1 AND 200", name=op.f("ck_clients_name_length")
        ),
        sa.CheckConstraint(
            "char_length(contact_name) BETWEEN 1 AND 200",
            name=op.f("ck_clients_contact_name_length"),
        ),
        sa.CheckConstraint(
            "char_length(email) BETWEEN 3 AND 254", name=op.f("ck_clients_email_length")
        ),
        sa.CheckConstraint(
            "char_length(phone) BETWEEN 8 AND 16", name=op.f("ck_clients_phone_length")
        ),
        sa.CheckConstraint(
            "char_length(notes) BETWEEN 0 AND 10000", name=op.f("ck_clients_notes_length")
        ),
        sa.CheckConstraint(
            "status IN ('lead', 'active', 'archived')", name=op.f("ck_clients_status")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_clients")),
        schema=SCHEMA,
    )
    op.create_index(
        op.f("ix_clients_status_created_at"),
        "clients",
        ["status", sa.literal_column("created_at DESC")],
        schema=SCHEMA,
    )
    op.create_table(
        "sites",
        _id(),
        sa.Column("client_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("current_version_id", postgresql.UUID(as_uuid=True), nullable=True),
        _time("created_at"),
        _time("updated_at"),
        sa.CheckConstraint(
            "char_length(name) BETWEEN 1 AND 200", name=op.f("ck_sites_name_length")
        ),
        sa.ForeignKeyConstraint(
            ["client_id"], [f"{SCHEMA}.clients.id"], name=op.f("fk_sites_client_id")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_sites")),
        sa.UniqueConstraint("id", "client_id", name=op.f("uq_sites_id_client_id")),
        schema=SCHEMA,
    )
    op.create_index(op.f("ix_sites_client_id"), "sites", ["client_id"], schema=SCHEMA)
    op.create_table(
        "site_versions",
        _id(),
        sa.Column("site_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("number", sa.Integer(), nullable=False),
        sa.Column("schema_version", sa.Integer(), nullable=False),
        sa.Column("site_file", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("saved_by", postgresql.UUID(as_uuid=True), nullable=False),
        _time("saved_at"),
        sa.CheckConstraint("number > 0", name=op.f("ck_site_versions_number_positive")),
        sa.CheckConstraint(
            "schema_version > 0", name=op.f("ck_site_versions_schema_version_positive")
        ),
        sa.CheckConstraint(
            "jsonb_typeof(site_file) = 'object' "
            "AND coalesce((site_file ->> 'schema_version') = schema_version::text, false)",
            name=op.f("ck_site_versions_site_file_matches_schema_version"),
        ),
        sa.CheckConstraint(
            "char_length(note) BETWEEN 0 AND 500", name=op.f("ck_site_versions_note_length")
        ),
        sa.ForeignKeyConstraint(
            ["saved_by"], [f"{SCHEMA}.team_members.user_id"], name=op.f("fk_site_versions_saved_by")
        ),
        sa.ForeignKeyConstraint(
            ["site_id"], [f"{SCHEMA}.sites.id"], name=op.f("fk_site_versions_site_id")
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_site_versions")),
        sa.UniqueConstraint("site_id", "id", name=op.f("uq_site_versions_site_id_id")),
        sa.UniqueConstraint("site_id", "number", name=op.f("uq_site_versions_site_id_number")),
        schema=SCHEMA,
    )
    # A site's current version must be one of its own. MATCH SIMPLE skips the
    # check while current_version_id is NULL, which a new site needs.
    op.create_foreign_key(
        op.f("fk_sites_id_current_version_id"),
        "sites",
        "site_versions",
        ["id", "current_version_id"],
        ["site_id", "id"],
        source_schema=SCHEMA,
        referent_schema=SCHEMA,
    )
    op.create_table(
        "assets",
        _id(),
        sa.Column("client_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("site_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("storage_key", sa.Text(), nullable=False),
        sa.Column("kind", sa.Text(), nullable=False),
        sa.Column("content_type", sa.Text(), nullable=False),
        sa.Column("size_bytes", sa.BigInteger(), nullable=False),
        sa.Column("width", sa.Integer(), nullable=True),
        sa.Column("height", sa.Integer(), nullable=True),
        sa.Column("created_by", postgresql.UUID(as_uuid=True), nullable=False),
        _time("created_at"),
        sa.CheckConstraint(
            "char_length(storage_key) BETWEEN 1 AND 300", name=op.f("ck_assets_storage_key_length")
        ),
        sa.CheckConstraint("kind IN ('image', 'video')", name=op.f("ck_assets_kind")),
        sa.CheckConstraint(
            "content_type LIKE kind || '/%'", name=op.f("ck_assets_content_type_matches_kind")
        ),
        sa.CheckConstraint("size_bytes > 0", name=op.f("ck_assets_size_positive")),
        sa.CheckConstraint(
            "(width IS NULL) = (height IS NULL) AND coalesce(width > 0 AND height > 0, true)",
            name=op.f("ck_assets_dimensions"),
        ),
        sa.ForeignKeyConstraint(
            ["client_id"], [f"{SCHEMA}.clients.id"], name=op.f("fk_assets_client_id")
        ),
        sa.ForeignKeyConstraint(
            ["created_by"], [f"{SCHEMA}.team_members.user_id"], name=op.f("fk_assets_created_by")
        ),
        sa.ForeignKeyConstraint(
            ["site_id", "client_id"],
            [f"{SCHEMA}.sites.id", f"{SCHEMA}.sites.client_id"],
            name=op.f("fk_assets_site_id_client_id"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_assets")),
        sa.UniqueConstraint("storage_key", name=op.f("uq_assets_storage_key")),
        schema=SCHEMA,
    )
    op.create_index(op.f("ix_assets_client_id"), "assets", ["client_id"], schema=SCHEMA)
    op.create_index(op.f("ix_assets_site_id"), "assets", ["site_id"], schema=SCHEMA)
    op.create_table(
        "activity",
        _id(),
        _time("occurred_at"),
        sa.Column("actor_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("kind", sa.Text(), nullable=False),
        sa.Column("client_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("site_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("version_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("member_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.CheckConstraint(
            "num_nonnulls(client_id, site_id, version_id, member_id) >= 1",
            name=op.f("ck_activity_subject"),
        ),
        sa.CheckConstraint(
            "actor_id IS NOT NULL OR kind LIKE 'team.%'", name=op.f("ck_activity_actor")
        ),
        # The composite keys below are MATCH SIMPLE: one NULL column skips the
        # whole check. These keep both keys checked whenever a site or a
        # version is named.
        sa.CheckConstraint(
            "site_id IS NULL OR client_id IS NOT NULL", name=op.f("ck_activity_site_has_client")
        ),
        sa.CheckConstraint(
            "version_id IS NULL OR site_id IS NOT NULL", name=op.f("ck_activity_version_has_site")
        ),
        sa.ForeignKeyConstraint(
            ["actor_id"], [f"{SCHEMA}.team_members.user_id"], name=op.f("fk_activity_actor_id")
        ),
        sa.ForeignKeyConstraint(
            ["client_id"], [f"{SCHEMA}.clients.id"], name=op.f("fk_activity_client_id")
        ),
        sa.ForeignKeyConstraint(
            ["member_id"], [f"{SCHEMA}.team_members.user_id"], name=op.f("fk_activity_member_id")
        ),
        sa.ForeignKeyConstraint(
            ["site_id", "client_id"],
            [f"{SCHEMA}.sites.id", f"{SCHEMA}.sites.client_id"],
            name=op.f("fk_activity_site_id_client_id"),
        ),
        sa.ForeignKeyConstraint(
            ["site_id", "version_id"],
            [f"{SCHEMA}.site_versions.site_id", f"{SCHEMA}.site_versions.id"],
            name=op.f("fk_activity_site_id_version_id"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_activity")),
        schema=SCHEMA,
    )
    op.create_index(
        op.f("ix_activity_client_id_occurred_at"),
        "activity",
        [
            "client_id",
            sa.literal_column("occurred_at DESC"),
            sa.literal_column("id DESC"),
        ],
        schema=SCHEMA,
    )

    # Append-only tables: even the owner may not change or remove a row.
    op.execute(
        f"""
        CREATE FUNCTION {SCHEMA}.refuse_change() RETURNS trigger
        LANGUAGE plpgsql SET search_path = pg_catalog AS $$
        BEGIN
            RAISE EXCEPTION '{SCHEMA}.% is append-only', TG_TABLE_NAME
                USING ERRCODE = 'insufficient_privilege';
        END;
        $$
        """
    )
    op.execute(f"REVOKE ALL ON FUNCTION {SCHEMA}.refuse_change() FROM PUBLIC")
    for table in ("site_versions", "activity"):
        op.execute(
            f"CREATE TRIGGER {table}_append_only BEFORE UPDATE OR DELETE ON {SCHEMA}.{table} "
            f"FOR EACH ROW EXECUTE FUNCTION {SCHEMA}.refuse_change()"
        )
        op.execute(
            f"CREATE TRIGGER {table}_no_truncate BEFORE TRUNCATE ON {SCHEMA}.{table} "
            f"FOR EACH STATEMENT EXECUTE FUNCTION {SCHEMA}.refuse_change()"
        )

    # The app role: what the API connects as.
    role = app_role()
    op.execute(f"REVOKE ALL ON SCHEMA {SCHEMA} FROM PUBLIC")
    op.execute(f"GRANT USAGE ON SCHEMA {SCHEMA} TO {role}")
    op.execute(
        f"GRANT SELECT, INSERT, UPDATE ON {SCHEMA}.team_members, {SCHEMA}.clients, "
        f"{SCHEMA}.sites, {SCHEMA}.assets TO {role}"
    )
    op.execute(f"GRANT SELECT, INSERT ON {SCHEMA}.site_versions, {SCHEMA}.activity TO {role}")
    op.execute(f"GRANT SELECT ON {SCHEMA}.alembic_version TO {role}")


def downgrade() -> None:
    """Migrations run forward only."""
    raise NotImplementedError("migrations run forward only")
