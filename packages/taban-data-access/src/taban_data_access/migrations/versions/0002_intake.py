"""Clients' intakes: every save kept, the client pointing at its current one.

Revision: 0002
Follows: 0001

Adds `intake_versions`, append-only like `site_versions`: the app role may
only read and add to it, and triggers refuse even the owner. A client points
at its current intake, and an activity entry can name the intake version it
records, each through a composite key that keeps the version the client's own.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

from taban_data_access.migrate import app_role

revision: str = "0002"
down_revision: str | None = "0001"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SCHEMA = "taban"


def upgrade() -> None:
    """Add the intake versions, the client's current one, and their activity."""
    op.create_table(
        "intake_versions",
        sa.Column("id", postgresql.UUID(as_uuid=True), server_default=sa.text("gen_random_uuid()")),
        sa.Column("client_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("number", sa.Integer(), nullable=False),
        sa.Column("format_version", sa.Integer(), nullable=False),
        sa.Column("intake", postgresql.JSONB(astext_type=sa.Text()), nullable=False),
        sa.Column("saved_by", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column(
            "saved_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_intake_versions")),
        sa.ForeignKeyConstraint(
            ["client_id"], [f"{SCHEMA}.clients.id"], name=op.f("fk_intake_versions_client_id")
        ),
        sa.ForeignKeyConstraint(
            ["saved_by"],
            [f"{SCHEMA}.team_members.user_id"],
            name=op.f("fk_intake_versions_saved_by"),
        ),
        sa.UniqueConstraint(
            "client_id", "number", name=op.f("uq_intake_versions_client_id_number")
        ),
        sa.UniqueConstraint("client_id", "id", name=op.f("uq_intake_versions_client_id_id")),
        sa.CheckConstraint("number > 0", name=op.f("ck_intake_versions_number_positive")),
        sa.CheckConstraint(
            "format_version > 0", name=op.f("ck_intake_versions_format_version_positive")
        ),
        sa.CheckConstraint(
            "jsonb_typeof(intake) = 'object' "
            "AND coalesce((intake ->> 'format_version') = format_version::text, false)",
            name=op.f("ck_intake_versions_intake_matches_format_version"),
        ),
        schema=SCHEMA,
    )

    op.add_column(
        "clients",
        sa.Column("current_intake_version_id", postgresql.UUID(as_uuid=True)),
        schema=SCHEMA,
    )
    # MATCH SIMPLE skips the check while current_intake_version_id is NULL,
    # which is what a client with no intake yet needs.
    op.create_foreign_key(
        op.f("fk_clients_id_current_intake_version_id"),
        "clients",
        "intake_versions",
        ["id", "current_intake_version_id"],
        ["client_id", "id"],
        source_schema=SCHEMA,
        referent_schema=SCHEMA,
    )

    op.add_column(
        "activity",
        sa.Column("intake_version_id", postgresql.UUID(as_uuid=True)),
        schema=SCHEMA,
    )
    op.create_foreign_key(
        op.f("fk_activity_client_id_intake_version_id"),
        "activity",
        "intake_versions",
        ["client_id", "intake_version_id"],
        ["client_id", "id"],
        source_schema=SCHEMA,
        referent_schema=SCHEMA,
    )
    op.drop_constraint(op.f("ck_activity_subject"), "activity", type_="check", schema=SCHEMA)
    op.create_check_constraint(
        op.f("ck_activity_subject"),
        "activity",
        "num_nonnulls(client_id, site_id, version_id, intake_version_id, member_id) >= 1",
        schema=SCHEMA,
    )
    # The composite key above is skipped when client_id is NULL: an intake
    # version always comes with its client, so the key is always checked.
    op.create_check_constraint(
        op.f("ck_activity_intake_has_client"),
        "activity",
        "intake_version_id IS NULL OR client_id IS NOT NULL",
        schema=SCHEMA,
    )

    op.execute(
        f"CREATE TRIGGER intake_versions_append_only BEFORE UPDATE OR DELETE "
        f"ON {SCHEMA}.intake_versions FOR EACH ROW EXECUTE FUNCTION {SCHEMA}.refuse_change()"
    )
    op.execute(
        f"CREATE TRIGGER intake_versions_no_truncate BEFORE TRUNCATE "
        f"ON {SCHEMA}.intake_versions FOR EACH STATEMENT EXECUTE FUNCTION {SCHEMA}.refuse_change()"
    )

    op.execute(f"GRANT SELECT, INSERT ON {SCHEMA}.intake_versions TO {app_role()}")


def downgrade() -> None:
    """Migrations run forward only."""
    raise NotImplementedError("migrations run forward only")
