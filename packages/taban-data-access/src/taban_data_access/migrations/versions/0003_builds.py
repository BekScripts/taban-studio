"""Builds: a saved site version made into a static site, and how each one ended.

Revision: 0003
Follows: 0002

Adds `builds` (one row per build a team member asks for) and `build_results`
(one row when it ends; its primary key is the build's id, so a build ends
once). Both are append-only, like `site_versions`: the app role may only read
and add to them, and triggers refuse even the owner. An activity entry can
name the build it records, through a composite key that keeps the build its
version's own.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

from taban_data_access.migrate import app_role

revision: str = "0003"
down_revision: str | None = "0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SCHEMA = "taban"


def upgrade() -> None:
    """Add the builds, their results, and the activity entry that names a build."""
    op.create_table(
        "builds",
        sa.Column("id", postgresql.UUID(as_uuid=True), server_default=sa.text("gen_random_uuid()")),
        sa.Column("site_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("version_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("mode", sa.Text(), nullable=False),
        sa.Column("base_url", sa.Text()),
        sa.Column("year", sa.Integer(), nullable=False),
        sa.Column("requested_by", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column(
            "requested_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_builds")),
        sa.ForeignKeyConstraint(
            ["site_id", "version_id"],
            [f"{SCHEMA}.site_versions.site_id", f"{SCHEMA}.site_versions.id"],
            name=op.f("fk_builds_site_id_version_id"),
        ),
        sa.ForeignKeyConstraint(
            ["requested_by"],
            [f"{SCHEMA}.team_members.user_id"],
            name=op.f("fk_builds_requested_by"),
        ),
        sa.UniqueConstraint("version_id", "id", name=op.f("uq_builds_version_id_id")),
        sa.CheckConstraint("mode IN ('publish', 'preview')", name=op.f("ck_builds_mode")),
        sa.CheckConstraint(
            "mode = 'preview' OR coalesce(base_url LIKE 'https://%', false)",
            name=op.f("ck_builds_publish_base_url"),
        ),
        sa.CheckConstraint(
            "char_length(base_url) BETWEEN 1 AND 2000", name=op.f("ck_builds_base_url_length")
        ),
        sa.CheckConstraint("year BETWEEN 2000 AND 9999", name=op.f("ck_builds_year")),
        schema=SCHEMA,
    )
    op.create_index(
        op.f("ix_builds_site_id_requested_at"),
        "builds",
        ["site_id", sa.literal_column("requested_at DESC")],
        schema=SCHEMA,
    )

    op.create_table(
        "build_results",
        sa.Column("build_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("outcome", sa.Text(), nullable=False),
        sa.Column("failure", sa.Text()),
        sa.Column(
            "reasons",
            postgresql.JSONB(astext_type=sa.Text()),
            server_default=sa.text("'[]'::jsonb"),
            nullable=False,
        ),
        sa.Column("log", sa.Text(), server_default=sa.text("''"), nullable=False),
        sa.Column("exit_code", sa.Integer()),
        sa.Column("started_at", sa.DateTime(timezone=True)),
        sa.Column(
            "finished_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.Column("output_hash", sa.Text()),
        sa.Column("file_count", sa.Integer()),
        sa.Column("output_bytes", sa.BigInteger()),
        sa.PrimaryKeyConstraint("build_id", name=op.f("pk_build_results")),
        sa.ForeignKeyConstraint(
            ["build_id"], [f"{SCHEMA}.builds.id"], name=op.f("fk_build_results_build_id")
        ),
        sa.CheckConstraint(
            "outcome IN ('succeeded', 'refused', 'failed')", name=op.f("ck_build_results_outcome")
        ),
        sa.CheckConstraint(
            "(outcome = 'failed') = (failure IS NOT NULL)", name=op.f("ck_build_results_failure")
        ),
        sa.CheckConstraint(
            "jsonb_typeof(reasons) = 'array'", name=op.f("ck_build_results_reasons")
        ),
        sa.CheckConstraint("char_length(log) <= 65536", name=op.f("ck_build_results_log_length")),
        sa.CheckConstraint(
            "(outcome = 'succeeded') = (output_hash IS NOT NULL)",
            name=op.f("ck_build_results_output"),
        ),
        sa.CheckConstraint(
            "coalesce(output_hash ~ '^[0-9a-f]{64}$', true)",
            name=op.f("ck_build_results_output_hash"),
        ),
        sa.CheckConstraint(
            "(file_count IS NULL) = (output_hash IS NULL) "
            "AND (output_bytes IS NULL) = (output_hash IS NULL) "
            "AND coalesce(file_count > 0 AND output_bytes >= 0, true)",
            name=op.f("ck_build_results_output_size"),
        ),
        schema=SCHEMA,
    )

    op.add_column("activity", sa.Column("build_id", postgresql.UUID(as_uuid=True)), schema=SCHEMA)
    op.create_foreign_key(
        op.f("fk_activity_version_id_build_id"),
        "activity",
        "builds",
        ["version_id", "build_id"],
        ["version_id", "id"],
        source_schema=SCHEMA,
        referent_schema=SCHEMA,
    )
    op.drop_constraint(op.f("ck_activity_subject"), "activity", type_="check", schema=SCHEMA)
    op.create_check_constraint(
        op.f("ck_activity_subject"),
        "activity",
        "num_nonnulls(client_id, site_id, version_id, intake_version_id, member_id, build_id) >= 1",
        schema=SCHEMA,
    )
    # The composite key above is skipped when version_id is NULL: a build
    # always comes with its version, so the key is always checked.
    op.create_check_constraint(
        op.f("ck_activity_build_has_version"),
        "activity",
        "build_id IS NULL OR version_id IS NOT NULL",
        schema=SCHEMA,
    )

    for table in ("builds", "build_results"):
        op.execute(
            f"CREATE TRIGGER {table}_append_only BEFORE UPDATE OR DELETE "
            f"ON {SCHEMA}.{table} FOR EACH ROW EXECUTE FUNCTION {SCHEMA}.refuse_change()"
        )
        op.execute(
            f"CREATE TRIGGER {table}_no_truncate BEFORE TRUNCATE "
            f"ON {SCHEMA}.{table} FOR EACH STATEMENT EXECUTE FUNCTION {SCHEMA}.refuse_change()"
        )

    op.execute(f"GRANT SELECT, INSERT ON {SCHEMA}.builds, {SCHEMA}.build_results TO {app_role()}")


def downgrade() -> None:
    """Migrations run forward only."""
    raise NotImplementedError("migrations run forward only")
