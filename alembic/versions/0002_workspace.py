"""Personal workspace, planning, recycle bin and focus sessions."""
from alembic import op
import sqlalchemy as sa

revision = "0002_workspace"
down_revision = "0001_create_users_and_tasks"


def owner():
    return sa.Column(
        "owner_id",
        sa.Integer,
        sa.ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )


def fields():
    return [
        sa.Column("planned_date", sa.Date),
        sa.Column("completed_at", sa.DateTime(timezone=True)),
        sa.Column("deleted_at", sa.DateTime(timezone=True)),
        sa.Column("project_id", sa.Integer),
        sa.Column(
            "previous_status", sa.String(20), nullable=False, server_default="todo"
        ),
        sa.Column("tags", sa.JSON, nullable=False, server_default="[]"),
        sa.Column("subtasks", sa.JSON, nullable=False, server_default="[]"),
        sa.Column("repeat_rule", sa.String(10)),
        sa.Column(
            "next_created", sa.Boolean, nullable=False, server_default=sa.false()
        ),
        sa.Column("reminder_minutes", sa.Integer),
        sa.Column("sort_order", sa.Float, nullable=False, server_default="0"),
    ]


def upgrade():
    op.create_table(
        "projects",
        sa.Column("id", sa.Integer, primary_key=True),
        owner(),
        sa.Column("name", sa.String(50), nullable=False),
        sa.Column("color", sa.String(7), nullable=False),
        sa.UniqueConstraint("owner_id", "name"),
    )
    op.create_index("ix_projects_owner_id", "projects", ["owner_id"])
    with op.batch_alter_table("tasks") as batch:
        for field in fields():
            batch.add_column(field)
        batch.create_foreign_key(
            "fk_tasks_project", "projects", ["project_id"], ["id"], ondelete="SET NULL"
        )
    op.create_table(
        "focus_sessions",
        sa.Column("id", sa.Integer, primary_key=True),
        owner(),
        sa.Column(
            "task_id", sa.Integer, sa.ForeignKey("tasks.id", ondelete="SET NULL")
        ),
        sa.Column("minutes", sa.Integer, nullable=False),
        sa.Column(
            "finished_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )
    op.create_index("ix_focus_sessions_owner_id", "focus_sessions", ["owner_id"])


def downgrade():
    op.drop_table("focus_sessions")
    with op.batch_alter_table("tasks") as batch:
        batch.drop_constraint("fk_tasks_project", type_="foreignkey")
        for field in reversed(fields()):
            batch.drop_column(field.name)
    op.drop_table("projects")
