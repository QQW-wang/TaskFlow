"""Optional LAN workspace pairing and stable per-owner identities."""
from alembic import op
import sqlalchemy as sa

revision = "0004_sync"
down_revision = "0003_qq"
tables = ("projects", "tasks", "focus_sessions")


def upgrade():
    for table in tables:
        op.add_column(table, sa.Column("sync_id", sa.String(32)))
        op.create_index(
            "uq_" + table + "_sync", table, ["owner_id", "sync_id"], unique=True
        )
    op.create_table(
        "sync_links",
        sa.Column(
            "owner_id",
            sa.Integer,
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("workspace", sa.String(32), nullable=False, unique=True),
        sa.Column("invite", sa.String(64), unique=True),
        sa.Column("invite_until", sa.Integer),
        sa.Column("credential", sa.String(64), unique=True),
        sa.Column("expires", sa.Integer),
        sa.Column("seen", sa.Integer),
        sa.Column("version", sa.Integer, nullable=False),
    )


def downgrade():
    op.drop_table("sync_links")
    for table in tables:
        op.drop_index("uq_" + table + "_sync", table_name=table)
        op.drop_column(table, "sync_id")
