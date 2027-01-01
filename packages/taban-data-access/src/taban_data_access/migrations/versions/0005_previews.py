"""Previews: a version put on the host as a draft for a client to look at, and its removal.

Revision: 0005
Follows: 0004

Adds `previews` (one row per preview link a team member asks for),
`preview_results` (one row when it ends), `preview_settlements` (one row when
the host proves how an `unknown` one ended), `preview_removals` (one row each
time a team member asks for a link to be taken down) and
`preview_removal_results` (one row when that ends). All five are append-only:
the app role may only read and add to them, and triggers refuse even the
owner. An activity entry can name the preview it records, through a composite
key that keeps the preview its site's.

Nothing existing is rewritten: `activity` gains a column that is NULL in every
row there is, with its `subject` CHECK widened to count it, and `builds` gains
`preview_link`, which is false for every build there is.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

from taban_data_access.migrate import app_role

revision: str = "0005"
down_revision: str | None = "0004"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SCHEMA = "taban"
TABLES = (
    "previews",
    "preview_results",
    "preview_settlements",
    "preview_removals",
    "preview_removal_results",
)


def upgrade() -> None:
    """Add previews, their endings and removals, and what names them on builds and activity."""
    op.add_column(
        "builds",
        sa.Column("preview_link", sa.Boolean(), server_default=sa.text("false"), nullable=False),
        schema=SCHEMA,
    )
    op.create_check_constraint(
        op.f("ck_builds_preview_link_mode"),
        "builds",
        "NOT preview_link OR mode = 'preview'",
        schema=SCHEMA,
    )
    op.create_table(
        "previews",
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
        sa.Column("hosting_name", sa.Text(), nullable=True),
        sa.Column("requested_by", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column(
            "requested_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint("target ~ '^[a-z][a-z0-9-]{0,31}$'", name=op.f("ck_previews_target")),
        sa.CheckConstraint(
            "char_length(hosting_name) BETWEEN 1 AND 63",
            name=op.f("ck_previews_hosting_name_length"),
        ),
        sa.ForeignKeyConstraint(
            ["requested_by"],
            [f"{SCHEMA}.team_members.user_id"],
            name=op.f("fk_previews_requested_by"),
        ),
        sa.ForeignKeyConstraint(
            ["site_id", "version_id"],
            [f"{SCHEMA}.site_versions.site_id", f"{SCHEMA}.site_versions.id"],
            name=op.f("fk_previews_site_id_version_id"),
        ),
        sa.ForeignKeyConstraint(
            ["version_id", "build_id"],
            [f"{SCHEMA}.builds.version_id", f"{SCHEMA}.builds.id"],
            name=op.f("fk_previews_version_id_build_id"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_previews")),
        sa.UniqueConstraint("build_id", name=op.f("uq_previews_build_id")),
        sa.UniqueConstraint("site_id", "id", name=op.f("uq_previews_site_id_id")),
        schema=SCHEMA,
    )
    op.create_index(
        op.f("ix_previews_site_id_requested_at"),
        "previews",
        ["site_id", sa.literal_column("requested_at DESC"), sa.literal_column("id DESC")],
        schema=SCHEMA,
    )
    op.create_table(
        "preview_results",
        sa.Column("preview_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("state", sa.Text(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("deploy_id", sa.Text(), nullable=True),
        sa.Column("address", sa.Text(), nullable=True),
        sa.Column(
            "recorded_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "(state = 'ready') = (address IS NOT NULL)",
            name=op.f("ck_preview_results_ready_has_address"),
        ),
        sa.CheckConstraint(
            "(state = 'ready') = (reason IS NULL)", name=op.f("ck_preview_results_reason")
        ),
        sa.CheckConstraint(
            "coalesce(address LIKE 'https://_%' AND char_length(address) <= 2000, true)",
            name=op.f("ck_preview_results_address"),
        ),
        sa.CheckConstraint(
            "state <> 'ready' OR deploy_id IS NOT NULL",
            name=op.f("ck_preview_results_ready_has_deploy"),
        ),
        sa.CheckConstraint(
            "state IN ('ready', 'failed', 'unknown')", name=op.f("ck_preview_results_state")
        ),
        sa.CheckConstraint(
            "char_length(deploy_id) BETWEEN 1 AND 200",
            name=op.f("ck_preview_results_deploy_id_length"),
        ),
        sa.ForeignKeyConstraint(
            ["preview_id"], [f"{SCHEMA}.previews.id"], name=op.f("fk_preview_results_preview_id")
        ),
        sa.PrimaryKeyConstraint("preview_id", name=op.f("pk_preview_results")),
        sa.UniqueConstraint(
            "preview_id", "state", name=op.f("uq_preview_results_preview_id_state")
        ),
        schema=SCHEMA,
    )
    op.create_table(
        "preview_settlements",
        sa.Column("preview_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("result_state", sa.Text(), server_default=sa.text("'unknown'"), nullable=False),
        sa.Column("outcome", sa.Text(), nullable=False),
        sa.Column("address", sa.Text(), nullable=True),
        sa.Column("settled_by", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column(
            "settled_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "(outcome = 'ready') = (address IS NOT NULL)",
            name=op.f("ck_preview_settlements_ready_has_address"),
        ),
        sa.CheckConstraint(
            "coalesce(address LIKE 'https://_%' AND char_length(address) <= 2000, true)",
            name=op.f("ck_preview_settlements_address"),
        ),
        sa.CheckConstraint(
            "outcome IN ('ready', 'failed')", name=op.f("ck_preview_settlements_outcome")
        ),
        sa.CheckConstraint(
            "result_state = 'unknown'", name=op.f("ck_preview_settlements_result_state")
        ),
        sa.ForeignKeyConstraint(
            ["preview_id", "result_state"],
            [f"{SCHEMA}.preview_results.preview_id", f"{SCHEMA}.preview_results.state"],
            name=op.f("fk_preview_settlements_preview_id_result_state"),
        ),
        sa.ForeignKeyConstraint(
            ["settled_by"],
            [f"{SCHEMA}.team_members.user_id"],
            name=op.f("fk_preview_settlements_settled_by"),
        ),
        sa.PrimaryKeyConstraint("preview_id", name=op.f("pk_preview_settlements")),
        schema=SCHEMA,
    )
    op.create_table(
        "preview_removals",
        sa.Column(
            "id",
            postgresql.UUID(as_uuid=True),
            server_default=sa.text("gen_random_uuid()"),
            nullable=False,
        ),
        sa.Column("preview_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("requested_by", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column(
            "requested_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.ForeignKeyConstraint(
            ["preview_id"], [f"{SCHEMA}.previews.id"], name=op.f("fk_preview_removals_preview_id")
        ),
        sa.ForeignKeyConstraint(
            ["requested_by"],
            [f"{SCHEMA}.team_members.user_id"],
            name=op.f("fk_preview_removals_requested_by"),
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_preview_removals")),
        schema=SCHEMA,
    )
    op.create_index(
        op.f("ix_preview_removals_preview_id_requested_at"),
        "preview_removals",
        ["preview_id", sa.literal_column("requested_at DESC")],
        schema=SCHEMA,
    )
    op.create_table(
        "preview_removal_results",
        sa.Column("removal_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("state", sa.Text(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column(
            "recorded_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.CheckConstraint(
            "(state = 'removed') = (reason IS NULL)", name=op.f("ck_preview_removal_results_reason")
        ),
        sa.CheckConstraint(
            "state IN ('removed', 'failed', 'unknown')",
            name=op.f("ck_preview_removal_results_state"),
        ),
        sa.ForeignKeyConstraint(
            ["removal_id"],
            [f"{SCHEMA}.preview_removals.id"],
            name=op.f("fk_preview_removal_results_removal_id"),
        ),
        sa.PrimaryKeyConstraint("removal_id", name=op.f("pk_preview_removal_results")),
        schema=SCHEMA,
    )
    op.add_column(
        "activity",
        sa.Column("preview_id", postgresql.UUID(as_uuid=True), nullable=True),
        schema=SCHEMA,
    )
    op.create_foreign_key(
        op.f("fk_activity_site_id_preview_id"),
        "activity",
        "previews",
        ["site_id", "preview_id"],
        ["site_id", "id"],
        source_schema=SCHEMA,
        referent_schema=SCHEMA,
    )
    op.drop_constraint(op.f("ck_activity_subject"), "activity", type_="check", schema=SCHEMA)
    op.create_check_constraint(
        op.f("ck_activity_subject"),
        "activity",
        "num_nonnulls(client_id, site_id, version_id, intake_version_id, member_id, build_id, "
        "publish_id, preview_id) >= 1",
        schema=SCHEMA,
    )
    # The composite key above is skipped when site_id is NULL: a preview
    # always comes with its site, so the key is always checked.
    op.create_check_constraint(
        op.f("ck_activity_preview_has_site"),
        "activity",
        "preview_id IS NULL OR site_id IS NOT NULL",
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
