"""Per-account recovery points, separate from the LAN exchange."""
from alembic import op
import sqlalchemy as sa

revision = "0005_backups"
down_revision = "0004_sync"


def upgrade():
    op.create_table(
        "backups",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column(
            "owner_id",
            sa.Integer,
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("reason", sa.String(16), nullable=False),
        sa.Column("created", sa.BigInteger, nullable=False),
        sa.Column("tasks", sa.Integer, nullable=False),
        sa.Column("checksum", sa.String(64), nullable=False),
        sa.Column("payload", sa.Text, nullable=False),
        sqlite_autoincrement=True,
    )
    op.create_index("ix_backups_owner_id", "backups", ["owner_id"])


def downgrade():
    op.drop_table("backups")
