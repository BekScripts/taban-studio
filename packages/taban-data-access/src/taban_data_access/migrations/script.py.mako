"""${message}

Revision: ${up_revision}
Follows: ${down_revision | comma,n}
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

${imports if imports else ""}
revision: str = ${repr(up_revision)}
down_revision: str | None = ${repr(down_revision)}
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    """Apply this migration. Add by hand what autogenerate cannot see: CHECKs, triggers, grants."""
    ${upgrades if upgrades else "pass"}


def downgrade() -> None:
    """Migrations run forward only."""
    raise NotImplementedError("migrations run forward only")
