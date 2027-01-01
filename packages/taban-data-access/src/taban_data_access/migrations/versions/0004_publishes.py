"""Publishes: a built site version made live, how that ended, and how it was settled.

Revision: 0004
Follows: 0003

Adds `hosting_sites` (a client's site on a host), `publishes` (one row per
publish or rollback a team member asks for), `publish_results` (one row when
it ends) and `publish_settlements` (one row when an `unknown` ending is
settled). All four are append-only: the app role may only read and add to
them, and triggers refuse even the owner. An activity entry can name the
publish it records, through a composite key that keeps the publish its site's.

Nothing existing is rewritten: `activity` gains a column that is NULL in every
row there is, and its `subject` CHECK is widened to count it.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

from taban_data_access.migrate import app_role

revision: str = "0004"
down_revision: str | None = "0003"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SCHEMA = "taban"
TABLES = ("hosting_sites", "publishes", "publish_results", "publish_settlements")


def upgrade() -> None:
    """Add hosting sites, publishes, their endings, and the activity entry that names one."""
    op.create_table(
        "hosting_sites",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            server_default=sa.text("gen_random_uuid()"),
            nullable=False,
        ),
        sa.Column("client_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("site_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("target", sa.Text(), nullable=False),
        sa.Column("host_site_id", sa.Text(), nullable=False),
        sa.Column("address", sa.Text(), nullable=False),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "address LIKE 'https://%' AND char_length(address) <= 2000",
            name=op.f("ck_hosting_sites_address"),
        ),
        sa.CheckConstraint(
            "target ~ '^[a-z][a-z0-9-]{0,31}$'", name=op.f("ck_hosting_sites_target")
        ),
        sa.CheckConstraint(
            "char_length(host_site_id) BETWEEN 1 AND 200",
            name=op.f("ck_hosting_sites_host_site_id_length"),
        ),
        sa.ForeignKeyConstraint(
            ["site_id", "client_id"],
            [f"{SCHEMA}.sites.id", f"{SCHEMA}.sites.client_id"],
            name=op.f("fk_hosting_sites_site_id_client_id"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_hosting_sites")),
        sa.UniqueConstraint("client_id", "target", name=op.f("uq_hosting_sites_client_id_target")),
        sa.UniqueConstraint(
            "target", "host_site_id", name=op.f("uq_hosting_sites_target_host_site_id")
        ),
        schema=SCHEMA,
    )
    op.create_table(
        "publishes",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            server_default=sa.text("gen_random_uuid()"),
            nullable=False,
        ),
        sa.Column("site_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("version_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("build_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("target", sa.Text(), nullable=False),
        sa.Column("restores_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("hosting_name", sa.Text(), nullable=True),
        sa.Column("requested_by", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column(
            "requested_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("target ~ '^[a-z][a-z0-9-]{0,31}$'", name=op.f("ck_publishes_target")),
        sa.CheckConstraint(
            "char_length(hosting_name) BETWEEN 1 AND 63",
            name=op.f("ck_publishes_hosting_name_length"),
        ),
        sa.CheckConstraint(
            "restores_id IS NULL OR (restores_id <> id AND hosting_name IS NULL)",
            name=op.f("ck_publishes_rollback"),
        ),
        sa.ForeignKeyConstraint(
            ["requested_by"],
            [f"{SCHEMA}.team_members.user_id"],
            name=op.f("fk_publishes_requested_by"),
        ),
        sa.ForeignKeyConstraint(
            ["site_id", "restores_id"],
            [f"{SCHEMA}.publishes.site_id", f"{SCHEMA}.publishes.id"],
            name=op.f("fk_publishes_site_id_restores_id"),
        ),
        sa.ForeignKeyConstraint(
            ["site_id", "version_id"],
            [f"{SCHEMA}.site_versions.site_id", f"{SCHEMA}.site_versions.id"],
            name=op.f("fk_publishes_site_id_version_id"),
        ),
        sa.ForeignKeyConstraint(
            ["version_id", "build_id"],
            [f"{SCHEMA}.builds.version_id", f"{SCHEMA}.builds.id"],
            name=op.f("fk_publishes_version_id_build_id"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_publishes")),
        sa.UniqueConstraint("site_id", "id", name=op.f("uq_publishes_site_id_id")),
        schema=SCHEMA,
    )
    op.create_index(
        op.f("ix_publishes_site_id_requested_at"),
        "publishes",
        ["site_id", sa.literal_column("requested_at DESC"), sa.literal_column("id DESC")],
        schema=SCHEMA,
    )
    op.create_table(
        "publish_results",
        sa.Column("publish_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("state", sa.Text(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("deploy_id", sa.Text(), nullable=True),
        sa.Column(
            "recorded_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "(state = 'ready') = (reason IS NULL)", name=op.f("ck_publish_results_reason")
        ),
        sa.CheckConstraint(
            "state <> 'ready' OR deploy_id IS NOT NULL",
            name=op.f("ck_publish_results_ready_has_deploy"),
        ),
        sa.CheckConstraint(
            "state IN ('ready', 'failed', 'unknown')", name=op.f("ck_publish_results_state")
        ),
        sa.CheckConstraint(
            "char_length(deploy_id) BETWEEN 1 AND 200",
            name=op.f("ck_publish_results_deploy_id_length"),
        ),
        sa.ForeignKeyConstraint(
            ["publish_id"], [f"{SCHEMA}.publishes.id"], name=op.f("fk_publish_results_publish_id")
        ),
        sa.PrimaryKeyConstraint("publish_id", name=op.f("pk_publish_results")),
        sa.UniqueConstraint(
            "publish_id", "state", name=op.f("uq_publish_results_publish_id_state")
        ),
        schema=SCHEMA,
    )
    op.create_table(
        "publish_settlements",
        sa.Column("publish_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("result_state", sa.Text(), server_default=sa.text("'unknown'"), nullable=False),
        sa.Column("outcome", sa.Text(), nullable=False),
        sa.Column("settled_by", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column(
            "settled_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "outcome IN ('ready', 'failed', 'accepted')",
            name=op.f("ck_publish_settlements_outcome"),
        ),
        sa.CheckConstraint(
            "result_state = 'unknown'", name=op.f("ck_publish_settlements_result_state")
        ),
        sa.ForeignKeyConstraint(
            ["publish_id", "result_state"],
            [f"{SCHEMA}.publish_results.publish_id", f"{SCHEMA}.publish_results.state"],
            name=op.f("fk_publish_settlements_publish_id_result_state"),
        ),
        sa.ForeignKeyConstraint(
            ["settled_by"],
            [f"{SCHEMA}.team_members.user_id"],
            name=op.f("fk_publish_settlements_settled_by"),
        ),
        sa.PrimaryKeyConstraint("publish_id", name=op.f("pk_publish_settlements")),
        schema=SCHEMA,
    )
    op.add_column(
        "activity",
        sa.Column("publish_id", postgresql.UUID(as_uuid=True), nullable=True),
        schema=SCHEMA,
    )
    op.create_foreign_key(
        op.f("fk_activity_site_id_publish_id"),
        "activity",
        "publishes",
        ["site_id", "publish_id"],
        ["site_id", "id"],
        source_schema=SCHEMA,
        referent_schema=SCHEMA,
    )
    op.drop_constraint(op.f("ck_activity_subject"), "activity", type_="check", schema=SCHEMA)
    op.create_check_constraint(
        op.f("ck_activity_subject"),
        "activity",
        "num_nonnulls(client_id, site_id, version_id, intake_version_id, member_id, build_id, "
        "publish_id) >= 1",
        schema=SCHEMA,
    )
    # The composite key above is skipped when site_id is NULL: a publish
    # always comes with its site, so the key is always checked.
    op.create_check_constraint(
        op.f("ck_activity_publish_has_site"),
        "activity",
        "publish_id IS NULL OR site_id IS NOT NULL",
        schema=SCHEMA,
    )

    for table in TABLES:
        op.execute(
            f"CREATE TRIGGER {table}_append_only BEFORE UPDATE OR DELETE "
            f"ON {SCHEMA}.{table} FOR EACH ROW EXECUTE FUNCTION {SCHEMA}.refuse_change()"
        )
        op.execute(
            f"CREATE TRIGGER {table}_no_truncate BEFORE TRUNCATE "
            f"ON {SCHEMA}.{table} FOR EACH STATEMENT EXECUTE FUNCTION {SCHEMA}.refuse_change()"
        )
        op.execute(f"GRANT SELECT, INSERT ON {SCHEMA}.{table} TO {app_role()}")


def downgrade() -> None:
    """Migrations run forward only."""
    raise NotImplementedError("migrations run forward only")
