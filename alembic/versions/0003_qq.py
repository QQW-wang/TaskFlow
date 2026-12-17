"""Scoped QQ notification ingestion."""
from alembic import op
import sqlalchemy as sa

revision = "0003_qq"
down_revision = "0002_workspace"


def upgrade():
    op.create_table(
        "qq_links",
        sa.Column(
            "owner_id",
            sa.Integer,
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("sources", sa.JSON, nullable=False),
        sa.Column("mode", sa.String(12), nullable=False),
    )
    op.create_table(
        "qq_devices",
        sa.Column(
            "owner_id",
            sa.Integer,
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("kind", sa.String(12), primary_key=True),
        sa.Column("secret_hash", sa.String(64), unique=True),
        sa.Column("expires", sa.Integer),
        sa.Column("seen", sa.Integer),
    )
    op.create_table(
        "qq_inbox",
        sa.Column("id", sa.Integer, primary_key=True),
        sa.Column(
            "owner_id",
            sa.Integer,
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("fingerprint", sa.String(64), nullable=False),
        sa.Column("source", sa.String(100), nullable=False),
        sa.Column("received_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("state", sa.String(12), nullable=False),
        sa.Column("draft", sa.JSON, nullable=False),
        sa.Column(
            "task_id", sa.Integer, sa.ForeignKey("tasks.id", ondelete="SET NULL")
        ),
        sa.UniqueConstraint("owner_id", "fingerprint"),
    )
    op.create_index("ix_qq_inbox_owner_id", "qq_inbox", ["owner_id"])


def downgrade():
    op.drop_table("qq_inbox")
    op.drop_table("qq_devices")
    op.drop_table("qq_links")
