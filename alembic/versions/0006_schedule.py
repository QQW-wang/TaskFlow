"""Optional local-time planning and additional reminder offsets."""
from alembic import op
import sqlalchemy as sa

revision = "0006_schedule"
down_revision = "0005_backups"


def upgrade():
    op.add_column("tasks", sa.Column("schedule", sa.JSON(), nullable=True))


def downgrade():
    op.drop_column("tasks", "schedule")
